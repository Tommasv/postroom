import * as csstree from 'css-tree'
import { parse, type DefaultTreeAdapterMap } from 'parse5'

type Node = DefaultTreeAdapterMap['node']
type Element = DefaultTreeAdapterMap['element']

export type Occurrence = {
    slug: string
    offset: number
    length: number
}

export type UrlRef = {
    url: string
    offset: number
    length: number
    tag: string
}

export type ImageRef = UrlRef & {
    alt: string | null
    hasWidth: boolean
    displayWidth: number | null
}

export type StyleBlock = {
    offset: number
    length: number
}

export type HtmlScan = {
    features: Occurrence[]
    links: UrlRef[]
    images: ImageRef[]
    styles: StyleBlock[]
    lang: string | null
}

export const ELEMENT_SLUGS: Record<string, string> = {
    abbr: 'html-abbr',
    acronym: 'html-acronym',
    address: 'html-address',
    audio: 'html-audio',
    base: 'html-base',
    bdi: 'html-bdi',
    blockquote: 'html-blockquote',
    body: 'html-body',
    code: 'html-code',
    del: 'html-del',
    dfn: 'html-dfn',
    dialog: 'html-dialog',
    div: 'html-div',
    form: 'html-form',
    hr: 'html-hr',
    img: 'html-img',
    link: 'html-link',
    marquee: 'html-marquee',
    meter: 'html-meter',
    object: 'html-object',
    p: 'html-p',
    picture: 'html-picture',
    pre: 'html-pre',
    progress: 'html-progress',
    rp: 'html-rp',
    rt: 'html-rt',
    ruby: 'html-ruby',
    select: 'html-select',
    small: 'html-small',
    span: 'html-span',
    strike: 'html-strike',
    strong: 'html-strong',
    style: 'html-style',
    table: 'html-table',
    textarea: 'html-textarea',
    video: 'html-video',
    wbr: 'html-wbr',
    svg: 'html-svg',
    h1: 'html-h1-h6',
    h2: 'html-h1-h6',
    h3: 'html-h1-h6',
    h4: 'html-h1-h6',
    h5: 'html-h1-h6',
    h6: 'html-h1-h6',
    ul: 'html-lists',
    ol: 'html-lists',
    dl: 'html-lists',
    map: 'html-image-maps',
    area: 'html-image-maps',
    article: 'html-semantics',
    aside: 'html-semantics',
    details: 'html-semantics',
    figcaption: 'html-semantics',
    figure: 'html-semantics',
    footer: 'html-semantics',
    header: 'html-semantics',
    main: 'html-semantics',
    mark: 'html-semantics',
    nav: 'html-semantics',
    section: 'html-semantics',
    summary: 'html-semantics',
    time: 'html-semantics',
}

const ATTRIBUTE_SLUGS: Record<string, string> = {
    align: 'html-align',
    background: 'html-background',
    cellpadding: 'html-cellpadding',
    cellspacing: 'html-cellspacing',
    dir: 'html-dir',
    height: 'html-height',
    width: 'html-width',
    hidden: 'html-hidden',
    lang: 'html-lang',
    role: 'html-role',
    'aria-describedby': 'html-aria-describedby',
    'aria-hidden': 'html-aria-hidden',
    'aria-label': 'html-aria-label',
    'aria-labelledby': 'html-aria-labelledby',
    'aria-live': 'html-aria-live',
    srcset: 'html-srcset',
    sizes: 'html-srcset',
    target: 'html-target',
    valign: 'html-valign',
    loading: 'html-loading-attribute',
    required: 'html-required',
    popover: 'html-popover',
    command: 'html-command-attribute',
    commandfor: 'html-command-attribute',
    usemap: 'html-image-maps',
    inert: 'css-inert-attribute',
}

const IMAGE_FORMATS: Record<string, string> = {
    png: 'image-png',
    jpg: 'image-jpg',
    jpeg: 'image-jpg',
    gif: 'image-gif',
    webp: 'image-webp',
    avif: 'image-avif',
    bmp: 'image-bmp',
    svg: 'image-svg',
    'svg+xml': 'image-svg',
    tif: 'image-tiff',
    tiff: 'image-tiff',
    ico: 'image-ico',
    'x-icon': 'image-ico',
    heif: 'image-heif',
    heic: 'image-heif',
    mp4: 'image-mp4',
}

