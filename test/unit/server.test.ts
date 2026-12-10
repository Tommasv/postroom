import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPostroom } from '../../src/app.js'
import { parseCredentials } from '../../src/config.js'
import { splitCredentials } from '../../src/watch.js'
import { buildMessage, sendSmtp } from '../support/smtp.js'

const postroom = createPostroom({
    hostname: '127.0.0.1',
    smtpPort: 0,
    publishedSmtpPort: 1025,
    httpPort: 0,
    databasePath: ':memory:',
    caniemailPath: join(process.cwd(), 'resources', 'caniemail.json'),
    uiDir: null,
    maxMessages: 100,
    maxAgeMs: 60_000,
    maxMessageSize: 64 * 1024,
    localHosts: ['localhost', '[::1]'],
    templateFolders: [`${join(process.cwd(), 'test', 'fixtures', 'templates')}=/home/dev/project/templates`],
    editorUrl: 'phpstorm://open?file={file}&line={line}',
    auth: null,
    apiKeys: {},
    tlsPort: null,
    tlsHosts: [],
    smtpStarttls: false,
    smtpsPort: null,
    allowedHosts: [],
})
let smtpPort = 0
let base = ''

const api = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const response = await fetch(`${base}${path}`, init)

    return await response.json() as T
}

const send = (to: string, subject: string, html = '<p>Hello</p>') => sendSmtp(smtpPort, '127.0.0.1',
    'app@example.test', [to], buildMessage({
        to: [to],
        subject,
        html,
        text: 'Hello',
    }))

beforeAll(async () => {
    await postroom.start()

    const address = postroom.smtp.server.address()

    smtpPort = typeof address === 'object' && address !== null ? address.port : 0
    base = `http://127.0.0.1:${(postroom.http.server.address() as {
        port: number
    }).port}`
})

afterAll(async () => {
    await postroom.stop()
})

describe('SMTP and API', () => {
    it('accepts mail without TLS, with any credentials, and never offers STARTTLS', async () => {
        const transcript = await send('first@example.test', 'First')

        expect(transcript.join('\n')).not.toContain('STARTTLS')
        expect(transcript.join('\n')).toContain('AUTH PLAIN LOGIN CRAM-MD5')
    })

    it('stores mail and exposes it with its report', async () => {
        const list = await api<{
            total: number
            messages: Array<{
                id: string
                subject: string
                envelopeTo: string[]
            }>
        }>('/api/messages?to=first@example.test')

        expect(list.total).toBe(1)
        expect(list.messages[0].subject).toBe('First')

        const report = await api<{
            clients: Array<{
                id: string
            }>
        }>(`/api/messages/${list.messages[0].id}/report`)

        expect(report.clients.map((client) => client.id)).toContain('outlook-windows')
    })

    it('waits for a message that arrives later', async () => {
        const waiting = fetch(`${base}/api/messages/wait?to=later@example.test&timeout=5000`)

        await new Promise((resolve) => setTimeout(resolve, 100))
        await send('later@example.test', 'Later')

        const response = await waiting

        expect(response.status).toBe(200)
        expect((await response.json() as {
            subject: string
        }).subject).toBe('Later')

        const timeout = await fetch(`${base}/api/messages/wait?to=nobody@example.test&timeout=200`)

        expect(timeout.status).toBe(408)
    })

    it('rejects messages over the size limit', async () => {
        await expect(send('big@example.test', 'Big', `<p>${'x'.repeat(100 * 1024)}</p>`)).rejects.toThrow('552')
    })

    it('serves previews with a locked-down CSP', async () => {
        const list = await api<{
            messages: Array<{
                id: string
            }>
        }>('/api/messages?to=first@example.test')
        const response = await fetch(`${base}/api/messages/${list.messages[0].id}/preview?client=gmail-web`)
        const csp = response.headers.get('content-security-policy') ?? ''

        expect(response.status).toBe(200)
        expect(csp).toContain('default-src \'none\'')
        expect(csp).toContain('img-src data: \'self\' localhost:*')
        expect(csp).not.toContain('[::1]')
        expect(await response.text()).toContain('<p>Hello</p>')

        const unknown = await fetch(`${base}/api/messages/${list.messages[0].id}/preview?client=lotus-notes`)

        expect(unknown.status).toBe(400)
    })

    it('streams new messages as server-sent events', async () => {
        const controller = new AbortController()
        const response = await fetch(`${base}/api/events`, {
            signal: controller.signal,
        })
        const reader = (response.body as ReadableStream<Uint8Array>).getReader()
        let received = ''

        await send('events@example.test', 'Event')

        while (! received.includes('event: created')) {
            const chunk = await reader.read()

            received += new TextDecoder().decode(chunk.value)
        }

        controller.abort()
        expect(received).toContain('event: created')
    })
})

