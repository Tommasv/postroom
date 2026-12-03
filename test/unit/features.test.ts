import { describe, expect, it } from 'vitest'
import { accessibilityFindings, contrastRatio, deliverabilityFindings } from '../../src/checks/accessibility.js'
import { attachmentFindings, calendarFindings, textFindings } from '../../src/checks/content.js'
import { imageFindings, inboxFindings, inboxPreview, subjectFindings } from '../../src/checks/inbox.js'
import { scanHtml } from '../../src/checks/scan.js'
import { diffLines } from '../../src/mail/diff.js'
import { extractCodes, extractLinks } from '../../src/mail/extract.js'
import { imageInfo } from '../../src/mail/images.js'
import { htmlToMessage, looksLikeHtml } from '../../src/mail/import.js'
import { parseMessage } from '../../src/mail/parse.js'
import { createSourceResolver } from '../../src/smtp/source.js'
import { buildMessage } from '../support/smtp.js'

describe('createSourceResolver', () => {
    const resolve = createSourceResolver(false)

    it('prefers the project header, then the HELO name, then the address', async () => {
        expect(await resolve('blog.example.test', '172.18.0.5', 'Shop')).toBe('shop')
        expect(await resolve('blog.example.test', '172.18.0.5', null)).toBe('blog')
        expect(await resolve('localhost', '::ffff:172.18.0.5', null)).toBe('172.18.0.5')
        expect(await resolve('[172.18.0.5]', '172.18.0.5', null)).toBe('172.18.0.5')
        expect(await resolve('3f2a9b8c7d6e', '172.18.0.5', null)).toBe('172.18.0.5')
    })
})

describe('extractLinks and extractCodes', () => {
    it('finds links with their text and one-time codes', async () => {
        const parsed = await parseMessage(Buffer.from(buildMessage({
            subject: 'Your code 482913',
            html: '<p>Use <b>482913</b>.</p><a href="https://app.example.test/reset?t=abc">Reset <i>password</i></a>'
                + '<a href="#top">Top</a>',
            text: 'Code: 482913, valid until 2026. Open https://app.example.test/reset?t=abc.',
        })))

        expect(extractLinks(parsed)).toEqual([
            {
                url: 'https://app.example.test/reset?t=abc',
                text: 'Reset password',
                source: 'html',
            },
            {
                url: 'https://app.example.test/reset?t=abc',
                text: '',
                source: 'text',
            },
        ])
        expect(extractCodes(parsed).map((code) => code.code)).toEqual(['482913'])
    })
})

describe('accessibilityFindings', () => {
    it('reports low contrast, vague links, skipped headings and layout tables', () => {
        const html = '<html lang="en"><body><table><tr><td bgcolor="#ffffff">'
            + '<p style="color:#bbbbbb">Faint text</p><h1>A</h1><h3>B</h3><a href="https://x.test">click here</a>'
            + '</td></tr></table></body></html>'
        const ids = accessibilityFindings(html).map((finding) => finding.id)

        expect(ids).toEqual(['a11y-layout-table', 'a11y-contrast', 'a11y-headings', 'a11y-link-text'])
        expect(contrastRatio({
            r: 0,
            g: 0,
            b: 0,
            a: 1,
        }, {
            r: 255,
            g: 255,
            b: 255,
            a: 1,
        })).toBeCloseTo(21, 0)
    })

    it('accepts accessible markup', () => {
        expect(accessibilityFindings('<table role="presentation"><tr><td bgcolor="#000">'
            + '<p style="color:#fff">Readable</p><h1>A</h1><h2>B</h2><a href="https://x.test">Open invoice</a>'
            + '</td></tr></table>')).toEqual([])
    })
})

describe('deliverabilityFindings', () => {
    it('requires one-click unsubscribe for bulk mail', () => {
        expect(deliverabilityFindings([
            ['From', 'a@x.test'],
            ['Subject', 'News'],
            ['Precedence', 'bulk'],
        ], '').map((finding) => finding.id)).toEqual(['deliv-unsubscribe', 'deliv-message-id', 'deliv-date'])
        expect(deliverabilityFindings([
            ['From', 'a@x.test'],
            ['Subject', 'News'],
            ['List-Unsubscribe', '<https://x.test/u>'],
            ['Message-ID', '<1@x>'],
            ['Date', 'Tue, 1 Dec 2026'],
        ], '').map((finding) => finding.id)).toEqual(['deliv-one-click'])
    })
})

