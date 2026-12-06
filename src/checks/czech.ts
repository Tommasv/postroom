import { parse, type DefaultTreeAdapterMap } from 'parse5'
import type { Finding } from './accessibility.js'

type Node = DefaultTreeAdapterMap['node']

type Ref = Finding['refs'][number]

const SKIPPED = new Set(['head', 'style', 'script', 'title', 'pre', 'textarea', 'code'])
const CZECH_LETTERS = /[ěščřžůťďňĚŠČŘŽŮŤĎŇ]/g
const ONE_LETTER = /(?<![\p{L}\p{N}.&-])([ksvzouaiKSVZOUAI])([ \t\r\n]+)/gu
const NUMBER_UNIT = /\d([ \t\r\n]+)(?:Kč|CZK|EUR|€|%|ks|kg|km|cm|mm|ml|min)(?![\p{L}\p{N}])/gu
const STRAIGHT_QUOTES = /(?:"|&quot;|&#34;)[^"<\n]{1,80}?(?:"|&quot;|&#34;)/g

const textRanges = (html: string): Array<[number, number]> => {
    const document = parse(html, {
        sourceCodeLocationInfo: true,
    })
    const ranges: Array<[number, number]> = []
    const visit = (node: Node) => {
        if ('tagName' in node && SKIPPED.has(node.tagName)) {
            return
        }

        if (node.nodeName === '#text') {
            const location = node.sourceCodeLocation

            if (location !== undefined && location !== null) {
                ranges.push([location.startOffset, location.endOffset])
            }

            return
        }

        if ('childNodes' in node) {
            for (const child of node.childNodes) {
                visit(child)
            }
        }
    }

    visit(document)

    return ranges
}

export const isCzech = (html: string, lang: string | null): boolean => {
    if (lang !== null) {
        return /^(cs|sk)\b/i.test(lang)
    }

    return (html.match(CZECH_LETTERS)?.length ?? 0) >= 3
}

export const czechFindings = (html: string, lang: string | null): Finding[] => {
    if (! isCzech(html, lang)) {
        return []
    }

    const words: Ref[] = []
    const numbers: Ref[] = []
    const quotes: Ref[] = []

    for (const [start, end] of textRanges(html)) {
        const text = html.slice(start, end)

        for (const match of text.matchAll(ONE_LETTER)) {
            words.push({
                offset: start + match.index + match[1].length,
                length: match[2].length,
            })
        }

        for (const match of text.matchAll(NUMBER_UNIT)) {
            numbers.push({
                offset: start + match.index + 1,
                length: match[1].length,
            })
        }

        for (const match of text.matchAll(STRAIGHT_QUOTES)) {
            quotes.push({
                offset: start + match.index,
                length: match[0].length,
            })
        }
    }

    return [
        ...words.length === 0 ? [] : [
            {
                id: 'cs-one-letter-word',
                severity: 'warning' as const,
                title: 'One-letter word at the end of a line',
                detail: `${words.length} one-letter ${words.length === 1 ? 'word' : 'words'} (k, s, v, z, o, u, a, i) `
                    + 'can end a line, which Czech typography does not allow. Narrow phones make it frequent.',
                fix: 'Put a non-breaking space after them: "v&nbsp;Praze". In templates, use a filter that does it '
                    + 'for all texts.',
                refs: words,
            },
        ],
        ...numbers.length === 0 ? [] : [
            {
                id: 'cs-number-unit',
                severity: 'info' as const,
                title: 'Number and unit can be split',
                detail: 'A number and its unit or currency (100 Kč, 20 %) can end up on two lines.',
                fix: 'Put a non-breaking space between them: "100&nbsp;Kč".',
                refs: numbers,
            },
        ],
        ...quotes.length === 0 ? [] : [
            {
                id: 'cs-quotes',
                severity: 'info' as const,
                title: 'Straight quotes in Czech text',
                detail: 'Czech text uses „low and high quotes“, not "straight quotes".',
                fix: 'Use „…“ (&bdquo;…&ldquo;).',
                refs: quotes,
            },
        ],
    ]
}
