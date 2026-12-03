import type { ParsedMessage } from '../mail/parse.js'
import type { Caniemail, SupportLevel } from './caniemail.js'
import { CLIENTS, type ClientProfile } from './clients.js'
import { accessibilityFindings, deliverabilityFindings } from './accessibility.js'
import { attachmentFindings, calendarFindings, textFindings } from './content.js'
import { fixFor } from './fixes.js'
import { imageFindings, inboxFindings, inboxPreview, subjectFindings, type InboxPreview } from './inbox.js'
import { isLocalHost } from './hosts.js'
import { createPropertyResolver, scanHtml, type HtmlScan, type Occurrence } from './scan.js'
import { indexSource, type SourceIndex } from './source.js'

export type Severity = 'error' | 'warning' | 'info'

export type IssueLocation = {
    line: number
    column: number
    length: number
    snippet: string
}

export type ClientIssue = {
    slug: string
    title: string
    url: string | null
    severity: Severity
    support: SupportLevel
    testedVersion: string | null
    notes: string[]
    fix: string | null
    count: number
    locations: IssueLocation[]
}

export type ClientReport = {
    id: string
    name: string
    hasData: boolean
    dataNote: string | null
    score: number | null
    errors: number
    warnings: number
    infos: number
    issues: ClientIssue[]
}

export type FeatureRow = {
    slug: string
    title: string
    url: string | null
    count: number
    firstLine: number
    support: Record<string, SupportLevel | null>
}

export type GeneralCategory = 'inbox' | 'calendar' | 'links' | 'images' | 'text' | 'attachments' | 'size'
    | 'accessibility' | 'deliverability' | 'structure'

export type GeneralIssue = {
    id: string
    category: GeneralCategory
    severity: Severity
    title: string
    detail: string
    fix: string | null
    locations: IssueLocation[]
}

export type Sizes = {
    message: number
    html: number
    style: number
    attachments: number
}

export type Report = {
    version: typeof REPORT_VERSION
    caniemailUpdatedAt: string
    hasHtml: boolean
    sizes: Sizes
    clients: ClientReport[]
    features: FeatureRow[]
    general: GeneralIssue[]
    inbox: InboxPreview
    baseline?: BaselineComparison | null
    score: number | null
    errors: number
    warnings: number
}

export type BaselineComparison = {
    id: string
    scoreDelta: number | null
    errorDelta: number
    addedFeatures: string[]
    removedFeatures: string[]
    regressed: boolean
}

export const compareWithBaseline = (baselineId: string, baseline: Report, current: Report): BaselineComparison => {
    const titles = (report: Report) => new Map(report.features.map((feature) => [feature.slug, feature.title]))
    const [before, after] = [titles(baseline), titles(current)]
    const scoreDelta = baseline.score === null || current.score === null ? null : current.score - baseline.score
    const addedFeatures = [...after].filter(([slug]) => ! before.has(slug)).map(([, title]) => title)
    const errorDelta = current.errors - baseline.errors

    return {
        id: baselineId,
        scoreDelta,
        errorDelta,
        addedFeatures,
        removedFeatures: [...before].filter(([slug]) => ! after.has(slug)).map(([, title]) => title),
        regressed: (scoreDelta !== null && scoreDelta < 0) || addedFeatures.length > 0 || errorDelta > 0,
    }
}

export const REPORT_VERSION = 3

export const GMAIL_CLIP_BYTES = 102 * 1024
export const GMAIL_STYLE_LIMIT_BYTES = 16 * 1024
const MAX_LOCATIONS = 25
const HARMLESS = new Set(['html-doctype', 'html-comments', 'css-comments'])
const INFORMATIONAL = new Set(['html-meta-color-scheme', 'html-lang', 'html-dir', 'html-role', 'html-aria-describedby',
    'html-aria-hidden', 'html-aria-label', 'html-aria-labelledby', 'html-aria-live'])

const SEVERITY: Record<SupportLevel, Severity | null> = {
    supported: null,
    partial: 'warning',
    unsupported: 'error',
    unknown: 'info',
}

type SeznamRule = {
    severity: Severity
    note: string
}