const PROPERTY_ALIASES: Record<string, string> = {
    'padding-top': 'css-padding',
    'padding-right': 'css-padding',
    'padding-bottom': 'css-padding',
    'padding-left': 'css-padding',
    'margin-top': 'css-margin',
    'margin-right': 'css-margin',
    'margin-bottom': 'css-margin',
    'margin-left': 'css-margin',
    'column-fill': 'css-column-layout-properties',
    'column-gap': 'css-gap',
    'row-gap': 'css-gap',
    gap: 'css-gap',
    'column-rule': 'css-column-layout-properties',
    'column-rule-color': 'css-column-layout-properties',
    'column-rule-style': 'css-column-layout-properties',
    'column-rule-width': 'css-column-layout-properties',
    'column-span': 'css-column-layout-properties',
    'column-width': 'css-column-layout-properties',
    columns: 'css-column-layout-properties',
    'grid-template': 'css-grid-template',
    'grid-template-areas': 'css-grid-template',
    'grid-template-columns': 'css-grid-template',
    'grid-template-rows': 'css-grid-template',
    inset: 'css-inset',
    'inset-block': 'css-inset',
    'inset-inline': 'css-inset',
    'inset-inline-start': 'css-inset',
    'inset-inline-end': 'css-inset',
    'inset-block-start': 'css-inset',
    'inset-block-end': 'css-inset',
    left: 'css-left-right-top-bottom',
    right: 'css-left-right-top-bottom',
    top: 'css-left-right-top-bottom',
    bottom: 'css-left-right-top-bottom',
    'block-size': 'css-block-inline-size',
    'overflow-x': 'css-overflow',
    'overflow-y': 'css-overflow',
    'overflow-block': 'css-overflow',
    'overflow-inline': 'css-overflow',
    'border-inline': 'css-border-inline-block',
    'border-block': 'css-border-inline-block',
    'border-start-start-radius': 'css-border-radius-logical',
    'border-start-end-radius': 'css-border-radius-logical',
    'border-end-start-radius': 'css-border-radius-logical',
    'border-end-end-radius': 'css-border-radius-logical',
    'margin-inline': 'css-margin-inline-block',
    'margin-block': 'css-margin-inline-block',
    'margin-inline-start': 'css-margin-inline-start-end',
    'margin-inline-end': 'css-margin-inline-start-end',
    'margin-block-start': 'css-margin-block-start-end',
    'margin-block-end': 'css-margin-block-start-end',
    'padding-inline': 'css-padding-inline-block',
    'padding-block': 'css-padding-inline-block',
    'padding-inline-start': 'css-padding-inline-start-end',
    'padding-inline-end': 'css-padding-inline-start-end',
    'padding-block-start': 'css-padding-block-start-end',
    'padding-block-end': 'css-padding-block-start-end',
    'scroll-snap-type': 'css-scroll-snap',
    'scroll-snap-align': 'css-scroll-snap',
    'scroll-snap-stop': 'css-scroll-snap',
    'animation-name': 'css-animation',
    'animation-duration': 'css-animation',
    'transition-property': 'css-transition',
    'transition-duration': 'css-transition',
    'list-style': 'css-list-style',
}

const VALUE_BASED = new Set(['display', 'flex-direction', 'flex-wrap'])

const FUNCTION_SLUGS: Record<string, string> = {
    calc: 'css-unit-calc',
    clamp: 'css-function-clamp',
    min: 'css-function-min',
    max: 'css-function-max',
    'light-dark': 'css-function-light-dark',
    'linear-gradient': 'css-linear-gradient',
    'repeating-linear-gradient': 'css-linear-gradient',
    'radial-gradient': 'css-radial-gradient',
    'repeating-radial-gradient': 'css-radial-gradient',
    'conic-gradient': 'css-conic-gradient',
    'repeating-conic-gradient': 'css-conic-gradient',
    rgb: 'css-rgb',
    rgba: 'css-rgba',
    lch: 'css-modern-color',
    oklch: 'css-modern-color',
    lab: 'css-modern-color',
    oklab: 'css-modern-color',
    var: 'css-variables',
    'fit-content': 'css-intrinsic-size',
}

