import { timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify'
import type { Caniemail } from '../checks/caniemail.js'
import {
    caniemailWithProfile,
    clientsWithProfile,
    parseSeznamProfile,
    SEZNAM_TESTS,
    seznamTestEmail,
} from '../checks/seznam.js'
import { reportToMarkdown } from '../checks/markdown.js'
import { fixOutlook, OUTLOOK_FIXES, type OutlookFixId } from '../checks/outlook-fix.js'
import { findInTemplates, parseTemplateFolders } from '../templates.js'
import type { Report } from '../checks/report.js'
import type { Credentials } from '../config.js'
import type { Faults, Inbox, InboxEvent } from '../inbox.js'
import { diffLines } from '../mail/diff.js'
import { extractCodes, extractLinks } from '../mail/extract.js'
import { htmlToMessage, looksLikeHtml } from '../mail/import.js'
import { parseMessage, readAttachment, readAttachmentByCid } from '../mail/parse.js'
import { renderPreview, type ImageMode } from '../preview/render.js'
import { textDetail } from '../messaging/detail.js'
import type { MessagingContext } from '../providers/capture.js'
import type { ProviderKeys } from '../providers/context.js'
import { registerProviders } from '../providers/index.js'
import type { WebPushSubscriptions } from '../providers/messaging.js'
import { INTERCEPTED_HOSTS } from '../providers/tls.js'
import type { MessageFilter, StoredMessage } from '../store/store.js'
import type { Settings, SettingsValues } from '../settings.js'
import { isAllowedHost } from './hosts.js'
import { registerMailhogApi } from './mailhog.js'

export type HttpOptions = {
    inbox: Inbox
    caniemail: Caniemail
    settings: Settings
    uiDir: string | null
    version: string
    smtpPort: number
    maxImportSize: number
    auth: Credentials | null
    /** Extra Host header patterns for the web UI and API, `*` for any; only checked without `auth`. */
    allowedHosts?: string[]
    apiKeys: ProviderKeys
    messaging: MessagingContext
    subscriptions: WebPushSubscriptions
    authorityPem: string
    tlsPort: number | null
}

type IdParams = {
    Params: {
        id: string
    }
}

type ListQuery = {
    query?: string
    from?: string
    to?: string
    subject?: string
    source?: string
    channel?: string
    kind?: string
    since?: string
    limit?: string
    offset?: string
    timeout?: string
}

const integer = (value: string | undefined, fallback: number, max: number): number => {
    const parsed = Number.parseInt(value ?? '', 10)

    return Number.isFinite(parsed) && parsed >= 0 ? Math.min(parsed, max) : fallback
}

const filterFrom = (query: ListQuery): MessageFilter => ({
    query: query.query,
    from: query.from === '' ? undefined : query.from,
    to: query.to === '' ? undefined : query.to,
    subject: query.subject === '' ? undefined : query.subject,
    source: query.source === '' ? undefined : query.source,
    channel: query.channel === '' ? undefined : query.channel,
    kind: query.kind === 'email' || query.kind === 'sms' || query.kind === 'push' ? query.kind : undefined,
    since: query.since === undefined || query.since === '' ? undefined : new Date(query.since).getTime()
        || Number(query.since),
})

const summary = (message: StoredMessage) => {
    const report = message.report === null ? null : JSON.parse(message.report) as Report

    return {
        id: message.id,
        createdAt: new Date(message.createdAt).toISOString(),
        envelopeFrom: message.envelopeFrom,
        envelopeTo: message.envelopeTo,
        from: message.fromText,
        to: message.toText,
        subject: message.subject,
        snippet: message.snippet,
        size: message.size,
        hasHtml: message.hasHtml,
        attachments: message.attachmentCount,
        read: message.read,
        pinned: message.pinned,
        source: message.source,
        channel: message.channel,
        kind: message.kind,
        score: report?.score ?? null,
        regressed: report?.baseline?.regressed ?? false,
        errors: report?.errors ?? 0,
        warnings: report?.warnings ?? 0,
    }
}

const sourcePatterns = (hosts: string[]): string => hosts
    .filter((host) => ! host.startsWith('['))
    .map((host) => host.includes(':') ? host : `${host}:*`)
    .join(' ')

export const createHttpApp = (options: HttpOptions): FastifyInstance => {
    const app = Fastify({
        logger: false,
        bodyLimit: 1024 * 1024,
    })
    const inbox = options.inbox
    const store = inbox.store

    if (options.auth === null) {
        const allowedHosts = options.allowedHosts ?? []

        app.addHook('onRequest', async (request, reply) => {
            const host = request.headers.host

            if (
                request.url === '/api/health'
                || request.routeOptions.config.provider === true
                || isAllowedHost(host, [...options.settings.localHosts(), ...allowedHosts])
            ) {
                return
            }

            return reply.code(403).send({
                error: `Host "${String(host)}" is not allowed. Add it to POSTROOM_ALLOWED_HOSTS or set POSTROOM_AUTH.`,
            })
        })
    }

    if (options.auth !== null) {
        const expected = Buffer.from(`Basic ${Buffer.from(`${options.auth.user}:${options.auth.password}`)
            .toString('base64')}`)

        app.addHook('onRequest', async (request, reply) => {
            const given = Buffer.from(request.headers.authorization ?? '')
            const valid = given.length === expected.length && timingSafeEqual(given, expected)

            if (valid || request.url === '/api/health' || request.routeOptions.config.provider === true) {
                return
            }

            return reply.code(401)
                .header('WWW-Authenticate', 'Basic realm="Postroom", charset="UTF-8"')
                .send({
                    error: 'Authentication required',
                })
        })
    }

    app.get('/api/health', async () => ({
        status: 'ok',
    }))

    app.get('/api/info', async () => ({
        name: 'Postroom',
        version: options.version,
        smtpPort: options.smtpPort,
        tlsPort: options.tlsPort,
        interceptedHosts: INTERCEPTED_HOSTS,
        caniemailUpdatedAt: options.caniemail.updatedAt,
        localHosts: options.settings.localHosts(),
        clients: clientsWithProfile(options.settings.seznamProfile()).map((client) => ({
            id: client.id,
            name: client.name,
            hasData: client.hasData,
            dataNote: client.dataNote,
            darkMode: client.darkMode,
        })),
    }))

    app.get<{
        Querystring: ListQuery
    }>('/api/messages', async (request) => {
        const result = store.list({
            ...filterFrom(request.query),
            limit: integer(request.query.limit, 50, 1000),
            offset: integer(request.query.offset, 0, 1000000),
        })

        return {
            total: result.total,
            messages: result.messages.map(summary),
        }
    })

    app.get<{
        Querystring: ListQuery
    }>('/api/messages/wait', async (request, reply) => {
        const message = await inbox.waitFor(filterFrom(request.query),
            integer(request.query.timeout, 10000, 120000))

        if (message === null) {
            return reply.code(408).send({
                error: 'No matching message arrived in time',
            })
        }

        return summary(message)
    })

    app.get<IdParams>('/api/messages/:id', async (request, reply) => {
        const message = store.get(request.params.id)
        const raw = store.raw(request.params.id)

        if (message === null || raw === null) {
            return reply.code(404).send({
                error: 'Message not found',
            })
        }

        if (message.kind !== 'email') {
            return {
                ...summary(message),
                ...textDetail(message, raw),
            }
        }

        const { from, to, ...parsed } = await parseMessage(raw)

        return {
            ...summary(message),
            ...parsed,
            helo: message.helo,
            api: message.meta === null ? null : JSON.parse(message.meta) as unknown,
            isBaseline: store.isBaseline(message.id),
            fromAddresses: from,
            toAddresses: to,
        }
    })

    app.patch<IdParams & {
        Body: {
            read?: boolean
            pinned?: boolean
        } | null
    }>('/api/messages/:id', async (request, reply) => {
        if (store.get(request.params.id) === null) {
            return reply.code(404).send({
                error: 'Message not found',
            })
        }

        if (request.body?.read !== undefined) {
            store.markRead(request.params.id, request.body.read)
        }

        if (request.body?.pinned !== undefined) {
            store.setPinned(request.params.id, request.body.pinned)
        }

        inbox.emit({
            type: 'updated',
            id: request.params.id,
        })

        return reply.code(204).send()
    })

    app.get<IdParams>('/api/messages/:id/report', async (request, reply) => {
        const message = store.get(request.params.id)

        if (message === null || message.report === null) {
            return reply.code(404).send({
                error: 'Message not found',
            })
        }

        return reply.header('Content-Type', 'application/json; charset=utf-8').send(message.report)
    })

    const outlookFix = async (id: string, fixes: unknown) => {
        const message = store.get(id)
        const raw = store.raw(id)

        if (message === null || raw === null) {
            return null
        }

        const parsed = await parseMessage(raw)
        const html = parsed.html ?? ''
        const known = new Set<string>(OUTLOOK_FIXES.map((fix) => fix.id))
        const selected = Array.isArray(fixes)
            ? new Set(fixes.filter((fix): fix is OutlookFixId => typeof fix === 'string' && known.has(fix)))
            : undefined
        const result = fixOutlook(html, selected)
        const outlookOf = (report: Report) => report.clients.find((client) => client.id === 'outlook-windows')
        const before = outlookOf(inbox.reportFor(id, parsed, raw.length))
        const after = outlookOf(inbox.reportFor(id, {
            ...parsed,
            html: result.html,
        }, raw.length + Buffer.byteLength(result.html) - Buffer.byteLength(html)))

        return {
            subject: message.subject,
            hasHtml: parsed.html !== null,
            ...result,
            score: {
                before: before?.score ?? null,
                after: after?.score ?? null,
            },
            remaining: (after?.issues ?? []).map((issue) => ({
                slug: issue.slug,
                title: issue.title,
                severity: issue.severity,
                count: issue.count,
            })),
        }
    }

    app.post<IdParams & {
        Body: {
            fixes?: unknown
        } | null
    }>('/api/messages/:id/outlook-fix', async (request, reply) => {
        const result = await outlookFix(request.params.id, request.body?.fixes)

        return result === null ? reply.code(404).send({
            error: 'Message not found',
        }) : result
    })

    app.get<IdParams & {
        Querystring: {
            fixes?: string
        }
    }>('/api/messages/:id/outlook-fix.html', async (request, reply) => {
        const fixes = request.query.fixes
        const result = await outlookFix(request.params.id, fixes === undefined ? undefined : fixes.split(','))

        if (result === null) {
            return reply.code(404).send({
                error: 'Message not found',
            })
        }

        const filename = (result.subject || 'email').replace(/[^\w.-]+/g, '-').slice(0, 60)

        return reply
            .header('Content-Type', 'text/html; charset=utf-8')
            .header('Content-Disposition', `attachment; filename="${filename}-outlook.html"`)
            .send(result.html)
    })

    app.get<IdParams & {
        Querystring: {
            offset?: string
            length?: string
        }
    }>('/api/messages/:id/template', async (request, reply) => {
        const raw = store.raw(request.params.id)

        if (raw === null) {
            return reply.code(404).send({
                error: 'Message not found',
            })
        }

        const html = (await parseMessage(raw)).html ?? ''
        const folders = parseTemplateFolders(options.settings.values().templateFolders)
        const offset = integer(request.query.offset, 0, html.length)

        return {
            configured: folders.length > 0,
            matches: findInTemplates(html, offset, integer(request.query.length, 1, 10000), folders,
                options.settings.values().editorUrl),
        }
    })

    app.get<IdParams>('/api/messages/:id/report.md', async (request, reply) => {
        const message = store.get(request.params.id)

        if (message === null || message.report === null) {
            return reply.code(404).send({
                error: 'Message not found',
            })
        }

        const filename = (message.subject || 'email').replace(/[^\w.-]+/g, '-').slice(0, 60)

        return reply
            .header('Content-Type', 'text/markdown; charset=utf-8')
            .header('Content-Disposition', `attachment; filename="${filename}-check.md"`)
            .send(reportToMarkdown(message.subject, message.fromText || message.envelopeFrom,
                new Date(message.createdAt).toISOString(), JSON.parse(message.report) as Report))
    })

    app.get<IdParams>('/api/messages/:id/raw', async (request, reply) => {
        const raw = store.raw(request.params.id)
        const kind = store.get(request.params.id)?.kind

        if (raw === null) {
            return reply.code(404).send({
                error: 'Message not found',
            })
        }

        if (kind !== 'email') {
            return reply
                .header('Content-Type', 'text/plain; charset=utf-8')
                .header('Content-Disposition', `inline; filename="${request.params.id}.txt"`)
                .send(raw)
        }

        return reply
            .header('Content-Type', 'text/plain; charset=utf-8')
            .header('Content-Disposition', `inline; filename="${request.params.id}.eml"`)
            .send(raw)
    })

    app.get<IdParams & {
        Params: {
            index: string
        }
    }>('/api/messages/:id/attachments/:index', async (request, reply) => {
        const raw = store.raw(request.params.id)
        const attachment = raw === null ? null : await readAttachment(raw, Number(request.params.index))

        if (attachment === null) {
            return reply.code(404).send({
                error: 'Attachment not found',
            })
        }

        const filename = (attachment.filename ?? `attachment-${request.params.index}`).replace(/[^\w.\- ]/g, '_')

        return reply
            .header('Content-Type', attachment.contentType)
            .header('Content-Disposition', `attachment; filename="${filename}"`)
            .header('Content-Security-Policy', 'sandbox')
            .send(attachment.content)
    })

    app.get<IdParams & {
        Params: {
            cid: string
        }
    }>('/api/messages/:id/cid/:cid', async (request, reply) => {
        const raw = store.raw(request.params.id)
        const attachment = raw === null ? null : await readAttachmentByCid(raw, request.params.cid)

        if (attachment === null) {
            return reply.code(404).send()
        }

        return reply
            .header('Content-Type', attachment.contentType)
            .header('Content-Security-Policy', 'sandbox')
            .header('Cache-Control', 'private, max-age=3600')
            .send(attachment.content)
    })

    app.get<IdParams & {
        Querystring: {
            client?: string
            dark?: string
            images?: string
        }
    }>('/api/messages/:id/preview', async (request, reply) => {
        const raw = store.raw(request.params.id)

        if (raw === null) {
            return reply.code(404).send({
                error: 'Message not found',
            })
        }

        const parsed = await parseMessage(raw)
        const images: ImageMode = request.query.images === 'none' || request.query.images === 'all'
            ? request.query.images
            : 'local'
        const profile = options.settings.seznamProfile()
        const client = request.query.client === undefined || request.query.client === ''
            ? null
            : clientsWithProfile(profile).find((candidate) => candidate.id === request.query.client) ?? null

        if (request.query.client !== undefined && request.query.client !== '' && client === null) {
            return reply.code(400).send({
                error: 'Unknown client',
            })
        }

        const html = parsed.html ?? `<pre style="white-space:pre-wrap;font:14px monospace">${
            (parsed.text ?? '').replace(/[&<>]/g, (char) => `&#${char.charCodeAt(0)};`)}</pre>`
        const imageSources = images === 'all' ? '*' : `'self' ${sourcePatterns(options.settings.localHosts())}`

        return reply
            .header('Content-Type', 'text/html; charset=utf-8')
            .header('Content-Security-Policy', [
                'default-src \'none\'',
                'style-src \'unsafe-inline\'',
                `img-src data: ${imageSources}`,
                `font-src data: ${imageSources}`,
                'base-uri \'none\'',
                'form-action \'none\'',
                'frame-ancestors \'self\'',
            ].join('; '))
            .header('Referrer-Policy', 'no-referrer')
            .header('Cache-Control', 'no-store')
            .send(renderPreview(html, {
                client,
                dark: request.query.dark === '1' || request.query.dark === 'true',
                images,
                caniemail: caniemailWithProfile(options.caniemail, profile),
                cidUrl: (cid) => `/api/messages/${encodeURIComponent(request.params.id)}/cid/`
                    + encodeURIComponent(cid),
            }))
    })

    app.delete<IdParams>('/api/messages/:id', async (request, reply) => {
        if (store.remove([request.params.id]) === 0) {
            return reply.code(404).send({
                error: 'Message not found',
            })
        }

        inbox.emit({
            type: 'deleted',
            ids: [request.params.id],
        })

        return reply.code(204).send()
    })

    app.delete<{
        Querystring: {
            source?: string
            keepPinned?: string
        }
    }>('/api/messages', async (request, reply) => {
        const ids = store.clear({
            source: request.query.source === '' ? undefined : request.query.source,
            keepPinned: request.query.keepPinned === '1' || request.query.keepPinned === 'true',
        })

        inbox.emit({
            type: 'deleted',
            ids,
        })

        return reply.code(204).send()
    })

    app.put<IdParams>('/api/messages/:id/baseline', async (request, reply) => {
        if (! store.setBaseline(request.params.id)) {
            return reply.code(404).send({
                error: 'Message not found',
            })
        }

        inbox.emit({
            type: 'updated',
            id: request.params.id,
        })

        return reply.code(204).send()
    })

    app.delete<IdParams>('/api/messages/:id/baseline', async (request, reply) => {
        store.clearBaseline(request.params.id)
        inbox.emit({
            type: 'updated',
            id: request.params.id,
        })

        return reply.code(204).send()
    })

    app.get('/api/settings', async () => ({
        values: options.settings.values(),
        defaults: options.settings.defaults,
        builtInLocalHosts: options.settings.baseLocalHosts,
    }))

    app.put<{
        Body: Partial<SettingsValues> | null
    }>('/api/settings', async (request) => {
        const body = request.body ?? {}
        const values = options.settings.update({
            maxMessages: body.maxMessages === undefined ? undefined : Number(body.maxMessages),
            maxAgeDays: body.maxAgeDays === undefined ? undefined : Number(body.maxAgeDays),
            extraLocalHosts: Array.isArray(body.extraLocalHosts) ? body.extraLocalHosts.map(String) : undefined,
            templateFolders: Array.isArray(body.templateFolders) ? body.templateFolders.map(String) : undefined,
            editorUrl: typeof body.editorUrl === 'string' ? body.editorUrl : undefined,
        })

        inbox.prune()

        return {
            values,
            defaults: options.settings.defaults,
            builtInLocalHosts: options.settings.baseLocalHosts,
        }
    })

    app.get('/api/seznam', async () => ({
        tests: SEZNAM_TESTS,
        profile: options.settings.seznamProfile(),
    }))

    app.get('/api/seznam/test.eml', async (_request, reply) => reply
        .header('Content-Type', 'message/rfc822')
        .header('Content-Disposition', 'attachment; filename="postroom-seznam-test.eml"')
        .send(seznamTestEmail()))

    app.post('/api/seznam/test/import', async (_request, reply) => reply.code(201).send({
        id: await inbox.ingest(seznamTestEmail(), {
            from: 'test@postroom.test',
            to: ['test@postroom.test'],
            helo: 'import',
            remoteAddress: '',
            source: 'postroom',
        }),
    }))

    app.get('/api/seznam/profile.json', async (_request, reply) => {
        const profile = options.settings.seznamProfile()

        if (profile === null) {
            return reply.code(404).send({
                error: 'No Seznam Email profile yet',
            })
        }

        return reply
            .header('Content-Disposition', `attachment; filename="seznam-profile-${profile.testedAt}.json"`)
            .send({
                client: 'seznam',
                ...profile,
            })
    })

    app.put<{
        Body: unknown
    }>('/api/seznam/profile', async (request, reply) => {
        try {
            options.settings.setSeznamProfile(parseSeznamProfile(request.body))
        } catch (exception) {
            return reply.code(400).send({
                error: exception instanceof Error ? exception.message : String(exception),
            })
        }

        return {
            profile: options.settings.seznamProfile(),
            rechecked: await inbox.refreshReports(true),
        }
    })

    app.delete('/api/seznam/profile', async () => {
        options.settings.setSeznamProfile(null)

        return {
            profile: null,
            rechecked: await inbox.refreshReports(true),
        }
    })

    app.post('/api/messages/recheck', async () => ({
        rechecked: await inbox.refreshReports(true),
    }))

    app.get('/api/sources', async () => store.sources())

    app.get<{
        Querystring: {
            source?: string
        }
    }>('/api/recipients', async (request) => store.recipients(request.query.source === ''
        ? undefined
        : request.query.source))

    app.post<{
        Body: {
            ids?: unknown
            action?: string
        } | null
    }>('/api/messages/bulk', async (request, reply) => {
        const ids = Array.isArray(request.body?.ids)
            ? request.body.ids.filter((id): id is string => typeof id === 'string')
            : []
        const action = request.body?.action ?? ''
        const changes: Record<string, {
            read?: boolean
            pinned?: boolean
        }> = {
            read: {
                read: true,
            },
            unread: {
                read: false,
            },
            pin: {
                pinned: true,
            },
            unpin: {
                pinned: false,
            },
        }

        if (ids.length === 0 || (action !== 'delete' && changes[action] === undefined)) {
            return reply.code(400).send({
                error: 'Send {"ids": [...], "action": "delete|read|unread|pin|unpin"}',
            })
        }

        if (action === 'delete') {
            const affected = store.remove(ids)

            inbox.emit({
                type: 'deleted',
                ids,
            })

            return {
                affected,
            }
        }

        const affected = store.updateMany(ids, changes[action])

        for (const id of ids) {
            inbox.emit({
                type: 'updated',
                id,
            })
        }

        return {
            affected,
        }
    })

    app.get<IdParams>('/api/messages/:id/links', async (request, reply) => {
        const raw = store.raw(request.params.id)

        return raw === null ? reply.code(404).send({
            error: 'Message not found',
        }) : extractLinks(await parseMessage(raw))
    })

    app.get<IdParams>('/api/messages/:id/codes', async (request, reply) => {
        const raw = store.raw(request.params.id)

        return raw === null ? reply.code(404).send({
            error: 'Message not found',
        }) : extractCodes(await parseMessage(raw))
    })

    app.get<IdParams>('/api/messages/:id/previous', async (request, reply) => {
        const message = store.get(request.params.id)
        const previous = message === null ? undefined : store.list({
            subject: message.subject,
            limit: 1000,
        }).messages.find((candidate) => candidate.subject === message.subject
            && candidate.createdAt <= message.createdAt && candidate.id !== message.id)

        return previous === undefined ? reply.code(404).send({
            error: 'No earlier message with the same subject',
        }) : summary(previous)
    })

    app.get<IdParams & {
        Params: {
            other: string
        }
    }>('/api/messages/:id/diff/:other', async (request, reply) => {
        const [before, after] = [request.params.other, request.params.id].map((id) => store.get(id))
        const [beforeRaw, afterRaw] = [request.params.other, request.params.id].map((id) => store.raw(id))

        if (before === null || after === null || beforeRaw === null || afterRaw === null) {
            return reply.code(404).send({
                error: 'Message not found',
            })
        }

        const [beforeParsed, afterParsed] = await Promise.all([parseMessage(beforeRaw), parseMessage(afterRaw)])
        const features = (message: StoredMessage) => new Map((message.report === null
            ? []
            : (JSON.parse(message.report) as Report).features).map((feature) => [feature.slug, feature.title]))
        const [beforeFeatures, afterFeatures] = [features(before), features(after)]

        return {
            before: summary(before),
            after: summary(after),
            html: diffLines(beforeParsed.html ?? '', afterParsed.html ?? ''),
            text: diffLines(beforeParsed.text ?? '', afterParsed.text ?? ''),
            addedFeatures: [...afterFeatures].filter(([slug]) => ! beforeFeatures.has(slug)).map(([, title]) => title),
            removedFeatures: [...beforeFeatures].filter(([slug]) => ! afterFeatures.has(slug))
                .map(([, title]) => title),
        }
    })

    app.addContentTypeParser(['message/rfc822', 'text/html', 'text/plain', 'application/octet-stream'], {
        parseAs: 'buffer',
        bodyLimit: options.maxImportSize,
    }, (_request, body, done) => done(null, body))

    app.post<{
        Body: Buffer
        Querystring: {
            source?: string
            name?: string
        }
    }>('/api/messages/import', async (request, reply) => {
        const body = request.body

        if (! Buffer.isBuffer(body) || body.length === 0) {
            return reply.code(400).send({
                error: 'Send an .eml file or HTML as the request body',
            })
        }

        const isHtml = (request.headers['content-type'] ?? '').startsWith('text/html')
            || looksLikeHtml(body.subarray(0, 5000).toString('utf8'))

        const name = (request.query.name ?? '').trim().slice(0, 200)
        const source = (request.query.source ?? '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(0, 60)
        const id = await inbox.ingest(isHtml ? htmlToMessage(body.toString('utf8'), name || undefined) : body, {
            from: 'import@postroom.local',
            to: [],
            helo: 'import',
            remoteAddress: '',
            source: source || 'import',
        })

        return reply.code(201).send({
            id,
        })
    })

    app.get('/api/faults', async () => inbox.faults())

    app.put<{
        Body: Partial<Faults> | null
    }>('/api/faults', async (request, reply) => {
        const body = request.body ?? {}
        const mode = body.mode ?? inbox.faults().mode

        if (! ['off', 'reject', 'tempfail', 'delay', 'auth'].includes(mode)) {
            return reply.code(400).send({
                error: 'mode must be one of off, reject, tempfail, delay, auth',
            })
        }

        inbox.setFaults({
            mode,
            probability: Math.min(1, Math.max(0, Number(body.probability ?? inbox.faults().probability))),
            delayMs: Math.min(120000, Math.max(0, Number(body.delayMs ?? inbox.faults().delayMs))),
            recipient: String(body.recipient ?? inbox.faults().recipient),
        })

        return inbox.faults()
    })

    app.get('/api/events', (request, reply) => {
        reply.hijack()
        reply.raw.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
        })
        reply.raw.write(': connected\n\n')

        const listener = (event: InboxEvent) => {
            reply.raw.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
        }

        const ping = setInterval(() => reply.raw.write(': ping\n\n'), 25000)

        inbox.events.on('event', listener)
        request.raw.on('close', () => {
            clearInterval(ping)
            inbox.events.off('event', listener)
        })
    })

    registerMailhogApi(app, inbox)
    registerProviders(app, inbox, {
        keys: options.apiKeys,
        maxMessageSize: options.maxImportSize,
        messaging: options.messaging,
    })

    app.get('/api/ca.pem', async (_request, reply) => reply
        .header('Content-Type', 'application/x-pem-file')
        .header('Content-Disposition', 'attachment; filename="postroom-ca.pem"')
        .send(options.authorityPem))

    const subscriptionView = (id: string, subscription: ReturnType<WebPushSubscriptions['all']>[number],
        base: string) => ({
        id,
        label: subscription.label,
        createdAt: new Date(subscription.createdAt).toISOString(),
        applicationServerKey: subscription.applicationServerKey,
        subscription: {
            endpoint: `${base}/push/${id}`,
            expirationTime: null,
            keys: {
                p256dh: subscription.keys.publicKey,
                auth: subscription.keys.auth,
            },
        },
    })

    const defaultPushBase = (request: FastifyRequest): string => options.tlsPort === null
        ? `${request.protocol}://${request.host}`
        : `https://${request.hostname}${options.tlsPort === 443 ? '' : `:${options.tlsPort}`}`

    const endpointBase = (value: unknown, fallback: string): string | null => {
        if (typeof value !== 'string' || value.trim() === '') {
            return fallback
        }

        try {
            const url = new URL(value.trim())

            return ['http:', 'https:'].includes(url.protocol) ? url.origin : null
        } catch {
            return null
        }
    }

    app.get<{
        Querystring: {
            base?: string
        }
    }>('/api/webpush/subscriptions', async (request, reply) => {
        const base = endpointBase(request.query.base, defaultPushBase(request))

        if (base === null) {
            return reply.code(400).send({
                error: 'base must be an http or https address',
            })
        }

        return options.subscriptions.all().map((subscription) => subscriptionView(subscription.id, subscription,
            base))
    })

    app.post<{
        Body: {
            label?: unknown
            applicationServerKey?: unknown
            base?: unknown
        } | null
    }>('/api/webpush/subscriptions', async (request, reply) => {
        const body = request.body ?? {}
        const base = endpointBase(body.base, defaultPushBase(request))
        const key = typeof body.applicationServerKey === 'string' ? body.applicationServerKey.trim() : ''

        if (base === null) {
            return reply.code(400).send({
                error: 'base must be an http or https address',
            })
        }

        if (key !== '' && Buffer.from(key, 'base64url').length !== 65) {
            return reply.code(400).send({
                error: 'applicationServerKey must be the base64url VAPID public key (65 bytes)',
            })
        }

        const label = typeof body.label === 'string' ? body.label.trim().slice(0, 100) : ''
        const created = options.subscriptions.create(label, key === '' ? null : key)

        return reply.code(201).send(subscriptionView(created.id, {
            id: created.id,
            ...created.subscription,
        }, base))
    })

    app.delete<IdParams>('/api/webpush/subscriptions/:id', async (request, reply) => options.subscriptions
        .remove(request.params.id)
        ? reply.code(204).send()
        : reply.code(404).send({
            error: 'Subscription not found',
        }))

    if (options.uiDir !== null && existsSync(options.uiDir)) {
        app.register(fastifyStatic, {
            root: options.uiDir,
        })
        app.setNotFoundHandler((request, reply) => {
            if (request.url.startsWith('/api/') || request.method !== 'GET') {
                return reply.code(404).send({
                    error: 'Not found',
                })
            }

            return reply.sendFile('index.html')
        })
    }

    return app
}