describe('MailHog-compatible API', () => {
    type Item = {
        ID: string
        To: Array<{
            Mailbox: string
            Domain: string
        }>
        Content: {
            Headers: Record<string, string[]>
            Body: string
        }
        Raw: {
            From: string
            Data: string
        }
        Created: string
        MIME: {
            Parts: unknown[]
        } | null
    }

    it('searches by recipient like MailHog v2', async () => {
        await send('mailhog@example.test', 'MailHog')

        const result = await api<{
            total: number
            count: number
            start: number
            items: Item[]
        }>('/api/v2/search?kind=to&query=mailhog%40example.test&limit=100')

        expect(result.total).toBe(1)
        expect(result.count).toBe(1)
        expect(result.start).toBe(0)
        expect(result.items[0].To[0]).toEqual({
            Relays: null,
            Mailbox: 'mailhog',
            Domain: 'example.test',
            Params: '',
        })
        expect(result.items[0].Content.Headers.Subject).toEqual(['=?UTF-8?B?TWFpbEhvZw==?='])
        expect(result.items[0].Raw.From).toBe('app@example.test')
        expect(result.items[0].MIME?.Parts.length).toBe(1)
        expect(Date.parse(result.items[0].Created)).not.toBeNaN()
    })

    it('searches containing text and lists v2 messages', async () => {
        const containing = await api<{
            total: number
        }>('/api/v2/search?kind=containing&query=mailhog%40example')
        const all = await api<{
            total: number
            items: Item[]
        }>('/api/v2/messages?limit=2')

        expect(containing.total).toBe(1)
        expect(all.items).toHaveLength(2)
        expect(all.total).toBeGreaterThan(2)
    })

    it('deletes one message and all messages through v1', async () => {
        const [item] = (await api<{
            items: Item[]
        }>('/api/v2/search?kind=to&query=mailhog%40example.test')).items

        expect((await fetch(`${base}/api/v1/messages/${item.ID}`)).status).toBe(200)
        expect((await fetch(`${base}/api/v1/messages/${item.ID}`, {
            method: 'DELETE',
        })).status).toBe(200)
        expect((await fetch(`${base}/api/v1/messages/${item.ID}`)).status).toBe(404)
        expect((await fetch(`${base}/api/v1/messages`, {
            method: 'DELETE',
        })).status).toBe(200)
        expect(await api<unknown[]>('/api/v1/messages')).toEqual([])
    })
})

describe('Developer features', () => {
    const json = (method: string, body: unknown): RequestInit => ({
        method,
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
    })

    it('simulates SMTP failures and turns them off again', async () => {
        await api('/api/faults', json('PUT', {
            mode: 'tempfail',
            recipient: 'flaky@',
        }))
        await expect(send('flaky@example.test', 'Flaky')).rejects.toThrow('451')
        await send('steady@example.test', 'Steady')
        await api('/api/faults', json('PUT', {
            mode: 'reject',
            recipient: '',
        }))
        await expect(send('anyone@example.test', 'Rejected')).rejects.toThrow('550')
        expect((await api<{
            mode: string
        }>('/api/faults', json('PUT', {
            mode: 'off',
        }))).mode).toBe('off')
        await send('flaky@example.test', 'Flaky again')
    })

    it('imports HTML, extracts links and codes, pins and compares versions', async () => {
        const importHtml = async (html: string) => (await api<{
            id: string
        }>('/api/messages/import', {
            method: 'POST',
            headers: {
                'Content-Type': 'text/html',
            },
            body: html,
        })).id
        const first = await importHtml('<html><head><title>Welcome</title></head><body><p>Code 731904</p>'
            + '<a href="https://app.example.test/start">Start</a></body></html>')
        const second = await importHtml('<html><head><title>Welcome</title></head><body><p>Code 731904</p>'
            + '<div style="display:flex">New</div></body></html>')

        expect((await api<Array<{
            url: string
        }>>(`/api/messages/${first}/links`))[0].url).toBe('https://app.example.test/start')
        expect((await api<Array<{
            code: string
        }>>(`/api/messages/${first}/codes`)).map((code) => code.code)).toEqual(['731904'])
        expect((await api<{
            id: string
        }>(`/api/messages/${second}/previous`)).id).toBe(first)

        const diff = await api<{
            html: Array<{
                op: string
                text: string
            }>
            addedFeatures: string[]
        }>(`/api/messages/${second}/diff/${first}`)

        expect(diff.html.some((line) => line.op === 'added' && line.text.includes('display:flex'))).toBe(true)
        expect(diff.addedFeatures).toContain('display:flex')

        await fetch(`${base}/api/messages/${first}`, json('PATCH', {
            pinned: true,
        }))

        const sources = await api<Array<{
            source: string
        }>>('/api/sources')

        expect(sources.map((source) => source.source)).toContain('import')
        expect((await api<{
            total: number
        }>('/api/messages?query=is:pinned')).total).toBe(1)
        await fetch(`${base}/api/messages?source=import&keepPinned=1`, {
            method: 'DELETE',
        })
        expect((await api<{
            messages: Array<{
                id: string
            }>
        }>('/api/messages?source=import')).messages.map((message) => message.id)).toEqual([first])
    })
})