describe('diffLines', () => {
    it('marks added and removed lines with line numbers', () => {
        expect(diffLines('a\nb\nc', 'a\nB\nc\nd').map((line) => `${line.op}:${line.text}`))
            .toEqual(['same:a', 'removed:b', 'added:B', 'same:c', 'added:d'])
    })
})

describe('htmlToMessage', () => {
    it('wraps HTML into a message titled by <title>', async () => {
        expect(looksLikeHtml('<!DOCTYPE html><html>')).toBe(true)
        expect(looksLikeHtml('Subject: x\r\n\r\n<html>')).toBe(false)

        const html = '<html><head><title>Welcome</title></head><body>Hi</body></html>'
        const parsed = await parseMessage(htmlToMessage(html))

        expect(parsed.subject).toBe('Welcome')
        expect(parsed.html).toContain('<body>Hi</body>')
    })
})

describe('inbox preview and image checks', () => {
    const png = (width: number, height: number) => {
        const buffer = Buffer.alloc(24)

        buffer.write('\x89PNG\r\n\x1a\n', 0, 'binary')
        buffer.writeUInt32BE(width, 16)
        buffer.writeUInt32BE(height, 20)

        return buffer
    }

    it('reads the preheader the inbox shows and flags boilerplate', async () => {
        const hidden = await parseMessage(Buffer.from(buildMessage({
            subject: 'Winter sale',
            html: '<body><div style="display:none;max-height:0">Up to 50 % off everything until Sunday night</div>'
                + '<p>View in browser</p></body>',
            text: 'x',
        })))
        const boilerplate = await parseMessage(Buffer.from(buildMessage({
            subject: 'Winter sale',
            html: '<body><p>View this email in your browser</p><p>Hello</p></body>',
            text: 'x',
        })))

        expect(inboxPreview(hidden)).toEqual({
            subject: 'Winter sale',
            preheader: 'Up to 50 % off everything until Sunday night View in browser',
            hidden: true,
        })
        expect(inboxFindings(inboxPreview(hidden), true)).toEqual([])
        expect(inboxFindings(inboxPreview(boilerplate), true).map((finding) => finding.id))
            .toEqual(['inbox-boilerplate'])
    })

    it('reads image sizes offline and compares them with the displayed width', async () => {
        expect(imageInfo(png(1200, 400))).toEqual({
            format: 'png',
            width: 1200,
            height: 400,
        })

        const parsed = await parseMessage(Buffer.from(buildMessage({
            html: '<img src="cid:small@x" width="600" alt="a"><img src="cid:retina@x" width="300" alt="b">'
                + '<img src="cid:same@x" width="100" alt="c">',
            text: 'x',
            attachments: [['small@x', png(300, 100)], ['retina@x', png(600, 200)], ['same@x', png(100, 50)]]
                .map(([cid, content]) => ({
                    filename: `${cid as string}.png`,
                    contentType: 'image/png',
                    content: content as Buffer,
                    cid: cid as string,
                })),
        })))
        const scan = scanHtml(parsed.html ?? '', () => null)
        const findings = imageFindings(scan.images, parsed.attachments)

        expect(findings.map((finding) => [finding.id, finding.refs.length]))
            .toEqual([['image-upscaled', 1], ['image-not-retina', 1]])
    })
})

