import { randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { analyzeSms } from '../messaging/sms.js'
import {
    apiMeta,
    basicAuth,
    formOf,
    PROVIDER_ROUTE,
    rawBody,
    requestMeta,
    sendJson,
    type MessagingContext,
} from './capture.js'

type AccountParams = {
    Params: {
        accountSid: string
    }
}

const sid = (prefix: string): string => `${prefix}${randomBytes(16).toString('hex')}`

const rfc2822 = (date: Date): string => date.toUTCString().replace('GMT', '+0000')

const twilioError = (reply: FastifyReply, status: number, code: number, message: string): FastifyReply => sendJson(
    reply, status, {
        code,
        message,
        more_info: `https://www.twilio.com/docs/errors/${code}`,
        status,
    })

const looksLikePhone = (value: string): boolean => /^\+?[1-9]\d{6,14}$/.test(value.replace(/[\s()-]/g, ''))

const addressOf = (value: string): string => value.replace(/^(whatsapp|messenger|rcs):/i, '')

export const registerTwilio = (app: FastifyInstance, context: MessagingContext) => {
    app.register(async (scope) => {
        scope.post<AccountParams>('/2010-04-01/Accounts/:accountSid/Messages.json', PROVIDER_ROUTE,
            async (request, reply) => {
                const accountSid = request.params.accountSid
                const credentials = basicAuth(request)

                if (credentials === null || credentials.password === ''
                    || (credentials.user !== accountSid && ! credentials.user.startsWith('SK'))) {
                    return twilioError(reply, 401, 20003, 'Authenticate')
                }

                const form = formOf(request)
                const to = form.get('To') ?? ''
                const from = form.get('From') ?? ''
                const body = form.get('Body') ?? ''
                const media = form.getAll('MediaUrl')
                const serviceSid = form.get('MessagingServiceSid') ?? ''
                const contentSid = form.get('ContentSid') ?? ''

                if (to === '') {
                    return twilioError(reply, 400, 21604, 'A \'To\' phone number is required.')
                }

                if (from === '' && serviceSid === '') {
                    return twilioError(reply, 400, 21603, 'A \'From\' phone number is required.')
                }

                if (body === '' && media.length === 0 && contentSid === '') {
                    return twilioError(reply, 400, 21602, 'Message body is required.')
                }

                if (! looksLikePhone(addressOf(to))) {
                    return twilioError(reply, 400, 21211, `Invalid 'To' Phone Number: ${to}`)
                }

                if ([...body].length > 1600) {
                    return twilioError(reply, 400, 21617, 'The concatenated message body exceeds the 1600 character '
                        + 'limit.')
                }

                const fault = await context.fault([to])

                if (fault === 'auth') {
                    return twilioError(reply, 401, 20003, 'Authenticate')
                }

                if (fault === 'tempfail') {
                    return twilioError(reply, 429, 20429, 'Too Many Requests')
                }

                if (fault === 'reject') {
                    return twilioError(reply, 400, 21211, `Invalid 'To' Phone Number: ${to}`)
                }

                let variables: unknown

                try {
                    variables = JSON.parse(form.get('ContentVariables') ?? 'null')
                } catch {
                    return twilioError(reply, 400, 21656, 'The ContentVariables Parameter is invalid.')
                }

                const messageSid = sid('SM')
                const now = new Date()
                const parameters = Object.fromEntries([...new Set(form.keys())]
                    .filter((key) => ! ['To', 'From', 'Body', 'MediaUrl', 'ContentSid', 'ContentVariables']
                        .includes(key))
                    .map((key) => [key, form.getAll(key).length > 1 ? form.getAll(key) : form.get(key)]))

                await context.capture({
                    kind: 'sms',
                    channel: 'twilio',
                    from: from === '' ? serviceSid : from,
                    to: [to],
                    title: body === '' ? `Content template ${contentSid}` : body,
                    text: body,
                    meta: {
                        sms: {
                            text: body,
                            media,
                        },
                        api: apiMeta({
                            operation: 'Messages.create',
                            messageId: messageSid,
                            account: accountSid,
                            template: contentSid === ''
                                ? null
                                : {
                                    id: contentSid,
                                    variables,
                                    rendered: false,
                                },
                            options: parameters,
                        }),
                        request: requestMeta(request),
                    },
                    raw: rawBody(request),
                }, request)

                const uri = `/2010-04-01/Accounts/${accountSid}/Messages/${messageSid}`

                return sendJson(reply, 201, {
                    account_sid: accountSid,
                    api_version: '2010-04-01',
                    body,
                    date_created: rfc2822(now),
                    date_sent: null,
                    date_updated: rfc2822(now),
                    direction: 'outbound-api',
                    error_code: null,
                    error_message: null,
                    from: from === '' ? null : from,
                    messaging_service_sid: serviceSid === '' ? null : serviceSid,
                    num_media: String(media.length),
                    num_segments: String(Math.max(1, analyzeSms(body).parts)),
                    price: null,
                    price_unit: 'USD',
                    sid: messageSid,
                    status: serviceSid === '' ? 'queued' : 'accepted',
                    subresource_uris: {
                        media: `${uri}/Media.json`,
                    },
                    to,
                    uri: `${uri}.json`,
                })
            })
    })
}
