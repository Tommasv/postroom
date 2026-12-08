import { randomBytes, randomUUID } from 'node:crypto'

export type ProviderId = 'ses' | 'mailgun' | 'postmark' | 'sendgrid' | 'brevo' | 'ecomail'

export type Address = {
    address: string
    name?: string
}

export type ProviderAttachment = {
    filename: string
    contentType?: string
    content: Buffer
    cid?: string
}

export type ProviderTemplate = {
    id: string
    variables: unknown
    rendered: boolean
}

export type ProviderBatch = {
    id: string
    index: number
    size: number
}

export type ProviderMeta = {
    provider: ProviderId
    operation: string
    messageId: string
    account: string | null
    template: ProviderTemplate | null
    tags: string[]
    metadata: Record<string, string>
    batch: ProviderBatch | null
    options: Record<string, unknown>
}

export type ComposedMail = {
    from: Address | null
    to: Address[]
    cc: Address[]
    bcc: Address[]
    replyTo: Address[]
    subject: string
    html: string | null
    text: string | null
    amp: string | null
    headers: Array<[string, string]>
    attachments: ProviderAttachment[]
}

export type OutgoingMail = {
    meta: ProviderMeta
    envelopeFrom: string
    envelopeTo: string[]
    remoteAddress: string
} & ({
    raw: Buffer
} | {
    mail: ComposedMail
})

export const emptyMail = (): ComposedMail => ({
    from: null,
    to: [],
    cc: [],
    bcc: [],
    replyTo: [],
    subject: '',
    html: null,
    text: null,
    amp: null,
    headers: [],
    attachments: [],
})

export const recipientsOf = (mail: ComposedMail): string[] => [...mail.to, ...mail.cc, ...mail.bcc]
    .map((recipient) => recipient.address)

export const hexId = (bytes: number): string => randomBytes(bytes).toString('hex')

export const uuid = (): string => randomUUID()

export const asString = (value: unknown): string => typeof value === 'string'
    ? value
    : typeof value === 'number' || typeof value === 'boolean' ? String(value) : ''

export const asRecord = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null
    && ! Array.isArray(value)
    ? value as Record<string, unknown>
    : {}

export const asArray = (value: unknown): unknown[] => Array.isArray(value) ? value : []

export const stringRecord = (value: unknown): Record<string, string> => Object.fromEntries(Object
    .entries(asRecord(value))
    .map(([key, entry]) => [key, typeof entry === 'string' ? entry : JSON.stringify(entry)]))

export const parseAddressList = (value: string): Address[] => {
    const result: Address[] = []
    let current = ''
    let quoted = false
    let angle = false

    for (const char of `${value},`) {
        if (char === '"') {
            quoted = ! quoted
        } else if (char === '<' && ! quoted) {
            angle = true
        } else if (char === '>' && ! quoted) {
            angle = false
        }

        if ((char === ',' || char === ';') && ! quoted && ! angle) {
            const entry = current.trim()
            const match = /^(.*?)\s*<([^>]+)>$/.exec(entry)

            if (match !== null) {
                result.push({
                    address: match[2].trim(),
                    name: match[1].trim().replace(/^"|"$/g, '') || undefined,
                })
            } else if (entry !== '') {
                result.push({
                    address: entry,
                })
            }

            current = ''
            continue
        }

        current += char
    }

    return result
}

const lookup = (variables: unknown, path: string): unknown => path.split('.')
    .reduce<unknown>((value, key) => asRecord(value)[key], variables)

const HANDLEBARS = /\{\{\{?\s*([\w.-]+)\s*\}?\}\}/g

export const fillTemplate = (template: string | null, variables: unknown, pattern = HANDLEBARS): string | null => {
    if (template === null) {
        return null
    }

    return template.replace(pattern, (match, path: string) => {
        const value = lookup(variables, path)

        return value === undefined || value === null || typeof value === 'object' ? match : String(value)
    })
}