const SYSTEM_FONTS = new Set(['system-ui', 'ui-serif', 'ui-sans-serif', 'ui-rounded', 'ui-monospace'])
const INTRINSIC = new Set(['fit-content', 'min-content', 'max-content'])
const UNITS = new Set(['ch', 'cm', 'em', 'ex', 'in', 'mm', 'pc', 'pt', 'px', 'rem', 'vh', 'vmax', 'vmin', 'vw'])
const COMBINATORS: Record<string, string> = {
    '+': 'css-selector-adjacent-sibling',
    '~': 'css-selector-general-sibling',
    '>': 'css-selector-child',
    ' ': 'css-selector-descendant',
}
export const MEDIA_FEATURES: Array<[RegExp, string]> = [
    [/prefers-color-scheme/i, 'css-at-media-prefers-color-scheme'],
    [/prefers-reduced-motion/i, 'css-at-media-prefers-reduced-motion'],
    [/orientation/i, 'css-at-media-orientation'],
    [/(?:^|[^-])(?:any-)?hover/i, 'css-at-media-hover'],
    [/device-pixel-ratio/i, 'css-at-media-device-pixel-ratio'],
]

export const createPropertyResolver = (knownSlugs: Set<string>) => (property: string): string | null => {
    const name = property.toLowerCase()

    if (PROPERTY_ALIASES[name] !== undefined) {
        return PROPERTY_ALIASES[name]
    }

    if (VALUE_BASED.has(name)) {
        return null
    }

    if (name.startsWith('border-') && ! name.includes('radius') && ! name.includes('collapse')
        && ! name.includes('spacing') && ! name.includes('image') && ! name.includes('inline')
        && ! name.includes('block')) {
        return 'css-border'
    }

    if (/^border-(inline|block)-(start|end)-/.test(name)) {
        return 'css-border-inline-block-longhand'
    }

    if (/^border-(inline|block)-/.test(name)) {
        return 'css-border-inline-block-individual'
    }

    if (knownSlugs.has(`css-${name}`)) {
        return `css-${name}`
    }

    const unprefixed = name.replace(/^-(webkit|moz|ms|o)-/, '')

    if (unprefixed !== name) {
        return createPropertyResolver(knownSlugs)(unprefixed)
    }

    return null
}

type Loc = {
    start: {
        offset: number
    }
    end: {
        offset: number
    }
}

const locOf = (node: csstree.CssNode): Loc | null => (node.loc ?? null) as Loc | null

export type CssScanContext = {
    resolveProperty: (property: string) => string | null
    add: (slug: string, offset: number, length: number) => void
}

const scanValue = (property: string, value: csstree.CssNode, context: CssScanContext) => {
    const name = property.toLowerCase()

    csstree.walk(value, (node) => {
        const loc = locOf(node)

        if (loc === null) {
            return
        }

        const at = (slug: string) => context.add(slug, loc.start.offset, loc.end.offset - loc.start.offset)

        if (node.type === 'Dimension' && UNITS.has(node.unit.toLowerCase())) {
            at(`css-unit-${node.unit.toLowerCase()}`)
        } else if (node.type === 'Percentage') {
            at('css-unit-percent')
        } else if (node.type === 'Function' && FUNCTION_SLUGS[node.name.toLowerCase()] !== undefined) {
            at(FUNCTION_SLUGS[node.name.toLowerCase()])
        } else if (node.type === 'Identifier') {
            const identifier = node.name.toLowerCase()

            if (identifier === 'initial') {
                at('css-unit-initial')
            } else if (INTRINSIC.has(identifier)) {
                at('css-intrinsic-size')
            } else if (SYSTEM_FONTS.has(identifier) && name.startsWith('font')) {
                at('css-sytem-ui')
            } else if (name === 'display') {
                const slug = ['flex', 'inline-flex'].includes(identifier)
                    ? 'css-display-flex'
                    : ['grid', 'inline-grid'].includes(identifier)
                        ? 'css-display-grid'
                        : identifier === 'none' ? 'css-display-none' : 'css-display'

                at(slug)
            } else if (name === 'flex-direction' && identifier.startsWith('column')) {
                at('css-flex-direction')
            } else if (name === 'flex-wrap' && identifier.startsWith('wrap')) {
                at('css-flex-wrap')
            }
        }
    })
}

