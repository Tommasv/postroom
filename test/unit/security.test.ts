import { request } from 'node:http'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPostroom } from '../../src/app.js'
import type { Config } from '../../src/config.js'
import { hostnameOf, isAllowedHost } from '../../src/http/hosts.js'
import { buildMessage, sendSmtp, sendSmtpSecure } from '../support/smtp.js'

const config = (overrides: Partial<Config>): Config => ({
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
    localHosts: ['localhost', '*.test'],
    templateFolders: [],
    editorUrl: 'phpstorm://open?file={file}&line={line}',
    auth: null,
    apiKeys: {},
    tlsPort: null,
    tlsHosts: [],
    smtpStarttls: false,
    smtpsPort: null,
    allowedHosts: [],
    ...overrides,
})

const portOf = (server: {
    address: () => unknown
}): number => (server.address() as {
    port: number
}).port

const get = (port: number, path: string, host: string, method = 'GET'): Promise<number> =>
    new Promise((resolve, reject) => {
        const outgoing = request({
            host: '127.0.0.1',
            port,
            path,
            method,
            headers: {
                host,
            },
        }, (response) => {
            response.resume()
            resolve(response.statusCode ?? 0)
        })

        outgoing.on('error', reject)
        outgoing.end()
    })

describe('Host header check', () => {
    it('reads the host name from a Host header', () => {
        expect(hostnameOf('LocalHost:8025')).toBe('localhost')
        expect(hostnameOf('[::1]:8025')).toBe('::1')
        expect(hostnameOf('mail.example.test.')).toBe('mail.example.test')
    })

    it('allows IP addresses, single-label names and local patterns only', () => {
        const patterns = ['localhost', '*.test']

        expect(isAllowedHost('127.0.0.1:8025', patterns)).toBe(true)
        expect(isAllowedHost('[::1]:8025', patterns)).toBe(true)
        expect(isAllowedHost('192.168.1.20', patterns)).toBe(true)
        expect(isAllowedHost('postroom:8025', patterns)).toBe(true)
        expect(isAllowedHost('dep--postroom', patterns)).toBe(true)
        expect(isAllowedHost('mail.example.test', patterns)).toBe(true)
        expect(isAllowedHost('rebind.attacker.example', patterns)).toBe(false)
        expect(isAllowedHost('10.attacker.example', patterns)).toBe(false)
        expect(isAllowedHost('example.test.attacker.example', patterns)).toBe(false)
        expect(isAllowedHost('mail.company.example', [...patterns, 'mail.company.example'])).toBe(true)
        expect(isAllowedHost('anything.example', ['*'])).toBe(true)
    })

    describe('in the server', () => {
        const postroom = createPostroom(config({
            allowedHosts: ['mail.company.example'],
        }))
        let port = 0

        beforeAll(async () => {
            await postroom.start()
            port = portOf(postroom.http.server)
        })

        afterAll(async () => {
            await postroom.stop()
        })

        it('refuses the web UI and API under a foreign host name', async () => {
            expect(await get(port, '/api/messages', 'rebind.attacker.example')).toBe(403)
            expect(await get(port, '/api/v2/messages', 'rebind.attacker.example:8025')).toBe(403)
            expect(await get(port, '/api/events', 'rebind.attacker.example')).toBe(403)
        })

        it('serves local and listed host names', async () => {
            expect(await get(port, '/api/messages', 'localhost:8025')).toBe(200)
            expect(await get(port, '/api/messages', 'postroom:8025')).toBe(200)
            expect(await get(port, '/api/messages', 'mail.company.example')).toBe(200)
        })

        it('keeps health and provider APIs open', async () => {
            expect(await get(port, '/api/health', 'rebind.attacker.example')).toBe(200)
            expect(await get(port, '/v3/mail/send', 'api.sendgrid.com', 'POST')).not.toBe(403)
        })
    })

    it('is not needed with a password', async () => {
        const postroom = createPostroom(config({
            auth: {
                user: 'team',
                password: 'secret',
            },
        }))

        await postroom.start()

        try {
            expect(await get(portOf(postroom.http.server), '/api/messages', 'mail.company.example')).toBe(401)
        } finally {
            await postroom.stop()
        }
    })
})

describe('SMTP over TLS', () => {
    const postroom = createPostroom(config({
        smtpStarttls: true,
        smtpsPort: 0,
    }))
    let smtpPort = 0
    let smtpsPort = 0
    let httpPort = 0
    let ca = ''

    beforeAll(async () => {
        await postroom.start()
        smtpPort = portOf(postroom.smtp.server)
        smtpsPort = postroom.smtps === null ? 0 : portOf(postroom.smtps.server)
        httpPort = portOf(postroom.http.server)
        ca = await (await fetch(`http://127.0.0.1:${httpPort}/api/ca.pem`)).text()
    })

    afterAll(async () => {
        await postroom.stop()
    })

    const message = (to: string) => buildMessage({
        to: [to],
        subject: to,
        html: '<p>Hello</p>',
    })

    const subjects = async (): Promise<string[]> => ((await (await fetch(`http://127.0.0.1:${httpPort}/api/messages`))
        .json()) as {
        messages: Array<{
            subject: string
        }>
    }).messages.map((entry) => entry.subject)

    it('offers STARTTLS with a certificate from the local authority', async () => {
        const result = await sendSmtpSecure({
            port: smtpPort,
            host: '127.0.0.1',
            mode: 'starttls',
            ca,
            servername: 'postroom',
        }, 'app@example.test', ['starttls@example.test'], message('starttls@example.test'))

        expect(result.plain.join('\n')).toContain('STARTTLS')
        expect(result.authorized).toBe(true)
        expect(await subjects()).toContain('starttls@example.test')
    })

    it('still accepts plain SMTP when STARTTLS is offered', async () => {
        await sendSmtp(smtpPort, '127.0.0.1', 'app@example.test', ['plain@example.test'],
            message('plain@example.test'))

        expect(await subjects()).toContain('plain@example.test')
    })

    it('accepts implicit TLS on the SMTPS port', async () => {
        const result = await sendSmtpSecure({
            port: smtpsPort,
            host: '127.0.0.1',
            mode: 'implicit',
            ca,
            servername: 'mail.example.test',
        }, 'app@example.test', ['smtps@example.test'], message('smtps@example.test'))

        expect(result.authorized).toBe(true)
        expect(result.transcript.join('\n')).not.toContain('STARTTLS')
        expect(await subjects()).toContain('smtps@example.test')
    })
})
