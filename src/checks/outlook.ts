import * as csstree from 'css-tree'
import { parse, type DefaultTreeAdapterMap } from 'parse5'
import type { Severity } from './report.js'
import type { SupportLevel } from './caniemail.js'

type Node = DefaultTreeAdapterMap['node']
type Element = DefaultTreeAdapterMap['element']

export type Range = {
    offset: number
    length: number
}

export type OutlookFinding = {
    id: string
    title: string
    severity: Severity
    support: SupportLevel
    note: string
    fix: string
    refs: Range[]
}

export type OutlookScan = {
    findings: OutlookFinding[]
    hidden: Array<[number, number]>
    inlineStyles: Array<[number, number]>
}

export const REFINED_SLUGS = new Set(['css-padding', 'css-width', 'css-height', 'css-max-width', 'css-margin',
    'css-line-height'])

export type Declaration = {
    property: string
    value: string
    offset: number
    length: number
}

type Rule = Omit<OutlookFinding, 'refs'>

const RULES = {
    padding: {
        id: 'outlook-padding',
        title: 'Padding outside a table cell',
        severity: 'error',
        support: 'unsupported',
        note: 'Outlook for Windows applies padding only to table cells (<td>, <th>); here it is ignored.',
        fix: 'Move the padding to the surrounding <td>.',
    },
    linkPadding: {
        id: 'outlook-link-padding',
        title: 'Padding on a link (button)',
        severity: 'error',
        support: 'unsupported',
        note: 'Outlook for Windows ignores padding on <a>, so a button collapses to the size of its text and only '
            + 'the text is clickable.',
        fix: 'Put the padding and background on the <td> around the link, or draw the button with VML '
            + '(<v:roundrect>) inside <!--[if mso]>.',
    },
    width: {
        id: 'outlook-width',
        title: 'CSS width on a <div>, <p> or <span>',
        severity: 'error',
        support: 'unsupported',
        note: 'Outlook for Windows ignores CSS width on <body>, <div>, <p> and <span>; the element takes the full '
            + 'width.',
        fix: 'Set the width on a <table> or <td> (width attribute), e.g. an Outlook-only table in <!--[if mso]>.',
    },
    height: {
        id: 'outlook-height',
        title: 'CSS height on a <div>, <p> or <span>',
        severity: 'warning',
        support: 'unsupported',
        note: 'Outlook for Windows ignores CSS height on <body>, <div>, <p> and <span>.',
        fix: 'Set the height on a <td> (height attribute) or use spacer rows.',
    },
    maxWidth: {
        id: 'outlook-max-width',
        title: 'max-width without an Outlook table',
        severity: 'error',
        support: 'unsupported',
        note: 'Outlook for Windows supports max-width only on <table>; this element stretches to the full width of '
            + 'the reading pane.',
        fix: 'Wrap it in an Outlook-only table: <!--[if mso]><table width="600" align="center"><tr><td>'
            + '<![endif]--> … <!--[if mso]></td></tr></table><![endif]-->.',
    },
    maxWidthGhost: {
        id: 'outlook-max-width',
        title: 'max-width without an Outlook table',
        severity: 'warning',
        support: 'partial',
        note: 'Outlook for Windows supports max-width only on <table>. The email has Outlook-only tables; make sure '
            + 'one of them wraps this element.',
        fix: 'Wrap it in <!--[if mso]><table width="600" align="center"><tr><td><![endif]--> … '
            + '<!--[if mso]></td></tr></table><![endif]-->.',
    },
    marginAuto: {
        id: 'outlook-margin-auto',
        title: 'Centering with margin: auto',
        severity: 'error',
        support: 'unsupported',
        note: 'Outlook for Windows does not support the auto value of margin, so the element is not centered.',
        fix: 'Center with align="center" on the <table> or <td>.',
    },
    marginNegative: {
        id: 'outlook-margin-negative',
        title: 'Negative margin',
        severity: 'error',
        support: 'unsupported',
        note: 'Outlook for Windows does not support negative margins; the overlap is lost.',
        fix: 'Build the layout with tables instead of overlapping elements.',
    },
    marginElement: {
        id: 'outlook-margin-element',
        title: 'Margin on a <span> or <body>',
        severity: 'error',
        support: 'unsupported',
        note: 'Outlook for Windows ignores margin on <span> and <body>.',
        fix: 'Use padding on a <td> for spacing.',
    },
    lineHeight: {
        id: 'outlook-line-height',
        title: 'line-height without mso-line-height-rule',
        severity: 'warning',
        support: 'partial',
        note: 'Outlook for Windows treats line-height as a minimum and adds its own spacing, so lines end up taller '
            + 'than in other clients.',
        fix: 'Add mso-line-height-rule: exactly before line-height in the same style.',
    },
    imageWidth: {
        id: 'outlook-image-width',
        title: 'Image without a width attribute',
        severity: 'warning',
        support: 'partial',
        note: 'Outlook for Windows ignores CSS width on images and shows them at the file\'s natural size, so a '
            + 'high-resolution (2×) image is twice as wide as intended.',
        fix: 'Add the width attribute (width="600") and keep style="width:100%;max-width:600px" for mobile.',
    },
    webFont: {
        id: 'outlook-web-font',
        title: 'Web font without an Outlook fallback',
        severity: 'error',
        support: 'unsupported',
        note: 'Outlook for Windows does not load web fonts and, for a font declared with @font-face or loaded from '
            + 'a font service, ignores the rest of the font stack and shows Times New Roman.',
        fix: 'Add mso-font-alt: Arial to the same style, or set font-family: Arial, sans-serif in an Outlook-only '
            + '<style> inside <!--[if mso]>.',
    },
    dpi: {
        id: 'outlook-dpi',
        title: 'No PixelsPerInch setting',
        severity: 'info',
        support: 'partial',
        note: 'On Windows with 120 DPI (125 % scaling) Outlook scales widths set in attributes and VML differently '
            + 'from the rest of the layout, so columns and buttons shift.',
        fix: 'Add <!--[if gte mso 9]><xml><o:OfficeDocumentSettings><o:AllowPNG/><o:PixelsPerInch>96'
            + '</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]--> to <head> and '
            + 'xmlns:o="urn:schemas-microsoft-com:office:office" to <html>.',
    },
    dpiVml: {
        id: 'outlook-dpi',
        title: 'VML without the PixelsPerInch setting',
        severity: 'warning',
        support: 'partial',
        note: 'The email uses VML; on Windows with 120 DPI (125 % scaling) Outlook scales VML shapes differently '
            + 'from the rest of the layout, so buttons and backgrounds shift.',
        fix: 'Add <!--[if gte mso 9]><xml><o:OfficeDocumentSettings><o:AllowPNG/><o:PixelsPerInch>96'
            + '</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]--> to <head> and '
            + 'xmlns:o="urn:schemas-microsoft-com:office:office" to <html>.',
    },
} satisfies Record<string, Rule>

