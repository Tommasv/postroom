import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { parseMessage } from '../mail/parse.js'
import type { ProviderContext, ProviderFault } from './context.js'
import { acceptsKey, basicPassword, multipartBody, PROVIDER_ROUTE, sendJson } from './http.js'
import {
    asRecord,
    emptyMail,
    fillTemplate,
    hexId,
    parseAddressList,
    recipientsOf,
    uuid,
    type Address,
    type ComposedMail,
    type ProviderAttachment,
    type ProviderMeta,
} from './types.js'

type DomainParams = {
    Params: {
        domain: string
    }
}

const timestamp = (): string => new Date().toISOString().replace(/\D/g, '').slice(0, 14)

const mailgunId = (domain: string): string => `<${timestamp()}.${hexId(8)}@${domain}>`

const strings = (form: FormData, name: string): string[] => form.getAll(name)
    .filter((value): value is string => typeof value === 'string')

const first = (form: FormData, name: string): string | null => strings(form, name)[0] ?? null

const addresses = (form: FormData, name: string): Address[] => strings(form, name).flatMap(parseAddressList)

const files = async (form: FormData, name: string, inline: boolean): Promise<ProviderAttachment[]> => Promise.all(
    form.getAll(name)
        .filter((value): value is File => typeof value !== 'string')
        .map(async (file) => ({
            filename: file.name,
            contentType: file.type || undefined,
            content: Buffer.from(await file.arrayBuffer()),
            cid: inline ? file.name : undefined,
        })),
)

const parseJson = (value: string | null): unknown => {
    try {
        return value === null ? {} : JSON.parse(value) as unknown
    } catch {
        return {}
    }
}

const fail = (reply: FastifyReply, fault: ProviderFault) => {
    if (fault === 'auth') {
        return reply.code(401).header('content-type', 'text/plain; charset=utf-8').send('Forbidden')
    }

    return fault === 'limit'
        ? sendJson(reply, 429, {
            message: 'Too many requests (simulated by Postroom)',
        })
        : sendJson(reply, 400, {
            message: '\'to\' parameter is not a valid address. please check documentation (simulated by Postroom)',
        })
}

