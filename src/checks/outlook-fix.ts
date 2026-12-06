import { parse, type DefaultTreeAdapterMap } from 'parse5'
import {
    declarationsOf,
    firstFamily,
    ghostBefore,
    ghostCommentBefore,
    hiddenFromOutlook,
    isZero,
    msoBlocks,
    valueRange,
    webFontNames,
    type Declaration,
} from './outlook.js'

type Node = DefaultTreeAdapterMap['node']
type Element = DefaultTreeAdapterMap['element']

export type OutlookFixId = 'ghost-table' | 'button' | 'center-table' | 'line-height' | 'image-width' | 'web-font'
    | 'dpi'

export type OutlookChange = {
    offset: number
    length: number
    before: string
    after: string
}

export type OutlookFix = {
    id: OutlookFixId
    title: string
    description: string
    applied: boolean
    changes: OutlookChange[]
}

export type OutlookFixResult = {
    html: string
    fixes: OutlookFix[]
}

export const OUTLOOK_FIXES: Array<Omit<OutlookFix, 'applied' | 'changes'>> = [
    {
        id: 'ghost-table',
        title: 'Outlook-only tables for width, centering and padding',
        description: 'Wraps blocks with max-width, a fixed width, margin: auto or padding in a table that only '
            + 'Outlook sees, with the same width, alignment and padding. Other clients ignore it.',
    },
    {
        id: 'button',
        title: 'Padded links (buttons) in an Outlook-only cell',
        description: 'Moves the padding, background and border of a link that stands on its own into an Outlook-only '
            + 'table cell, so the button keeps its size. In Outlook only the text is clickable.',
    },
    {
        id: 'center-table',
        title: 'align="center" on tables centered with margin: auto',
        description: 'Adds the align attribute, which Outlook uses instead of margin: auto.',
    },
    {
        id: 'line-height',
        title: 'mso-line-height-rule: exactly',
        description: 'Adds the rule before line-height so Outlook uses the exact height instead of a minimum.',
    },
    {
        id: 'image-width',
        title: 'width attribute on images',
        description: 'Adds the width attribute from the CSS width or max-width in pixels; the CSS stays for other '
            + 'clients.',
    },
    {
        id: 'web-font',
        title: 'mso-font-alt for web fonts',
        description: 'Adds the next font of the stack as mso-font-alt, so Outlook does not fall back to Times New '
            + 'Roman.',
    },
    {
        id: 'dpi',
        title: 'PixelsPerInch setting',
        description: 'Adds the Office document settings with PixelsPerInch 96 to <head> and the Office namespaces to '
            + '<html>, so widths do not shift on 120 DPI screens.',
    },
]

type Edit = {
    offset: number
    text: string
    order: number
}

const BLOCKS = new Set(['div', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'article', 'header', 'footer',
    'main', 'blockquote', 'center'])
const GENERIC_FONTS: Record<string, string> = {
    'sans-serif': 'Arial',
    'serif': 'Georgia',
    'monospace': 'Courier New',
}
const GHOST_CLOSE = '<!--[if mso]></td></tr></table><![endif]-->'
const DPI_SETTINGS = '<!--[if gte mso 9]><xml><o:OfficeDocumentSettings><o:AllowPNG/><o:PixelsPerInch>96'
    + '</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->'

const pixels = (value: string): string | null => /^(\d+(?:\.\d+)?)px$/i.exec(value.trim())?.[1] ?? null

const shorten = (text: string): string => text.length > 180 ? `${text.slice(0, 130)} … ${text.slice(-40)}` : text

const escapeAttribute = (value: string): string => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

const elementsOf = (root: Node): Element[] => {
    const elements: Element[] = []
    const visit = (node: Node) => {
        if ('tagName' in node) {
            elements.push(node)
        }

        if ('childNodes' in node) {
            for (const child of node.childNodes) {
                visit(child)
            }
        }

        if (node.nodeName === 'template' && 'content' in node) {
            visit(node.content)
        }
    }

    visit(root)

    return elements
}

const attributeOf = (element: Element, name: string): string | undefined => element.attrs
    .find((attr) => attr.name.toLowerCase() === name)?.value

const standsAlone = (element: Element): boolean => (element.parentNode?.childNodes ?? [])
    .every((sibling) => sibling === element || sibling.nodeName === '#comment'
        || (sibling.nodeName === '#text' && 'value' in sibling && sibling.value.trim() === ''))

