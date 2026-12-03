import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadCaniemail } from '../../src/checks/caniemail.js'
import { buildReport, type ClientReport, type Report } from '../../src/checks/report.js'
import { createPropertyResolver, scanHtml } from '../../src/checks/scan.js'
import { parseMessage } from '../../src/mail/parse.js'
import { buildMessage } from '../support/smtp.js'

const caniemail = loadCaniemail(join(process.cwd(), 'resources', 'caniemail.json'))
const html = readFileSync(join(process.cwd(), 'test', 'fixtures', 'newsletter.html'), 'utf8')
const logo = {
    filename: 'logo.png',
    contentType: 'image/png',
    content: Buffer.from('89504e470d0a1a0a', 'hex'),
    cid: 'logo@example.test',
}

const reportFor = async (source: string, text?: string): Promise<Report> => {
    const raw = Buffer.from(buildMessage({
        html: source,
        text,
        attachments: [logo],
    }))

    return buildReport(await parseMessage(raw), raw.length, {
        caniemail,
        localHosts: ['localhost', '*.test'],
    })
}

const client = (report: Report, id: string): ClientReport => {
    const found = report.clients.find((candidate) => candidate.id === id)

    if (found === undefined) {
        throw new Error(`Missing client ${id}`)
    }

    return found
}

describe('scanHtml', () => {
    it('finds features with their source lines', () => {
        const scan = scanHtml(html, createPropertyResolver(caniemail.slugs))
        const lineOf = (slug: string) => html.slice(0, scan.features.find((item) => item.slug === slug)?.offset)
            .split('\n').length

        expect(lineOf('css-max-width')).toBe(6)
        expect(lineOf('css-display-flex')).toBe(7)
        expect(lineOf('css-gap')).toBe(7)
        expect(lineOf('css-at-media-prefers-color-scheme')).toBe(8)
        expect(lineOf('css-at-font-face')).toBe(11)
        expect(lineOf('css-border-radius')).toBe(16)
        expect(lineOf('image-base64')).toBe(19)
        expect(lineOf('image-png')).toBe(21)
        expect(lineOf('html-svg')).toBe(26)
        expect(scan.lang).toBeNull()
    })

    it('detects selectors, units and functions', () => {
        const css = 'a:hover > b + i, .x.y { width: calc(100% - 2rem); color: rgba(0,0,0,.5) }'
        const scan = scanHtml(`<style>${css}</style>`,
            createPropertyResolver(caniemail.slugs))
        const slugs = new Set(scan.features.map((item) => item.slug))

        for (const slug of ['css-pseudo-class-hover', 'css-selector-child', 'css-selector-adjacent-sibling',
            'css-selector-grouping', 'css-selector-chaining', 'css-unit-calc', 'css-unit-rem', 'css-unit-percent',
            'css-rgba', 'css-width']) {
            expect(slugs.has(slug), slug).toBe(true)
        }
    })
})

describe('buildReport', () => {
    it('reports Outlook for Windows problems with location and fix', async () => {
        const outlook = client(await reportFor(html, 'Hello'), 'outlook-windows')
        const flex = outlook.issues.find((issue) => issue.slug === 'css-display-flex')
        const maxWidth = outlook.issues.find((issue) => issue.slug === 'css-max-width')

        expect(flex?.severity).toBe('error')
        expect(flex?.locations[0].line).toBe(7)
        expect(flex?.fix).toContain('tables')
        expect(maxWidth?.locations[0].line).toBe(6)
        expect(maxWidth?.fix).toContain('ghost')
        expect(outlook.issues.some((issue) => issue.slug === 'css-border-radius')).toBe(true)
    })

    it('reports Gmail problems and passes Apple Mail', async () => {
        const report = await reportFor(html, 'Hello')
        const gmail = client(report, 'gmail-web')
        const apple = client(report, 'apple-mail-macos')

        expect(gmail.issues.find((issue) => issue.slug === 'image-base64')?.severity).toBe('error')
        expect(gmail.issues.find((issue) => issue.slug === 'html-svg')?.severity).toBe('error')
        expect(apple.issues.some((issue) => issue.slug === 'css-display-flex')).toBe(false)
        expect(apple.errors).toBeLessThan(gmail.errors)
    })

    it('marks Seznam as having no data and applies only general rules', async () => {
        const seznam = client(await reportFor(html, 'Hello'), 'seznam')

        expect(seznam.hasData).toBe(false)
        expect(seznam.issues.find((issue) => issue.slug === 'css-at-font-face')?.severity).toBe('warning')
        expect(seznam.issues.every((issue) => issue.support === 'unknown')).toBe(true)
    })

    it('lists features with support per client', async () => {
        const report = await reportFor(html, 'Hello')
        const flex = report.features.find((feature) => feature.slug === 'css-display-flex')

        expect(flex?.support['outlook-windows']).toBe('unsupported')
        expect(flex?.support['apple-mail-ios']).toBe('supported')
        expect(flex?.support.seznam).toBeNull()
    })

    it('checks links, images, text part and lang offline', async () => {
        const report = await reportFor(html)
        const ids = report.general.map((issue) => issue.id)

        expect(ids).toEqual(expect.arrayContaining(['link-local', 'link-http', 'link-relative', 'image-alt',
            'missing-text', 'a11y-lang']))
        expect(ids).not.toContain('image-cid-missing')
        expect(report.general.find((issue) => issue.id === 'link-local')?.locations[0].line).toBe(22)
    })

    it('flags single-part HTML messages without a text alternative', async () => {
        const raw = Buffer.from('From: a@example.test\r\nTo: b@example.test\r\nSubject: x\r\n'
            + 'Content-Type: text/html; charset=utf-8\r\n\r\n<html lang="en"><body><p>Hi</p></body></html>\r\n')
        const withText = Buffer.from(buildMessage({
            html: '<p>Hi</p>',
            text: 'Hi',
        }))
        const ids = async (source: Buffer) => buildReport(await parseMessage(source), source.length, {
            caniemail,
            localHosts: [],
        }).general.map((issue) => issue.id)

        expect(await ids(raw)).toContain('missing-text')
        expect(await ids(withText)).not.toContain('missing-text')
    })

    it('flags missing cid attachments', async () => {
        const raw = Buffer.from(buildMessage({
            html: '<html lang="en"><body><img src="cid:missing@x" alt="x" width="1"></body></html>',
            text: 'x',
        }))
        const report = buildReport(await parseMessage(raw), raw.length, {
            caniemail,
            localHosts: [],
        })

        expect(report.general.map((issue) => issue.id)).toContain('image-cid-missing')
    })

    it('warns about Gmail clipping and the style size limit', async () => {
        const css = '.a { color: red; }\n'.repeat(1000)
        const body = '<p>' + 'x'.repeat(110 * 1024) + '</p>'
        const report = await reportFor(`<html lang="en"><head><style>${css}</style></head><body>${body}</body></html>`,
            'x')
        const ids = report.general.map((issue) => issue.id)

        expect(ids).toContain('gmail-clipping')
        expect(ids).toContain('gmail-style-limit')
        expect(report.sizes.html).toBeGreaterThan(102 * 1024)
    })
})
