import type { FastifyReply, FastifyRequest } from 'fastify'

declare module 'fastify' {
    interface FastifyContextConfig {
        provider?: boolean
    }
}

export const PROVIDER_ROUTE = {
    config: {
        provider: true,
    },
}

export const bodyOf = (request: FastifyRequest): Buffer => Buffer.isBuffer(request.body)
    ? request.body
    : Buffer.alloc(0)

export const jsonBody = (request: FastifyRequest): unknown => {
    try {
        return JSON.parse(bodyOf(request).toString('utf8')) as unknown
    } catch {
        return undefined
    }
}

export const formBody = (request: FastifyRequest): URLSearchParams => new URLSearchParams(bodyOf(request)
    .toString('utf8'))

export const multipartBody = async (request: FastifyRequest): Promise<FormData | null> => {
    const contentType = request.headers['content-type'] ?? ''

    if (contentType.startsWith('application/x-www-form-urlencoded')) {
        const form = new FormData()

        for (const [key, value] of formBody(request)) {
            form.append(key, value)
        }

        return form
    }

    if (! contentType.startsWith('multipart/form-data')) {
        return null
    }

    try {
        return await new Request('http://postroom.local/', {
            method: 'POST',
            headers: {
                'content-type': contentType,
            },
            body: bodyOf(request),
        }).formData()
    } catch {
        return null
    }
}

export const header = (request: FastifyRequest, name: string): string => {
    const value = request.headers[name]

    return Array.isArray(value) ? value[0] ?? '' : value ?? ''
}

export const basicPassword = (request: FastifyRequest): string | null => {
    const match = /^Basic\s+(.+)$/i.exec(header(request, 'authorization'))

    if (match === null) {
        return null
    }

    const decoded = Buffer.from(match[1], 'base64').toString('utf8')
    const separator = decoded.indexOf(':')

    return separator === -1 ? null : decoded.slice(separator + 1)
}

export const bearerToken = (request: FastifyRequest): string | null => /^Bearer\s+(.+)$/i
    .exec(header(request, 'authorization'))?.[1].trim() ?? null

export const acceptsKey = (allowed: string[] | null, given: string | null): boolean => given !== null
    && given !== '' && (allowed === null || allowed.includes(given))

export const sendJson = (reply: FastifyReply, status: number, body: unknown, headers: Record<string, string> = {}) =>
    reply.code(status).headers({
        'content-type': 'application/json; charset=utf-8',
        ...headers,
    }).send(JSON.stringify(body))
