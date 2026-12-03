import { parse, type DefaultTreeAdapterMap } from 'parse5'
import { plainText, type ParsedMessage } from './parse.js'

type Node = DefaultTreeAdapterMap['node']

export type ExtractedLink = {
    url: string
    text: string
    source: 'html' | 'text'
}

export type ExtractedCode = {
    code: string
    context: string
}

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"')\]]+/gi
const CODE_PATTERN = /\b(?=[A-Z0-9-]*\d)[A-Z0-9](?:[A-Z0-9-]{2,10})[A-Z0-9]\b/g

const textOf = (node: Node): string => {
    if (node.nodeName === '#text') {
        return (node as DefaultTreeAdapterMap['textNode']).value
    }

    if ('tagName' in node && node.tagName === 'img') {
        return node.attrs.find((attr) => attr.name === 'alt')?.value ?? ''
    }

    return 'childNodes' in node ? node.childNodes.map(textOf).join('') : ''
}

export const extractLinks = (message: ParsedMessage): ExtractedLink[] => {
    const links: ExtractedLink[] = []
    const seen = new Set<string>()
    const add = (link: ExtractedLink) => {
        const key = `${link.source}:${link.url}`

        if (! seen.has(key)) {
            seen.add(key)
            links.push(link)
        }
    }

    const visit = (node: Node) => {
        if ('tagName' in node && (node.tagName === 'a' || node.tagName === 'area')) {
            const href = node.attrs.find((attr) => attr.name === 'href')?.value.trim() ?? ''

            if (href !== '' && ! href.startsWith('#')) {
                add({
                    url: href,
                    text: textOf(node).replace(/\s+/g, ' ').trim(),
                    source: 'html',
                })
            }
        }

        if ('childNodes' in node) {
            node.childNodes.forEach(visit)
        }
    }

    if (message.html !== null) {
        visit(parse(message.html))
    }

    for (const match of (message.hasTextPart ? message.text ?? '' : '').matchAll(URL_PATTERN)) {
        add({
            url: match[0].replace(/[.,;:!?]+$/, ''),
            text: '',
            source: 'text',
        })
    }

    return links
}

export const extractCodes = (message: ParsedMessage): ExtractedCode[] => {
    const text = [message.subject, plainText(message)].join('\n').replace(URL_PATTERN, ' ')
    const codes: ExtractedCode[] = []
    const seen = new Set<string>()

    for (const match of text.matchAll(CODE_PATTERN)) {
        const code = match[0]

        if (seen.has(code) || /^\d{4}-\d{2}(-\d{2})?$/.test(code) || /^(19|20)\d{2}$/.test(code)) {
            continue
        }

        seen.add(code)
        codes.push({
            code,
            context: text.slice(Math.max(0, match.index - 40), match.index + code.length + 40)
                .replace(/\s+/g, ' ')
                .trim(),
        })
    }

    return codes
}
