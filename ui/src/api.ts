export type Severity = 'error' | 'warning' | 'info'
export type SupportLevel = 'supported' | 'partial' | 'unsupported' | 'unknown'

export type MessageSummary = {
    id: string
    createdAt: string
    envelopeFrom: string
    envelopeTo: string[]
    from: string
    to: string
    subject: string
    snippet: string
    size: number
    hasHtml: boolean
    attachments: number
    read: boolean
    pinned: boolean
    source: string
    channel: string
    kind: 'email' | 'sms' | 'push'
    score: number | null
    regressed: boolean
    errors: number
    warnings: number
}

export type Address = {
    name: string
    address: string
}

export type Attachment = {
    index: number
    filename: string | null
    contentType: string
    size: number
    cid: string | null
    inline: boolean
    image: {
        format: string
        width: number
        height: number
    } | null
}

export type ApiDetails = {
    provider: string
    operation: string
    messageId: string
    account: string | null
    template: {
        id: string
        variables: unknown
        rendered: boolean
    } | null
    tags: string[]
    metadata: Record<string, string>
    batch: {
        id: string
        index: number
        size: number
    } | null
    options: Record<string, unknown>
}

export type MessageDetail = Omit<MessageSummary, 'attachments'> & {
    api: ApiDetails | null
    helo: string
    isBaseline: boolean
    calendar: CalendarInfo[]
    fromAddresses: Address[]
    toAddresses: Address[]
    cc: Address[]
    bcc: Address[]
    replyTo: Address[]
    date: string | null
    messageId: string | null
    html: string | null
    text: string | null
    headers: Array<[string, string]>
    attachments: Attachment[]
}

export type IssueLocation = {
    offset: number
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
    ranges: Array<[number, number]>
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
    firstOffset: number
    support: Record<string, SupportLevel | null>
}

export type GeneralIssue = {
    id: string
    category: 'inbox' | 'calendar' | 'links' | 'images' | 'text' | 'attachments' | 'size' | 'accessibility'
        | 'deliverability' | 'czech' | 'structure'
    severity: Severity
    title: string
    detail: string
    fix: string | null
    locations: IssueLocation[]
}

export type Report = {
    caniemailUpdatedAt: string
    hasHtml: boolean
    sizes: {
        message: number
        html: number
        style: number
        attachments: number
    }
    clients: ClientReport[]
    features: FeatureRow[]
    general: GeneralIssue[]
    inbox: {
        subject: string
        preheader: string
        hidden: boolean
    }
    baseline?: {
        id: string
        scoreDelta: number | null
        errorDelta: number
        addedFeatures: string[]
        removedFeatures: string[]
        regressed: boolean
    } | null
    score: number | null
    errors: number
    warnings: number
}

export type ClientInfo = {
    id: string
    name: string
    hasData: boolean
    dataNote: string | null
    darkMode: string
}

export type Info = {
    name: string
    version: string
    smtpPort: number
    tlsPort: number | null
    interceptedHosts: string[]
    caniemailUpdatedAt: string
    localHosts: string[]
    clients: ClientInfo[]
}

export const api = async <T>(path: string): Promise<T> => {
    const response = await fetch(path)

    if (! response.ok) {
        throw new Error(`${response.status} ${response.statusText}`)
    }

    return await response.json() as T
}