describe('Bulk actions and recipients', () => {
    it('lists recipients and applies actions to many messages', async () => {
        await send('bulk-a@example.test', 'Bulk A')
        await send('bulk-b@example.test', 'Bulk B')

        const recipients = await api<Array<{
            address: string
            count: number
        }>>('/api/recipients')

        expect(recipients.map((recipient) => recipient.address)).toEqual(expect.arrayContaining([
            'bulk-a@example.test',
            'bulk-b@example.test',
        ]))

        const ids = (await api<{
            messages: Array<{
                id: string
            }>
        }>('/api/messages?query=subject:Bulk')).messages.map((message) => message.id)
        const bulk = (body: unknown) => api<{
            affected: number
        }>('/api/messages/bulk', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
        })

        expect((await bulk({
            ids,
            action: 'pin',
        })).affected).toBe(2)
        expect((await api<{
            total: number
        }>('/api/messages?query=subject:Bulk is:pinned')).total).toBe(2)
        expect((await bulk({
            ids,
            action: 'delete',
        })).affected).toBe(2)
        expect((await api<{
            total: number
        }>('/api/messages?query=subject:Bulk')).total).toBe(0)
        expect((await fetch(`${base}/api/messages/bulk`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                ids,
                action: 'explode',
            }),
        })).status).toBe(400)
    })
})

describe('Baselines', () => {
    it('flags a regression against the baseline of the same template', async () => {
        const importHtml = async (html: string) => (await api<{
            id: string
        }>('/api/messages/import?source=templates&name=welcome.html', {
            method: 'POST',
            headers: {
                'Content-Type': 'text/html',
            },
            body: html,
        })).id
        const good = await importHtml('<html lang="en"><body><table role="presentation"><tr><td>Hi</td></tr></table>'
            + '</body></html>')

        expect((await api<{
            subject: string
            source: string
        }>(`/api/messages/${good}`))).toMatchObject({
            subject: 'welcome.html',
            source: 'templates',
        })
        expect((await fetch(`${base}/api/messages/${good}/baseline`, {
            method: 'PUT',
        })).status).toBe(204)

        const worse = await importHtml('<html lang="en"><body><div style="display:flex;border-radius:4px">Hi</div>'
            + '</body></html>')
        const report = await api<{
            baseline: {
                id: string
                regressed: boolean
                addedFeatures: string[]
            }
        }>(`/api/messages/${worse}/report`)

        expect(report.baseline.id).toBe(good)
        expect(report.baseline.regressed).toBe(true)
        expect(report.baseline.addedFeatures).toContain('display:flex')
        expect((await api<{
            messages: Array<{
                id: string
                regressed: boolean
            }>
        }>('/api/messages?source=templates')).messages.find((message) => message.id === worse)?.regressed).toBe(true)
        expect((await api<{
            isBaseline: boolean
            pinned: boolean
        }>(`/api/messages/${good}`))).toMatchObject({
            isBaseline: true,
            pinned: true,
        })
    })
})

