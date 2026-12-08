import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { fromApns, PUSH_LIMITS, pushBody, pushContent, pushTitle } from '../messaging/push.js'
import {
    apiMeta,
    bearerToken,
    headerValues,
    jsonOf,
    PROVIDER_ROUTE,
    rawBody,
    requestMeta,
    type MessagingContext,
} from './capture.js'

type DeviceParams = {
    Params: {
        token: string
    }
}

const PUSH_TYPES = ['alert', 'background', 'location', 'voip', 'complication', 'fileprovider', 'mdm', 'liveactivity',
    'pushtotalk', 'widgets', 'controls']

const apnsError = (reply: FastifyReply, status: number, reason: string, id: string): FastifyReply => reply.code(status)
    .header('apns-id', id)
    .header('content-type', 'application/json')
    .send(JSON.stringify(status === 410
        ? {
            reason,
            timestamp: Date.now(),
        }
        : {
            reason,
        }))

const hasClientCertificate = (socket: unknown): boolean => {
    const peer = (socket as {
        getPeerCertificate?: () => Record<string, unknown>
    }).getPeerCertificate?.()

    return peer !== undefined && Object.keys(peer).length > 0
}

export const registerApns = (app: FastifyInstance, context: MessagingContext) => {
    app.register(async (scope) => {
        scope.post<DeviceParams>('/3/device/:token', PROVIDER_ROUTE, async (request, reply) => {
            const headers = headerValues(request)
            const id = headers['apns-id'] ?? randomUUID()
            const token = request.params.token
            const topic = headers['apns-topic'] ?? ''
            const pushType = headers['apns-push-type'] ?? 'alert'
            const usesToken = bearerToken(request) !== null

            if (request.raw.httpVersionMajor !== 2) {
                return apnsError(reply, 400, 'BadRequest: APNs accepts only HTTP/2', id)
            }

            if (! usesToken && ! hasClientCertificate(request.raw.socket)) {
                return apnsError(reply, 403, 'MissingProviderToken', id)
            }

            if (usesToken && topic === '') {
                return apnsError(reply, 400, 'MissingTopic', id)
            }

            if (! /^[0-9a-f]{64,200}$/i.test(token)) {
                return apnsError(reply, 400, 'BadDeviceToken', id)
            }

            if (! PUSH_TYPES.includes(pushType)) {
                return apnsError(reply, 400, 'InvalidPushType', id)
            }

            const raw = rawBody(request)

            if (raw.length === 0) {
                return apnsError(reply, 400, 'PayloadEmpty', id)
            }

            const limit = pushType === 'voip' ? 5120 : PUSH_LIMITS.apns

            if (raw.length > limit) {
                return apnsError(reply, 413, 'PayloadTooLarge', id)
            }

            const payload = jsonOf(request)

            if (payload === null) {
                return apnsError(reply, 400, 'BadRequest', id)
            }

            const fault = await context.fault([token])

            if (fault === 'auth') {
                return apnsError(reply, 403, 'InvalidProviderToken', id)
            }

            if (fault === 'tempfail') {
                return apnsError(reply, 429, 'TooManyRequests', id)
            }

            if (fault === 'reject') {
                return apnsError(reply, 410, 'Unregistered', id)
            }

            const view = fromApns(payload)
            const data = Object.fromEntries(Object.entries(payload).filter(([key]) => key !== 'aps'))
            const views = {
                ios: view,
            }
            const content = pushContent(views, data, raw.length, limit, pushType !== 'background' || view.silent
                ? []
                : [{
                    id: 'background-alert',
                    level: 'warning',
                    platform: 'ios',
                    title: 'Background push with visible content',
                    detail: 'apns-push-type is background, but the payload has an alert; iOS will not show it.',
                }])

            await context.capture({
                kind: 'push',
                channel: 'apns',
                from: topic,
                to: [token],
                title: pushTitle(views),
                text: pushBody(views),
                meta: {
                    push: content,
                    api: apiMeta({
                        operation: '/3/device',
                        messageId: id,
                        account: topic,
                        options: Object.fromEntries(Object.entries({
                            pushType,
                            priority: headers['apns-priority'],
                            expiration: headers['apns-expiration'],
                            collapseId: headers['apns-collapse-id'],
                            authentication: usesToken ? 'token' : 'certificate',
                            environment: /sandbox|development/.test(request.hostname) ? 'development' : 'production',
                        }).filter(([, value]) => value !== undefined)),
                    }),
                    request: requestMeta(request),
                },
                raw,
            }, request)

            return reply.code(200)
                .header('apns-id', id)
                .header('apns-unique-id', randomUUID())
                .send()
        })
    })
}