export const send = async (path: string, method: string, body?: unknown): Promise<void> => {
    const response = await fetch(path, {
        method,
        headers: body === undefined ? {} : {
            'Content-Type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    })

    if (! response.ok) {
        throw new Error(`${response.status} ${response.statusText}`)
    }
}

export const formatSize = (bytes: number): string => {
    if (bytes < 1024) {
        return `${bytes} B`
    }

    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1)} kB`
    }

    return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export const formatTime = (iso: string): string => {
    const date = new Date(iso)
    const seconds = Math.round((Date.now() - date.getTime()) / 1000)

    if (seconds < 45) {
        return 'just now'
    }

    if (seconds < 3600) {
        return `${Math.round(seconds / 60)} min ago`
    }

    if (date.toDateString() === new Date().toDateString()) {
        return date.toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
        })
    }

    return date.toLocaleDateString([], {
        day: 'numeric',
        month: 'short',
    })
}

export type Person = {
    name: string
    address: string
}

export const parsePerson = (text: string, fallback: string): Person => {
    const first = text.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)[0]?.trim() ?? ''
    const match = /^(.*?)\s*<([^>]+)>$/.exec(first)

    if (match !== null) {
        return {
            name: match[1].replace(/^"|"$/g, '') || match[2],
            address: match[2],
        }
    }

    const address = first === '' ? fallback : first

    return {
        name: address,
        address,
    }
}

export const initials = (name: string): string => {
    const words = name.replace(/[^\p{L}\p{N}\s@._-]/gu, '').split(/[\s@._-]+/).filter((word) => word !== '')

    return ((words[0]?.[0] ?? '?') + (words[1]?.[0] ?? '')).toUpperCase()
}

const AVATAR_HUES = [250, 200, 160, 25, 330, 280, 45, 185]

export const avatarHue = (seed: string): number => {
    let hash = 0

    for (const char of seed) {
        hash = (hash * 31 + char.charCodeAt(0)) >>> 0
    }

    return AVATAR_HUES[hash % AVATAR_HUES.length]
}

export const scoreTone = (score: number | null): 'success' | 'warning' | 'error' | 'neutral' => {
    if (score === null) {
        return 'neutral'
    }

    if (score >= 90) {
        return 'success'
    }

    return score >= 70 ? 'warning' : 'error'
}

export type ClientMeta = {
    product: string
    platform: string
    letter: string
    color: string
}

export const CLIENT_META: Record<string, ClientMeta> = {
    'outlook-windows': {
        product: 'Outlook',
        platform: 'Windows · classic',
        letter: 'O',
        color: '#0f6cbd',
    },
    'outlook-new': {
        product: 'New Outlook',
        platform: 'Windows',
        letter: 'O',
        color: '#2b88d8',
    },
    'outlook-com': {
        product: 'Outlook.com',
        platform: 'Web',
        letter: 'O',
        color: '#0a58a8',
    },
    'gmail-web': {
        product: 'Gmail',
        platform: 'Web',
        letter: 'G',
        color: '#d93025',
    },
    'gmail-android': {
        product: 'Gmail',
        platform: 'Android',
        letter: 'G',
        color: '#c5221f',
    },
    'gmail-ios': {
        product: 'Gmail',
        platform: 'iOS',
        letter: 'G',
        color: '#e8453c',
    },
    'apple-mail-macos': {
        product: 'Apple Mail',
        platform: 'macOS',
        letter: 'A',
        color: '#3a3a3c',
    },
    'apple-mail-ios': {
        product: 'Apple Mail',
        platform: 'iOS',
        letter: 'A',
        color: '#636366',
    },
    seznam: {
        product: 'Seznam Email',
        platform: 'Web',
        letter: 'S',
        color: '#cc1f1f',
    },
}

export const clientMeta = (id: string, name: string): ClientMeta => CLIENT_META[id] ?? {
    product: name,
    platform: '',
    letter: name[0] ?? '?',
    color: '#71717a',
}

export const copyText = async (text: string): Promise<void> => {
    await window.navigator.clipboard.writeText(text)
}

export type Source = {
    source: string
    count: number
    unread: number
    latest: number
}

export type Recipient = {
    address: string
    count: number
    unread: number
}

export type Faults = {
    mode: 'off' | 'reject' | 'tempfail' | 'delay' | 'auth'
    probability: number
    delayMs: number
    recipient: string
}

export type ExtractedLink = {
    url: string
    text: string
    source: 'html' | 'text'
}

export type ExtractedCode = {
    code: string
    context: string
}

export type DiffLine = {
    op: 'same' | 'added' | 'removed'
    text: string
    left: number | null
    right: number | null
}

export type MessageDiff = {
    before: MessageSummary
    after: MessageSummary
    html: DiffLine[]
    text: DiffLine[]
    addedFeatures: string[]
    removedFeatures: string[]
}

export const sendJson = async <T>(path: string, method: string, body: unknown): Promise<T> => {
    const response = await fetch(path, {
        method,
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
    })

    if (! response.ok) {
        throw new Error(`${response.status} ${response.statusText}`)
    }

    return await response.json() as T
}

export const importFile = async (file: File): Promise<string> => {
    const isHtml = /\.html?$/i.test(file.name) || file.type === 'text/html'
    const response = await fetch('/api/messages/import', {
        method: 'POST',
        headers: {
            'Content-Type': isHtml ? 'text/html' : 'message/rfc822',
        },
        body: file,
    })

    if (! response.ok) {
        throw new Error(`Import failed: ${response.status}`)
    }

    return (await response.json() as {
        id: string
    }).id
}

export type CalendarPerson = {
    name: string
    email: string
    status: string | null
    role: string | null
}

export type CalendarInfo = {
    method: string | null
    events: Array<{
        uid: string | null
        summary: string
        start: string | null
        end: string | null
        allDay: boolean
        timezone: string | null
        location: string
        description: string
        status: string | null
        organizer: CalendarPerson | null
        attendees: CalendarPerson[]
    }>
    problems: string[]
}

export type SettingsValues = {
    maxMessages: number
    maxAgeDays: number
    extraLocalHosts: string[]
    templateFolders: string[]
    editorUrl: string
}

export type TemplateSearch = {
    configured: boolean
    matches: Array<{
        file: string
        relative: string
        line: number
        text: string
        url: string
    }>
}

export type SettingsResponse = {
    values: SettingsValues
    defaults: SettingsValues
    builtInLocalHosts: string[]
}

export type SeznamResult = 'y' | 'a' | 'n'

export type SeznamProfile = {
    testedAt: string
    results: Record<string, SeznamResult>
}

export type SeznamState = {
    tests: Array<{
        slug: string
        title: string
        expect: string
    }>
    profile: SeznamProfile | null
}

export type OutlookFixId = 'ghost-table' | 'button' | 'center-table' | 'line-height' | 'image-width' | 'web-font'
    | 'dpi'

export type OutlookFixResult = {
    subject: string
    hasHtml: boolean
    html: string
    fixes: Array<{
        id: OutlookFixId
        title: string
        description: string
        applied: boolean
        changes: Array<{
            offset: number
            length: number
            before: string
            after: string
        }>
    }>
    score: {
        before: number | null
        after: number | null
    }
    remaining: Array<{
        slug: string
        title: string
        severity: Severity
        count: number
    }>
}

const PROVIDER_NAMES: Record<string, string> = {
    ses: 'Amazon SES',
    mailgun: 'Mailgun',
    postmark: 'Postmark',
    sendgrid: 'SendGrid',
    brevo: 'Brevo',
    ecomail: 'Ecomail',
    twilio: 'Twilio',
    vonage: 'Vonage',
    sns: 'Amazon SNS',
    gosms: 'GoSMS',
    fcm: 'Firebase',
    apns: 'APNs',
    webpush: 'Web Push',
}

export const providerName = (channel: string): string => PROVIDER_NAMES[channel]
    ?? channel.charAt(0).toUpperCase() + channel.slice(1)
