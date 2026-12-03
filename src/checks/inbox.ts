import { parse, type DefaultTreeAdapterMap } from 'parse5'
import { dataUriBytes, imageInfo, type ImageInfo } from '../mail/images.js'
import type { MailAttachment, ParsedMessage } from '../mail/parse.js'
import type { Finding } from './accessibility.js'
import type { ImageRef } from './scan.js'

type Node = DefaultTreeAdapterMap['node']
type Element = DefaultTreeAdapterMap['element']

const MOJIBAKE = /Ã[\u0080-\u00bf]|Å[\u0080-\u00bf¡¾½]|Ä[\u0080-\u00bf]|â€|Ã¡|Ã©/

export const subjectFindings = (subject: string, rawSubject: string | null): Omit<Finding, 'refs'>[] => {
    const findings: Omit<Finding, 'refs'>[] = []
    const length = [...subject].length

    if (length > 100) {
        findings.push({
            id: 'inbox-subject-long',
            severity: 'warning',
            title: 'Very long subject',
            detail: `The subject has ${length} characters; phones show about 35–45 and webmail about 70.`,
            fix: 'Put the key information in the first 40 characters.',
        })
    } else if (length > 60) {
        findings.push({
            id: 'inbox-subject-long',
            severity: 'info',
            title: 'Long subject',
            detail: `The subject has ${length} characters; phones show only about 35–45 of them.`,
            fix: 'Put the key information in the first 40 characters.',
        })
    }

    if (/\p{Extended_Pictographic}/u.test(subject)) {
        findings.push({
            id: 'inbox-subject-emoji',
            severity: 'info',
            title: 'Emoji in the subject',
            detail: 'Classic Outlook on older Windows shows some emoji as empty boxes or in black and white.',
            fix: 'Keep the subject readable without the emoji.',
        })
    }

    if (MOJIBAKE.test(subject)) {
        findings.push({
            id: 'inbox-subject-mojibake',
            severity: 'error',
            title: 'Garbled characters in the subject',
            detail: 'The subject looks like UTF-8 text decoded as Latin-1 (e.g. "Ã¡" instead of "á").',
            fix: 'Pass the subject to the mailer as UTF-8 and let it encode the header.',
        })
    }

    if (rawSubject !== null && /[^ -~\t]/.test(rawSubject) && ! rawSubject.includes('=?')) {
        findings.push({
            id: 'inbox-subject-encoding',
            severity: 'warning',
            title: 'Subject header is not MIME-encoded',
            detail: 'The raw Subject header contains 8-bit characters; some servers and clients garble them.',
            fix: 'Encode non-ASCII subjects as RFC 2047 (=?UTF-8?B?…?=); mail libraries do this automatically.',
        })
    }

    return findings
}

export type InboxPreview = {
    subject: string
    preheader: string
    hidden: boolean
}

const HIDDEN = new RegExp('display\\s*:\\s*none|max-height\\s*:\\s*0|font-size\\s*:\\s*0|opacity\\s*:\\s*0'
    + '|mso-hide\\s*:\\s*all|visibility\\s*:\\s*hidden', 'i')
const BOILERPLATE = new RegExp('^(view (this (e-?mail|message) )?(in|on) (your |a )?(web )?browser|zobrazit (v|ve) '
    + '(webovém )?prohlížeči|if (you )?(can.?t|cannot) see|having trouble (viewing|reading)|pokud se (vám )?'
    + '(e-?mail|zpráva) (správně )?nezobrazuje|webová verze|web version)', 'i')
const FILLER = /[\u034f\u200b-\u200d\u2060\u00a0\u00ad\s]/g
const SKIPPED = new Set(['head', 'style', 'script', 'title', 'template', 'img'])

const isHidden = (element: Element): boolean => element.attrs.some((attr) => attr.name === 'hidden')
    || HIDDEN.test(element.attrs.find((attr) => attr.name === 'style')?.value ?? '')

export const inboxPreview = (message: ParsedMessage): InboxPreview => {
    const subject = message.subject.trim()

    if (message.html === null) {
        return {
            subject,
            preheader: (message.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200),
            hidden: false,
        }
    }

    const parts: string[] = []
    let hidden = false
    let length = 0
    const visit = (node: Node, inHidden: boolean) => {
        if (length >= 200) {
            return
        }

        if (node.nodeName === '#text') {
            const text = (node as DefaultTreeAdapterMap['textNode']).value.replace(FILLER, ' ').replace(/\s+/g, ' ')

            if (text.trim() !== '') {
                hidden = hidden || (parts.length === 0 && inHidden)
                parts.push(text)
                length += text.length
            }

            return
        }

        if ('tagName' in node && SKIPPED.has(node.tagName)) {
            return
        }

        const hiddenHere = inHidden || ('tagName' in node && isHidden(node))

        if ('childNodes' in node) {
            for (const child of node.childNodes) {
                visit(child, hiddenHere)
            }
        }
    }

    visit(parse(message.html), false)

    return {
        subject,
        preheader: parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 200),
        hidden,
    }
}