const alignOf = (element: Element): string => {
    const parent = element.parentNode

    if (parent === null || ! ('tagName' in parent)) {
        return ''
    }

    const align = attributeOf(parent, 'align')?.toLowerCase()
        ?? /text-align\s*:\s*(center|right)/i.exec(attributeOf(parent, 'style') ?? '')?.[1].toLowerCase()

    return align === 'center' || align === 'right' ? ` align="${align}"` : ''
}

const fallbackFont = (value: string, webFonts: Set<string>): string => {
    const families = value.split(',').slice(1).map((family) => family.trim().replace(/^['"]|['"]$/g, ''))
    const next = families.find((family) => family !== '' && ! webFonts.has(family.toLowerCase()))

    if (next === undefined) {
        return 'Arial'
    }

    return GENERIC_FONTS[next.toLowerCase()] ?? (['cursive', 'fantasy', 'system-ui'].includes(next.toLowerCase())
        ? 'Arial'
        : next)
}

const quoteFont = (font: string, attributeQuote: string): string => {
    if (! /\s/.test(font)) {
        return font
    }

    return attributeQuote === '\'' ? `"${font}"` : `'${font}'`
}

export const fixOutlook = (html: string, selected?: ReadonlySet<OutlookFixId>): OutlookFixResult => {
    const document = parse(html, {
        sourceCodeLocationInfo: true,
    })
    const elements = elementsOf(document)
    const hidden = hiddenFromOutlook(html)
    const visible = (offset: number) => ! hidden.some(([start, end]) => offset >= start && offset < end)
    const changes = new Map<OutlookFixId, OutlookChange[]>(OUTLOOK_FIXES.map((fix) => [fix.id, []]))
    const edits: Edit[] = []
    const add = (id: OutlookFixId, change: OutlookChange, ...insertions: Edit[]) => {
        changes.get(id)?.push(change)

        if (selected === undefined || selected.has(id)) {
            edits.push(...insertions)
        }
    }

    const sourceOf = (declaration: Declaration): string => html.slice(declaration.offset,
        declaration.offset + declaration.length)

    const attributeInsertion = (element: Element): number => {
        let at = (element.sourceCodeLocation?.startTag?.endOffset ?? 1) - 1

        if (html[at - 1] === '/') {
            at--

            while (/\s/.test(html[at - 1] ?? '')) {
                at--
            }
        }

        return at
    }

    const inline = (element: Element): {
        start: number
        quote: string
        declarations: Declaration[]
    } | null => {
        const location = element.sourceCodeLocation?.attrs?.style

        if (location === undefined) {
            return null
        }

        const [start, end] = valueRange(html, location.startOffset, location.endOffset)
        const quote = html[start - 1] ?? ''

        if (quote !== '"' && quote !== '\'') {
            return null
        }

        return {
            start,
            quote,
            declarations: declarationsOf(html.slice(start, end), start, 'declarationList')[0]?.declarations ?? [],
        }
    }

    const styleBlocks: Array<{
        css: string
        offset: number
    }> = []

    for (const element of elements) {
        const location = element.sourceCodeLocation
        const startTag = location?.startTag

        if (location === undefined || location === null || startTag === undefined || startTag === null) {
            continue
        }

        const tag = element.tagName.toLowerCase()

        if (tag === 'style') {
            const start = startTag.endOffset
            const end = location.endTag?.startOffset ?? location.endOffset

            styleBlocks.push({
                css: html.slice(start, end),
                offset: start,
            })
        }

        if (! visible(location.startOffset)) {
            continue
        }

        const style = inline(element)
        const declarations = style?.declarations ?? []
        const find = (property: string) => declarations.find((declaration) => declaration.property === property)
        const tagText = html.slice(startTag.startOffset, startTag.endOffset)
        const padding = declarations.filter((declaration) => (declaration.property === 'padding'
            || declaration.property.startsWith('padding-')) && ! isZero(declaration.value))
        const centered = declarations.some((declaration) => ['margin', 'margin-left', 'margin-right']
            .includes(declaration.property) && /\bauto\b/i.test(declaration.value))
        const endTag = location.endTag
        const wrapped = ghostBefore(element) !== null

        if (BLOCKS.has(tag) && endTag !== undefined && endTag !== null && ! wrapped) {
            const maxWidth = pixels(find('max-width')?.value ?? '')
            const width = pixels(find('width')?.value ?? '')
            const tableWidth = maxWidth ?? width

            if (padding.length > 0 || tableWidth !== null) {
                const cellStyle = padding.map(sourceOf).join('; ')
                const open = `<!--[if mso]><table role="presentation" width="${tableWidth ?? '100%'}"`
                    + `${centered && tableWidth !== null ? ' align="center"' : ''} cellpadding="0" cellspacing="0" `
                    + `border="0"><tr><td${cellStyle === '' ? '' : ` style="${escapeAttribute(cellStyle)}"`}>`
                    + '<![endif]-->'

                add('ghost-table', {
                    offset: startTag.startOffset,
                    length: startTag.endOffset - startTag.startOffset,
                    before: shorten(tagText),
                    after: `${open}\n${shorten(tagText)} …\n${GHOST_CLOSE}`,
                }, {
                    offset: location.startOffset,
                    text: open,
                    order: 2,
                }, {
                    offset: endTag.endOffset,
                    text: GHOST_CLOSE,
                    order: 0,
                })
            }
        }

        const ghost = ghostCommentBefore(element)
        const ghostLocation = ghost?.sourceCodeLocation

        if (BLOCKS.has(tag) && padding.length > 0 && ghost !== null && ghostLocation !== undefined
            && ghostLocation !== null) {
            const comment = html.slice(ghostLocation.startOffset, ghostLocation.endOffset)
            const cells = [...comment.matchAll(/<t[dh]\b[^>]*>/gi)]
            const cell = cells.at(-1)

            if (cell !== undefined && ! /\sstyle\s*=/i.test(cell[0])) {
                const at = ghostLocation.startOffset + cell.index + 3
                const insertion = ` style="${escapeAttribute(padding.map(sourceOf).join('; '))}"`

                add('ghost-table', {
                    offset: ghostLocation.startOffset,
                    length: ghostLocation.endOffset - ghostLocation.startOffset,
                    before: shorten(comment),
                    after: shorten(`${comment.slice(0, cell.index + 3)}${insertion}${comment.slice(cell.index + 3)}`),
                }, {
                    offset: at,
                    text: insertion,
                    order: 1,
                })
            }
        }

        if (tag === 'a' && padding.length > 0 && endTag !== undefined && endTag !== null && ! wrapped
            && standsAlone(element)) {
            const background = find('background-color')?.value
                ?? /#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/i.exec(find('background')?.value ?? '')?.[0]
            const cellStyle = [
                ...padding.map(sourceOf),
                ...background === undefined ? [] : [`background-color: ${background}`],
                ...declarations.filter((declaration) => /^border(-(top|right|bottom|left|color|style|width))?$/
                    .test(declaration.property)).map(sourceOf),
            ].join('; ')
            const open = `<!--[if mso]><table role="presentation"${alignOf(element)} cellpadding="0" cellspacing="0" `
                + `border="0"><tr><td style="${escapeAttribute(cellStyle)}"><![endif]-->`

            add('button', {
                offset: startTag.startOffset,
                length: startTag.endOffset - startTag.startOffset,
                before: shorten(tagText),
                after: `${open}\n${shorten(tagText)} …\n${GHOST_CLOSE}`,
            }, {
                offset: location.startOffset,
                text: open,
                order: 2,
            }, {
                offset: endTag.endOffset,
                text: GHOST_CLOSE,
                order: 0,
            })
        }

        if (tag === 'table' && centered && attributeOf(element, 'align') === undefined && ! wrapped) {
            const at = attributeInsertion(element)

            add('center-table', {
                offset: startTag.startOffset,
                length: startTag.endOffset - startTag.startOffset,
                before: shorten(tagText),
                after: shorten(`${html.slice(startTag.startOffset, at)} align="center"${html.slice(at,
                    startTag.endOffset)}`),
            }, {
                offset: at,
                text: ' align="center"',
                order: 1,
            })
        }

        const lineHeight = find('line-height')

        if (lineHeight !== undefined && lineHeight.value.trim().toLowerCase() !== 'normal'
            && find('mso-line-height-rule') === undefined) {
            const text = sourceOf(lineHeight)

            add('line-height', {
                offset: lineHeight.offset,
                length: lineHeight.length,
                before: text,
                after: `mso-line-height-rule: exactly; ${text}`,
            }, {
                offset: lineHeight.offset,
                text: 'mso-line-height-rule: exactly; ',
                order: 1,
            })
        }

        if (tag === 'img' && attributeOf(element, 'width') === undefined) {
            const cssWidth = find('width')?.value.trim().toLowerCase()
            const width = pixels(cssWidth ?? '')
                ?? (cssWidth === undefined || cssWidth === '100%' || cssWidth === 'auto'
                    ? pixels(find('max-width')?.value ?? '')
                    : null)

            if (width !== null) {
                const at = attributeInsertion(element)
                const value = String(Math.round(Number(width)))

                add('image-width', {
                    offset: startTag.startOffset,
                    length: startTag.endOffset - startTag.startOffset,
                    before: shorten(tagText),
                    after: shorten(`${html.slice(startTag.startOffset, at)} width="${value}"${html.slice(at,
                        startTag.endOffset)}`),
                }, {
                    offset: at,
                    text: ` width="${value}"`,
                    order: 1,
                })
            }
        }
    }

    const webFonts = webFontNames(html, styleBlocks.map((block) => block.css))
    const fontOverride = msoBlocks(html).some((block) => block.includes('font-family'))

    if (webFonts.size > 0 && ! fontOverride) {
        const blocks = [
            ...elements.flatMap((element) => {
                const location = element.sourceCodeLocation?.attrs?.style

                if (location === undefined || ! visible(location.startOffset)) {
                    return []
                }

                const [start, end] = valueRange(html, location.startOffset, location.endOffset)
                const quote = html[start - 1] ?? ''

                return quote === '"' || quote === '\''
                    ? declarationsOf(html.slice(start, end), start, 'declarationList').map((block) => ({
                        ...block,
                        quote,
                    }))
                    : []
            }),
            ...styleBlocks.filter((block) => visible(block.offset))
                .flatMap((block) => declarationsOf(block.css, block.offset, 'stylesheet'))
                .map((block) => ({
                    ...block,
                    quote: '"',
                })),
        ]

        for (const block of blocks) {
            if (block.declarations.some((declaration) => declaration.property === 'mso-font-alt')) {
                continue
            }

            for (const declaration of block.declarations) {
                if (declaration.property !== 'font-family' || ! webFonts.has(firstFamily(declaration.value))) {
                    continue
                }

                const text = sourceOf(declaration)
                const insertion = `; mso-font-alt: ${quoteFont(fallbackFont(declaration.value, webFonts),
                    block.quote)}`

                add('web-font', {
                    offset: declaration.offset,
                    length: declaration.length,
                    before: text,
                    after: `${text}${insertion}`,
                }, {
                    offset: declaration.offset + declaration.length,
                    text: insertion,
                    order: 1,
                })
            }
        }
    }

    const head = elements.find((element) => element.tagName === 'head')?.sourceCodeLocation?.startTag
    const root = elements.find((element) => element.tagName === 'html')

    if (! /PixelsPerInch/i.test(html) && head !== undefined && head !== null) {
        const namespaces = [
            ...root === undefined || attributeOf(root, 'xmlns:o') !== undefined
                ? []
                : [' xmlns:o="urn:schemas-microsoft-com:office:office"'],
            ...root === undefined || attributeOf(root, 'xmlns:v') !== undefined || ! /<v:[a-z]/i.test(html)
                ? []
                : [' xmlns:v="urn:schemas-microsoft-com:vml"'],
        ].join('')
        const rootTag = root?.sourceCodeLocation?.startTag
        const rootEdits: Edit[] = namespaces === '' || root === undefined || rootTag === undefined || rootTag === null
            ? []
            : [
                {
                    offset: attributeInsertion(root),
                    text: namespaces,
                    order: 1,
                },
            ]
        const headText = html.slice(head.startOffset, head.endOffset)

        add('dpi', {
            offset: head.startOffset,
            length: head.endOffset - head.startOffset,
            before: headText,
            after: `${headText}\n${DPI_SETTINGS}`,
        }, ...rootEdits, {
            offset: head.endOffset,
            text: DPI_SETTINGS,
            order: 1,
        })
    }

    const sorted = [...edits].sort((left, right) => left.offset - right.offset || left.order - right.order)
    let fixed = ''
    let cursor = 0

    for (const edit of sorted) {
        fixed += html.slice(cursor, edit.offset) + edit.text
        cursor = edit.offset
    }

    fixed += html.slice(cursor)

    return {
        html: fixed,
        fixes: OUTLOOK_FIXES.map((fix) => ({
            ...fix,
            applied: (changes.get(fix.id)?.length ?? 0) > 0 && (selected === undefined || selected.has(fix.id)),
            changes: changes.get(fix.id) ?? [],
        })),
    }
}
