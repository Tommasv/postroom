import { describe, expect, it } from 'vitest'
import { parseRawEntity } from '../../src/mail/mime.js'
import { parseMessage } from '../../src/mail/parse.js'
import { createStore, parseSearchQuery } from '../../src/store/store.js'
import { buildMessage } from '../support/smtp.js'

const add = async (store: ReturnType<typeof createStore>, subject: string, to: string, text: string, createdAt = 1) => {
    const raw = Buffer.from(buildMessage({
        subject,
        to: [to],
        text,
    }))

    return store.add({
        envelopeFrom: 'sender@example.test',
        envelopeTo: [to],
        helo: 'test',
        source: to.split('@')[0],
        raw,
        parsed: await parseMessage(raw),
        createdAt,
    })
}

describe('parseSearchQuery', () => {
    it('splits operators from free text', () => {
        expect(parseSearchQuery('to:anna@x.test subject:"Reset password" project:blog via:SES batch:b-1 has:attachment '
            + 'is:pinned hello').valueOf()).toEqual({
            text: 'hello',
            from: [],
            to: ['anna@x.test'],
            subject: ['Reset password'],
            source: ['blog'],
            channel: ['ses'],
            batch: ['b-1'],
            hasAttachment: true,
            unread: false,
            pinned: true,
            kind: [],
        })
    })

    it('reads the message type', () => {
        expect(parseSearchQuery('is:sms is:PUSH is:email is:fax').kind).toEqual(['sms', 'push', 'email'])
    })
})

describe('store', () => {
    it('searches by recipient, subject and full text including diacritics', async () => {
        const store = createStore(':memory:')

        await add(store, 'Obnovení hesla', 'anna@example.test', 'Klikněte na odkaz', 1)
        await add(store, 'Faktura', 'petr@example.test', 'Vaše faktura je v příloze', 2)

        expect(store.list({
            to: 'anna@',
        }).messages.map((message) => message.subject)).toEqual(['Obnovení hesla'])
        expect(store.list({
            query: 'faktura',
        }).total).toBe(1)
        expect(store.list({
            query: 'priloze',
        }).total).toBe(1)
        expect(store.list({
            query: 'subject:hesla',
        }).total).toBe(1)
        expect(store.list({
            containing: 'PETR@EXAMPLE',
        }).total).toBe(1)
        expect(store.list().messages[0].subject).toBe('Faktura')
    })

    it('prunes by count and age', async () => {
        const store = createStore(':memory:')
        const now = 10_000_000

        await add(store, 'old', 'a@example.test', 'x', now - 5000)
        await add(store, 'one', 'a@example.test', 'x', now - 30)
        await add(store, 'two', 'a@example.test', 'x', now - 20)
        await add(store, 'three', 'a@example.test', 'x', now - 10)

        expect(store.prune(2, 1000, now)).toHaveLength(2)
        expect(store.list().messages.map((message) => message.subject)).toEqual(['three', 'two'])
        expect(store.list({
            query: 'x',
        }).total).toBe(2)
    })
})

describe('projects and pinning', () => {
    it('filters and clears by project and keeps pinned messages', async () => {
        const store = createStore(':memory:')
        const now = 10_000_000
        const pinned = await add(store, 'pinned', 'blog@example.test', 'x', now - 5000)

        await add(store, 'other', 'shop@example.test', 'x', now - 20)
        await add(store, 'mine', 'blog@example.test', 'x', now - 10)
        store.setPinned(pinned, true)

        expect(store.sources().map((source) => [source.source, source.count])).toEqual([['blog', 2], ['shop', 1]])
        expect(store.list({
            query: 'project:blog is:pinned',
        }).messages.map((message) => message.subject)).toEqual(['pinned'])
        expect(store.prune(1, 1000, now)).toHaveLength(1)
        expect(store.get(pinned)?.pinned).toBe(true)
        expect(store.clear({
            source: 'blog',
            keepPinned: true,
        })).toHaveLength(1)
        expect(store.list().messages.map((message) => message.subject)).toEqual(['pinned'])
    })
})

describe('outdatedReports', () => {
    it('lists messages without a current report', async () => {
        const store = createStore(':memory:')
        const fresh = await add(store, 'fresh', 'a@example.test', 'x')
        const stale = await add(store, 'stale', 'a@example.test', 'x')
        const missing = await add(store, 'missing', 'a@example.test', 'x')

        store.setReport(fresh, JSON.stringify({
            version: 2,
        }))
        store.setReport(stale, JSON.stringify({
            version: 1,
        }))

        expect(store.outdatedReports(2).sort()).toEqual([stale, missing].sort())
    })
})

describe('parseRawEntity', () => {
    it('splits nested multipart messages like MailHog', () => {
        const entity = parseRawEntity(buildMessage({
            subject: 'Hi',
            html: '<p>Hi</p>',
            text: 'Hi',
        }))

        expect(entity.headers.Subject).toEqual(['=?UTF-8?B?SGk=?='])
        expect(entity.parts).toHaveLength(1)
        expect(entity.parts?.[0].parts).toHaveLength(2)
        expect(entity.parts?.[0].parts?.[1].headers['Content-Type']).toEqual(['text/html; charset=utf-8'])
    })
})
