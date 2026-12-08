import { randomBytes, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { analyzeSms } from '../messaging/sms.js'
import {
    apiMeta,
    basicAuth,
    bearerToken,
    formOf,
    jsonOf,
    PROVIDER_ROUTE,
    rawBody,
    requestMeta,
    sendJson,
    type MessagingContext,
} from './capture.js'

const SMS_FIELDS = ['api_key', 'api_secret', 'sig', 'from', 'to', 'text', 'type']

const smsParams = (request: FastifyRequest): Record<string, string> => {
    const values: Record<string, string> = {}
    const query = request.query as Record<string, unknown>
    const json = jsonOf(request)
    const sources: Array<Record<string, unknown>> = [
        query,
        json ?? Object.fromEntries(formOf(request)),
    ]

    for (const source of sources) {
        for (const [key, value] of Object.entries(source)) {
            if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
                values[key.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase().replace(/_/g, '-')] = String(value)
            }
        }
    }

    return values
}

const smsResult = (reply: FastifyReply, status: string, errorText: string, to = ''): FastifyReply => sendJson(reply,
    200, {
        'message-count': '1',
        messages: [{
            to,
            status,
            'error-text': errorText,
        }],
    })

const problem = (reply: FastifyReply, status: number, type: string, title: string, detail: string): FastifyReply => {
    const id = randomUUID()

    return reply.code(status)
        .header('content-type', 'application/problem+json')
        .send(JSON.stringify({
            type: `https://developer.vonage.com/api-errors${type}`,
            title,
            detail,
            instance: id,
        }))
}

const looksLikePhone = (value: string): boolean => /^\+?[1-9]\d{6,14}$/.test(value.replace(/[\s()-]/g, ''))

const messageId = (): string => randomBytes(9).toString('hex').toUpperCase()

export const registerVonage = (app: FastifyInstance, context: MessagingContext) => {
    app.register(async (scope) => {
        scope.post('/sms/json', PROVIDER_ROUTE, async (request, reply) => {
            const params = smsParams(request)
            const credentials = basicAuth(request)
            const key = credentials?.user ?? params['api-key'] ?? ''
            const secret = credentials?.password ?? params['api-secret'] ?? params.sig ?? ''
            const authorized = key !== '' && secret !== ''

            if (! authorized) {
                return smsResult(reply, '2', 'Missing api_key')
            }

            const to = params.to ?? ''
            const from = params.from ?? ''
            const text = params.text ?? ''

            if (to === '' || from === '' || (text === '' && params.type !== 'binary')) {
                return smsResult(reply, '2', `Missing ${to === '' ? 'to' : from === '' ? 'from' : 'text'}`, to)
            }

            if (! looksLikePhone(to)) {
                return smsResult(reply, '3', 'Invalid to address', to)
            }

            const fault = await context.fault([to])

            if (fault === 'auth') {
                return smsResult(reply, '4', 'Bad Credentials', to)
            }

            if (fault === 'tempfail') {
                return smsResult(reply, '1', 'Throughput Rate Exceeded - please wait [ 1000 ] and retry', to)
            }

            if (fault === 'reject') {
                return smsResult(reply, '6', 'Unroutable message - rejected', to)
            }

            const parts = Math.max(1, analyzeSms(text, params.type === 'unicode').parts)
            const ids = Array.from({
                length: parts,
            }, messageId)
            const extra = Object.fromEntries(Object.entries(params)
                .filter(([name]) => ! SMS_FIELDS.includes(name.replace(/-/g, '_'))))

            await context.capture({
                kind: 'sms',
                channel: 'vonage',
                from,
                to: [to],
                title: text,
                text,
                meta: {
                    sms: {
                        text,
                        type: params.type ?? 'text',
                    },
                    api: apiMeta({
                        operation: 'SMS API',
                        messageId: ids[0],
                        account: key,
                        options: extra,
                    }),
                    request: requestMeta(request),
                },
                raw: rawBody(request),
            }, request)

            return sendJson(reply, 200, {
                'message-count': String(parts),
                messages: ids.map((id) => ({
                    to: to.replace(/^\+/, ''),
                    'message-id': id,
                    status: '0',
                    'remaining-balance': '10.00000000',
                    'message-price': '0.03330000',
                    network: '23003',
                    ...(params['client-ref'] === undefined
                        ? {}
                        : {
                            'client-ref': params['client-ref'],
                        }),
                })),
            })
        })

        scope.post('/v1/messages', PROVIDER_ROUTE, async (request, reply) => {
            const credentials = basicAuth(request)
            const token = bearerToken(request)

            if ((credentials === null || credentials.password === '') && token === null) {
                return problem(reply, 401, '#unauthorized', 'Unauthorized',
                    'You did not provide correct credentials.')
            }

            const body = jsonOf(request)

            if (body === null) {
                return problem(reply, 422, '#invalid-params', 'Invalid params', 'The request body is not JSON.')
            }

            const to = typeof body.to === 'string' ? body.to : ''
            const from = typeof body.from === 'string' ? body.from : ''
            const text = typeof body.text === 'string' ? body.text : ''

            if (body.channel !== 'sms') {
                return problem(reply, 422, '#invalid-params', 'Invalid params',
                    'Postroom captures only the sms channel of the Messages API.')
            }

            if (body.message_type !== 'text' || to === '' || from === '' || text === '') {
                return problem(reply, 422, '#invalid-params', 'Invalid params',
                    'The value of one or more parameters is invalid: message_type, to, from and text are required.')
            }

            const fault = await context.fault([to])

            if (fault === 'auth') {
                return problem(reply, 401, '#unauthorized', 'Unauthorized',
                    'You did not provide correct credentials.')
            }

            if (fault === 'tempfail') {
                return problem(reply, 429, '#throttled', 'Rate Limit Hit',
                    'Please wait, then retry your request')
            }

            if (fault === 'reject') {
                return problem(reply, 422, '#invalid-params', 'Invalid params',
                    `The value of one or more parameters is invalid: to ${to} is not a reachable number.`)
            }

            const uuid = randomUUID()
            const extra = Object.fromEntries(Object.entries(body).filter(([name]) => ! ['text', 'to', 'from']
                .includes(name)))

            await context.capture({
                kind: 'sms',
                channel: 'vonage',
                from,
                to: [to],
                title: text,
                text,
                meta: {
                    sms: {
                        text,
                        type: (body.sms as Record<string, unknown> | undefined)?.encoding_type ?? 'text',
                    },
                    api: apiMeta({
                        operation: 'Messages API',
                        messageId: uuid,
                        options: extra,
                    }),
                    request: requestMeta(request),
                },
                raw: rawBody(request),
            }, request)

            return sendJson(reply, 202, {
                message_uuid: uuid,
            })
        })
    })
}