export const inboxFindings = (preview: InboxPreview, hasHtml: boolean): Omit<Finding, 'refs'>[] => {
    const findings: Omit<Finding, 'refs'>[] = []
    const preheader = preview.preheader

    if (BOILERPLATE.test(preheader)) {
        findings.push({
            id: 'inbox-boilerplate',
            severity: 'warning',
            title: 'The inbox preview starts with boilerplate',
            detail: `Clients show the first text of the email next to the subject: "${preheader.slice(0, 60)}…".`,
            fix: 'Add a hidden preheader as the first element of <body>: '
                + '<div style="display:none;max-height:0;overflow:hidden">Your summary…</div>.',
        })
    } else if (hasHtml && ! preview.hidden && preheader.length < 40) {
        findings.push({
            id: 'inbox-short',
            severity: 'info',
            title: 'Short inbox preview text',
            detail: 'The preview next to the subject comes from the first visible text and is very short here.',
            fix: 'Add a hidden preheader that summarises the email in 40–100 characters.',
        })
    }

    if (preheader !== '' && preview.subject !== ''
        && preheader.toLowerCase().startsWith(preview.subject.toLowerCase())) {
        findings.push({
            id: 'inbox-repeats-subject',
            severity: 'info',
            title: 'The preview text repeats the subject',
            detail: 'The inbox shows the subject twice and wastes the preview line.',
            fix: 'Write a preheader that adds information to the subject.',
        })
    }

    if (preview.hidden && preheader.length > 0 && preheader.length < 20) {
        findings.push({
            id: 'inbox-preheader-short',
            severity: 'info',
            title: 'Very short preheader',
            detail: 'After the preheader, clients continue with the email body text in the preview.',
            fix: 'Make the preheader 40–100 characters or pad it with &zwnj;&nbsp; so the body text does not follow.',
        })
    }

    return findings
}

type ResolvedImage = {
    ref: ImageRef
    info: ImageInfo | null
    bytes: number
}

const resolveImages = (images: ImageRef[], attachments: MailAttachment[]): ResolvedImage[] => images
    .filter((image) => image.tag === 'img')
    .map((image): ResolvedImage | null => {
        const url = image.url.trim()

        if (url.toLowerCase().startsWith('cid:')) {
            const cid = url.slice(4).replace(/^<|>$/g, '').toLowerCase()
            const attachment = attachments.find((candidate) => (candidate.cid ?? '').toLowerCase() === cid)

            return attachment === undefined ? null : {
                ref: image,
                info: attachment.image,
                bytes: attachment.size,
            }
        }

        const data = url.toLowerCase().startsWith('data:') ? dataUriBytes(url) : null

        return data === null ? null : {
            ref: image,
            info: imageInfo(data),
            bytes: data.length,
        }
    })
    .filter((image): image is ResolvedImage => image !== null)

export const imageFindings = (images: ImageRef[], attachments: MailAttachment[]): Finding[] => {
    const findings = new Map<string, Finding>()
    const add = (finding: Omit<Finding, 'refs'>, ref: ImageRef) => {
        const existing = findings.get(finding.id)

        if (existing === undefined) {
            findings.set(finding.id, {
                ...finding,
                refs: [ref],
            })
        } else {
            existing.refs.push(ref)
        }
    }

    const resolved = resolveImages(images, attachments)

    for (const image of resolved) {
        const display = image.ref.displayWidth

        if (image.bytes > 200 * 1024) {
            add({
                id: 'image-heavy',
                severity: 'warning',
                title: 'Heavy embedded image',
                detail: 'Embedded images over 200 kB slow down opening the email, especially on mobile data.',
                fix: 'Compress the image (JPEG quality 70–80, PNG optimisation) or resize it to twice the displayed '
                    + 'width.',
            }, image.ref)
        }

        if (image.info === null || display === null) {
            continue
        }

        if (image.info.width < display) {
            add({
                id: 'image-upscaled',
                severity: 'warning',
                title: 'Image is stretched',
                detail: 'The image is narrower than its width attribute, so clients upscale it and it looks blurry.',
                fix: 'Export the image at least at the displayed width, ideally twice as wide.',
            }, image.ref)
        } else if (image.info.width < display * 1.5) {
            add({
                id: 'image-not-retina',
                severity: 'info',
                title: 'No high-resolution version',
                detail: 'The image is about as wide as it is displayed, so it looks soft on high-DPI (retina) screens.',
                fix: 'Export it at twice the displayed width and keep the width attribute.',
            }, image.ref)
        } else if (image.info.width > display * 3 && image.bytes > 100 * 1024) {
            add({
                id: 'image-oversized',
                severity: 'info',
                title: 'Image is much larger than displayed',
                detail: 'The image is over three times wider than displayed, which wastes data.',
                fix: 'Resize it to twice the displayed width.',
            }, image.ref)
        }
    }

    const total = resolved.reduce((sum, image) => sum + image.bytes, 0)

    if (total > 1024 * 1024 && resolved.length > 0) {
        add({
            id: 'image-total',
            severity: 'warning',
            title: 'Embedded images are large in total',
            detail: `Embedded images add up to ${(total / 1024 / 1024).toFixed(1)} MB.`,
            fix: 'Host large images on a CDN or compress them.',
        }, resolved[0].ref)
    }

    return [...findings.values()]
}