describe('Settings, recheck and export', () => {
    it('changes retention and local hosts at runtime and rechecks messages', async () => {
        await send('settings@example.test', 'Settings', '<a href="https://shop.dev.example/x">Shop</a>')

        const [message] = (await api<{
            messages: Array<{
                id: string
            }>
        }>('/api/messages?to=settings@example.test')).messages
        const localIds = async () => (await api<{
            general: Array<{
                id: string
            }>
        }>(`/api/messages/${message.id}/report`)).general.map((issue) => issue.id)

        expect(await localIds()).not.toContain('link-local')

        const updated = await api<{
            values: {
                maxMessages: number
                extraLocalHosts: string[]
            }
        }>('/api/settings', {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                maxMessages: 500,
                extraLocalHosts: ['*.dev.example'],
            }),
        })

        expect(updated.values).toMatchObject({
            maxMessages: 500,
            extraLocalHosts: ['*.dev.example'],
        })
        expect((await api<{
            rechecked: number
        }>('/api/messages/recheck', {
            method: 'POST',
        })).rechecked).toBeGreaterThan(0)
        expect(await localIds()).toContain('link-local')

        const markdown = await fetch(`${base}/api/messages/${message.id}/report.md`)

        expect(markdown.headers.get('content-type')).toContain('text/markdown')
        expect(await markdown.text()).toContain('# Email check: Settings')
    })
})

describe('Seznam Email profile API', () => {
    it('serves the test email, stores a profile, rechecks and exports it', async () => {
        const json = (body: unknown, method = 'PUT'): RequestInit => ({
            method,
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
        })
        const test = await fetch(`${base}/api/seznam/test.eml`)

        expect(test.headers.get('content-type')).toContain('message/rfc822')
        expect(await test.text()).toContain('Subject: Postroom: Seznam Email support test')

        const imported = await api<{
            id: string
        }>('/api/seznam/test/import', {
            method: 'POST',
        })
        const seznam = async () => (await api<{
            clients: Array<{
                id: string
                hasData: boolean
                score: number | null
            }>
        }>(`/api/messages/${imported.id}/report`)).clients.find((client) => client.id === 'seznam')

        expect((await seznam())?.hasData).toBe(false)
        expect((await fetch(`${base}/api/seznam/profile.json`)).status).toBe(404)
        expect((await fetch(`${base}/api/messages/${imported.id}/preview?client=seznam`)).status).toBe(200)

        const invalid = await fetch(`${base}/api/seznam/profile`, json({
            testedAt: 'yesterday',
            results: {},
        }))

        expect(invalid.status).toBe(400)
        expect(await invalid.json()).toEqual({
            error: 'testedAt must be a date (YYYY-MM-DD)',
        })

        const saved = await api<{
            rechecked: number
        }>('/api/seznam/profile', json({
            testedAt: '2026-12-06',
            results: {
                'html-style': 'y',
                'css-display-flex': 'n',
            },
        }))

        expect(saved.rechecked).toBeGreaterThan(0)
        expect((await seznam())?.hasData).toBe(true)
        expect((await seznam())?.score).toBe(50)
        expect((await api<{
            clients: Array<{
                id: string
                hasData: boolean
            }>
        }>('/api/info')).clients.find((client) => client.id === 'seznam')?.hasData).toBe(true)

        const exported = await fetch(`${base}/api/seznam/profile.json`)

        expect(exported.headers.get('content-disposition')).toContain('seznam-profile-2026-12-06.json')
        expect(await exported.json()).toEqual({
            client: 'seznam',
            testedAt: '2026-12-06',
            results: {
                'html-style': 'y',
                'css-display-flex': 'n',
            },
        })

        await api('/api/seznam/profile', {
            method: 'DELETE',
        })
        expect((await seznam())?.hasData).toBe(false)
        expect((await api<{
            profile: unknown
        }>('/api/seznam')).profile).toBeNull()
    })
})

describe('Outlook fixes API', () => {
    it('fixes the HTML of a message, scores it and offers it as a download', async () => {
        const html = '<!DOCTYPE html><html><head></head><body><div style="max-width:600px;margin:0 auto;'
            + 'padding:16px;line-height:20px">Hello</div></body></html>'
        const imported = await api<{
            id: string
        }>('/api/messages/import?name=Outlook%20fix', {
            method: 'POST',
            headers: {
                'Content-Type': 'text/html',
            },
            body: html,
        })
        const fixed = await api<{
            html: string
            fixes: Array<{
                id: string
                applied: boolean
                changes: unknown[]
            }>
            score: {
                before: number
                after: number
            }
            remaining: Array<{
                slug: string
            }>
        }>(`/api/messages/${imported.id}/outlook-fix`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({}),
        })

        expect(fixed.fixes.filter((fix) => fix.applied).map((fix) => fix.id)).toEqual(['ghost-table', 'line-height',
            'dpi'])
        expect(fixed.html).toContain('<!--[if mso]><table role="presentation" width="600" align="center"')
        expect(fixed.score.after).toBeGreaterThan(fixed.score.before)
        expect(fixed.remaining.some((issue) => issue.slug.startsWith('outlook-'))).toBe(false)

        const partial = await api<{
            html: string
        }>(`/api/messages/${imported.id}/outlook-fix`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                fixes: ['line-height', 'unknown'],
            }),
        })

        expect(partial.html).toBe(html.replace('line-height', 'mso-line-height-rule: exactly; line-height'))

        const download = await fetch(`${base}/api/messages/${imported.id}/outlook-fix.html?fixes=dpi`)

        expect(download.headers.get('content-disposition')).toBe('attachment; filename="Outlook-fix-outlook.html"')
        expect(await download.text()).toContain('<o:PixelsPerInch>96</o:PixelsPerInch>')
        expect((await fetch(`${base}/api/messages/missing/outlook-fix`, {
            method: 'POST',
        })).status).toBe(404)
    })
})

