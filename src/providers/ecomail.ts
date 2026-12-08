import type { FastifyInstance, FastifyReply } from 'fastify'
import type { ProviderContext, ProviderFault } from './context.js'
import { acceptsKey, header, jsonBody, PROVIDER_ROUTE, sendJson } from './http.js'
import {
    asArray,
    asRecord,
    asString,
    emptyMail,
    fillTemplate,
    parseAddressList,
    recipientsOf,
    stringRecord,
    type Address,
} from './types.js'

const MERGE_TAG = /\{?\*\|\s*([\w.-]+)\s*\|\*\}?/g

const ecomailId = (): number => Date.now() * 1000 + Math.floor(Math.random() * 1000)

const fail = (reply: FastifyReply, fault: ProviderFault, recipients: number) => fault === 'auth'
    ? sendJson(reply, 401, {
        message: 'Unauthorized (simulated by Postroom)',
    })
    : fault === 'limit'
        ? sendJson(reply, 429, {
            message: 'Too Many Attempts. (simulated by Postroom)',
        })
        : sendJson(reply, 200, {
            results: {
                total_rejected_recipients: recipients,
                total_accepted_recipients: 0,
                id: ecomailId(),
            },
        })

export const registerEcomail = (app: FastifyInstance, context: ProviderContext) => {
    const handle = (operation: 'send-message' | 'send-template') => app.post(`/transactional/${operation}`,
        PROVIDER_ROUTE, async (request, reply) => {
            if (! acceptsKey(context.keys('ecomail'), header(request, 'key'))) {
                return fail(reply, 'auth', 0)
            }

            const message = asRecord(asRecord(jsonBody(request)).message)
            const entries = asArray(message.to).map(asRecord)
            const mail = emptyMail()
            const variables = Object.fromEntries(asArray(message.global_merge_vars).map(asRecord)
                .map((entry) => [asString(entry.name), entry.content]))
            const fill = (value: unknown) => fillTemplate(asString(value) || null, variables, MERGE_TAG)
            const templateId = asString(message.template_id)
            const fromEmail = asString(message.from_email)

            if (fromEmail === '' || entries.length === 0 || (operation === 'send-template' && templateId === '')) {
                return sendJson(reply, 422, {
                    message: 'The given data was invalid.',
                    errors: Object.fromEntries([
                        ['message.from_email', fromEmail === ''],
                        ['message.to', entries.length === 0],
                        ['message.template_id', operation === 'send-template' && templateId === ''],
                    ].filter(([, missing]) => missing).map(([field]) => [field, [`The ${field} field is required.`]])),
                })
            }

            mail.from = {
                address: fromEmail,
                name: asString(message.from_name) || undefined,
            }
            mail.to = entries.map((entry) => ({
                address: asString(entry.email),
                name: asString(entry.name) || undefined,
            })).filter((entry) => entry.address !== '')
            mail.cc = entries.flatMap((entry) => parseAddressList(asString(entry.cc)))
            mail.bcc = entries.flatMap((entry) => parseAddressList(asString(entry.bcc)))
            mail.replyTo = parseAddressList(asString(message.reply_to))
            mail.subject = fill(message.subject) ?? ''
            mail.html = fill(message.html)
            mail.text = fill(message.text)
            mail.amp = asString(message.amp_html) || null
            mail.headers = Object.entries(stringRecord(message.headers))
            mail.attachments = asArray(message.attachments).map((entry) => {
                const attachment = asRecord(entry)

                return {
                    filename: asString(attachment.name),
                    contentType: asString(attachment.type) || undefined,
                    content: Buffer.from(asString(attachment.content), 'base64'),
                }
            })

            const unique = (list: Address[]) => list.filter((entry, index) => list
                .findIndex((other) => other.address === entry.address) === index)

            mail.to = unique(mail.to)
            mail.cc = unique(mail.cc)
            mail.bcc = unique(mail.bcc)

            const recipients = recipientsOf(mail)
            const fault = await context.fault(recipients)

            if (fault !== null) {
                return fail(reply, fault, mail.to.length)
            }

            const id = ecomailId()

            await context.deliver({
                meta: {
                    provider: 'ecomail',
                    operation,
                    messageId: `${id}@ecomail.postroom`,
                    account: null,
                    template: templateId === '' ? null : {
                        id: templateId,
                        variables,
                        rendered: false,
                    },
                    tags: asArray(message.tags).map(asString),
                    metadata: stringRecord(message.metadata),
                    batch: null,
                    options: asRecord(message.options),
                },
                envelopeFrom: fromEmail,
                envelopeTo: recipients,
                remoteAddress: request.ip,
                mail,
            })

            return sendJson(reply, 200, {
                results: {
                    total_rejected_recipients: 0,
                    total_accepted_recipients: mail.to.length,
                    id,
                },
            })
        })

    handle('send-message')
    handle('send-template')
}
