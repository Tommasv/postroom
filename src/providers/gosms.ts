import { randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { analyzeSms } from '../messaging/sms.js'
import {
    apiMeta,
    bearerToken,
    jsonOf,
    PROVIDER_ROUTE,
    rawBody,
    requestMeta,
    sendJson,
    type MessagingContext,
} from './capture.js'
import { multipartBody } from './http.js'

let nextId = 1000

const violation = (reply: FastifyReply, path: string, message: string): FastifyReply => sendJson(reply, 400, {
    type: 'https://tools.ietf.org/html/rfc2616#section-10',
    title: 'An error occurred',
    detail: `${path}: ${message}`,
    violations: [{
        propertyPath: path,
        title: message,
        message,
    }],
})

const accessDenied = (reply: FastifyReply): FastifyReply => sendJson(reply, 401, {
    error: 'access_denied',
    error_description: 'OAuth2 authentication required',
})

const recipientsOf = (value: unknown): string[] => {
    if (typeof value === 'string') {
        return [value]
    }

    if (Array.isArray(value)) {
        return value.filter((entry): entry is string => typeof entry === 'string')
    }

    if (typeof value === 'object' && value !== null) {
        return Object.values(value).flatMap(recipientsOf)
    }

    return []
}

const tokenOf = (request: FastifyRequest): string | null => bearerToken(request)
    ?? ((request.query as Record<string, string | undefined>).access_token ?? null)

const normalize = (number: string): string => number.replace(/[\s()-]/g, '')

const isValid = (number: string): boolean => /^(\+|00)?[1-9]\d{8,14}$/.test(normalize(number))

export const registerGoSms = (app: FastifyInstance, context: MessagingContext) => {
    app.register(async (scope) => {
        const token = async (request: FastifyRequest, reply: FastifyReply) => {
            const form = await multipartBody(request)
            const params = {
                ...Object.fromEntries([...form?.entries() ?? []].map(([key, value]) => [key, String(value)])),
                ...jsonOf(request),
                ...request.query as Record<string, string>,
            }

            if (params.grant_type !== 'client_credentials' || ! params.client_id || ! params.client_secret) {
                return sendJson(reply, 400, {
                    error: 'invalid_request',
                    error_description: 'The grant type was not specified in the request',
                })
            }

            if (await context.fault([]) === 'auth') {
                return sendJson(reply, 400, {
                    error: 'invalid_client',
                    error_description: 'The client credentials are invalid',
                })
            }

            return sendJson(reply, 200, {
                access_token: randomBytes(32).toString('base64url'),
                expires_in: 3600,
                token_type: 'bearer',
                scope: 'user',
            })
        }

        scope.get('/oauth/v2/token', PROVIDER_ROUTE, token)
        scope.post('/oauth/v2/token', PROVIDER_ROUTE, token)

        const organization = async (request: FastifyRequest, reply: FastifyReply) => tokenOf(request) === null
            ? accessDenied(reply)
            : sendJson(reply, 200, {
                currentCredit: 1000,
                invoicingType: 'Prepaid',
                currency: 'CZK',
                channels: [{
                    id: 1,
                    name: 'Postroom',
                    sourceNumber: 'Postroom',
                }],
            })

        scope.get('/api/v1', PROVIDER_ROUTE, organization)
        scope.get('/api/v1/', PROVIDER_ROUTE, organization)

        const send = (test: boolean) => async (request: FastifyRequest, reply: FastifyReply) => {
            if (tokenOf(request) === null) {
                return accessDenied(reply)
            }

            const body = jsonOf(request)

            if (body === null) {
                return violation(reply, 'body', 'Invalid JSON.')
            }

            const message = typeof body.message === 'string' ? body.message : ''
            const given = [...new Set(recipientsOf(body.recipients).map((recipient) => recipient.trim()))]
            const valid = [...new Set(given.filter(isValid).map(normalize))]
            const invalid = given.filter((recipient) => ! isValid(recipient))

            if (message.trim() === '') {
                return violation(reply, 'message', 'This value should not be blank.')
            }

            if (typeof body.channel !== 'number') {
                return violation(reply, 'channel', 'This value should not be blank.')
            }

            if (valid.length === 0) {
                return violation(reply, 'recipients', 'Message does not contain any valid recipient.')
            }

            if (typeof body.expectedSendStart === 'string' && new Date(body.expectedSendStart).getTime() < Date.now()) {
                return violation(reply, 'expectedSendStart', 'Message cannot be sent to the past.')
            }

            const analysis = analyzeSms(message)
            const stats = {
                price: Number((analysis.parts * valid.length * 1.2).toFixed(2)),
                currency: 'CZK',
                hasDiacritics: analysis.unicodeCharacters.length > 0,
                smsCount: analysis.parts * valid.length,
                messagePartsCount: analysis.parts,
                recipientsCount: valid.length,
                numberTypes: {
                    mobile: valid.length,
                },
            }

            if (test) {
                return sendJson(reply, 200, {
                    messageType: 'SMS',
                    message: {
                        fulltext: message,
                        parts: [message],
                    },
                    channel: body.channel,
                    stats,
                    sendingInfo: {
                        status: 'CONCEPT',
                        expectedSendStart: body.expectedSendStart ?? new Date().toISOString(),
                    },
                })
            }

            const fault = await context.fault(valid)

            if (fault === 'auth') {
                return accessDenied(reply)
            }

            if (fault === 'tempfail') {
                return sendJson(reply, 429, {
                    error: 'too_many_requests',
                    error_description: 'Too many requests, try again later',
                })
            }

            if (fault === 'reject') {
                return violation(reply, 'recipients', `Blocked recipients: ${valid.join(', ')}`)
            }

            const id = nextId++

            await context.capture({
                kind: 'sms',
                channel: 'gosms',
                from: `channel ${body.channel}`,
                to: valid,
                title: message,
                text: message,
                meta: {
                    sms: {
                        text: message,
                    },
                    api: apiMeta({
                        operation: 'messages',
                        messageId: String(id),
                        options: {
                            channel: body.channel,
                            expectedSendStart: body.expectedSendStart ?? null,
                            invalidRecipients: invalid,
                        },
                    }),
                    request: requestMeta(request),
                },
                raw: rawBody(request),
            }, request)

            return sendJson(reply, 201, {
                recipients: {
                    invalid,
                },
                link: `api/v1/messages/${id}`,
            })
        }

        scope.post('/api/v1/messages', PROVIDER_ROUTE, send(false))
        scope.post('/api/v1/messages/test', PROVIDER_ROUTE, send(true))
    })
}