export const CELLS = new Set(['td', 'th'])
export const NO_SIZE = new Set(['body', 'div', 'p', 'span'])
export const NO_MARGIN = new Set(['body', 'span'])
const MSO_BLOCK = /<!--\[if\s+[^\]]*mso[^\]]*\]>([\s\S]*?)<!\[endif\]-->/gi
const NOT_MSO_START = /<!--\[if\s+!\s*mso[^\]]*\]>\s*<!-->/gi
const NOT_MSO_END = /<!--\s*<!\[endif\]\s*-->/i

export const hiddenFromOutlook = (html: string): Array<[number, number]> => {
    const ranges: Array<[number, number]> = []

    for (const match of html.matchAll(NOT_MSO_START)) {
        const start = match.index + match[0].length
        const end = NOT_MSO_END.exec(html.slice(start))

        ranges.push([start, end === null ? html.length : start + end.index])
    }

    return ranges
}

export const msoBlocks = (html: string): string[] => [...html.matchAll(MSO_BLOCK)]
    .filter((match) => ! match[0].toLowerCase().startsWith('<!--[if !'))
    .map((match) => match[1].toLowerCase())

export const isZero = (value: string): boolean => /^(0(px|em|rem|%)?\s*)+$/i.test(value.trim())

export const firstFamily = (value: string): string => (value.split(',')[0] ?? '').trim().replace(/^['"]|['"]$/g, '')
    .toLowerCase()

export const declarationsOf = (css: string, offset: number, context: 'declarationList' | 'stylesheet'): Array<{
    declarations: Declaration[]
}> => {
    const blocks: Array<{
        declarations: Declaration[]
    }> = []

    try {
        const ast = csstree.parse(css, {
            context,
            positions: true,
            offset,
        })
        const collect = (block: csstree.CssNode) => {
            const declarations: Declaration[] = []

            csstree.walk(block, {
                visit: 'Declaration',
                enter: (node: csstree.Declaration) => {
                    const loc = node.loc

                    if (loc === undefined) {
                        return
                    }

                    declarations.push({
                        property: node.property.toLowerCase(),
                        value: csstree.generate(node.value),
                        offset: loc.start.offset,
                        length: css.slice(loc.start.offset - offset, loc.end.offset - offset).trimEnd().length,
                    })
                },
            })
            blocks.push({
                declarations,
            })
        }

        if (context === 'declarationList') {
            collect(ast)
        } else {
            csstree.walk(ast, {
                visit: 'Rule',
                enter: (node: csstree.Rule) => collect(node.block),
            })
        }
    } catch {
        return blocks
    }

    return blocks
}

export const valueRange = (html: string, start: number, end: number): [number, number] => {
    const raw = html.slice(start, end)
    const equals = raw.indexOf('=')

    if (equals === -1) {
        return [end, end]
    }

    let valueStart = equals + 1

    while (/\s/.test(raw[valueStart] ?? '')) {
        valueStart++
    }

    const quote = raw[valueStart]

    return quote === '"' || quote === '\'' ? [start + valueStart + 1, end - 1] : [start + valueStart, end]
}

export const webFontNames = (html: string, styles: string[]): Set<string> => {
    const names = new Set<string>()

    for (const style of styles) {
        for (const match of style.matchAll(/@font-face\s*\{[^}]*?font-family\s*:\s*([^;}]+)/gi)) {
            names.add(firstFamily(match[1]))
        }
    }

    for (const match of html.matchAll(/fonts\.googleapis\.com\/css2?\?[^"')\s]*/gi)) {
        for (const family of match[0].matchAll(/family=([^&:]+)/gi)) {
            names.add(decodeURIComponent(family[1].replace(/\+/g, ' ')).toLowerCase())
        }
    }

    return names
}

const GHOST_OPEN = /^\[if\s+[^\]!]*mso[^\]]*\]>[\s\S]*<t[dh]\b[^>]*>\s*<!\[endif\]$/i

export const ghostCommentBefore = (element: Element): DefaultTreeAdapterMap['commentNode'] | null => {
    const siblings = element.parentNode?.childNodes ?? []
    let index = siblings.indexOf(element) - 1

    while (index >= 0) {
        const sibling = siblings[index]

        if (sibling.nodeName === '#text' && 'value' in sibling && sibling.value.trim() === '') {
            index--
            continue
        }

        return sibling.nodeName === '#comment' && 'data' in sibling && GHOST_OPEN.test(sibling.data) ? sibling : null
    }

    return null
}

export const ghostBefore = (element: Element): string | null => ghostCommentBefore(element)?.data.toLowerCase()
    ?? null

const ghostHas = (ghost: string | null, part: 'padding' | 'width' | 'center'): boolean => {
    if (ghost === null) {
        return false
    }

    if (part === 'padding') {
        return /<t[dh]\b[^>]*padding/.test(ghost)
    }

    return part === 'width' ? /<table\b[^>]*\swidth=/.test(ghost) : /<table\b[^>]*\salign=["']?center/.test(ghost)
}

export const scanOutlook = (html: string): OutlookScan => {
    const document = parse(html, {
        sourceCodeLocationInfo: true,
    })
    const hidden = hiddenFromOutlook(html)
    const inlineStyles: Array<[number, number]> = []
    const blocks = msoBlocks(html)
    const ghostTable = blocks.some((block) => block.includes('<table'))
    const fontOverride = blocks.some((block) => block.includes('font-family'))
    const findings = new Map<string, OutlookFinding>()
    const elements: Element[] = []
    const styles: Array<{
        css: string
        offset: number
    }> = []
    const report = (rule: Rule, offset: number, length: number) => {
        const key = `${rule.id}:${rule.severity}`
        const finding = findings.get(key) ?? {
            ...rule,
            refs: [],
        }

        finding.refs.push({
            offset,
            length,
        })
        findings.set(key, finding)
    }

    const visible = (offset: number) => ! hidden.some(([start, end]) => offset >= start && offset < end)

    const visit = (node: Node) => {
        if ('tagName' in node) {
            elements.push(node)
        }

        if ('childNodes' in node) {
            for (const child of node.childNodes) {
                visit(child)
            }
        }
    }

    visit(document)

    const inspectInline = (element: Element, tag: string, declarations: Declaration[]) => {
        const has = (property: string) => declarations.some((declaration) => declaration.property === property)
        const attribute = (name: string) => element.attrs.find((attr) => attr.name.toLowerCase() === name)?.value
        const widthAttribute = attribute('width') !== undefined
        const ghost = ghostBefore(element)

        for (const declaration of declarations) {
            const property = declaration.property
            const value = declaration.value
            const lower = value.toLowerCase().trim()
            const at = (rule: Rule) => report(rule, declaration.offset, declaration.length)

            if (property === 'padding' || property.startsWith('padding-')) {
                if (! CELLS.has(tag) && ! isZero(value) && ! ghostHas(ghost, 'padding')) {
                    at(tag === 'a' ? RULES.linkPadding : RULES.padding)
                }
            } else if (property === 'width') {
                if (NO_SIZE.has(tag) && ! ['auto', '100%'].includes(lower) && ! ghostHas(ghost, 'width')) {
                    at(RULES.width)
                }
            } else if (property === 'height') {
                if (NO_SIZE.has(tag) && lower !== 'auto') {
                    at(RULES.height)
                }
            } else if (property === 'max-width') {
                const fixedCell = CELLS.has(tag) && (widthAttribute || has('width'))

                if (tag !== 'table' && tag !== 'img' && ! fixedCell && ! ['none', '100%'].includes(lower)
                    && ! ghostHas(ghost, 'width')) {
                    at(ghostTable ? RULES.maxWidthGhost : RULES.maxWidth)
                }
            } else if (property === 'margin' || property.startsWith('margin-')) {
                if (NO_MARGIN.has(tag) && ! isZero(value)) {
                    at(RULES.marginElement)
                } else if (/\bauto\b/.test(lower) && ! ghostHas(ghost, 'center')
                    && attribute('align')?.toLowerCase() !== 'center') {
                    at(RULES.marginAuto)
                } else if (/(^|\s)-\d/.test(lower)) {
                    at(RULES.marginNegative)
                }
            } else if (property === 'line-height') {
                if (lower !== 'normal' && ! has('mso-line-height-rule')) {
                    at(RULES.lineHeight)
                }
            }
        }
    }

    for (const element of elements) {
        const location = element.sourceCodeLocation

        if (location?.startTag === undefined || location.startTag === null) {
            continue
        }

        const tag = element.tagName.toLowerCase()

        if (tag === 'style') {
            const start = location.startTag.endOffset
            const end = location.endTag?.startOffset ?? location.endOffset

            styles.push({
                css: html.slice(start, end),
                offset: start,
            })
        }

        const styleLocation = location.attrs?.style

        if (styleLocation !== undefined) {
            const [start, end] = valueRange(html, styleLocation.startOffset, styleLocation.endOffset)

            inlineStyles.push([start, end])

            if (visible(start)) {
                inspectInline(element, tag, declarationsOf(html.slice(start, end), start, 'declarationList')[0]
                    ?.declarations ?? [])
            }
        }

        if (tag === 'img' && visible(location.startOffset)
            && ! element.attrs.some((attr) => attr.name.toLowerCase() === 'width')) {
            report(RULES.imageWidth, location.startOffset, location.startTag.endOffset - location.startOffset)
        }
    }

    const fonts = webFontNames(html, styles.map((style) => style.css))

    if (fonts.size > 0 && ! fontOverride) {
        const blocksWithFonts = [
            ...inlineStyles.filter(([start]) => visible(start))
                .map(([start, end]) => declarationsOf(html.slice(start, end), start, 'declarationList')),
            ...styles.filter((style) => visible(style.offset))
                .map((style) => declarationsOf(style.css, style.offset, 'stylesheet')),
        ].flat()

        for (const block of blocksWithFonts) {
            const hasAlt = block.declarations.some((declaration) => declaration.property === 'mso-font-alt')

            for (const declaration of block.declarations) {
                if (declaration.property === 'font-family' && ! hasAlt && fonts.has(firstFamily(declaration.value))) {
                    report(RULES.webFont, declaration.offset, declaration.length)
                }
            }
        }
    }

    if (! /PixelsPerInch/i.test(html)) {
        const head = elements.find((element) => element.tagName === 'head')?.sourceCodeLocation?.startTag
        const vml = /<v:[a-z]/i.test(html)

        const rule = vml ? RULES.dpiVml : RULES.dpi

        if (head !== undefined && head !== null) {
            report(rule, head.startOffset, head.endOffset - head.startOffset)
        } else if (html.length > 0) {
            report(rule, 0, Math.max(1, html.indexOf('>') + 1))
        }
    }

    return {
        findings: [...findings.values()],
        hidden,
        inlineStyles,
    }
}