describe('text and attachment checks', () => {
    it('flags links missing from the text part and HTML in it', async () => {
        const parsed = await parseMessage(Buffer.from(buildMessage({
            html: `<p>${'Long content. '.repeat(30)}</p><a href="https://x.test/a">A</a><a href="https://x.test/b">B</a>`,
            text: 'Short <p>text</p> https://x.test/a',
        })))
        const scan = scanHtml(parsed.html ?? '', () => null)

        expect(textFindings(parsed, scan.links).map((finding) => finding.id))
            .toEqual(['text-missing-links', 'text-short', 'text-has-html'])
    })

    it('flags dangerous, unnamed and badly encoded attachments', async () => {
        const raw = buildMessage({
            text: 'x',
            attachments: [{
                filename: 'faktura-č.pdf',
                contentType: 'application/pdf',
                content: Buffer.from('%PDF'),
            }, {
                filename: 'setup.exe',
                contentType: 'application/octet-stream',
                content: Buffer.from('MZ'),
            }],
        })
        const parsed = await parseMessage(Buffer.from(raw))

        expect(parsed.unencodedFilenames).toEqual(['faktura-č.pdf'])
        expect(attachmentFindings(parsed).map((finding) => finding.id))
            .toEqual(['attach-dangerous', 'attach-filename-encoding'])
    })
})

describe('subjectFindings', () => {
    it('flags long, emoji, garbled and unencoded subjects', () => {
        expect(subjectFindings('Objednávka 123', '=?UTF-8?B?T2JqZWRuw6F2a2EgMTIz?=')).toEqual([])
        expect(subjectFindings('🎄 Vánoční sleva '.repeat(5), null).map((finding) => finding.id))
            .toEqual(['inbox-subject-long', 'inbox-subject-emoji'])
        expect(subjectFindings('ObjednÃ¡vka', 'ObjednÃ¡vka').map((finding) => finding.id))
            .toEqual(['inbox-subject-mojibake', 'inbox-subject-encoding'])
    })
})

describe('calendar invites', () => {
    const ics = (body: string) => ['BEGIN:VCALENDAR', 'VERSION:2.0', body, 'END:VCALENDAR'].join('\r\n')
    const invite = (calendar: string, method: string | null) => Buffer.from([
        'From: a@example.test',
        'To: b@example.test',
        'Subject: Meeting',
        'MIME-Version: 1.0',
        'Content-Type: multipart/alternative; boundary="b"',
        '',
        '--b',
        'Content-Type: text/plain; charset=utf-8',
        '',
        'Meeting',
        '--b',
        `Content-Type: text/calendar; charset=utf-8${method === null ? '' : `; method=${method}`}`,
        '',
        calendar,
        '--b--',
        '',
    ].join('\r\n'))

    it('parses an invitation with attendees', async () => {
        const parsed = await parseMessage(invite(ics(['METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:42@example.test',
            'SUMMARY:Sprint review', 'DTSTART:20261210T130000Z', 'DTEND:20261210T140000Z', 'LOCATION:Room 2\\, Brno',
            'ORGANIZER;CN=Anna:mailto:anna@example.test',
            'ATTENDEE;CN=Petr;PARTSTAT=NEEDS-ACTION;ROLE=REQ-PARTICIPANT:mailto:petr@example.test',
            'END:VEVENT'].join('\r\n')), 'REQUEST'))

        expect(parsed.calendar).toHaveLength(1)
        expect(parsed.calendar[0].method).toBe('REQUEST')
        expect(parsed.calendar[0].events[0]).toMatchObject({
            uid: '42@example.test',
            summary: 'Sprint review',
            start: '2026-12-10T13:00:00Z',
            location: 'Room 2, Brno',
            organizer: {
                name: 'Anna',
                email: 'anna@example.test',
            },
        })
        expect(parsed.calendar[0].events[0].attendees[0].status).toBe('NEEDS-ACTION')
        expect(calendarFindings(parsed)).toEqual([])
        expect(attachmentFindings(parsed)).toEqual([])
    })

    it('flags invites Outlook and Gmail will not treat as invitations', async () => {
        const parsed = await parseMessage(invite(ics(['BEGIN:VEVENT', 'SUMMARY:No uid',
            'DTSTART;TZID=Europe/Prague:20261210T130000', 'END:VEVENT'].join('\r\n')), null))

        expect(calendarFindings(parsed).map((finding) => finding.id))
            .toEqual(['cal-no-method', 'cal-no-part-method', 'cal-no-uid', 'cal-missing-timezone'])
    })
})