const SEZNAM_NO_DATA = 'No public data for Seznam Email; verify this in a real Seznam mailbox.'
const SEZNAM_RULES: Record<string, SeznamRule> = {
    'css-at-font-face': {
        severity: 'warning',
        note: 'Web fonts are reported as unsupported in Seznam Email (MailUp client list, 2025).',
    },
    'css-background-image': {
        severity: 'warning',
        note: 'ESPs use fallbacks for background images in Seznam Email (MailUp client list, 2025).',
    },
    'html-background': {
        severity: 'warning',
        note: 'ESPs use fallbacks for background images in Seznam Email (MailUp client list, 2025).',
    },
    'html-style': {
        severity: 'info',
        note: SEZNAM_NO_DATA,
    },
    'css-at-media': {
        severity: 'info',
        note: SEZNAM_NO_DATA,
    },
    'css-at-media-prefers-color-scheme': {
        severity: 'info',
        note: SEZNAM_NO_DATA,
    },
    'css-display-flex': {
        severity: 'info',
        note: SEZNAM_NO_DATA,
    },
    'css-display-grid': {
        severity: 'info',
        note: SEZNAM_NO_DATA,
    },
    'html-svg': {
        severity: 'info',
        note: SEZNAM_NO_DATA,
    },
    'image-base64': {
        severity: 'info',
        note: SEZNAM_NO_DATA,
    },
}

const locate = (index: SourceIndex, offset: number, length: number): IssueLocation => ({
    ...index.position(offset),
    length,
    snippet: index.snippet(offset),
})

const groupBySlug = (occurrences: Occurrence[]): Map<string, Occurrence[]> => {
    const groups = new Map<string, Occurrence[]>()

    for (const occurrence of occurrences) {
        groups.set(occurrence.slug, [...(groups.get(occurrence.slug) ?? []), occurrence])
    }

    return groups
}

const clientIssues = (
    client: ClientProfile,
    groups: Map<string, Occurrence[]>,
    caniemail: Caniemail,
    index: SourceIndex,
): ClientIssue[] => {
    const issues: ClientIssue[] = []

    for (const [slug, occurrences] of groups) {
        const feature = caniemail.feature(slug)

        if (feature === null || HARMLESS.has(slug)) {
            continue
        }

        const base = {
            slug,
            title: feature.title,
            url: feature.url,
            fix: fixFor(slug),
            count: occurrences.length,
            locations: occurrences.slice(0, MAX_LOCATIONS).map((item) => locate(index, item.offset, item.length)),
        }

        if (! client.hasData) {
            const rule = SEZNAM_RULES[slug]

            if (rule !== undefined) {
                issues.push({
                    ...base,
                    severity: rule.severity,
                    support: 'unknown',
                    testedVersion: null,
                    notes: [rule.note],
                })
            }

            continue
        }

        const support = caniemail.support(slug, client.family, client.platform)
        const level = support === null ? null : SEVERITY[support.level]
        const severity = level !== null && INFORMATIONAL.has(slug) ? 'info' : level

        if (support === null || severity === null) {
            continue
        }

        issues.push({
            ...base,
            severity,
            support: support.level,
            testedVersion: support.version,
            notes: support.notes,
        })
    }

    const rank: Record<Severity, number> = {
        error: 0,
        warning: 1,
        info: 2,
    }

    return issues.sort((left, right) => rank[left.severity] - rank[right.severity]
        || left.locations[0].line - right.locations[0].line)
}

const urlHost = (url: string): string | null => {
    try {
        return new URL(url).hostname
    } catch {
        return null
    }
}

