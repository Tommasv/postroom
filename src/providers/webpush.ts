import { randomBytes, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { fromWebPush, PUSH_LIMITS, pushBody, pushContent, pushTitle } from '../messaging/push.js'
import { decryptWebPush, verifyVapid } from '../messaging/webpush.js'
import {
    apiMeta,
    headerValues,
    PROVIDER_ROUTE,
    rawBody,
    requestMeta,
    sendJson,
    type MessagingContext,
} from './capture.js'

type SubscriptionParams = {
    Params: {
        id: string
    }
}

export const newSubscriptionId = (): string => randomBytes(18).toString('base64url')

const pushError = (reply: FastifyReply, status: number, reason: string): FastifyReply => sendJson(reply, status, {
    code: status,
    errno: status,
    error: reason,
    message: reason,
})

export const registerWebPush = (app: FastifyInstance, context: MessagingContext) => {
    app.register(async (scope) => {
        scope.post<SubscriptionParams>('/push/:id', PROVIDER_ROUTE, async (request, reply) => {
            const subscription = context.webPushKeys(request.params.id)
            const headers = headerValues(request)

            if (subscription === null) {
                return pushError(reply, 404, 'Subscription not found or expired')
            }

            const ttl = headers.ttl

            if (ttl === undefined || ! /^\d+$/.test(ttl)) {
                return pushError(reply, 400, 'Missing or invalid TTL header')
            }

            const origin = `${request.protocol}://${request.host}`
            const vapid = verifyVapid(headers, origin)

            if (! vapid.ok) {
                return pushError(reply, headers.authorization === undefined ? 401 : 403, vapid.reason)
            }

            if (subscription.applicationServerKey !== null
                && subscription.applicationServerKey.replace(/=+$/, '') !== vapid.publicKey) {
                return pushError(reply, 403, 'The VAPID key differs from the applicationServerKey of the subscription')
            }

            const body = rawBody(request)

            if (body.length > 4096) {
                return pushError(reply, 413, 'Payload too large')
            }

            let payload = ''

            if (body.length > 0) {
                try {
                    payload = decryptWebPush(subscription.keys, body, headers).toString('utf8')
                } catch (error) {
                    return pushError(reply, 400, `Cannot decrypt the payload: ${(error as Error).message}`)
                }
            }

            const fault = await context.fault([request.params.id])

            if (fault === 'auth') {
                return pushError(reply, 403, 'Invalid VAPID credentials')
            }

            if (fault === 'tempfail') {
                return pushError(reply, 429, 'Too many requests')
            }

            if (fault === 'reject') {
                return pushError(reply, 410, 'Subscription has expired or was unsubscribed')
            }

            const id = randomUUID()
            const { view, data } = fromWebPush(payload)
            const views = {
                web: view,
            }

            await context.capture({
                kind: 'push',
                channel: 'webpush',
                from: vapid.subject,
                to: [subscription.label === '' ? request.params.id : subscription.label],
                title: pushTitle(views),
                text: pushBody(views),
                meta: {
                    push: pushContent(views, data, Buffer.byteLength(payload), PUSH_LIMITS.webpush),
                    api: apiMeta({
                        operation: 'push',
                        messageId: id,
                        account: vapid.subject,
                        options: {
                            subscription: request.params.id,
                            ttl: Number(ttl),
                            urgency: headers.urgency ?? 'normal',
                            topic: headers.topic ?? null,
                            encoding: headers['content-encoding'] ?? null,
                            vapidKey: vapid.publicKey,
                        },
                    }),
                    request: requestMeta(request),
                },
                raw: Buffer.from(payload),
            }, request)

            return reply.code(201)
                .header('location', `${origin}/push/messages/${id}`)
                .send()
        })
    })
}
