import * as csstree from 'css-tree'
import { parse, parseFragment, serialize, type DefaultTreeAdapterMap } from 'parse5'
import type { Caniemail } from '../checks/caniemail.js'
import type { ClientProfile } from '../checks/clients.js'
import { CELLS, firstFamily, msoBlocks, NO_MARGIN, NO_SIZE, webFontNames } from '../checks/outlook.js'
import { GMAIL_CLIP_BYTES, GMAIL_STYLE_LIMIT_BYTES } from '../checks/report.js'
import {
    createPropertyResolver,
    ELEMENT_SLUGS,
    MEDIA_FEATURES,
    scanDeclaration,
    scanSelector,
    type CssScanContext,
} from '../checks/scan.js'
import { COLOR_PROPERTIES, darkenColor, parseColor, type ColorRole } from './colors.js'

type ChildNode = DefaultTreeAdapterMap['childNode']
type TextNode = DefaultTreeAdapterMap['textNode']
type CssItem = csstree.ListItem<csstree.CssNode>
type CssList = csstree.List<csstree.CssNode>
type Element = DefaultTreeAdapterMap['element']
type ParentNode = DefaultTreeAdapterMap['parentNode']

export type ImageMode = 'none' | 'local' | 'all'

export type PreviewOptions = {
    client: ClientProfile | null
    dark: boolean
    images: ImageMode
    cidUrl: (cid: string) => string
    caniemail: Caniemail
}

const CLIP_NOTICE = '<div style="margin:16px 0;padding:8px 12px;border-top:1px solid #ddd;'
    + 'font:13px Arial,sans-serif;color:#5f6368">[Message clipped]&nbsp; '
    + '<span style="color:#1a73e8">View entire message</span></div>'

export const applyMsoConditionals = (html: string, mso: boolean): string => {
    if (! mso) {
        return html
    }

    return html
        .replace(/<!--\[if\s+!mso[^\]]*\]><!-->[\s\S]*?<!--<!\[endif\]-->/gi, '')
        .replace(/<!--\[if\s+([^\]]+)\]>([\s\S]*?)<!\[endif\]-->/gi, (_match, condition: string, content: string) => {
            const positive = /mso/i.test(condition) && ! /^\s*!/.test(condition) && ! /!\s*\(?\s*mso/i.test(condition)

            return positive ? content : ''
        })
}

export const clipForGmail = (html: string): string => {
    const bytes = Buffer.from(html)

    if (bytes.length <= GMAIL_CLIP_BYTES) {
        return html
    }

    const clipped = bytes.subarray(0, GMAIL_CLIP_BYTES).toString('utf8').replace(/�$/, '')

    return `${clipped.replace(/<[^>]*$/, '')}${CLIP_NOTICE}`
}

const attribute = (element: Element, name: string): string | null => element.attrs
    .find((attr) => attr.name.toLowerCase() === name)?.value ?? null

const setAttribute = (element: Element, name: string, value: string) => {
    const existing = element.attrs.find((attr) => attr.name.toLowerCase() === name)

    if (existing === undefined) {
        element.attrs.push({
            name,
            value,
        })
    } else {
        existing.value = value
    }
}

const removeAttribute = (element: Element, name: string) => {
    element.attrs = element.attrs.filter((attr) => attr.name.toLowerCase() !== name)
}

const transformColorValue = (value: csstree.CssNode, role: ColorRole, strategy: 'partial' | 'full') => {
    csstree.walk(value, {
        enter: (node: csstree.CssNode, item: CssItem, list: CssList) => {
            if (item === null || list === null) {
                return
            }

            let text: string | null = null

            if (node.type === 'Hash') {
                text = `#${node.value}`
            } else if (node.type === 'Identifier' && parseColor(node.name) !== null) {
                text = node.name
            } else if (node.type === 'Function' && ['rgb', 'rgba'].includes(node.name.toLowerCase())) {
                text = csstree.generate(node)
            }

            if (text !== null) {
                item.data = {
                    type: 'Raw',
                    value: darkenColor(text, role, strategy),
                }
            }
        },
    })
}

