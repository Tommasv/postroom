import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadCaniemail } from '../../src/checks/caniemail.js'
import { buildReport, type ClientReport } from '../../src/checks/report.js'
import { htmlToMessage } from '../../src/mail/import.js'
import { parseMessage } from '../../src/mail/parse.js'

const caniemail = loadCaniemail(join(process.cwd(), 'resources', 'caniemail.json'))

const outlookFor = async (body: string, head = ''): Promise<ClientReport> => {
    const raw = htmlToMessage(`<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`)
    const report = buildReport(await parseMessage(raw), raw.length, {
        caniemail,
        localHosts: [],
    })
    const found = report.clients.find((client) => client.id === 'outlook-windows')

    if (found === undefined) {
        throw new Error('Missing Outlook for Windows')
    }

    return found
}

const slugs = (client: ClientReport): string[] => client.issues.map((issue) => issue.slug)

describe('Outlook for Windows rules', () => {
    it('reports padding outside table cells with the exact range', async () => {
        const body = '<div style="padding: 10px">A</div><a href="https://example.test" style="padding:12px 24px">Buy</a>'
            + '<table><tr><td style="padding: 8px">B</td></tr></table>'
        const outlook = await outlookFor(body)
        const padding = outlook.issues.find((issue) => issue.slug === 'outlook-padding')
        const link = outlook.issues.find((issue) => issue.slug === 'outlook-link-padding')
        const source = `<!DOCTYPE html><html><head></head><body>${body}</body></html>`

        expect(padding?.severity).toBe('error')
        expect(padding?.count).toBe(1)
        expect(link?.count).toBe(1)
        expect(padding?.ranges.map(([offset, length]) => source.slice(offset, offset + length)))
            .toEqual(['padding: 10px'])
        expect(padding?.locations[0].offset).toBe(source.indexOf('padding: 10px'))
        expect(slugs(outlook)).not.toContain('css-padding')
    })

    it('keeps the generic caniemail finding for CSS in <style> where the element is unknown', async () => {
        const outlook = await outlookFor('<p class="x">A</p>', '<style>.x { padding: 4px }</style>')

        expect(slugs(outlook)).toContain('css-padding')
        expect(slugs(outlook)).not.toContain('outlook-padding')
    })

    it('ignores markup that Outlook never sees', async () => {
        const outlook = await outlookFor('<!--[if !mso]><!--><div style="display:flex;padding:10px;max-width:600px">'
            + 'A</div><!--<![endif]--><p>B</p>')

        expect(slugs(outlook)).not.toContain('css-display-flex')
        expect(slugs(outlook)).not.toContain('outlook-padding')
        expect(slugs(outlook)).not.toContain('outlook-max-width')
    })

    it('reports widths, max-width, margins and line-height in context', async () => {
        const outlook = await outlookFor('<div style="width:300px;max-width:600px;margin:0 auto">A</div>'
            + '<span style="margin-left:8px">B</span><p style="margin-top:-4px;line-height:20px">C</p>'
            + '<p style="mso-line-height-rule:exactly;line-height:20px">D</p>'
            + '<table><tr><td width="600" style="max-width:600px">E</td></tr></table>')
        const issue = (slug: string) => outlook.issues.find((candidate) => candidate.slug === slug)

        expect(issue('outlook-width')?.severity).toBe('error')
        expect(issue('outlook-max-width')?.severity).toBe('error')
        expect(issue('outlook-max-width')?.count).toBe(1)
        expect(issue('outlook-margin-auto')?.count).toBe(1)
        expect(issue('outlook-margin-element')?.count).toBe(1)
        expect(issue('outlook-margin-negative')?.count).toBe(1)
        expect(issue('outlook-line-height')?.count).toBe(1)
    })

    it('accepts blocks wrapped in an Outlook-only table and softens max-width elsewhere', async () => {
        const ghost = '<!--[if mso]><table width="600" align="center"><tr><td style="padding:8px"><![endif]-->'
        const close = '<!--[if mso]></td></tr></table><![endif]-->'
        const wrapped = await outlookFor(`${ghost}<div style="max-width:600px;margin:0 auto;padding:8px">A</div>`
            + close)
        const nested = await outlookFor(`${ghost}<div><div style="max-width:300px">A</div></div>${close}`)

        expect(slugs(wrapped)).not.toContain('outlook-max-width')
        expect(slugs(wrapped)).not.toContain('outlook-margin-auto')
        expect(slugs(wrapped)).not.toContain('outlook-padding')
        expect(nested.issues.find((issue) => issue.slug === 'outlook-max-width')?.severity).toBe('warning')
    })

    it('reports images without a width attribute', async () => {
        const outlook = await outlookFor('<img src="https://example.test/a.png" alt="" style="width:100%">'
            + '<img src="https://example.test/b.png" alt="" width="600">')

        expect(outlook.issues.find((issue) => issue.slug === 'outlook-image-width')?.count).toBe(1)
    })

    it('reports web fonts without an Outlook fallback', async () => {
        const head = '<style>@font-face { font-family: "Brand"; src: url(https://example.test/brand.woff2) }</style>'
        const missing = await outlookFor('<p style="font-family: Brand, Arial, sans-serif">A</p>', head)
        const withAlt = await outlookFor('<p style="font-family: Brand, Arial; mso-font-alt: Arial">A</p>', head)
        const overridden = await outlookFor('<p style="font-family: Brand, Arial">A</p>',
            `${head}<!--[if mso]><style>p { font-family: Arial, sans-serif }</style><![endif]-->`)

        expect(missing.issues.find((issue) => issue.slug === 'outlook-web-font')?.severity).toBe('error')
        expect(slugs(withAlt)).not.toContain('outlook-web-font')
        expect(slugs(overridden)).not.toContain('outlook-web-font')
    })

    it('asks for PixelsPerInch, more urgently when the email uses VML', async () => {
        const plain = await outlookFor('<p>A</p>')
        const vml = await outlookFor('<!--[if mso]><v:roundrect href="https://example.test"></v:roundrect>'
            + '<![endif]--><p>A</p>')
        const fixed = await outlookFor('<p>A</p>', '<!--[if gte mso 9]><xml><o:OfficeDocumentSettings>'
            + '<o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->')

        expect(plain.issues.find((issue) => issue.slug === 'outlook-dpi')?.severity).toBe('info')
        expect(vml.issues.find((issue) => issue.slug === 'outlook-dpi')?.severity).toBe('warning')
        expect(slugs(fixed)).not.toContain('outlook-dpi')
    })

    it('reports width and height attributes only as percentages on images', async () => {
        const pixels = await outlookFor('<table width="600"><tr><td width="300" height="40">A</td></tr></table>'
            + '<img src="https://example.test/a.png" alt="A" width="200" height="50">')
        const percent = await outlookFor('<img src="https://example.test/a.png" alt="A" width="100%">'
            + '<table width="100%"><tr><td>A</td></tr></table>')

        expect(slugs(pixels)).not.toContain('html-width')
        expect(slugs(pixels)).not.toContain('html-height')
        expect(percent.issues.find((issue) => issue.slug === 'html-width')?.count).toBe(1)
    })

    it('applies the rules only to Outlook for Windows and counts them in its score', async () => {
        const raw = htmlToMessage('<html><head></head><body><div style="padding:10px">A</div></body></html>')
        const report = buildReport(await parseMessage(raw), raw.length, {
            caniemail,
            localHosts: [],
        })
        const outlook = report.clients.find((client) => client.id === 'outlook-windows')

        for (const client of report.clients.filter((candidate) => candidate.id !== 'outlook-windows')) {
            expect(client.issues.some((issue) => issue.slug.startsWith('outlook-'))).toBe(false)
        }

        expect(outlook?.score).toBeLessThan(100)
    })
})
