import { parse, type DefaultTreeAdapterMap } from 'parse5'
import { parseColor, type Rgb } from '../preview/colors.js'

type Node = DefaultTreeAdapterMap['node']
type Element = DefaultTreeAdapterMap['element']

export type Finding = {
    id: string
    severity: 'error' | 'warning' | 'info'
    title: string
    detail: string
    fix: string | null
    refs: Array<{
        offset: number
        length: number
    }>
}

const GENERIC_LINK_TEXT = new Set(['click here', 'here', 'read more', 'more', 'learn more', 'link', 'this link',
    'zde', 'klikněte zde', 'klikni zde', 'klikněte', 'více', 'tady', 'sem', 'odkaz', 'více informací', 'zjistit více'])

const luminance = (color: Rgb): number => {
    const channel = (value: number) => {
        const normalized = value / 255

        return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
    }

    return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b)
}

export const contrastRatio = (foreground: Rgb, background: Rgb): number => {
    const [light, dark] = [luminance(foreground), luminance(background)].sort((left, right) => right - left)

    return (light + 0.05) / (dark + 0.05)
}

const styleValue = (element: Element, property: string): string | null => {
    const style = element.attrs.find((attr) => attr.name === 'style')?.value ?? ''
    const match = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;!]+)`, 'i').exec(style)

    return match === null ? null : match[1].trim()
}

const attribute = (element: Element, name: string): string | null => element.attrs
    .find((attr) => attr.name.toLowerCase() === name)?.value ?? null

const backgroundOf = (element: Element): Rgb | null => {
    const fromStyle = styleValue(element, 'background-color')
        ?? styleValue(element, 'background')?.split(/\s+/).find((token) => parseColor(token) !== null)
        ?? null
    const value = fromStyle ?? attribute(element, 'bgcolor')

    return value === null ? null : parseColor(value)
}

const foregroundOf = (element: Element): Rgb | null => {
    const value = styleValue(element, 'color') ?? (element.tagName === 'font' ? attribute(element, 'color') : null)

    return value === null ? null : parseColor(value)
}

const textOf = (node: Node): string => {
    if (node.nodeName === '#text') {
        return (node as DefaultTreeAdapterMap['textNode']).value
    }

    if ('tagName' in node && node.tagName === 'img') {
        return attribute(node, 'alt') ?? ''
    }

    return 'childNodes' in node ? node.childNodes.map(textOf).join('') : ''
}

const hasOwnText = (element: Element): boolean => element.childNodes
    .some((child) => child.nodeName === '#text' && (child as DefaultTreeAdapterMap['textNode']).value.trim() !== '')

export const accessibilityFindings = (html: string): Finding[] => {
    const document = parse(html, {
        sourceCodeLocationInfo: true,
    })
    const findings = new Map<string, Finding>()
    const add = (finding: Omit<Finding, 'refs'>, element: Element) => {
        const location = element.sourceCodeLocation
        const ref = {
            offset: location?.startOffset ?? 0,
            length: (location?.startTag?.endOffset ?? location?.endOffset ?? 0) - (location?.startOffset ?? 0),
        }
        const existing = findings.get(finding.id)

        if (existing === undefined) {
            findings.set(finding.id, {
                ...finding,
                refs: location === undefined || location === null ? [] : [ref],
            })
        } else if (location !== undefined && location !== null) {
            existing.refs.push(ref)
        }
    }

    let lastHeading = 0
    let worstRatio = 21
    const visit = (node: Node, background: Rgb, foreground: Rgb | null) => {
        if (! ('tagName' in node)) {
            if ('childNodes' in node) {
                node.childNodes.forEach((child) => visit(child, background, foreground))
            }

            return
        }

        const tag = node.tagName.toLowerCase()
        const ownBackground = backgroundOf(node) ?? background
        const ownForeground = foregroundOf(node) ?? foreground

        const setsColour = foregroundOf(node) !== null || backgroundOf(node) !== null

        if (setsColour && ownForeground !== null && ownForeground.a >= 1 && hasOwnText(node)
            && node.sourceCodeLocation !== undefined && node.sourceCodeLocation !== null) {
            const ratio = contrastRatio(ownForeground, ownBackground)

            if (ratio < 4.5) {
                worstRatio = Math.min(worstRatio, ratio)
                add({
                    id: 'a11y-contrast',
                    severity: 'warning',
                    title: 'Low text contrast',
                    detail: 'Text colour and background are too close (WCAG AA needs 4.5:1 for body text).',
                    fix: 'Darken the text or lighten the background; check it in dark mode too.',
                }, node)
            }
        }

        if ((tag === 'a' || tag === 'area') && GENERIC_LINK_TEXT.has(textOf(node).replace(/\s+/g, ' ').trim()
            .toLowerCase())) {
            add({
                id: 'a11y-link-text',
                severity: 'info',
                title: 'Link text does not say where it goes',
                detail: 'Screen reader users often jump between links; "click here" or "more" gives no context.',
                fix: 'Describe the destination, e.g. "Reset your password".',
            }, node)
        }

        const heading = /^h([1-6])$/.exec(tag)

        if (heading !== null) {
            const level = Number(heading[1])

            if (lastHeading > 0 && level > lastHeading + 1) {
                add({
                    id: 'a11y-headings',
                    severity: 'info',
                    title: 'Skipped heading level',
                    detail: 'Headings jump a level (e.g. h1 to h3), which confuses screen reader navigation.',
                    fix: 'Use consecutive heading levels.',
                }, node)
            }

            lastHeading = level
        }

        if (tag === 'table' && attribute(node, 'role') !== 'presentation'
            && ! node.childNodes.some(function hasHeader(child: Node): boolean {
                return 'tagName' in child && (child.tagName === 'th'
                    || (['thead', 'tbody', 'tr'].includes(child.tagName) && child.childNodes.some(hasHeader)))
            })) {
            add({
                id: 'a11y-layout-table',
                severity: 'info',
                title: 'Layout table without role="presentation"',
                detail: 'Screen readers announce rows and columns of layout tables.',
                fix: 'Add role="presentation" to tables used only for layout.',
            }, node)
        }

        node.childNodes.forEach((child) => visit(child, ownBackground, ownForeground))

        if (tag === 'template') {
            visit((node as DefaultTreeAdapterMap['template']).content, ownBackground, ownForeground)
        }
    }

    visit(document, {
        r: 255,
        g: 255,
        b: 255,
        a: 1,
    }, null)

    const contrast = findings.get('a11y-contrast')

    if (contrast !== undefined) {
        contrast.detail = `${contrast.detail} The lowest ratio found is ${worstRatio.toFixed(2)}:1.`
    }

    return [...findings.values()]
}

const header = (headers: Array<[string, string]>, name: string): string | null => headers
    .find(([key]) => key.toLowerCase() === name)?.[1] ?? null

export const deliverabilityFindings = (headers: Array<[string, string]>, body: string): Omit<Finding, 'refs'>[] => {
    const findings: Omit<Finding, 'refs'>[] = []
    const unsubscribe = header(headers, 'list-unsubscribe')
    const unsubscribePost = header(headers, 'list-unsubscribe-post') ?? ''
    const bulk = /^(bulk|list)$/i.test(header(headers, 'precedence') ?? '') || header(headers, 'list-id') !== null
        || /unsubscribe|odhlásit|odhlášení/i.test(body)

    if (header(headers, 'from') === null) {
        findings.push({
            id: 'deliv-from',
            severity: 'error',
            title: 'No From header',
            detail: 'Messages without From are rejected by most providers.',
            fix: null,
        })
    }

    if ((header(headers, 'subject') ?? '').trim() === '') {
        findings.push({
            id: 'deliv-subject',
            severity: 'warning',
            title: 'Empty subject',
            detail: 'Messages without a subject look like spam and are hard to find.',
            fix: null,
        })
    }

    if (unsubscribe === null && bulk) {
        findings.push({
            id: 'deliv-unsubscribe',
            severity: 'warning',
            title: 'No List-Unsubscribe header',
            detail: 'This looks like bulk mail. Gmail and Yahoo require a one-click unsubscribe header for bulk '
                + 'senders since 2024.',
            fix: 'Add List-Unsubscribe: <https://…>, <mailto:…> and List-Unsubscribe-Post: '
                + 'List-Unsubscribe=One-Click.',
        })
    }

    if (unsubscribe !== null && /<https:/i.test(unsubscribe) && ! /List-Unsubscribe=One-Click/i.test(unsubscribePost)) {
        findings.push({
            id: 'deliv-one-click',
            severity: 'warning',
            title: 'Unsubscribe is not one-click',
            detail: 'List-Unsubscribe has an https URL but no List-Unsubscribe-Post header (RFC 8058).',
            fix: 'Add List-Unsubscribe-Post: List-Unsubscribe=One-Click and accept POST on that URL.',
        })
    }

    if (unsubscribe !== null && ! /<(https|mailto):/i.test(unsubscribe)) {
        findings.push({
            id: 'deliv-unsubscribe-url',
            severity: 'warning',
            title: 'List-Unsubscribe has no https or mailto target',
            detail: 'Clients ignore List-Unsubscribe values that are not <https://…> or <mailto:…>.',
            fix: null,
        })
    }

    if (header(headers, 'message-id') === null) {
        findings.push({
            id: 'deliv-message-id',
            severity: 'info',
            title: 'No Message-ID header',
            detail: 'Most sending servers add one, but missing IDs hurt threading and spam scores.',
            fix: null,
        })
    }

    if (header(headers, 'date') === null) {
        findings.push({
            id: 'deliv-date',
            severity: 'info',
            title: 'No Date header',
            detail: 'The client will show the time it received the message.',
            fix: null,
        })
    }

    return findings
}
