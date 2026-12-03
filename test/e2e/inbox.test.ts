import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildMessage, sendSmtp } from '../support/smtp.js'

const [smtpHost, smtpPort] = (process.env.DEADLETTER_SMTP ?? 'localhost:1025').split(':')
const base = process.env.DEADLETTER_URL ?? 'http://localhost:8025'
const html = readFileSync(join(process.cwd(), 'test', 'fixtures', 'newsletter.html'), 'utf8')
const recipient = `e2e-${Date.now()}@example.test`

const json = async <T>(path: string): Promise<T> => {
    const response = await fetch(`${base}${path}`)

    expect(response.status, path).toBe(200)

    return await response.json() as T
}

describe('Deadletter container', () => {
    it('runs on a network without a default route', () => {
        const routes = readFileSync('/proc/net/route', 'utf8').split('\n').slice(1)
            .map((line) => line.trim().split(/\s+/))
            .filter((fields) => fields.length > 2)

        expect(routes.some((fields) => fields[1] === '00000000')).toBe(false)
    })

    it('receives mail over SMTP and reports client problems', async () => {
        await sendSmtp(Number(smtpPort), smtpHost, 'app@example.test', [recipient], buildMessage({
            to: [recipient],
            subject: 'E2E newsletter',
            html,
            text: 'Hello',
            attachments: [{
                filename: 'logo.png',
                contentType: 'image/png',
                content: Buffer.from('89504e470d0a1a0a', 'hex'),
                cid: 'logo@example.test',
            }],
        }))

        const message = await json<{
            id: string
            subject: string
            errors: number
        }>(`/api/messages/wait?to=${encodeURIComponent(recipient)}&timeout=10000`)

        expect(message.subject).toBe('E2E newsletter')
        expect(message.errors).toBeGreaterThan(0)

        const report = await json<{
            clients: Array<{
                id: string
                issues: Array<{
                    slug: string
                    locations: Array<{
                        line: number
                    }>
                }>
            }>
        }>(`/api/messages/${message.id}/report`)
        const outlook = report.clients.find((client) => client.id === 'outlook-windows')

        expect(outlook?.issues.find((issue) => issue.slug === 'css-display-flex')?.locations[0].line).toBe(7)

        const preview = await fetch(`${base}/api/messages/${message.id}/preview?client=outlook-windows&dark=1`)

        expect(preview.headers.get('content-security-policy')).toContain('default-src \'none\'')
        expect(await preview.text()).toContain('<table width="600">')

        const cid = await fetch(`${base}/api/messages/${message.id}/cid/logo%40example.test`)

        expect(cid.headers.get('content-type')).toBe('image/png')
    })

    it('answers MailHog API clients', async () => {
        const result = await json<{
            total: number
            items: Array<{
                ID: string
                Content: {
                    Headers: Record<string, string[]>
                }
            }>
        }>(`/api/v2/search?kind=to&query=${encodeURIComponent(recipient)}&limit=100`)

        expect(result.total).toBe(1)
        expect(result.items[0].Content.Headers['Message-ID']).toHaveLength(1)

        const deleted = await fetch(`${base}/api/v1/messages/${result.items[0].ID}`, {
            method: 'DELETE',
        })

        expect(deleted.status).toBe(200)
        expect((await json<{
            total: number
        }>(`/api/v2/search?kind=to&query=${encodeURIComponent(recipient)}`)).total).toBe(0)
    })

    it('serves the web UI', async () => {
        const response = await fetch(`${base}/messages/anything`)

        expect(response.status).toBe(200)
        expect(await response.text()).toContain('<title>Deadletter</title>')
    })
})
