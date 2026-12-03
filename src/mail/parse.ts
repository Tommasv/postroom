import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser'
import { parseCalendar, type CalendarInfo } from './calendar.js'
import { imageInfo, type ImageInfo } from './images.js'
import { parseRawEntity, type RawEntity } from './mime.js'

export type MailAddress = {
    name: string
    address: string
}

export type MailAttachment = {
    index: number
    filename: string | null
    contentType: string
    size: number
    cid: string | null
    inline: boolean
    image: ImageInfo | null
}

export type ParsedMessage = {
    subject: string
    from: MailAddress[]
    to: MailAddress[]
    cc: MailAddress[]
    bcc: MailAddress[]
    replyTo: MailAddress[]
    date: string | null
    messageId: string | null
    html: string | null
    text: string | null
    hasTextPart: boolean
    unencodedFilenames: string[]
    calendar: CalendarInfo[]
    headers: Array<[string, string]>
    attachments: MailAttachment[]
}

const addresses = (value: AddressObject | AddressObject[] | undefined): MailAddress[] => {
    const objects = value === undefined ? [] : Array.isArray(value) ? value : [value]
    const result: MailAddress[] = []
    const visit = (entries: AddressObject['value']) => {
        for (const entry of entries) {
            if (entry.group) {
                visit(entry.group)
                continue
            }

            result.push({
                name: entry.name,
                address: entry.address ?? '',
            })
        }
    }

    for (const object of objects) {
        visit(object.value)
    }

    return result
}

const headerLines = (parsed: ParsedMail): Array<[string, string]> => parsed.headerLines.map((header) => {
    const separator = header.line.indexOf(':')

    return [
        separator === -1 ? header.key : header.line.slice(0, separator).trim(),
        separator === -1 ? '' : header.line.slice(separator + 1).replace(/\r?\n[ \t]+/g, ' ').trim(),
    ]
})

const hasTextPart = (entity: RawEntity): boolean => {
    if (entity.parts !== null) {
        return entity.parts.some(hasTextPart)
    }

    const key = Object.keys(entity.headers).find((name) => name.toLowerCase() === 'content-type')
    const type = key === undefined ? 'text/plain' : entity.headers[key][0]
    const dispositionKey = Object.keys(entity.headers).find((name) => name.toLowerCase() === 'content-disposition')
    const attached = dispositionKey !== undefined && /^\s*attachment/i.test(entity.headers[dispositionKey][0])

    return /^\s*text\/plain/i.test(type) && ! attached && entity.body.trim() !== ''
}

const unencodedFilenames = (entity: RawEntity): string[] => {
    if (entity.parts !== null) {
        return entity.parts.flatMap(unencodedFilenames)
    }

    return Object.entries(entity.headers)
        .filter(([name]) => ['content-disposition', 'content-type'].includes(name.toLowerCase()))
        .flatMap(([, values]) => values)
        .map((value) => /(?:file)?name\*?\s*=\s*(?:"([^"]*)"|([^;\s]+))/i.exec(value))
        .map((match) => match === null ? '' : match[1] ?? match[2] ?? '')
        .filter((name) => /[^ -~]/.test(name))
}

const parse = (raw: Buffer): Promise<ParsedMail> => simpleParser(raw, {
    keepCidLinks: true,
    skipTextToHtml: true,
    skipTextLinks: true,
})

export const parseMessage = async (raw: Buffer): Promise<ParsedMessage> => {
    const parsed = await parse(raw)
    const entity = parseRawEntity(raw.toString('utf8'))

    return {
        subject: parsed.subject ?? '',
        from: addresses(parsed.from),
        to: addresses(parsed.to),
        cc: addresses(parsed.cc),
        bcc: addresses(parsed.bcc),
        replyTo: addresses(parsed.replyTo),
        date: parsed.date === undefined ? null : parsed.date.toISOString(),
        messageId: parsed.messageId ?? null,
        html: typeof parsed.html === 'string' ? parsed.html : null,
        text: parsed.text ?? null,
        hasTextPart: hasTextPart(entity),
        unencodedFilenames: [...new Set(unencodedFilenames(entity))],
        calendar: parsed.attachments
            .filter((attachment) => /^(text\/calendar|application\/ics)$/i.test(attachment.contentType)
                || /\.ics$/i.test(attachment.filename ?? ''))
            .map((attachment) => {
                const header = attachment.headers.get('content-type')
                const method = typeof header === 'object' && header !== null && 'params' in header
                    ? (header.params as Record<string, string>).method ?? null
                    : null

                return parseCalendar(attachment.content.toString('utf8'), method)
            }),
        headers: headerLines(parsed),
        attachments: parsed.attachments.map((attachment, index) => ({
            index,
            filename: attachment.filename ?? null,
            contentType: attachment.contentType,
            size: attachment.size,
            cid: attachment.cid ?? null,
            inline: attachment.contentDisposition === 'inline' || attachment.related === true,
            image: attachment.contentType.startsWith('image/') ? imageInfo(attachment.content) : null,
        })),
    }
}

export type AttachmentContent = {
    filename: string | null
    contentType: string
    content: Buffer
}

export const readAttachment = async (raw: Buffer, index: number): Promise<AttachmentContent | null> => {
    const attachment = (await parse(raw)).attachments[index]

    if (attachment === undefined) {
        return null
    }

    return {
        filename: attachment.filename ?? null,
        contentType: attachment.contentType,
        content: attachment.content,
    }
}

export const readAttachmentByCid = async (raw: Buffer, cid: string): Promise<AttachmentContent | null> => {
    const attachments = (await parse(raw)).attachments
    const wanted = cid.replace(/^<|>$/g, '').toLowerCase()
    const attachment = attachments.find((candidate) => (candidate.cid ?? '').toLowerCase() === wanted)

    if (attachment === undefined) {
        return null
    }

    return {
        filename: attachment.filename ?? null,
        contentType: attachment.contentType,
        content: attachment.content,
    }
}

export const formatAddresses = (list: MailAddress[]): string => list
    .map((entry) => entry.name === '' ? entry.address : `${entry.name} <${entry.address}>`)
    .join(', ')

export const plainText = (message: ParsedMessage): string => message.text ?? (message.html ?? '')
    .replace(/<(style|script|head|title)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