const generalIssues = (
    message: ParsedMessage,
    scan: HtmlScan | null,
    index: SourceIndex | null,
    sizes: Sizes,
    localHosts: string[],
    preview: InboxPreview,
): GeneralIssue[] => {
    const issues: GeneralIssue[] = []
    const push = (
        id: string,
        severity: Severity,
        title: string,
        detail: string,
        fix: string | null,
        refs: Array<{
            offset: number
            length: number
        }> = [],
    ) => {
        const existing = issues.find((issue) => issue.id === id)
        const locations = index === null ? [] : refs.map((ref) => locate(index, ref.offset, ref.length))

        if (existing !== undefined) {
            existing.locations.push(...locations)

            return
        }

        issues.push({
            id,
            category: categoryOf(id),
            severity,
            title,
            detail,
            fix,
            locations,
        })
    }

    if (sizes.html > GMAIL_CLIP_BYTES) {
        push('gmail-clipping', 'error', 'Gmail will clip this email',
            `The HTML is ${Math.round(sizes.html / 1024)} kB; Gmail clips messages over 102 kB and hides the rest `
            + 'behind "View entire message".', 'Remove unused CSS, comments and whitespace; shorten the content.')
    } else if (sizes.html > GMAIL_CLIP_BYTES * 0.85) {
        push('gmail-clipping', 'warning', 'Close to the Gmail clipping limit',
            `The HTML is ${Math.round(sizes.html / 1024)} kB; Gmail clips messages over 102 kB.`,
            'Leave headroom for tracking parameters and personalisation added at send time.')
    }

    if (sizes.style > GMAIL_STYLE_LIMIT_BYTES) {
        push('gmail-style-limit', 'error', '<style> is larger than 16 kB',
            `The embedded CSS is ${Math.round(sizes.style / 1024)} kB; Gmail web ignores <style> blocks over 16 kB.`,
            'Inline the critical CSS and keep <style> small.')
    }

    if (sizes.message > 10 * 1024 * 1024) {
        push('message-size', 'warning', 'The message is large',
            `The message is ${(sizes.message / 1024 / 1024).toFixed(1)} MB; many servers reject messages over `
            + '10–25 MB.',
            'Link to large files instead of attaching them.')
    }

    if (message.html !== null && ! message.hasTextPart) {
        push('missing-text', 'warning', 'No plain-text alternative',
            'The message has HTML but no text/plain part.', 'Send multipart/alternative with a text version.')
    }

    for (const finding of deliverabilityFindings(message.headers, `${message.text ?? ''} ${message.html ?? ''}`)) {
        push(finding.id, finding.severity, finding.title, finding.detail, finding.fix)
    }

    const rawSubject = message.headers.find(([name]) => name.toLowerCase() === 'subject')?.[1] ?? null

    for (const finding of [...subjectFindings(message.subject, rawSubject), ...inboxFindings(preview,
        message.html !== null)]) {
        push(finding.id, finding.severity, finding.title, finding.detail, finding.fix)
    }

    for (const finding of [...attachmentFindings(message), ...calendarFindings(message)]) {
        push(finding.id, finding.severity, finding.title, finding.detail, finding.fix)
    }

    if (scan === null || message.html === null) {
        return issues
    }

    if (scan.lang === null) {
        push('a11y-lang', 'info', 'No lang attribute on <html>',
            'Screen readers cannot pick the right language.', 'Add lang="…" (and dir) to the <html> element.')
    }

    for (const finding of accessibilityFindings(message.html)) {
        push(finding.id, finding.severity, finding.title, finding.detail, finding.fix, finding.refs)
    }

    for (const link of scan.links) {
        const url = link.url.trim()
        const lower = url.toLowerCase()
        const ref = [link]

        if (url === '' || url === '#') {
            push('link-empty', 'warning', 'Empty link', 'A link has an empty href or only "#".', 'Point it to a page.',
                ref)
        } else if (lower.startsWith('javascript:')) {
            push('link-javascript', 'error', 'javascript: link', 'Email clients strip script links.',
                'Link to a web page instead.', ref)
        } else if (lower.startsWith('mailto:')) {
            if (! url.includes('@')) {
                push('link-mailto', 'warning', 'Invalid mailto: link', 'The mailto: link has no address.', null, ref)
            }
        } else if (lower.startsWith('tel:')) {
            if (! /^tel:\+?[0-9 ().-]+$/i.test(url)) {
                push('link-tel', 'warning', 'Invalid tel: link', 'The tel: link contains invalid characters.',
                    'Use the international format, e.g. tel:+420123456789.', ref)
            }
        } else if (url.startsWith('#')) {
            continue
        } else if (! /^[a-z][a-z0-9+.-]*:/i.test(url)) {
            push('link-relative', 'error', 'Relative link', 'Relative URLs have no base in an email and will not open.',
                'Use absolute URLs (https://…).', ref)
        } else if (/^https?:/i.test(url)) {
            const host = urlHost(url)

            if (host === null) {
                push('link-malformed', 'error', 'Malformed URL', 'A link URL cannot be parsed.', null, ref)
            } else if (isLocalHost(host, localHosts)) {
                push('link-local', 'error', 'Link to a local or development host',
                    'The recipient cannot open links to localhost, development domains or private IPs.',
                    'Build links from the production base URL.', ref)
            } else if (lower.startsWith('http:')) {
                push('link-http', 'warning', 'Insecure http:// link', 'Some clients warn about plain http links.',
                    'Use https://.', ref)
            }
        }
    }

    const cids = new Set(message.attachments.map((attachment) => (attachment.cid ?? '').toLowerCase()))

    for (const image of scan.images) {
        const url = image.url.trim()
        const lower = url.toLowerCase()
        const ref = [image]

        if (image.tag === 'img' && image.alt === null) {
            push('image-alt', 'warning', 'Image without alt text',
                'Images are blocked by default in some clients (e.g. Outlook); alt text is shown instead.',
                'Add a short alt="…" (alt="" for decorative images).', ref)
        }

        if (image.tag === 'img' && ! image.hasWidth) {
            push('image-width', 'info', 'Image without width',
                'Outlook shows images at their natural size and ignores max-width.',
                'Set the width attribute (width="600") and style="width:100%;max-width:600px" for mobile.', ref)
        }

        if (url === '') {
            push('image-empty', 'error', 'Image without src', 'An image has no source.', null, ref)
        } else if (lower.startsWith('cid:')) {
            if (! cids.has(url.slice(4).replace(/^<|>$/g, '').toLowerCase())) {
                push('image-cid-missing', 'error', 'Missing embedded image',
                    'The cid: reference has no matching attachment.', 'Attach the image with the same Content-ID.',
                    ref)
            }
        } else if (lower.startsWith('data:')) {
            continue
        } else if (! /^[a-z][a-z0-9+.-]*:/i.test(url)) {
            push('image-relative', 'error', 'Relative image URL', 'Relative image URLs never load in an email.',
                'Use absolute https:// URLs or cid: attachments.', ref)
        } else {
            const host = urlHost(url)

            if (host !== null && isLocalHost(host, localHosts)) {
                push('image-local', 'error', 'Image from a local or development host',
                    'The recipient cannot load images from localhost, development domains or private IPs.',
                    'Serve images from a public URL or embed them with cid:.', ref)
            } else if (lower.startsWith('http:')) {
                push('image-http', 'warning', 'Image over http://',
                    'Some clients block insecure images.', 'Use https://.', ref)
            }
        }
    }

    for (const finding of textFindings(message, scan.links)) {
        push(finding.id, finding.severity, finding.title, finding.detail, finding.fix, finding.refs)
    }

    for (const finding of imageFindings(scan.images, message.attachments)) {
        push(finding.id, finding.severity, finding.title, finding.detail, finding.fix, finding.refs)
    }

    const rank: Record<Severity, number> = {
        error: 0,
        warning: 1,
        info: 2,
    }

    return issues.sort((left, right) => rank[left.severity] - rank[right.severity])
}