export const registerMailgun = (app: FastifyInstance, context: ProviderContext) => {
    const authorize = (request: FastifyRequest): string | null => {
        const key = basicPassword(request)

        return acceptsKey(context.keys('mailgun'), key) ? key : null
    }

    const meta = (operation: string, domain: string, form: FormData): ProviderMeta => {
        const options = Object.fromEntries([...form.keys()]
            .filter((key) => key.startsWith('o:') && key !== 'o:tag')
            .map((key) => [key.slice(2), first(form, key)]))
        const metadata = Object.fromEntries([...form.keys()]
            .filter((key) => key.startsWith('v:'))
            .map((key) => [key.slice(2), first(form, key) ?? '']))

        return {
            provider: 'mailgun',
            operation,
            messageId: mailgunId(domain),
            account: domain,
            template: null,
            tags: strings(form, 'o:tag'),
            metadata,
            batch: null,
            options,
        }
    }

    app.post<DomainParams>('/v3/:domain/messages', PROVIDER_ROUTE, async (request, reply) => {
        if (authorize(request) === null) {
            return fail(reply, 'auth')
        }

        const form = await multipartBody(request)

        if (form === null) {
            return sendJson(reply, 400, {
                message: 'Send the message as multipart/form-data or application/x-www-form-urlencoded',
            })
        }

        const base = emptyMail()

        base.from = addresses(form, 'from')[0] ?? null
        base.to = addresses(form, 'to')
        base.cc = addresses(form, 'cc')
        base.bcc = addresses(form, 'bcc')
        base.subject = first(form, 'subject') ?? ''
        base.text = first(form, 'text')
        base.html = first(form, 'html')
        base.amp = first(form, 'amp-html')
        base.headers = [...form.keys()]
            .filter((key) => key.startsWith('h:'))
            .map((key) => [key.slice(2), first(form, key) ?? ''])
        base.replyTo = base.headers.filter(([key]) => key.toLowerCase() === 'reply-to')
            .flatMap(([, value]) => parseAddressList(value))
        base.headers = base.headers.filter(([key]) => key.toLowerCase() !== 'reply-to')
        base.attachments = [...await files(form, 'attachment', false), ...await files(form, 'inline', true)]

        if (base.from === null || base.to.length === 0) {
            return sendJson(reply, 400, {
                message: base.from === null ? 'from parameter is missing' : 'to parameter is missing',
            })
        }

        const recipients = recipientsOf(base)
        const fault = await context.fault(recipients)

        if (fault !== null) {
            return fail(reply, fault)
        }

        const template = first(form, 'template')
        const variables = {
            ...asRecord(parseJson(base.headers.find(([key]) => key === 'X-Mailgun-Variables')?.[1] ?? null)),
            ...asRecord(parseJson(first(form, 't:variables'))),
        }
        const recipientVariables = asRecord(parseJson(first(form, 'recipient-variables')))
        const batched = first(form, 'recipient-variables') !== null && base.to.length > 1
        const shared = meta('messages', request.params.domain, form)
        const batchId = uuid()
        const messages: Array<{
            mail: ComposedMail
            meta: ProviderMeta
        }> = batched
            ? base.to.map((recipient, index) => {
                const own = recipientVariables[recipient.address] ?? {}
                const fill = (value: string | null) => fillTemplate(value, {
                    recipient: own,
                }, /%(recipient\.[\w.-]+)%/g)

                return {
                    mail: {
                        ...base,
                        to: [recipient],
                        subject: fill(base.subject) ?? '',
                        html: fill(base.html),
                        text: fill(base.text),
                    },
                    meta: {
                        ...shared,
                        messageId: index === 0 ? shared.messageId : mailgunId(request.params.domain),
                        batch: {
                            id: batchId,
                            index: index + 1,
                            size: base.to.length,
                        },
                        metadata: {
                            ...shared.metadata,
                            ...Object.fromEntries(Object.entries(asRecord(own))
                                .map(([key, value]) => [`recipient.${key}`, String(value)])),
                        },
                    },
                }
            })
            : [{
                mail: base,
                meta: shared,
            }]

        for (const message of messages) {
            message.meta.template = template === null ? null : {
                id: [template, first(form, 't:version')].filter((part) => part !== null).join(' @ '),
                variables,
                rendered: false,
            }
            await context.deliver({
                meta: message.meta,
                envelopeFrom: message.mail.from?.address ?? '',
                envelopeTo: recipientsOf(message.mail),
                remoteAddress: request.ip,
                mail: message.mail,
            })
        }

        return sendJson(reply, 200, {
            id: shared.messageId,
            message: 'Queued. Thank you.',
        })
    })

    app.post<DomainParams>('/v3/:domain/messages.mime', PROVIDER_ROUTE, async (request, reply) => {
        if (authorize(request) === null) {
            return fail(reply, 'auth')
        }

        const form = await multipartBody(request)
        const message = form?.get('message') ?? null
        const raw = message === null ? null : typeof message === 'string'
            ? Buffer.from(message)
            : Buffer.from(await message.arrayBuffer())

        if (form === null || raw === null || raw.length === 0) {
            return sendJson(reply, 400, {
                message: 'message parameter is missing',
            })
        }

        const parsed = await parseMessage(raw)
        const listed = addresses(form, 'to').map((address) => address.address)
        const recipients = listed.length > 0
            ? listed
            : [...parsed.to, ...parsed.cc, ...parsed.bcc].map((address) => address.address)
        const fault = await context.fault(recipients)

        if (fault !== null) {
            return fail(reply, fault)
        }

        const own = meta('messages.mime', request.params.domain, form)

        await context.deliver({
            meta: own,
            envelopeFrom: parsed.from[0]?.address ?? '',
            envelopeTo: recipients,
            remoteAddress: request.ip,
            raw,
        })

        return sendJson(reply, 200, {
            id: own.messageId,
            message: 'Queued. Thank you.',
        })
    })
}
