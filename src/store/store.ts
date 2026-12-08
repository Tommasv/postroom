import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import Database from 'better-sqlite3'
import { formatAddresses, plainText, type ParsedMessage } from '../mail/parse.js'

export type StoredMessage = {
    id: string
    createdAt: number
    envelopeFrom: string
    envelopeTo: string[]
    helo: string
    subject: string
    snippet: string
    fromText: string
    toText: string
    size: number
    hasHtml: boolean
    attachmentCount: number
    read: boolean
    pinned: boolean
    source: string
    channel: string
    kind: MessageKind
    meta: string | null
    report: string | null
}

export type MessageKind = 'email' | 'sms' | 'push'

export type NewTextMessage = {
    kind: Exclude<MessageKind, 'email'>
    channel: string
    from: string
    to: string[]
    title: string
    text: string
    source: string
    meta: object
    raw: Buffer
    createdAt?: number
}

export type NewMessage = {
    envelopeFrom: string
    envelopeTo: string[]
    helo: string
    source: string
    raw: Buffer
    parsed: ParsedMessage
    channel?: string
    meta?: object
    createdAt?: number
}

export type MessageFilter = {
    query?: string
    from?: string
    to?: string
    subject?: string
    containing?: string
    source?: string
    channel?: string
    kind?: MessageKind
    since?: number
    limit?: number
    offset?: number
}

type Row = {
    id: string
    created_at: number
    envelope_from: string
    envelope_to: string
    helo: string
    subject: string
    snippet: string
    from_text: string
    to_text: string
    size: number
    has_html: number
    attachment_count: number
    read: number
    pinned: number
    source: string
    channel: string
    kind: MessageKind
    meta: string | null
    report: string | null
}

const COLUMNS = 'id, created_at, envelope_from, envelope_to, helo, subject, snippet, from_text, to_text, size, '
    + 'has_html, attachment_count, read, pinned, source, channel, kind, meta, report'

const toMessage = (row: Row): StoredMessage => ({
    id: row.id,
    createdAt: row.created_at,
    envelopeFrom: row.envelope_from,
    envelopeTo: JSON.parse(row.envelope_to) as string[],
    helo: row.helo,
    subject: row.subject,
    snippet: row.snippet,
    fromText: row.from_text,
    toText: row.to_text,
    size: row.size,
    hasHtml: row.has_html === 1,
    attachmentCount: row.attachment_count,
    read: row.read === 1,
    pinned: row.pinned === 1,
    source: row.source,
    channel: row.channel,
    kind: row.kind,
    meta: row.meta,
    report: row.report,
})

const baselineKey = (source: string, subject: string): string => `${source}\n${subject.trim().toLowerCase()}`

const like = (value: string): string => `%${value.toLowerCase().replace(/[\\%_]/g, (match) => `\\${match}`)}%`

const ftsQuery = (text: string): string => text
    .split(/\s+/)
    .filter((term) => term !== '')
    .map((term) => `"${term.replace(/"/g, '""')}"*`)
    .join(' ')

const snippetOf = (parsed: ParsedMessage): string => plainText(parsed)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200)

type ParsedQuery = {
    text: string
    from: string[]
    to: string[]
    subject: string[]
    source: string[]
    channel: string[]
    batch: string[]
    kind: MessageKind[]
    hasAttachment: boolean
    unread: boolean
    pinned: boolean
}