const categoryOf = (id: string): GeneralCategory => {
    if (id.startsWith('link-')) {
        return 'links'
    }

    if (id.startsWith('image-')) {
        return 'images'
    }

    if (id.startsWith('a11y-')) {
        return 'accessibility'
    }

    if (id.startsWith('inbox-')) {
        return 'inbox'
    }

    if (id.startsWith('text-') || id === 'missing-text') {
        return 'text'
    }

    if (id.startsWith('attach-')) {
        return 'attachments'
    }

    if (id.startsWith('cal-')) {
        return 'calendar'
    }

    if (id.startsWith('deliv-')) {
        return 'deliverability'
    }

    return id.startsWith('gmail-') || id === 'message-size' ? 'size' : 'structure'
}

const SCORE_WEIGHTS: Record<SupportLevel, number | null> = {
    supported: 1,
    partial: 0.5,
    unsupported: 0,
    unknown: null,
}

const clientScore = (client: ClientProfile, slugs: string[], caniemail: Caniemail): number | null => {
    if (! client.hasData) {
        return null
    }

    const weights = slugs
        .map((slug) => caniemail.support(slug, client.family, client.platform))
        .map((support) => support === null ? null : SCORE_WEIGHTS[support.level])
        .filter((weight): weight is number => weight !== null)

    return weights.length === 0
        ? 100
        : Math.round(weights.reduce((total, weight) => total + weight, 0) / weights.length * 100)
}