export const scanSelector = (selector: csstree.CssNode, context: CssScanContext) => {
    if (selector.type !== 'Selector') {
        return
    }

    let previousSimple = false

    selector.children.forEach((node) => {
        const loc = locOf(node)

        if (loc === null) {
            return
        }

        const at = (slug: string) => context.add(slug, loc.start.offset, loc.end.offset - loc.start.offset)

        if (node.type === 'Combinator') {
            at(COMBINATORS[node.name] ?? 'css-selector-descendant')
            previousSimple = false

            return
        }

        if (previousSimple) {
            at('css-selector-chaining')
        }

        previousSimple = true

        switch (node.type) {
            case 'TypeSelector':
                at(node.name === '*' ? 'css-selector-universal' : 'css-selector-type')
                break
            case 'ClassSelector':
                at('css-selector-class')
                break
            case 'IdSelector':
                at('css-selector-id')
                break
            case 'AttributeSelector':
                at('css-selector-attribute')
                break
            case 'PseudoClassSelector':
                at(`css-pseudo-class-${node.name.toLowerCase()}`)

                if (node.children !== null) {
                    node.children.forEach((child) => {
                        if (child.type === 'SelectorList') {
                            child.children.forEach((inner) => scanSelector(inner, context))
                        }
                    })
                }

                break
            case 'PseudoElementSelector':
                at(`css-pseudo-element-${node.name.toLowerCase()}`)
                break
        }
    })
}

export const scanDeclaration = (node: csstree.Declaration, context: CssScanContext) => {
    const loc = locOf(node)

    if (loc === null) {
        return
    }

    const length = loc.end.offset - loc.start.offset

    if (node.property.startsWith('--')) {
        context.add('css-variables', loc.start.offset, length)
    } else {
        const slug = context.resolveProperty(node.property)

        if (slug !== null) {
            context.add(slug, loc.start.offset, length)
        }
    }

    if (node.important !== false) {
        context.add('css-important', loc.start.offset, length)
    }

    scanValue(node.property, node.value, context)
}

const scanStylesheet = (css: string, offset: number, context: CssScanContext) => {
    const ast = csstree.parse(css, {
        positions: true,
        offset,
        onComment: (_value, loc) => {
            context.add('css-comments', loc.start.offset, loc.end.offset - loc.start.offset)
        },
    })
    const atrules: string[] = []
    let ruleDepth = 0

    csstree.walk(ast, {
        enter: (node: csstree.CssNode) => {
            const loc = locOf(node)

            if (node.type === 'Atrule') {
                const name = node.name.toLowerCase().replace(/^-(webkit|moz|ms|o)-/, '')
                const start = loc?.start.offset ?? offset
                const length = node.prelude === null ? node.name.length + 1 : (locOf(node.prelude)?.end.offset ?? start)
                    - start
                const slug = {
                    'font-face': 'css-at-font-face',
                    import: 'css-at-import',
                    keyframes: 'css-at-keyframes',
                    media: 'css-at-media',
                    supports: 'css-at-supports',
                }[name]

                atrules.push(name)

                if (slug !== undefined) {
                    context.add(slug, start, length)
                }

                if (name === 'media' && node.prelude !== null) {
                    const prelude = csstree.generate(node.prelude)

                    for (const [pattern, featureSlug] of MEDIA_FEATURES) {
                        if (pattern.test(prelude)) {
                            context.add(featureSlug, start, length)
                        }
                    }
                }

                return
            }

            if (node.type === 'Rule') {
                if (ruleDepth > 0 && loc !== null) {
                    context.add('css-nesting', loc.start.offset, 1)
                }

                ruleDepth++

                if (atrules.at(-1) !== 'keyframes' && node.prelude.type === 'SelectorList') {
                    const selectors = node.prelude.children.toArray()

                    if (selectors.length > 1) {
                        const preludeLoc = locOf(node.prelude)

                        if (preludeLoc !== null) {
                            context.add('css-selector-grouping', preludeLoc.start.offset,
                                preludeLoc.end.offset - preludeLoc.start.offset)
                        }
                    }

                    for (const selector of selectors) {
                        scanSelector(selector, context)
                    }
                }

                return
            }

            if (node.type === 'Declaration') {
                scanDeclaration(node, context)

                return csstree.walk.skip
            }
        },
        leave: (node: csstree.CssNode) => {
            if (node.type === 'Atrule') {
                atrules.pop()
            } else if (node.type === 'Rule') {
                ruleDepth--
            }
        },
    })
}

