import type { FastifyInstance, FastifyReply } from 'fastify'
import type { ProviderContext, ProviderFault } from './context.js'
import { acceptsKey, bearerToken, jsonBody, PROVIDER_ROUTE, sendJson } from './http.js'
import {
    asArray,
    asRecord,
    asString,
    emptyMail,
    hexId,
    recipientsOf,
    stringRecord,
    uuid,
    type Address,
    type ComposedMail,
} from './types.js'

const sendgridId = (): string => Buffer.from(hexId(16), 'hex').toString('base64url').slice(0, 22)

const error = (reply: FastifyReply, status: number, message: string, field: string | null = null) => sendJson(reply,
    status, {
        errors: [{
            message,
            field,
            help: null,
        }],
    })

const fail = (reply: FastifyReply, fault: ProviderFault) => fault === 'auth'
    ? error(reply, 401, 'The provided authorization grant is invalid, expired, or revoked (simulated by Postroom)')
    : fault === 'limit'
        ? error(reply, 429, 'too many requests (simulated by Postroom)')
        : error(reply, 400, 'Does not contain a valid address. (simulated by Postroom)',
            'personalizations.0.to.0.email')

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

const substitute = (value: string | null, substitutions: Record<string, string>): string | null => value === null
    ? null
    : Object.entries(substitutions).reduce((result, [key, replacement]) => result.split(key).join(replacement), value)

export const registerSendgrid = (app: FastifyInstance, context: ProviderContext) => {
    app.post('/v3/mail/send', PROVIDER_ROUTE, async (request, reply) => {
        if (! acceptsKey(context.keys('sendgrid'), bearerToken(request))) {
            return fail(reply, 'auth')
        }

        const body = asRecord(jsonBody(request))
        const personalizations = asArray(body.personalizations).map(asRecord)
        const from = address(body.from)

        if (personalizations.length === 0) {
            return error(reply, 400, 'The personalizations field is required and must have at least one '
                + 'personalization.', 'personalizations')
        }

        if (from === null) {
            return error(reply, 400, 'The from object must be provided for every email send.', 'from.email')
        }

        const content = asArray(body.content).map(asRecord)
        const part = (type: string) => asString(content.find((entry) => asString(entry.type) === type)?.value)
            || null
        const templateId = asString(body.template_id)
        const sandbox = asRecord(asRecord(asRecord(body.mail_settings).sandbox_mode)).enable === true
        const messages: ComposedMail[] = personalizations.map((personalization) => {
            const mail = emptyMail()
            const substitutions = stringRecord(personalization.substitutions)

            mail.from = address(personalization.from) ?? from
            mail.to = addressList(personalization.to)
            mail.cc = addressList(personalization.cc)
            mail.bcc = addressList(personalization.bcc)
            mail.replyTo = [address(body.reply_to), ...addressList(body.reply_to_list)]
                .filter((entry): entry is Address => entry !== null)
            mail.subject = substitute(asString(personalization.subject) || asString(body.subject), substitutions) ?? ''
            mail.html = substitute(part('text/html'), substitutions)
            mail.text = substitute(part('text/plain'), substitutions)
            mail.amp = part('text/x-amp-html')
            mail.headers = Object.entries({
                ...stringRecord(body.headers),
                ...stringRecord(personalization.headers),
            })
            mail.attachments = asArray(body.attachments).map((entry) => {
                const attachment = asRecord(entry)

                return {
                    filename: asString(attachment.filename),
                    contentType: asString(attachment.type) || undefined,
                    content: Buffer.from(asString(attachment.content), 'base64'),
                    cid: asString(attachment.disposition) === 'inline'
                        ? asString(attachment.content_id) || undefined
                        : undefined,
                }
            })

            return mail
        })

        if (messages.some((mail) => mail.to.length === 0)) {
            return error(reply, 400, 'The to array is required for all personalization objects, and must have at '
                + 'least one email object with a valid email address.', 'personalizations.0.to')
        }

        const fault = await context.fault(messages.flatMap(recipientsOf))

        if (fault !== null) {
            return fail(reply, fault)
        }

        const messageId = sendgridId()
        const batchId = uuid()
        const options = Object.fromEntries(['send_at', 'batch_id', 'asm', 'ip_pool_name', 'mail_settings',
            'tracking_settings']
            .filter((key) => body[key] !== undefined)
            .map((key) => [key, body[key]]))

        for (const [index, mail] of messages.entries()) {
            const personalization = personalizations[index]

            await context.deliver({
                meta: {
                    provider: 'sendgrid',
                    operation: 'mail/send',
                    messageId: `${messageId}.filter${index}`,
                    account: null,
                    template: templateId === '' ? null : {
                        id: templateId,
                        variables: personalization.dynamic_template_data ?? personalization.substitutions ?? {},
                        rendered: false,
                    },
                    tags: asArray(body.categories).map(asString),
                    metadata: {
                        ...stringRecord(body.custom_args),
                        ...stringRecord(personalization.custom_args),
                    },
                    batch: messages.length > 1 ? {
                        id: batchId,
                        index: index + 1,
                        size: messages.length,
                    } : null,
                    options: personalization.send_at === undefined ? options : {
                        ...options,
                        send_at: personalization.send_at,
                    },
                },
                envelopeFrom: mail.from?.address ?? '',
                envelopeTo: recipientsOf(mail),
                remoteAddress: request.ip,
                mail,
            })
        }

        return reply.code(sandbox ? 200 : 202).header('x-message-id', messageId).send('')
    })
}