export const parseSearchQuery = (query: string): ParsedQuery => {
    const result: ParsedQuery = {
        text: '',
        from: [],
        to: [],
        subject: [],
        source: [],
        channel: [],
        batch: [],
        kind: [],
        hasAttachment: false,
        unread: false,
        pinned: false,
    }
    const words: string[] = []
    const tokens = query.match(/(?:[a-z]+:)?(?:"[^"]*"|\S+)/gi) ?? []

    for (const token of tokens) {
        const match = /^([a-z]+):(.*)$/i.exec(token)
        const value = match === null ? token : match[2].replace(/^"|"$/g, '')

        if (match === null) {
            words.push(token.replace(/^"|"$/g, ''))
            continue
        }

        switch (match[1].toLowerCase()) {
            case 'from':
                result.from.push(value)
                break
            case 'to':
                result.to.push(value)
                break
            case 'subject':
                result.subject.push(value)
                break
            case 'project':
                result.source.push(value)
                break
            case 'via':
                result.channel.push(value.toLowerCase())
                break
            case 'batch':
                result.batch.push(value)
                break
            case 'has':
                result.hasAttachment = result.hasAttachment || value.toLowerCase().startsWith('attachment')
                break
            case 'is':
                result.unread = result.unread || value.toLowerCase() === 'unread'
                result.pinned = result.pinned || value.toLowerCase() === 'pinned'

                if (['email', 'sms', 'push'].includes(value.toLowerCase())) {
                    result.kind.push(value.toLowerCase() as MessageKind)
                }

                break
            default:
                words.push(token)
        }
    }

    result.text = words.join(' ')

    return result
}

export type Store = ReturnType<typeof createStore>

export const createStore = (path: string) => {
    if (path !== ':memory:') {
        mkdirSync(dirname(path), {
            recursive: true,
        })
    }

    const db = new Database(path)

    db.pragma('journal_mode = WAL')
    db.exec(`
        CREATE TABLE IF NOT EXISTS messages (
            id TEXT PRIMARY KEY,
            created_at INTEGER NOT NULL,
            envelope_from TEXT NOT NULL,
            envelope_to TEXT NOT NULL,
            helo TEXT NOT NULL,
            subject TEXT NOT NULL,
            from_text TEXT NOT NULL,
            to_text TEXT NOT NULL,
            size INTEGER NOT NULL,
            has_html INTEGER NOT NULL,
            attachment_count INTEGER NOT NULL,
            read INTEGER NOT NULL DEFAULT 0,
            report TEXT,
            raw BLOB NOT NULL
        );
        CREATE INDEX IF NOT EXISTS messages_created_at ON messages (created_at DESC);
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS baselines (
            key TEXT PRIMARY KEY,
            message_id TEXT NOT NULL
        );
        CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
            id UNINDEXED, subject, addresses, body, tokenize = 'unicode61 remove_diacritics 2'
        );
    `)

    const columns = (db.prepare('PRAGMA table_info(messages)').all() as Array<{
        name: string
    }>).map((column) => column.name)

    const added: Record<string, string> = {
        snippet: 'snippet TEXT NOT NULL DEFAULT \'\'',
        pinned: 'pinned INTEGER NOT NULL DEFAULT 0',
        source: 'source TEXT NOT NULL DEFAULT \'\'',
        channel: 'channel TEXT NOT NULL DEFAULT \'smtp\'',
        meta: 'meta TEXT',
        kind: 'kind TEXT NOT NULL DEFAULT \'email\'',
    }

    for (const [name, definition] of Object.entries(added)) {
        if (! columns.includes(name)) {
            db.exec(`ALTER TABLE messages ADD COLUMN ${definition}`)
        }
    }

    const insertMessage = db.prepare(`
        INSERT INTO messages (id, created_at, envelope_from, envelope_to, helo, source, channel, kind, meta, subject,
            snippet, from_text, to_text, size, has_html, attachment_count, raw)
        VALUES (@id, @createdAt, @envelopeFrom, @envelopeTo, @helo, @source, @channel, @kind, @meta, @subject,
            @snippet, @fromText, @toText, @size, @hasHtml, @attachmentCount, @raw)
    `)
    const insertFts = db.prepare('INSERT INTO messages_fts (id, subject, addresses, body) VALUES (?, ?, ?, ?)')
    const selectById = db.prepare(`SELECT ${COLUMNS} FROM messages WHERE id = ?`)
    const selectRaw = db.prepare('SELECT raw FROM messages WHERE id = ?')
    const deleteMessage = db.prepare('DELETE FROM messages WHERE id = ?')
    const deleteFts = db.prepare('DELETE FROM messages_fts WHERE id = ?')
    const deleteBaseline = db.prepare('DELETE FROM baselines WHERE message_id = ?')

    const add = db.transaction((message: NewMessage): string => {
        const id = randomUUID()
        const parsed = message.parsed
        const recipients = [...parsed.to, ...parsed.cc, ...parsed.bcc]
        const addresses = [
            message.envelopeFrom,
            ...message.envelopeTo,
            formatAddresses(parsed.from),
            formatAddresses(recipients),
        ].join(' ')

        insertMessage.run({
            id,
            createdAt: message.createdAt ?? Date.now(),
            envelopeFrom: message.envelopeFrom,
            envelopeTo: JSON.stringify(message.envelopeTo),
            helo: message.helo,
            source: message.source,
            channel: message.channel ?? 'smtp',
            kind: 'email',
            meta: message.meta === undefined ? null : JSON.stringify(message.meta),
            subject: parsed.subject,
            snippet: snippetOf(parsed),
            fromText: formatAddresses(parsed.from),
            toText: formatAddresses(recipients),
            size: message.raw.length,
            hasHtml: parsed.html === null ? 0 : 1,
            attachmentCount: parsed.attachments.filter((attachment) => ! attachment.inline).length,
            raw: message.raw,
        })
        insertFts.run(id, parsed.subject, addresses, plainText(parsed))

        return id
    })

    const addText = db.transaction((message: NewTextMessage): string => {
        const id = randomUUID()
        const firstLine = message.title.split('\n')[0].trim()

        insertMessage.run({
            id,
            createdAt: message.createdAt ?? Date.now(),
            envelopeFrom: message.from,
            envelopeTo: JSON.stringify(message.to),
            helo: '',
            source: message.source,
            channel: message.channel,
            kind: message.kind,
            meta: JSON.stringify(message.meta),
            subject: firstLine.length > 140 ? `${firstLine.slice(0, 139)}…` : firstLine,
            snippet: message.text.replace(/\s+/g, ' ').trim().slice(0, 200),
            fromText: message.from,
            toText: message.to.join(', '),
            size: message.raw.length,
            hasHtml: 0,
            attachmentCount: 0,
            raw: message.raw,
        })
        insertFts.run(id, message.title, [message.from, ...message.to].join(' '), message.text)

        return id
    })

    const remove = db.transaction((ids: string[]): number => {
        let removed = 0

        for (const id of ids) {
            removed += deleteMessage.run(id).changes
            deleteFts.run(id)
            deleteBaseline.run(id)
        }

        return removed
    })

    const list = (filter: MessageFilter = {}): {
        total: number
        messages: StoredMessage[]
    } => {
        const where: string[] = []
        const params: Array<string | number> = []
        const parsed = parseSearchQuery(filter.query ?? '')
        const addLike = (expression: string, value: string) => {
            where.push(`lower(${expression}) LIKE ? ESCAPE '\\'`)
            params.push(like(value))
        }

        for (const value of [...parsed.from, ...(filter.from === undefined ? [] : [filter.from])]) {
            addLike('envelope_from || \' \' || from_text', value)
        }

        for (const value of [...parsed.to, ...(filter.to === undefined ? [] : [filter.to])]) {
            addLike('envelope_to || \' \' || to_text', value)
        }

        for (const value of [...parsed.subject, ...(filter.subject === undefined ? [] : [filter.subject])]) {
            addLike('subject', value)
        }

        if (parsed.hasAttachment) {
            where.push('attachment_count > 0')
        }

        if (parsed.unread) {
            where.push('read = 0')
        }

        if (parsed.pinned) {
            where.push('pinned = 1')
        }

        for (const value of [...parsed.source, ...(filter.source === undefined ? [] : [filter.source])]) {
            where.push('source = ?')
            params.push(value)
        }

        if (filter.kind !== undefined) {
            where.push('kind = ?')
            params.push(filter.kind)
        }

        for (const value of [...parsed.channel, ...(filter.channel === undefined ? [] : [filter.channel])]) {
            where.push(value === 'api' ? 'channel <> \'smtp\'' : 'channel = ?')

            if (value !== 'api') {
                params.push(value)
            }
        }

        for (const value of parsed.kind) {
            where.push('kind = ?')
            params.push(value)
        }

        for (const value of parsed.batch) {
            where.push('json_extract(meta, \'$.batch.id\') = ?')
            params.push(value)
        }

        if (filter.containing !== undefined && filter.containing !== '') {
            where.push('instr(lower(CAST(raw AS TEXT)), ?) > 0')
            params.push(filter.containing.toLowerCase())
        }

        if (filter.since !== undefined) {
            where.push('created_at >= ?')
            params.push(filter.since)
        }

        if (parsed.text.trim() !== '') {
            where.push('id IN (SELECT id FROM messages_fts WHERE messages_fts MATCH ?)')
            params.push(ftsQuery(parsed.text))
        }

        const clause = where.length === 0 ? '' : `WHERE ${where.join(' AND ')}`
        const total = (db.prepare(`SELECT count(*) AS count FROM messages ${clause}`).get(...params) as {
            count: number
        }).count
        const rows = db.prepare(
            `SELECT ${COLUMNS} FROM messages ${clause} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`,
        ).all(...params, filter.limit ?? 50, filter.offset ?? 0) as Row[]

        return {
            total,
            messages: rows.map(toMessage),
        }
    }

    return {
        add,
        addText,
        list,
        get: (id: string): StoredMessage | null => {
            const row = selectById.get(id) as Row | undefined

            return row === undefined ? null : toMessage(row)
        },
        raw: (id: string): Buffer | null => {
            const row = selectRaw.get(id) as {
                raw: Buffer
            } | undefined

            return row === undefined ? null : row.raw
        },
        getSetting: (key: string): string | null => (db.prepare('SELECT value FROM settings WHERE key = ?')
            .get(key) as {
                value: string
            } | undefined)?.value ?? null,
        setSetting: (key: string, value: string) => {
            db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) '
                + 'ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value)
        },
        deleteSetting: (key: string) => {
            db.prepare('DELETE FROM settings WHERE key = ?').run(key)
        },
        allIds: (): string[] => (db.prepare('SELECT id FROM messages WHERE kind = \'email\'').all() as Array<{
            id: string
        }>).map((row) => row.id),
        setBaseline: (id: string): boolean => {
            const row = selectById.get(id) as Row | undefined

            if (row === undefined) {
                return false
            }

            db.prepare('INSERT INTO baselines (key, message_id) VALUES (?, ?) '
                + 'ON CONFLICT (key) DO UPDATE SET message_id = excluded.message_id')
                .run(baselineKey(row.source, row.subject), id)
            db.prepare('UPDATE messages SET pinned = 1 WHERE id = ?').run(id)

            return true
        },
        clearBaseline: (id: string) => {
            db.prepare('DELETE FROM baselines WHERE message_id = ?').run(id)
        },
        baselineFor: (source: string, subject: string): string | null => (db.prepare(`
            SELECT baselines.message_id AS id FROM baselines JOIN messages ON messages.id = baselines.message_id
            WHERE baselines.key = ?
        `).get(baselineKey(source, subject)) as {
            id: string
        } | undefined)?.id ?? null,
        isBaseline: (id: string): boolean => db.prepare('SELECT 1 FROM baselines WHERE message_id = ?').get(id)
            !== undefined,
        outdatedReports: (version: number): string[] => (db.prepare(`
            SELECT id FROM messages WHERE kind = 'email'
                AND (report IS NULL OR coalesce(json_extract(report, '$.version'), 0) <> ?)
        `).all(version) as Array<{
            id: string
        }>).map((row) => row.id),
        setReport: (id: string, report: string) => {
            db.prepare('UPDATE messages SET report = ? WHERE id = ?').run(report, id)
        },
        markRead: (id: string, read: boolean) => {
            db.prepare('UPDATE messages SET read = ? WHERE id = ?').run(read ? 1 : 0, id)
        },
        setPinned: (id: string, pinned: boolean) => {
            db.prepare('UPDATE messages SET pinned = ? WHERE id = ?').run(pinned ? 1 : 0, id)
        },
        updateMany: db.transaction((ids: string[], change: {
            read?: boolean
            pinned?: boolean
        }): number => {
            let changed = 0

            for (const id of ids) {
                if (change.read !== undefined) {
                    changed += db.prepare('UPDATE messages SET read = ? WHERE id = ?').run(change.read ? 1 : 0, id)
                        .changes
                }

                if (change.pinned !== undefined) {
                    changed += db.prepare('UPDATE messages SET pinned = ? WHERE id = ?')
                        .run(change.pinned ? 1 : 0, id).changes
                }
            }

            return changed
        }),
        recipients: (source?: string): Array<{
            address: string
            count: number
            unread: number
        }> => db.prepare(`
            SELECT lower(recipient.value) AS address, count(*) AS count, sum(messages.read = 0) AS unread
            FROM messages, json_each(messages.envelope_to) AS recipient
            WHERE (? IS NULL OR messages.source = ?)
            GROUP BY lower(recipient.value) ORDER BY max(messages.created_at) DESC
        `).all(source ?? null, source ?? null) as Array<{
            address: string
            count: number
            unread: number
        }>,
        sources: (): Array<{
            source: string
            count: number
            unread: number
            latest: number
        }> => db.prepare(`
            SELECT source, count(*) AS count, sum(read = 0) AS unread, max(created_at) AS latest
            FROM messages GROUP BY source ORDER BY latest DESC
        `).all() as Array<{
            source: string
            count: number
            unread: number
            latest: number
        }>,
        remove,
        clear: (options: {
            source?: string
            keepPinned?: boolean
        } = {}): string[] => {
            const where: string[] = []
            const params: string[] = []

            if (options.source !== undefined) {
                where.push('source = ?')
                params.push(options.source)
            }

            if (options.keepPinned === true) {
                where.push('pinned = 0')
            }

            const clause = where.length === 0 ? '' : `WHERE ${where.join(' AND ')}`
            const ids = (db.prepare(`SELECT id FROM messages ${clause}`).all(...params) as Array<{
                id: string
            }>).map((row) => row.id)

            remove(ids)

            return ids
        },
        prune: (maxMessages: number, maxAgeMs: number, now = Date.now()): string[] => {
            const expired = db.prepare(`
                SELECT id FROM messages WHERE created_at < ? AND pinned = 0
                UNION
                SELECT id FROM (
                    SELECT id FROM messages WHERE pinned = 0 ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?
                )
            `).all(now - maxAgeMs, maxMessages) as Array<{
                id: string
            }>
            const ids = expired.map((row) => row.id)

            remove(ids)

            return ids
        },
        close: () => db.close(),
    }
}