const VML_SHAPES = new Set(['v:roundrect', 'v:rect', 'v:oval'])

const vmlLength = (value: string | undefined): string | null => {
    const match = /^\s*([\d.]+)\s*(px|pt)?\s*$/i.exec(value ?? '')

    if (match === null) {
        return null
    }

    const number = Number(match[1]) * (match[2]?.toLowerCase() === 'pt' ? 4 / 3 : 1)

    return `${Math.round(number)}px`
}

const vmlStyle = (value: string): Record<string, string> => Object.fromEntries(value.split(';')
    .map((declaration) => declaration.split(':').map((part) => part.trim().toLowerCase()))
    .filter((parts) => parts.length === 2 && parts[0] !== '')
    .map(([name, entry]) => [name, entry]))

const vmlUrl = (src: string, cidUrl: (cid: string) => string): string => src.toLowerCase().startsWith('cid:')
    ? cidUrl(src.slice(4))
    : src

const VML_DECORATIONS = /^(v:fill|v:stroke|v:shadow|w:anchorlock|o:lock)$/i

const unwrapVmlDecorations = (nodes: ChildNode[], parent: Element): ChildNode[] => nodes.flatMap((node) => {
    if (! ('tagName' in node) || ! VML_DECORATIONS.test(node.tagName)) {
        return [node]
    }

    return unwrapVmlDecorations(node.childNodes, parent).map((child) => {
        child.parentNode = parent

        return child
    })
})

const convertVml = (element: Element, cidUrl: (cid: string) => string): Element | null => {
    const tag = element.tagName.toLowerCase()

    if (tag === 'v:textbox') {
        const inset = (attribute(element, 'inset') ?? '').split(',').map((part) => vmlLength(part) ?? '0px')

        element.tagName = 'div'
        element.nodeName = 'div'
        element.attrs = [{
            name: 'style',
            value: `padding:${[inset[1] ?? '0px', inset[2] ?? '0px', inset[3] ?? '0px', inset[0] ?? '0px'].join(' ')}`,
        }]

        return element
    }

    if (tag === 'v:image') {
        const style = vmlStyle(attribute(element, 'style') ?? '')

        element.tagName = 'img'
        element.nodeName = 'img'
        element.attrs = [{
            name: 'src',
            value: vmlUrl(attribute(element, 'src') ?? '', cidUrl),
        }, {
            name: 'style',
            value: `width:${vmlLength(style.width) ?? 'auto'};height:${vmlLength(style.height) ?? 'auto'}`,
        }]
        element.childNodes = []

        return element
    }

    if (! VML_SHAPES.has(tag)) {
        return null
    }

    const findFill = (nodes: ChildNode[]): Element | undefined => nodes
        .filter((child): child is Element => 'tagName' in child)
        .reduce<Element | undefined>((found, child) => found ?? (child.tagName.toLowerCase() === 'v:fill'
            ? child
            : VML_DECORATIONS.test(child.tagName) ? findFill(child.childNodes) : undefined), undefined)
    const fill = findFill(element.childNodes)
    const style = vmlStyle(attribute(element, 'style') ?? '')
    const width = vmlLength(style.width)
    const height = vmlLength(style.height)
    const filled = ! /^(f|false)$/i.test(attribute(element, 'filled') ?? attribute(element, 'fill') ?? 't')
    const stroked = ! /^(f|false)$/i.test(attribute(element, 'stroked') ?? attribute(element, 'stroke') ?? 't')
    const color = attribute(fill ?? element, 'color') ?? attribute(element, 'fillcolor') ?? '#ffffff'
    const src = fill === undefined ? null : attribute(fill, 'src')
    const declarations = [
        'display:inline-block',
        'box-sizing:border-box',
        'vertical-align:top',
        width === null ? '' : `width:${width}`,
        height === null ? '' : `min-height:${height}`,
        filled ? `background-color:${color}` : '',
        src === null ? '' : `background-image:url('${vmlUrl(src, cidUrl).replace(/'/g, '%27')}')`,
        src === null ? '' : attribute(fill as Element, 'type') === 'frame'
            ? 'background-size:100% 100%'
            : 'background-repeat:repeat',
        stroked
            ? `border:${vmlLength(attribute(element, 'strokeweight') ?? '1px') ?? '1px'} solid `
                + (attribute(element, 'strokecolor') ?? '#000000')
            : 'border:0',
    ]

    if (style['v-text-anchor'] === 'middle') {
        declarations.push('display:inline-flex', 'flex-direction:column', 'justify-content:center')
    }

    if (tag === 'v:oval') {
        declarations.push('border-radius:50%')
    } else if (tag === 'v:roundrect') {
        const arc = Number((attribute(element, 'arcsize') ?? '20%').replace('%', '')) / 100
        const shorter = Math.min(parseInt(width ?? '0', 10), parseInt(height ?? '0', 10))

        declarations.push(`border-radius:${Math.round(arc * shorter)}px`)
    }

    element.tagName = 'div'
    element.nodeName = 'div'
    element.attrs = [{
        name: 'style',
        value: declarations.filter((declaration) => declaration !== '').join(';'),
    }]
    element.childNodes = unwrapVmlDecorations(element.childNodes, element)

    return element
}

