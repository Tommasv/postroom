import { randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { fromFcm, PUSH_LIMITS, pushBody, pushContent, pushTitle } from '../messaging/push.js'
import {
    apiMeta,
    bearerToken,
    formOf,
    jsonOf,
    PROVIDER_ROUTE,
    rawBody,
    requestMeta,
    sendJson,
    type MessagingContext,
} from './capture.js'

type ProjectParams = {
    Params: {
        project: string
    }
}

const STATUS: Record<number, string> = {
    400: 'INVALID_ARGUMENT',
    401: 'UNAUTHENTICATED',
    404: 'NOT_FOUND',
    429: 'RESOURCE_EXHAUSTED',
}

const fcmError = (reply: FastifyReply, code: number, message: string, errorCode: string | null,
    violation?: string): FastifyReply => sendJson(reply, code, {
    error: {
        code,
        message,
        status: STATUS[code] ?? 'UNKNOWN',
        details: [
            ...(errorCode === null
                ? []
                : [{
                    '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError',
                    errorCode,
                }]),
            ...(violation === undefined
                ? []
                : [{
                    '@type': 'type.googleapis.com/google.rpc.BadRequest',
                    fieldViolations: [{
                        field: violation,
                        description: message,
                    }],
                }]),
        ],
    },
})

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
    && ! Array.isArray(value)

const invalidData = (data: unknown): string | null => {
    if (data === undefined) {
        return null
    }

    if (! isObject(data)) {
        return 'message.data'
    }

    const index = Object.values(data).findIndex((value) => typeof value !== 'string')

    return index < 0 ? null : `message.data[${index}].value`
}

export const registerGoogleOauth = (app: FastifyInstance, context: MessagingContext) => {
    app.register(async (scope) => {
        const token = async (request: FastifyRequest, reply: FastifyReply) => {
            const params = {
                ...Object.fromEntries(formOf(request)),
                ...jsonOf(request),
            }
            const assertion = typeof params.assertion === 'string' ? params.assertion : ''
            const grant = params.grant_type

            if (grant === 'refresh_token' && typeof params.refresh_token === 'string') {
                return sendJson(reply, 200, {
                    access_token: `ya29.postroom-${randomBytes(24).toString('base64url')}`,
                    expires_in: 3599,
                    token_type: 'Bearer',
                })
            }

            if (grant !== 'urn:ietf:params:oauth:grant-type:jwt-bearer' || assertion.split('.').length !== 3) {
                return sendJson(reply, 400, {
                    error: 'invalid_grant',
                    error_description: 'Invalid grant: account not found',
                })
            }

            if (await context.fault([]) === 'auth') {
                return sendJson(reply, 400, {
                    error: 'invalid_grant',
                    error_description: 'Invalid JWT Signature.',
                })
            }

            return sendJson(reply, 200, {
                access_token: `ya29.postroom-${randomBytes(24).toString('base64url')}`,
                expires_in: 3599,
                token_type: 'Bearer',
            })
        }

        scope.post('/token', PROVIDER_ROUTE, token)
        scope.post('/oauth2/v4/token', PROVIDER_ROUTE, token)
    })
}

export const registerFcm = (app: FastifyInstance, context: MessagingContext) => {
    app.register(async (scope) => {
        scope.post<ProjectParams>('/v1/projects/:project/messages::send', PROVIDER_ROUTE, async (request, reply) => {
            if (bearerToken(request) === null) {
                return fcmError(reply, 401, 'Request is missing required authentication credential. Expected OAuth 2 '
                    + 'access token, login cookie or other valid authentication credential.', null)
            }

            const body = jsonOf(request)
            const message = body?.message

            if (! isObject(message)) {
                return fcmError(reply, 400, 'Request contains an invalid argument.', 'INVALID_ARGUMENT', 'message')
            }

            const targets = (['token', 'topic', 'condition'] as const)
                .filter((key) => typeof message[key] === 'string' && message[key] !== '')

            if (targets.length !== 1) {
                return fcmError(reply, 400, 'Recipient of the message is not set.', 'INVALID_ARGUMENT', 'message')
            }

            const dataViolation = invalidData(message.data)

            if (dataViolation !== null) {
                return fcmError(reply, 400, `Invalid value at '${dataViolation}' (TYPE_STRING)`, 'INVALID_ARGUMENT',
                    dataViolation)
            }

            const target = targets[0]
            const recipient = target === 'token' ? String(message.token) : `${target}:${String(message[target])}`
            const payloadBytes = Buffer.byteLength(JSON.stringify(message))

            if (payloadBytes > PUSH_LIMITS.fcm) {
                return fcmError(reply, 400, 'Request contains an invalid argument.', 'INVALID_ARGUMENT', 'message')
            }

            const project = request.params.project

            if (body?.validate_only === true) {
                return sendJson(reply, 200, {
                    name: `projects/${project}/messages/fake_message_id`,
                })
            }

            const fault = await context.fault([recipient])

            if (fault === 'auth') {
                return fcmError(reply, 401, 'Request had invalid authentication credentials. Expected OAuth 2 access '
                    + 'token, login cookie or other valid authentication credential.', 'THIRD_PARTY_AUTH_ERROR')
            }

            if (fault === 'tempfail') {
                return fcmError(reply, 429, 'Quota exceeded for quota metric \'Send requests\'.', 'QUOTA_EXCEEDED')
            }

            if (fault === 'reject') {
                return fcmError(reply, 404, 'Requested entity was not found.', 'UNREGISTERED')
            }

            const name = `projects/${project}/messages/0:${Date.now()}${randomBytes(4).toString('hex')}`
            const { views, data } = fromFcm(message)
            const content = pushContent(views, data, payloadBytes, PUSH_LIMITS.fcm)

            await context.capture({
                kind: 'push',
                channel: 'fcm',
                from: project,
                to: [recipient],
                title: pushTitle(views),
                text: pushBody(views),
                meta: {
                    push: content,
                    api: apiMeta({
                        operation: 'messages:send',
                        messageId: name,
                        account: project,
                        options: Object.fromEntries(Object.entries({
                            target,
                            android: message.android,
                            apns: message.apns,
                            webpush: message.webpush,
                            fcm_options: message.fcm_options,
                        }).filter(([, value]) => value !== undefined)),
                    }),
                    request: requestMeta(request),
                },
                raw: rawBody(request),
            }, request)

            return sendJson(reply, 200, {
                name,
            })
        })
    })
}