const scanDeclarations = (css: string, offset: number, context: CssScanContext) => {
    const ast = csstree.parse(css, {
        context: 'declarationList',
        positions: true,
        offset,
    })

    csstree.walk(ast, {
        visit: 'Declaration',
        enter: (node: csstree.Declaration) => scanDeclaration(node, context),
    })
}

const attributeValueRange = (html: string, start: number, end: number): [number, number] => {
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

    if (quote === '"' || quote === '\'') {
        return [start + valueStart + 1, end - 1]
    }

    return [start + valueStart, end]
}

const imageFormat = (url: string, cidTypes: Map<string, string>): string | null => {
    if (url.toLowerCase().startsWith('cid:')) {
        const type = cidTypes.get(url.slice(4).replace(/^<|>$/g, '').toLowerCase())

        return type === undefined ? null : IMAGE_FORMATS[type.split('/')[1]?.toLowerCase() ?? ''] ?? null
    }

    const path = url.split(/[?#]/)[0]
    const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase()

    return extension === undefined ? null : IMAGE_FORMATS[extension] ?? null
}

export const scanHtml = (
    html: string,
    resolveProperty: (property: string) => string | null,
    cidTypes: Map<string, string> = new Map(),
): HtmlScan => {
    const document = parse(html, {
        sourceCodeLocationInfo: true,
    })
    const result: HtmlScan = {
        features: [],
        links: [],
        images: [],
        styles: [],
        lang: null,
    }
    const add = (slug: string, offset: number, length: number) => {
        result.features.push({
            slug,
            offset,
            length,
        })
    }

    const css: CssScanContext = {
        resolveProperty,
        add,
    }
    const safely = (scan: () => void) => {
        try {
            scan()
        } catch {
            return
        }
    }

    const visitElement = (element: Element) => {
        const location = element.sourceCodeLocation

        if (location === null || location === undefined) {
            return
        }

        const tag = element.tagName.toLowerCase()
        const tagStart = location.startOffset
        const tagLength = (location.startTag?.endOffset ?? location.endOffset) - tagStart
        const attribute = (name: string) => element.attrs
            .find((attr) => attr.name.toLowerCase() === name)?.value ?? null

        if (ELEMENT_SLUGS[tag] !== undefined) {
            add(ELEMENT_SLUGS[tag], tagStart, tagLength)
        }

        if (tag === 'html') {
            result.lang = attribute('lang')
        }

        if (tag === 'input') {
            const type = (attribute('type') ?? 'text').toLowerCase()

            if (['checkbox', 'hidden', 'radio', 'reset', 'submit', 'text'].includes(type)) {
                add(`html-input-${type}`, tagStart, tagLength)
            }
        }

        if (tag === 'button') {
            add((attribute('type') ?? 'submit').toLowerCase() === 'reset' ? 'html-button-reset' : 'html-button-submit',
                tagStart, tagLength)
        }

        if (tag === 'meta' && ['color-scheme', 'supported-color-schemes']
            .includes((attribute('name') ?? '').toLowerCase())) {
            add('html-meta-color-scheme', tagStart, tagLength)
        }

        for (const attr of element.attrs) {
            const name = attr.name.toLowerCase()
            const attrLocation = location.attrs?.[attr.name]

            if (attrLocation === undefined) {
                continue
            }

            const attrLength = attrLocation.endOffset - attrLocation.startOffset

            if (ATTRIBUTE_SLUGS[name] !== undefined && tag !== 'svg') {
                add(ATTRIBUTE_SLUGS[name], attrLocation.startOffset, attrLength)
            }

            if (name === 'style') {
                const [start, end] = attributeValueRange(html, attrLocation.startOffset, attrLocation.endOffset)

                safely(() => scanDeclarations(html.slice(start, end), start, css))
            }

            if (name === 'href' && (tag === 'a' || tag === 'area')) {
                const value = attr.value.trim()

                if (value.startsWith('#') && value.length > 1) {
                    add('html-anchor-links', attrLocation.startOffset, attrLength)
                } else if (value.toLowerCase().startsWith('mailto:')) {
                    add('html-mailto-links', attrLocation.startOffset, attrLength)
                }

                result.links.push({
                    url: attr.value,
                    offset: attrLocation.startOffset,
                    length: attrLength,
                    tag,
                })
            }

            if (name === 'background' && ['table', 'td', 'th', 'body', 'tr'].includes(tag)) {
                result.images.push({
                    url: attr.value,
                    offset: attrLocation.startOffset,
                    length: attrLength,
                    tag,
                    alt: '',
                    hasWidth: true,
                    displayWidth: null,
                })
            }
        }

        if (tag === 'img') {
            const src = attribute('src') ?? ''
            const srcLocation = location.attrs?.src
            const offset = srcLocation?.startOffset ?? tagStart
            const length = srcLocation === undefined ? tagLength : srcLocation.endOffset - srcLocation.startOffset
            const style = attribute('style') ?? ''

            if (src.trim().toLowerCase().startsWith('data:')) {
                add('image-base64', offset, length)
            } else {
                const format = imageFormat(src.trim(), cidTypes)

                if (format !== null) {
                    add(format, offset, length)
                }
            }

            result.images.push({
                url: src,
                offset,
                length,
                tag,
                alt: attribute('alt'),
                hasWidth: attribute('width') !== null || /(^|;|\s)width\s*:/i.test(style),
                displayWidth: /^\s*\d+\s*$/.test(attribute('width') ?? '')
                    ? Number(attribute('width'))
                    : Number(/(?:^|;)\s*width\s*:\s*(\d+)px/i.exec(style)?.[1] ?? Number.NaN) || null,
            })
        }

        if (tag === 'style') {
            const start = location.startTag?.endOffset ?? location.startOffset
            const end = location.endTag?.startOffset ?? location.endOffset

            result.styles.push({
                offset: tagStart,
                length: end - start,
            })
            safely(() => scanStylesheet(html.slice(start, end), start, css))
        }
    }

    const visit = (node: Node) => {
        if (node.nodeName === '#comment') {
            const location = (node as DefaultTreeAdapterMap['commentNode']).sourceCodeLocation

            if (location !== null && location !== undefined) {
                add('html-comments', location.startOffset, location.endOffset - location.startOffset)
            }

            return
        }

        if (node.nodeName === '#documentType') {
            const doctype = node as DefaultTreeAdapterMap['documentType']
            const location = doctype.sourceCodeLocation

            if (location !== null && location !== undefined && doctype.name === 'html' && doctype.publicId === '') {
                add('html-doctype', location.startOffset, location.endOffset - location.startOffset)
            }

            return
        }

        if ('tagName' in node) {
            visitElement(node)

            if (node.tagName.toLowerCase() === 'template') {
                visit((node as DefaultTreeAdapterMap['template']).content)
            }
        }

        if ('childNodes' in node) {
            for (const child of node.childNodes) {
                visit(child)
            }
        }
    }

    visit(document)
    result.features.sort((left, right) => left.offset - right.offset)

    return result
}