describe('Template search API', () => {
    it('finds the template line of a finding and links it to the editor', async () => {
        const html = '<!DOCTYPE html><html><head></head><body><div class="content" style="padding: 10px; '
            + 'max-width: 580px">Dobrý den, objednávka v Praze</div></body></html>'
        const imported = await api<{
            id: string
        }>('/api/messages/import?name=Template', {
            method: 'POST',
            headers: {
                'Content-Type': 'text/html',
            },
            body: html,
        })
        const offset = html.indexOf('max-width')
        const found = await api<{
            configured: boolean
            matches: Array<{
                file: string
                relative: string
                line: number
                url: string
            }>
        }>(`/api/messages/${imported.id}/template?offset=${offset}&length=16`)

        expect(found.configured).toBe(true)
        expect(found.matches[0]).toEqual({
            file: '/home/dev/project/templates/emails/order.latte',
            relative: 'emails/order.latte',
            line: 4,
            text: 'style="padding: 10px; max-width: 580px">',
            url: 'phpstorm://open?file=/home/dev/project/templates/emails/order.latte&line=4',
        })

        const text = await api<{
            matches: Array<{
                line: number
            }>
        }>(`/api/messages/${imported.id}/template?offset=${html.indexOf('v Praze') + 1}&length=1`)

        expect(text.matches[0]?.line).toBe(6)
    })
})

describe('access protection for a server', () => {
    it('asks for the password everywhere except the health check when POSTROOM_AUTH is set', async () => {
        const guarded = createPostroom({
            hostname: '127.0.0.1',
            smtpPort: 0,
            publishedSmtpPort: 1025,
            httpPort: 0,
            databasePath: ':memory:',
            caniemailPath: join(process.cwd(), 'resources', 'caniemail.json'),
            uiDir: null,
            maxMessages: 100,
            maxAgeMs: 60_000,
            maxMessageSize: 64 * 1024,
            localHosts: ['localhost'],
            templateFolders: [],
            editorUrl: 'phpstorm://open?file={file}&line={line}',
            auth: parseCredentials('team:s3cret:with-colon'),
            apiKeys: {},
            tlsPort: null,
            tlsHosts: [],
            smtpStarttls: false,
            smtpsPort: null,
            allowedHosts: [],
        })

        await guarded.start()

        const url = `http://127.0.0.1:${(guarded.http.server.address() as {
            port: number
        }).port}`
        const login = splitCredentials(`${url.replace('://', '://team:s3cret%3Awith-colon@')}/`)

        try {
            const anonymous = await fetch(`${url}/api/messages`)
            const wrong = await fetch(`${url}/api/v2/messages`, {
                headers: {
                    Authorization: `Basic ${Buffer.from('team:nope').toString('base64')}`,
                },
            })

            expect(anonymous.status).toBe(401)
            expect(anonymous.headers.get('www-authenticate')).toContain('Basic realm="Postroom"')
            expect(wrong.status).toBe(401)
            expect((await fetch(`${url}/api/health`)).status).toBe(200)
            expect(login.base).toBe(url)
            expect((await fetch(`${login.base}/api/messages`, {
                headers: login.headers,
            })).status).toBe(200)
        } finally {
            await guarded.stop()
        }
    })

    it('refuses settings it cannot use instead of running with them', () => {
        expect(parseCredentials(undefined)).toBeNull()
        expect(() => parseCredentials('team')).toThrow('POSTROOM_AUTH must look like user:password')
        expect(() => parseCredentials('team:')).toThrow('POSTROOM_AUTH must look like user:password')
        expect(splitCredentials('http://localhost:8025/').headers).toEqual({})
    })
})