const rewriteColorSchemeQuery = (prelude: string, dark: boolean): string => prelude
    .replace(/\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi, dark ? '(min-width: 0px)' : '(max-width: 0px)')
    .replace(/\(\s*prefers-color-scheme\s*:\s*light\s*\)/gi, dark ? '(max-width: 0px)' : '(min-width: 0px)')

export const renderPreview = (html: string, options: PreviewOptions): string => {
    const client = options.client
    const resolveProperty = createPropertyResolver(options.caniemail.slugs)
    const unsupported = (slug: string): boolean => client !== null && client.hasData
        && options.caniemail.support(slug, client.family, client.platform)?.level === 'unsupported'
    const darkStrategy = options.dark && (client?.darkMode === 'partial' || client?.darkMode === 'full')
        ? client.darkMode
        : null
    const dark = options.dark && client?.darkMode !== 'none'
    const slugsOf = (collect: (context: CssScanContext) => void): string[] => {
        const slugs: string[] = []

        collect({
            resolveProperty,
            add: (slug) => {
                slugs.push(slug)
            },
        })

        return slugs
    }

    const filterDeclarations = (block: csstree.List<csstree.CssNode>) => {
        block.forEach((node, item, list) => {
            if (node.type !== 'Declaration') {
                return
            }

            if (slugsOf((context) => scanDeclaration(node, context)).some(unsupported)) {
                list.remove(item)

                return
            }

            const role = COLOR_PROPERTIES[node.property.toLowerCase()]

            if (darkStrategy !== null && role !== undefined) {
                transformColorValue(node.value, role, darkStrategy)
            }
        })
    }

    const transformStylesheet = (css: string): string => {
        const ast = csstree.parse(css, {
            positions: true,
        })

        csstree.walk(ast, {
            enter: (node: csstree.CssNode, item: CssItem, list: CssList) => {
                if (node.type === 'Atrule') {
                    const name = node.name.toLowerCase().replace(/^-(webkit|moz|ms|o)-/, '')
                    const slug = {
                        'font-face': 'css-at-font-face',
                        import: 'css-at-import',
                        keyframes: 'css-at-keyframes',
                        media: 'css-at-media',
                        supports: 'css-at-supports',
                    }[name]
                    const prelude = node.prelude === null ? '' : csstree.generate(node.prelude)
                    const featureSlugs = name === 'media'
                        ? MEDIA_FEATURES.filter(([pattern]) => pattern.test(prelude)).map(([, feature]) => feature)
                        : []

                    if (list !== null && item !== null
                        && ((slug !== undefined && unsupported(slug)) || featureSlugs.some(unsupported))) {
                        list.remove(item)

                        return csstree.walk.skip
                    }

                    if (name === 'media' && node.prelude !== null) {
                        node.prelude = {
                            type: 'Raw',
                            value: rewriteColorSchemeQuery(prelude, dark),
                        }
                    }

                    return
                }

                if (node.type === 'Rule') {
                    const selectorSlugs = node.prelude.type === 'SelectorList'
                        ? slugsOf((context) => node.prelude.type === 'SelectorList'
                            && node.prelude.children.forEach((selector) => scanSelector(selector, context)))
                        : []

                    if (list !== null && item !== null && selectorSlugs.some(unsupported)) {
                        list.remove(item)

                        return csstree.walk.skip
                    }

                    filterDeclarations(node.block.children)
                }
            },
        })

        return csstree.generate(ast)
    }

    const word = client?.mso === true
    const webFonts = word
        ? webFontNames(html, [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((match) => match[1]))
        : new Set<string>()
    const fontOverride = word && msoBlocks(html).some((block) => block.includes('font-family'))

    const applyWordEngine = (block: csstree.List<csstree.CssNode>, tag: string, aligned: boolean) => {
        const raw = (value: string): csstree.Raw => ({
            type: 'Raw',
            value,
        })
        let fontAlt: string | null = null

        block.forEach((node) => {
            if (node.type === 'Declaration' && node.property.toLowerCase() === 'mso-font-alt') {
                fontAlt = csstree.generate(node.value)
            }
        })

        block.forEach((node, item, list) => {
            if (node.type !== 'Declaration') {
                return
            }

            const property = node.property.toLowerCase()
            const value = csstree.generate(node.value).trim()
            const lower = value.toLowerCase()
            const margin = property === 'margin' || property.startsWith('margin-')

            if ((property === 'padding' || property.startsWith('padding-')) && ! CELLS.has(tag)) {
                list.remove(item)
            } else if ((property === 'width' || property === 'height') && (NO_SIZE.has(tag) || tag === 'img')) {
                list.remove(item)
            } else if (property === 'max-width' && tag !== 'table') {
                list.remove(item)
            } else if (margin && (NO_MARGIN.has(tag) || /(^|\s)-\d/.test(lower))) {
                list.remove(item)
            } else if (margin && /\bauto\b/.test(lower) && aligned) {
                list.remove(item)
            } else if (margin && /\bauto\b/.test(lower)) {
                node.value = raw(lower.replace(/\bauto\b/g, '0'))
            } else if (property === 'font-family' && ! fontOverride && webFonts.has(firstFamily(value))) {
                node.value = raw(fontAlt ?? '"Times New Roman", serif')
            }
        })
    }

    const transformInlineStyle = (css: string, tag: string, aligned: boolean): string => {
        const ast = csstree.parse(css, {
            context: 'declarationList',
            positions: true,
        })

        if (ast.type === 'DeclarationList') {
            filterDeclarations(ast.children)

            if (word) {
                applyWordEngine(ast.children, tag, aligned)
            }
        }

        return csstree.generate(ast)
    }

    let source = applyMsoConditionals(html, client?.mso ?? false)

    if (client?.gmail === true) {
        source = clipForGmail(source)
    }

    const document = parse(source)
    const placeholder = (element: Element): Element => {
        const size = (value: string | null, fallback: string) => {
            const text = (value ?? fallback).trim()

            return /^\d+$/.test(text) ? `${text}px` : /^\d+%$/.test(text) ? text : `${fallback}px`
        }

        const span = parseFragment('<span></span>').childNodes[0] as Element

        const width = size(attribute(element, 'width'), '100')
        const height = size(attribute(element, 'height'), '20')

        setAttribute(span, 'style', `display:inline-block;box-sizing:border-box;width:${width};min-height:${height};`
            + 'max-width:100%;border:1px dashed #9aa0a6;font:12px Arial,sans-serif;color:#5f6368;padding:4px;'
            + 'overflow:hidden')
        span.childNodes = [{
            nodeName: '#text',
            value: attribute(element, 'alt') ?? '',
            parentNode: span,
        } as TextNode]

        return span
    }

    const cssCidUrls = (css: string): string => css.replace(/url\(\s*(['"]?)cid:([^'")]+)\1\s*\)/gi,
        (_match, _quote, cid: string) => `url('${options.cidUrl(cid.trim()).replace(/'/g, '%27')}')`)

    const visit = (parent: ParentNode, inBody: boolean) => {
        const children: ChildNode[] = []

        for (const node of parent.childNodes) {
            if (! ('tagName' in node)) {
                children.push(node)
                continue
            }

            const element = node
            const tag = element.tagName.toLowerCase()
            const slug = ELEMENT_SLUGS[tag]

            if (slug !== undefined && ! ['html-body', 'html-div', 'html-table', 'html-p', 'html-span'].includes(slug)
                && unsupported(slug)) {
                continue
            }

            if (client?.mso === true && (tag.includes(':') || tag === 'xml')) {
                const converted = convertVml(element, options.cidUrl)

                if (converted !== null) {
                    converted.parentNode = parent
                    visit(converted, true)
                    children.push(converted)
                }

                continue
            }

            if (tag === 'style') {
                const text = element.childNodes
                    .map((child) => child.nodeName === '#text' ? (child as TextNode).value : '')
                    .join('')

                if (client?.gmail === true && (inBody || Buffer.byteLength(text) > GMAIL_STYLE_LIMIT_BYTES)) {
                    continue
                }

                try {
                    const textNode = element.childNodes.find((child) => child.nodeName === '#text') as
                        TextNode | undefined

                    if (textNode !== undefined) {
                        textNode.value = cssCidUrls(transformStylesheet(text))
                        element.childNodes = [textNode]
                    }
                } catch {
                    children.push(element)
                    continue
                }
            }

            const style = attribute(element, 'style')

            if (word && style !== null && /mso-hide\s*:\s*all/i.test(style)) {
                continue
            }

            if (style !== null) {
                try {
                    setAttribute(element, 'style', cssCidUrls(transformInlineStyle(style, tag,
                        attribute(element, 'align') !== null)))
                } catch {
                    removeAttribute(element, 'style')
                }
            }

            if (darkStrategy !== null) {
                for (const [name, role] of [['bgcolor', 'background'], ['color', 'text'], ['text', 'text']] as const) {
                    const value = attribute(element, name)

                    if (value !== null && (name !== 'text' || tag === 'body')) {
                        setAttribute(element, name, darkenColor(value, role, darkStrategy))
                    }
                }
            }

            if (tag === 'img') {
                const src = (attribute(element, 'src') ?? '').trim()

                if (options.images === 'none') {
                    const replacement = placeholder(element)

                    replacement.parentNode = parent
                    children.push(replacement)
                    continue
                }

                if (src.toLowerCase().startsWith('cid:')) {
                    setAttribute(element, 'src', options.cidUrl(src.slice(4)))
                }

                removeAttribute(element, 'loading')
            }

            const background = attribute(element, 'background')

            if (background !== null) {
                if (options.images === 'none') {
                    removeAttribute(element, 'background')
                } else if (background.trim().toLowerCase().startsWith('cid:')) {
                    setAttribute(element, 'background', options.cidUrl(background.trim().slice(4)))
                }
            }

            visit(element, inBody || tag === 'body')

            if (tag === 'template') {
                visit((element as DefaultTreeAdapterMap['template']).content, true)
            }

            children.push(element)
        }

        parent.childNodes = children
    }

    visit(document, false)

    const head = document.childNodes
        .find((node): node is Element => 'tagName' in node && node.tagName === 'html')
        ?.childNodes.find((node): node is Element => 'tagName' in node && node.tagName === 'head')

    if (head !== undefined) {
        const base = dark
            ? '<style>html,body{background:#1f1f1f;color:#e3e3e3}</style>'
            : '<style>html,body{background:#ffffff}</style>'
        const injected = parse(`<head><base target="_blank">${base}</head>`)
        const injectedHead = ((injected.childNodes[0] as Element).childNodes[0] as Element)

        for (const node of injectedHead.childNodes) {
            node.parentNode = head
        }

        head.childNodes = [...injectedHead.childNodes, ...head.childNodes]
    }

    return serialize(document)
}
