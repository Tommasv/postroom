import { plainText, type ParsedMessage } from '../mail/parse.js'
import type { Finding } from './accessibility.js'
import type { UrlRef } from './scan.js'

const DANGEROUS = new Set(['exe', 'bat', 'cmd', 'com', 'scr', 'pif', 'js', 'jse', 'vbs', 'vbe', 'wsf', 'msi', 'jar',
    'ps1', 'hta', 'lnk', 'iso', 'reg', 'cpl'])

const normaliseUrl = (url: string): string => url.trim().replace(/[#?].*$/, '').replace(/\/$/, '').toLowerCase()

export const textFindings = (message: ParsedMessage, links: UrlRef[]): Finding[] => {
    if (message.html === null || ! message.hasTextPart) {
        return []
    }

    const findings: Finding[] = []
    const text = message.text ?? ''
    const textUrls = new Set((text.match(/https?:\/\/[^\s<>"')\]]+/gi) ?? []).map(normaliseUrl))
    const missing = links.filter((link) => /^https?:/i.test(link.url.trim()) && ! textUrls.has(normaliseUrl(link.url)))
    const htmlLength = plainText({
        ...message,
        text: null,
    }).replace(/\s+/g, ' ').trim().length

    if (missing.length > 0) {
        findings.push({
            id: 'text-missing-links',
            severity: 'warning',
            title: `${new Set(missing.map((link) => normaliseUrl(link.url))).size} HTML links are missing in the text`,
            detail: 'Readers of the plain-text version (and some spam filters) cannot follow them.',
            fix: 'Generate the text part from the same template data, with full URLs.',
            refs: missing,
        })
    }

    if (htmlLength > 200 && text.trim().length < htmlLength * 0.25) {
        findings.push({
            id: 'text-short',
            severity: 'info',
            title: 'The text version is much shorter than the HTML',
            detail: `${text.trim().length} characters of text against about ${htmlLength} in the HTML.`,
            fix: 'Keep both versions equivalent; a placeholder text part looks like spam.',
            refs: [],
        })
    }

    if (/<(p|div|br|table|a)\b[^>]*>/i.test(text)) {
        findings.push({
            id: 'text-has-html',
            severity: 'warning',
            title: 'HTML tags in the text version',
            detail: 'The text/plain part contains HTML markup that readers will see literally.',
            fix: 'Strip tags when generating the text part.',
            refs: [],
        })
    }

    return findings
}

export const attachmentFindings = (message: ParsedMessage): Finding[] => {
    const findings: Finding[] = []
    const files = message.attachments.filter((attachment) => ! attachment.inline
        && ! /^(text\/calendar|application\/ics)$/i.test(attachment.contentType))
    const dangerous = files.filter((attachment) => DANGEROUS.has((attachment.filename ?? '').split('.').pop()
        ?.toLowerCase() ?? ''))
    const unnamed = files.filter((attachment) => attachment.filename === null || attachment.filename.trim() === '')
    const large = files.filter((attachment) => attachment.size > 10 * 1024 * 1024)
    const add = (finding: Omit<Finding, 'refs'>) => findings.push({
        ...finding,
        refs: [],
    })

    if (dangerous.length > 0) {
        add({
            id: 'attach-dangerous',
            severity: 'error',
            title: 'Blocked attachment type',
            detail: `${dangerous.map((attachment) => attachment.filename).join(', ')}: Gmail and Outlook block `
                + 'executable and script attachments.',
            fix: 'Send a download link instead.',
        })
    }

    if (message.unencodedFilenames.length > 0) {
        add({
            id: 'attach-filename-encoding',
            severity: 'warning',
            title: 'File name with unencoded special characters',
            detail: `${message.unencodedFilenames.join(', ')}: some clients (notably Outlook) show such attachments `
                + 'as "noname" or garble the name.',
            fix: 'Encode the file name per RFC 2231 (filename*=UTF-8\'\'…); most mail libraries do this when the name '
                + 'is passed as UTF-8.',
        })
    }

    if (unnamed.length > 0) {
        add({
            id: 'attach-no-name',
            severity: 'warning',
            title: 'Attachment without a file name',
            detail: `${unnamed.length} attachment(s) have no file name and appear as "noname" or "ATT00001".`,
            fix: 'Always pass a file name with an extension.',
        })
    }

    if (large.length > 0) {
        add({
            id: 'attach-large',
            severity: 'warning',
            title: 'Large attachment',
            detail: `${large.map((attachment) => attachment.filename ?? 'unnamed').join(', ')} is over 10 MB; many `
                + 'servers reject messages over 10–25 MB.',
            fix: 'Link to the file instead of attaching it.',
        })
    }

    return findings
}

const CALENDAR_PROBLEMS: Record<string, Omit<Finding, 'refs' | 'id'>> = {
    'no-method': {
        severity: 'warning',
        title: 'Calendar invite without METHOD',
        detail: 'Without METHOD:REQUEST (or PUBLISH, CANCEL) Outlook and Gmail show the .ics as a plain attachment '
            + 'instead of an invitation with Accept and Decline buttons.',
        fix: 'Add METHOD:REQUEST to the VCALENDAR.',
    },
    'no-part-method': {
        severity: 'info',
        title: 'Calendar part without method parameter',
        detail: 'Outlook recognises invitations reliably only with Content-Type: text/calendar; method=REQUEST.',
        fix: 'Add the method parameter to the Content-Type of the calendar part.',
    },
    'method-mismatch': {
        severity: 'warning',
        title: 'Calendar METHOD does not match the Content-Type',
        detail: 'The method parameter of the part differs from METHOD inside the .ics.',
        fix: 'Use the same method in both places.',
    },
    'no-event': {
        severity: 'error',
        title: 'Calendar file without an event',
        detail: 'The .ics contains no VEVENT.',
        fix: null,
    },
    'no-uid': {
        severity: 'error',
        title: 'Event without UID',
        detail: 'Without a UID clients cannot update or cancel the event later and may show duplicates.',
        fix: 'Give every event a stable, globally unique UID.',
    },
    'no-start': {
        severity: 'error',
        title: 'Event without a valid DTSTART',
        detail: 'The start time is missing or not in the YYYYMMDDTHHMMSS format.',
        fix: null,
    },
    'missing-timezone': {
        severity: 'warning',
        title: 'Time zone used but not defined',
        detail: 'DTSTART uses TZID but the file has no matching VTIMEZONE; Outlook may show the wrong time.',
        fix: 'Include a VTIMEZONE block or use UTC times (ending with Z).',
    },
    'no-organizer': {
        severity: 'warning',
        title: 'Invitation without ORGANIZER',
        detail: 'Replies to a METHOD:REQUEST invitation go to the organizer; without it Accept does nothing.',
        fix: 'Add ORGANIZER;CN=Name:mailto:address.',
    },
}

export const calendarFindings = (message: ParsedMessage): Finding[] => [...new Set(message.calendar
    .flatMap((calendar) => calendar.problems))]
    .map((problem) => ({
        id: `cal-${problem}`,
        ...CALENDAR_PROBLEMS[problem],
        refs: [],
    }))
