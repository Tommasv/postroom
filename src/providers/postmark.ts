import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { ProviderContext, ProviderFault } from './context.js'
import { acceptsKey, header, jsonBody, PROVIDER_ROUTE, sendJson } from './http.js'
import {
    asArray,
    asRecord,
    asString,
    emptyMail,
    parseAddressList,
    recipientsOf,
    stringRecord,
    uuid,
    type ComposedMail,
    type ProviderBatch,
} from './types.js'

type Result = {
    status: number
    body: Record<string, unknown>
}

const faultResult = (fault: ProviderFault, recipients: string[]): Result => {
    if (fault === 'auth') {
        return {
            status: 401,
            body: {
                ErrorCode: 10,
                Message: 'Request does not contain a valid Server token. (simulated by Postroom)',
            },
        }
    }

    if (fault === 'limit') {
        return {
            status: 429,
            body: {
                ErrorCode: 429,
                Message: 'Rate limit exceeded. (simulated by Postroom)',
            },
        }
    }

    return {
        status: 422,
        body: {
            ErrorCode: 406,
            Message: 'You tried to send to recipient(s) that have been marked as inactive. Found inactive '
                + `addresses: ${recipients.join(', ')}. (simulated by Postroom)`,
        },
    }
}

const toMail = (message: Record<string, unknown>): ComposedMail => {
    const mail = emptyMail()

    mail.from = parseAddressList(asString(message.From))[0] ?? null
    mail.to = parseAddressList(asString(message.To))
    mail.cc = parseAddressList(asString(message.Cc))
    mail.bcc = parseAddressList(asString(message.Bcc))
    mail.replyTo = parseAddressList(asString(message.ReplyTo))
    mail.subject = asString(message.Subject)
    mail.html = asString(message.HtmlBody) || null
    mail.text = asString(message.TextBody) || null
    mail.headers = asArray(message.Headers)
        .map((entry) => [asString(asRecord(entry).Name), asString(asRecord(entry).Value)] as [string, string])
        .filter(([name]) => name !== '')
    mail.attachments = asArray(message.Attachments).map((entry) => {
        const attachment = asRecord(entry)

        return {
            filename: asString(attachment.Name),
            contentType: asString(attachment.ContentType) || undefined,
            content: Buffer.from(asString(attachment.Content), 'base64'),
            cid: asString(attachment.ContentID).replace(/^cid:/, '') || undefined,
        }
    })

    return mail
}

export const registerPostmark = (app: FastifyInstance, context: ProviderContext) => {
    const authorized = (request: FastifyRequest): string | null => {
        const token = header(request, 'x-postmark-server-token')

        return acceptsKey(context.keys('postmark'), token) ? token : null
    }

    const send = async (request: FastifyRequest, operation: string, message: Record<string, unknown>,
        withTemplate: boolean, batch: ProviderBatch | null): Promise<Result> => {
        const mail = toMail(message)

        if (mail.from === null) {
            return {
                status: 422,
                body: {
                    ErrorCode: 300,
                    Message: 'Invalid \'From\' address: \'\'.',
                },
            }
        }

        if (mail.to.length === 0) {
            return {
                status: 422,
                body: {
                    ErrorCode: 300,
                    Message: 'Zero recipients specified',
                },
            }
        }

        const recipients = recipientsOf(mail)
        const fault = await context.fault(recipients)

        if (fault !== null) {
            return faultResult(fault, recipients)
        }

        const messageId = uuid()
        const tag = asString(message.Tag)
        const template = asString(message.TemplateAlias) || asString(message.TemplateId)

        await context.deliver({
            meta: {
                provider: 'postmark',
                operation,
                messageId,
                account: null,
                template: withTemplate ? {
                    id: template,
                    variables: message.TemplateModel ?? {},
                    rendered: false,
                } : null,
                tags: tag === '' ? [] : [tag],
                metadata: stringRecord(message.Metadata),
                batch,
                options: Object.fromEntries(['MessageStream', 'TrackOpens', 'TrackLinks', 'InlineCss']
                    .filter((key) => message[key] !== undefined)
                    .map((key) => [key, message[key]])),
            },
            envelopeFrom: mail.from.address,
            envelopeTo: recipients,
            remoteAddress: request.ip,
            mail,
        })

        return {
            status: 200,
            body: {
                To: asString(message.To),
                SubmittedAt: new Date().toISOString(),
                MessageID: messageId,
                ErrorCode: 0,
                Message: 'OK',
            },
        }
    }

    const reject = (request: FastifyRequest) => authorized(request) === null
        ? faultResult('auth', [])
        : null

    const single = (operation: string, withTemplate: boolean) => app.post(`/${operation}`, PROVIDER_ROUTE,
        async (request, reply) => {
            const result = reject(request) ?? await send(request, operation, asRecord(jsonBody(request)), withTemplate,
                null)

            return sendJson(reply, result.status, result.body)
        })

    const batch = (operation: string, withTemplate: boolean, messagesOf: (body: unknown) => unknown[]) => app.post(
        `/${operation}`, PROVIDER_ROUTE, async (request, reply) => {
            const denied = reject(request)

            if (denied !== null) {
                return sendJson(reply, denied.status, denied.body)
            }

            const messages = messagesOf(jsonBody(request))
            const id = uuid()
            const results: Array<Record<string, unknown>> = []

            for (const [index, message] of messages.entries()) {
                const result = await send(request, operation, asRecord(message), withTemplate, {
                    id,
                    index: index + 1,
                    size: messages.length,
                })

                if (result.status === 401 || result.status === 429) {
                    return sendJson(reply, result.status, result.body)
                }

                results.push(result.body)
            }

            return sendJson(reply, 200, results)
        },
    )

    single('email', false)
    single('email/withTemplate', true)
    batch('email/batch', false, asArray)
    batch('email/batchWithTemplates', true, (body) => asArray(asRecord(body).Messages))
}