export type ReportOptions = {
    caniemail: Caniemail
    localHosts: string[]
}

export const buildReport = (message: ParsedMessage, rawSize: number, options: ReportOptions): Report => {
    const html = message.html
    const resolveProperty = createPropertyResolver(options.caniemail.slugs)
    const cidTypes = new Map(message.attachments
        .filter((attachment) => attachment.cid !== null)
        .map((attachment) => [(attachment.cid ?? '').toLowerCase(), attachment.contentType]))
    const scan = html === null ? null : scanHtml(html, resolveProperty, cidTypes)
    const index = html === null ? null : indexSource(html)
    const sizes: Sizes = {
        message: rawSize,
        html: html === null ? 0 : Buffer.byteLength(html),
        style: scan === null ? 0 : scan.styles.reduce((total, style) => total + style.length, 0),
        attachments: message.attachments.reduce((total, attachment) => total + attachment.size, 0),
    }
    const groups = scan === null ? new Map<string, Occurrence[]>() : groupBySlug(scan.features)
    const scoredSlugs = [...groups.keys()].filter((slug) => ! HARMLESS.has(slug))
    const clients = CLIENTS.map((client): ClientReport => {
        const issues = index === null ? [] : clientIssues(client, groups, options.caniemail, index)

        return {
            id: client.id,
            name: client.name,
            hasData: client.hasData,
            dataNote: client.dataNote,
            score: index === null ? null : clientScore(client, scoredSlugs, options.caniemail),
            errors: issues.filter((issue) => issue.severity === 'error').length,
            warnings: issues.filter((issue) => issue.severity === 'warning').length,
            infos: issues.filter((issue) => issue.severity === 'info').length,
            issues,
        }
    })
    const features: FeatureRow[] = []

    for (const [slug, occurrences] of groups) {
        const feature = options.caniemail.feature(slug)

        if (feature === null || index === null || HARMLESS.has(slug)) {
            continue
        }

        const support: Record<string, SupportLevel | null> = {}

        for (const client of CLIENTS) {
            support[client.id] = client.hasData
                ? options.caniemail.support(slug, client.family, client.platform)?.level ?? null
                : null
        }

        if (Object.values(support).every((level) => level === null || level === 'supported')) {
            continue
        }

        features.push({
            slug,
            title: feature.title,
            url: feature.url,
            count: occurrences.length,
            firstLine: index.position(occurrences[0].offset).line,
            support,
        })
    }

    const inbox = inboxPreview(message)
    const general = generalIssues(message, scan, index, sizes, options.localHosts, inbox)
    const scores = clients.map((client) => client.score).filter((score): score is number => score !== null)

    return {
        version: REPORT_VERSION,
        caniemailUpdatedAt: options.caniemail.updatedAt,
        hasHtml: html !== null,
        sizes,
        clients,
        features: features.sort((left, right) => left.firstLine - right.firstLine),
        general,
        inbox,
        score: scores.length === 0
            ? null
            : Math.round(scores.reduce((total, score) => total + score, 0) / scores.length),
        errors: clients.reduce((total, client) => total + client.errors, 0)
            + general.filter((issue) => issue.severity === 'error').length,
        warnings: clients.reduce((total, client) => total + client.warnings, 0)
            + general.filter((issue) => issue.severity === 'warning').length,
    }
}
