import type { FastifyRequest } from 'fastify'
import type { SubscriptionKeys } from '../messaging/webpush.js'

export { bearerToken, PROVIDER_ROUTE, sendJson } from './http.js'

export type CapturedKind = 'sms' | 'push'

export type ApiMeta = {
    operation: string
    messageId: string
    account: string | null
    template: {
        id: string
        variables: unknown
        rendered: boolean
    } | null
    tags: string[]
    metadata: Record<string, string>
    batch: {
        id: string
        index: number
        size: number
    } | null
    options: Record<string, unknown>
}

export const apiMeta = (values: Pick<ApiMeta, 'operation' | 'messageId'> & Partial<ApiMeta>): ApiMeta => ({
    account: null,
    template: null,
    tags: [],
    metadata: {},
    batch: null,
    options: {},
    ...values,
})

export const requestMeta = (request: FastifyRequest) => ({
    method: request.method,
    path: request.url.split('?')[0],
    headers: visibleHeaders(request),
})

export type CapturedMessage = {
    kind: CapturedKind
    channel: string
    from: string
    to: string[]
    title: string
    text: string
    meta: Record<string, unknown>
    raw: Buffer
}

export type WebPushSubscription = {
    keys: SubscriptionKeys
    applicationServerKey: string | null
    label: string
    createdAt: number
}

export type ProviderFault = 'reject' | 'tempfail' | 'auth'

export type MessagingContext = {
    capture: (message: CapturedMessage, request: FastifyRequest) => Promise<string>
    fault: (recipients: string[]) => Promise<ProviderFault | null>
    webPushKeys: (id: string) => WebPushSubscription | null
}

const HIDDEN_HEADERS = new Set(['authorization', 'cookie', 'x-goog-api-key', 'host', 'connection', 'content-length',
    'accept-encoding'])

export const visibleHeaders = (request: FastifyRequest): Record<string, string> => Object.fromEntries(
    Object.entries(request.headers)
        .filter(([name]) => ! HIDDEN_HEADERS.has(name.toLowerCase()) && ! name.startsWith(':'))
        .map(([name, value]) => [name, Array.isArray(value) ? value.join(', ') : String(value ?? '')]),
)

export const headerValues = (request: FastifyRequest): Record<string, string> => Object.fromEntries(
    Object.entries(request.headers).map(([name, value]) => [name.toLowerCase(),
        Array.isArray(value) ? value.join(', ') : String(value ?? '')]),
)

export const rawBody = (request: FastifyRequest): Buffer => {
    const body = request.body

    if (Buffer.isBuffer(body)) {
        return body
    }

    if (typeof body === 'string') {
        return Buffer.from(body)
    }

    return Buffer.from(body === undefined || body === null ? '' : JSON.stringify(body))
}

export const formOf = (request: FastifyRequest): URLSearchParams => {
    const body = request.body

    if (Buffer.isBuffer(body) || typeof body === 'string') {
        return new URLSearchParams(body.toString())
    }

    return new URLSearchParams()
}

export const jsonOf = (request: FastifyRequest): Record<string, unknown> | null => {
    const body = request.body
    let value: unknown = body

    if (Buffer.isBuffer(body) || typeof body === 'string') {
        try {
            value = JSON.parse(body.toString())
        } catch {
            return null
        }
    }

    return typeof value === 'object' && value !== null && ! Array.isArray(value)
        ? value as Record<string, unknown>
        : null
}

export const basicAuth = (request: FastifyRequest): {
    user: string
    password: string
} | null => {
    const match = /^Basic\s+(\S+)$/i.exec(request.headers.authorization ?? '')

    if (match === null) {
        return null
    }

    const decoded = Buffer.from(match[1], 'base64').toString('utf8')
    const separator = decoded.indexOf(':')

    return separator < 0
        ? null
        : {
            user: decoded.slice(0, separator),
            password: decoded.slice(separator + 1),
        }
}
