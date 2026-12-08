import type { FastifyInstance } from 'fastify'
import type { Inbox } from '../inbox.js'
import { parseRawEntity, type RawEntity, type RawHeaders } from '../mail/mime.js'
import type { MessageFilter, StoredMessage } from '../store/store.js'

type MailhogPath = {
    Relays: null
    Mailbox: string
    Domain: string
    Params: string
}

type MailhogContent = {
    Headers: RawHeaders
    Body: string
    Size: number
    MIME: {
        Parts: MailhogContent[]
    } | null
}

export type MailhogMessage = {
    ID: string
    From: MailhogPath
    To: MailhogPath[]
    Content: MailhogContent
    Created: string
    MIME: {
        Parts: MailhogContent[]
    } | null
    Raw: {
        From: string
        To: string[]
        Data: string
        Helo: string
    }
}

const toPath = (address: string): MailhogPath => {
    const at = address.lastIndexOf('@')

    return {
        Relays: null,
        Mailbox: at === -1 ? address : address.slice(0, at),
        Domain: at === -1 ? '' : address.slice(at + 1),
        Params: '',
    }
}

const toContent = (entity: RawEntity): MailhogContent => ({
    Headers: entity.headers,
    Body: entity.body,
    Size: entity.size,
    MIME: entity.parts === null ? null : {
        Parts: entity.parts.map(toContent),
    },
})

export const toMailhogMessage = (message: StoredMessage, raw: Buffer): MailhogMessage => {
    const data = raw.toString('utf8')
    const entity = parseRawEntity(data)
    const content = toContent(entity)

    return {
        ID: message.id,
        From: toPath(message.envelopeFrom),
        To: message.envelopeTo.map(toPath),
        Content: {
            Headers: content.Headers,
            Body: content.Body,
            Size: raw.length,
            MIME: null,
        },
        Created: new Date(message.createdAt).toISOString(),
        MIME: content.MIME,
        Raw: {
            From: message.envelopeFrom,
            To: message.envelopeTo,
            Data: data,
            Helo: message.helo,
        },
    }
}

const integer = (value: string | undefined, fallback: number, max = 100000): number => {
    const parsed = Number.parseInt(value ?? '', 10)

    return Number.isFinite(parsed) && parsed >= 0 ? Math.min(parsed, max) : fallback
}

export const registerMailhogApi = (app: FastifyInstance, inbox: Inbox) => {
    const store = inbox.store
    const page = (filter: MessageFilter, start: number, limit: number) => {
        const result = store.list({
            ...filter,
            kind: 'email',
            offset: start,
            limit,
        })
        const items = result.messages
            .map((message) => {
                const raw = store.raw(message.id)

                return raw === null ? null : toMailhogMessage(message, raw)
            })
            .filter((item): item is MailhogMessage => item !== null)

        return {
            total: result.total,
            count: items.length,
            start,
            items,
        }
    }

    const one = (id: string) => {
        const message = store.get(id)
        const raw = store.raw(id)

        return message === null || raw === null || message.kind !== 'email' ? null : toMailhogMessage(message, raw)
    }

    const removeOne = (id: string): boolean => {
        const removed = store.remove([id]) > 0

        if (removed) {
            inbox.emit({
                type: 'deleted',
                ids: [id],
            })
        }

        return removed
    }

    const removeAll = () => {
        inbox.emit({
            type: 'deleted',
            ids: store.clear(),
        })
    }

    app.get('/api/v1/messages', async () => page({}, 0, 1000000).items)

    app.delete('/api/v1/messages', async (_request, reply) => {
        removeAll()

        return reply.code(200).send()
    })

    app.get<{
        Params: {
            id: string
        }
    }>('/api/v1/messages/:id', async (request, reply) => {
        const message = one(request.params.id)

        return message === null ? reply.code(404).send() : message
    })

    app.delete<{
        Params: {
            id: string
        }
    }>('/api/v1/messages/:id', async (request, reply) => reply.code(removeOne(request.params.id) ? 200 : 404).send())

    app.get<{
        Params: {
            id: string
        }
    }>('/api/v1/messages/:id/download', async (request, reply) => {
        const raw = store.raw(request.params.id)

        if (raw === null) {
            return reply.code(404).send()
        }

        return reply
            .header('Content-Type', 'message/rfc822')
            .header('Content-Disposition', `attachment; filename="${request.params.id}.eml"`)
            .send(raw)
    })

    app.get<{
        Querystring: {
            start?: string
            limit?: string
        }
    }>('/api/v2/messages', async (request) => page({}, integer(request.query.start, 0),
        integer(request.query.limit, 50)))

    app.get<{
        Querystring: {
            kind?: string
            query?: string
            start?: string
            limit?: string
        }
    }>('/api/v2/search', async (request, reply) => {
        const query = request.query.query ?? ''
        const filters: Record<string, MessageFilter> = {
            from: {
                from: query,
            },
            to: {
                to: query,
            },
            containing: {
                containing: query,
            },
        }
        const filter = filters[request.query.kind ?? '']

        if (filter === undefined) {
            return reply.code(400).send({
                error: 'kind must be one of from, to, containing',
            })
        }

        return page(filter, integer(request.query.start, 0), integer(request.query.limit, 50))
    })
}
