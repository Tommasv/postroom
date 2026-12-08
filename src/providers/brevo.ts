import type { FastifyInstance, FastifyReply } from 'fastify'
import type { ProviderContext, ProviderFault } from './context.js'
import { acceptsKey, header, jsonBody, PROVIDER_ROUTE, sendJson } from './http.js'
import {
    asArray,
    asRecord,
    asString,
    emptyMail,
    fillTemplate,
    recipientsOf,
    stringRecord,
    uuid,
    type Address,
    type ComposedMail,
} from './types.js'

const brevoId = (): string => `<${new Date().toISOString().replace(/\D/g, '').slice(0, 12)}.`
    + `${String(Math.floor(Math.random() * 1e11)).padStart(11, '0')}@smtp-relay.mailin.fr>`

const error = (reply: FastifyReply, status: number, code: string, message: string) => sendJson(reply, status, {
    code,
    message,
})

const fail = (reply: FastifyReply, fault: ProviderFault) => fault === 'auth'
    ? error(reply, 401, 'unauthorized', 'Key not found (simulated by Postroom)')
    : fault === 'limit'
        ? error(reply, 429, 'too_many_requests', 'The rate limit was exceeded (simulated by Postroom)')
        : error(reply, 400, 'invalid_parameter', 'email is not valid in to (simulated by Postroom)')

const address = (value: unknown): Address | null => {
    const record = asRecord(value)
    const email = asString(record.email)

    return email === '' ? null : {
        address: email,
        name: asString(record.name) || undefined,
    }
}

const addressList = (value: unknown): Address[] => asArray(value).map(address)
    .filter((entry): entry is Address => entry !== null)

export const registerBrevo = (app: FastifyInstance, context: ProviderContext) => {
    app.post('/v3/smtp/email', PROVIDER_ROUTE, async (request, reply) => {
        if (! acceptsKey(context.keys('brevo'), header(request, 'api-key'))) {
            return fail(reply, 'auth')
        }

        const body = asRecord(jsonBody(request))
        const sender = address(body.sender)
        const templateId = asString(body.templateId)
        const versions = asArray(body.messageVersions).map(asRecord)

        if (sender === null && templateId === '') {
            return error(reply, 400, 'missing_parameter', 'sender is missing')
        }

        if (body.htmlContent === undefined && body.textContent === undefined && templateId === '') {
            return error(reply, 400, 'missing_parameter', 'htmlContent or textContent or templateId is missing')
        }

        const build = (version: Record<string, unknown>): {
            mail: ComposedMail
            params: Record<string, unknown>
        } => {
            const mail = emptyMail()
            const params = {
                ...asRecord(body.params),
                ...asRecord(version.params),
            }
            const fill = (value: unknown) => fillTemplate(asString(value) || null, {
                params,
            })

            mail.from = sender
            mail.to = addressList(version.to ?? body.to)
            mail.cc = addressList(version.cc ?? body.cc)
            mail.bcc = addressList(version.bcc ?? body.bcc)
            mail.replyTo = [address(version.replyTo ?? body.replyTo)]
                .filter((entry): entry is Address => entry !== null)
            mail.subject = fill(version.subject ?? body.subject) ?? ''
            mail.html = fill(version.htmlContent ?? body.htmlContent)
            mail.text = fill(version.textContent ?? body.textContent)
            mail.headers = Object.entries(stringRecord(body.headers))
            mail.attachments = asArray(body.attachment).map((entry) => {
                const attachment = asRecord(entry)

                return {
                    filename: asString(attachment.name),
                    content: Buffer.from(asString(attachment.content) || asString(attachment.url), asString(attachment
                        .content) === '' ? 'utf8' : 'base64'),
                }
            })

            return {
                mail,
                params,
            }
        }

        const messages = (versions.length > 0 ? versions : [{}]).map(build)

        if (messages.some(({ mail }) => mail.to.length === 0)) {
            return error(reply, 400, 'missing_parameter', 'to is missing')
        }

        const fault = await context.fault(messages.flatMap(({ mail }) => recipientsOf(mail)))

        if (fault !== null) {
            return fail(reply, fault)
        }

        const batchId = asString(body.batchId) || uuid()
        const ids: string[] = []

        for (const [index, { mail, params }] of messages.entries()) {
            const messageId = brevoId()

            ids.push(messageId)
            await context.deliver({
                meta: {
                    provider: 'brevo',
                    operation: 'smtp/email',
                    messageId,
                    account: null,
                    template: templateId === '' ? null : {
                        id: templateId,
                        variables: params,
                        rendered: false,
                    },
                    tags: asArray(body.tags).map(asString),
                    metadata: {},
                    batch: messages.length > 1 ? {
                        id: batchId,
                        index: index + 1,
                        size: messages.length,
                    } : null,
                    options: Object.fromEntries(['scheduledAt', 'batchId']
                        .filter((key) => body[key] !== undefined)
                        .map((key) => [key, body[key]])),
                },
                envelopeFrom: sender?.address ?? '',
                envelopeTo: recipientsOf(mail),
                remoteAddress: request.ip,
                mail,
            })
        }

        return sendJson(reply, 201, versions.length > 0 ? {
            messageIds: ids,
        } : {
            messageId: ids[0],
        })
    })
}
