import { EventEmitter } from 'node:events'
import type { Caniemail } from './checks/caniemail.js'
import { buildReport, compareWithBaseline, REPORT_VERSION, type Report } from './checks/report.js'
import { parseMessage, type ParsedMessage } from './mail/parse.js'
import type { Settings } from './settings.js'
import type { SourceResolver } from './smtp/source.js'
import type { MessageFilter, NewTextMessage, Store, StoredMessage } from './store/store.js'

export type InboxEvent = {
    type: 'created'
    id: string
} | {
    type: 'deleted'
    ids: string[]
} | {
    type: 'updated'
    id: string
} | {
    type: 'faults'
}

export type Envelope = {
    from: string
    to: string[]
    helo: string
    remoteAddress: string
    source?: string
    channel?: string
    meta?: object
}

export type FaultMode = 'off' | 'reject' | 'tempfail' | 'delay' | 'auth'

export type Faults = {
    mode: FaultMode
    probability: number
    delayMs: number
    recipient: string
}

export type InboxOptions = {
    store: Store
    caniemail: Caniemail
    settings: Settings
    resolveSource: SourceResolver
}

export type Inbox = ReturnType<typeof createInbox>

export const createInbox = (options: InboxOptions) => {
    const events = new EventEmitter<{
        event: [InboxEvent]
    }>()
    const store = options.store
    let faults: Faults = {
        mode: 'off',
        probability: 1,
        delayMs: 5000,
        recipient: '',
    }
    const emit = (event: InboxEvent) => events.emit('event', event)

    events.setMaxListeners(0)

    const prune = () => {
        const removed = store.prune(options.settings.maxMessages(), options.settings.maxAgeMs())

        if (removed.length > 0) {
            emit({
                type: 'deleted',
                ids: removed,
            })
        }
    }

    const reportFor = (id: string, parsed: ParsedMessage, rawLength: number): Report => {
        const report = buildReport(parsed, rawLength, {
            caniemail: options.caniemail,
            localHosts: options.settings.localHosts(),
            seznamProfile: options.settings.seznamProfile(),
        })
        const stored = store.get(id)
        const baselineId = stored === null ? null : store.baselineFor(stored.source, stored.subject)
        const baseline = baselineId === null || baselineId === id ? null : store.get(baselineId)?.report ?? null

        report.baseline = baselineId === null || baseline === null
            ? null
            : compareWithBaseline(baselineId, JSON.parse(baseline) as Report, report)

        return report
    }

    const ingest = async (raw: Buffer, envelope: Envelope): Promise<string> => {
        const parsed = await parseMessage(raw)
        const projectHeader = parsed.headers
            .find(([name]) => name.toLowerCase() === 'x-postroom-project')?.[1] ?? null
        const id = store.add({
            envelopeFrom: envelope.from,
            envelopeTo: envelope.to,
            helo: envelope.helo,
            source: envelope.source
                ?? await options.resolveSource(envelope.helo, envelope.remoteAddress, projectHeader),
            raw,
            parsed,
            channel: envelope.channel,
            meta: envelope.meta,
        })

        store.setReport(id, JSON.stringify(reportFor(id, parsed, raw.length)))
        emit({
            type: 'created',
            id,
        })
        prune()

        return id
    }

    const ingestText = async (message: Omit<NewTextMessage, 'source'>, origin: {
        remoteAddress: string
        projectHeader: string | null
    }): Promise<string> => {
        const id = store.addText({
            ...message,
            source: await options.resolveSource('', origin.remoteAddress, origin.projectHeader),
        })

        emit({
            type: 'created',
            id,
        })
        prune()

        return id
    }

    const matches = (message: StoredMessage, filter: MessageFilter): boolean => store.list({
        ...filter,
        since: Math.max(filter.since ?? 0, message.createdAt),
        offset: 0,
        limit: 1000,
    }).messages.some((candidate) => candidate.id === message.id)

    const waitFor = (filter: MessageFilter, timeoutMs: number): Promise<StoredMessage | null> => {
        const existing = store.list({
            ...filter,
            limit: 1,
        }).messages[0]

        if (existing !== undefined) {
            return Promise.resolve(existing)
        }

        return new Promise((resolve) => {
            const listener = (event: InboxEvent) => {
                if (event.type !== 'created') {
                    return
                }

                const message = store.get(event.id)

                if (message !== null && matches(message, filter)) {
                    finish(message)
                }
            }

            const timer = setTimeout(() => finish(null), timeoutMs)
            const finish = (message: StoredMessage | null) => {
                clearTimeout(timer)
                events.off('event', listener)
                resolve(message)
            }

            events.on('event', listener)
        })
    }

    const faultFor = (recipients: string[]): Faults | null => {
        if (faults.mode === 'off') {
            return null
        }

        const filter = faults.recipient.trim().toLowerCase()

        if (filter !== '' && ! recipients.some((recipient) => recipient.toLowerCase().includes(filter))) {
            return null
        }

        return Math.random() < faults.probability ? faults : null
    }

    const refreshReports = async (all = false): Promise<number> => {
        const ids = all ? store.allIds() : store.outdatedReports(REPORT_VERSION)

        for (const id of ids) {
            const raw = store.raw(id)

            if (raw !== null) {
                store.setReport(id, JSON.stringify(reportFor(id, await parseMessage(raw), raw.length)))
            }
        }

        return ids.length
    }

    return {
        events,
        emit,
        ingest,
        ingestText,
        refreshReports,
        reportFor,
        faults: () => faults,
        setFaults: (next: Faults) => {
            faults = next
            emit({
                type: 'faults',
            })
        },
        faultFor,
        prune,
        waitFor,
        store,
    }
}
