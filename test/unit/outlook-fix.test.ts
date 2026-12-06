import { describe, expect, it } from 'vitest'
import { fixOutlook, type OutlookFixId } from '../../src/checks/outlook-fix.js'
import { scanOutlook } from '../../src/checks/outlook.js'

const page = (body: string, head = '') => `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`

const findings = (html: string): string[] => scanOutlook(html).findings.map((finding) => finding.id)

const only = (html: string, id: OutlookFixId) => fixOutlook(html, new Set([id]))

const GHOST_CLOSE = '<!--[if mso]></td></tr></table><![endif]-->'

describe('Outlook fixes', () => {
    it('wraps blocks in an Outlook-only table with the width, alignment and padding', () => {
        const html = page('<div style="max-width:600px;margin:0 auto;padding:12px 16px">A</div>'
            + '<p style="padding: 8px">B</p>')
        const result = only(html, 'ghost-table')

        expect(result.html).toBe(page('<!--[if mso]><table role="presentation" width="600" align="center" '
            + 'cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:12px 16px"><![endif]-->'
            + `<div style="max-width:600px;margin:0 auto;padding:12px 16px">A</div>${GHOST_CLOSE}`
            + '<!--[if mso]><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">'
            + `<tr><td style="padding: 8px"><![endif]--><p style="padding: 8px">B</p>${GHOST_CLOSE}`))
        expect(result.fixes.find((fix) => fix.id === 'ghost-table')?.changes).toHaveLength(2)
        expect(findings(result.html)).not.toContain('outlook-max-width')
        expect(findings(result.html)).not.toContain('outlook-margin-auto')
        expect(findings(result.html)).not.toContain('outlook-padding')
    })

    it('adds the padding to an Outlook-only table that is already there', () => {
        const html = page('<!--[if mso]><table width="600"><tr><td><![endif]--><div style="padding: 16px">A</div>'
            + GHOST_CLOSE)
        const result = only(html, 'ghost-table')

        expect(result.html).toBe(page('<!--[if mso]><table width="600"><tr><td style="padding: 16px"><![endif]-->'
            + `<div style="padding: 16px">A</div>${GHOST_CLOSE}`))
        expect(findings(result.html)).not.toContain('outlook-padding')
    })

    it('moves the size of a button into an Outlook-only cell, but leaves links inside text alone', () => {
        const html = page('<table><tr><td align="center"><a href="https://example.test" style="padding:12px 24px;'
            + 'background:#0055ff;color:#ffffff;border-radius:4px">Buy</a></td></tr></table><p>Read <a '
            + 'href="https://example.test" style="padding:2px">more</a> here</p>')
        const result = only(html, 'button')

        expect(result.html).toContain('<td align="center"><!--[if mso]><table role="presentation" align="center" '
            + 'cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:12px 24px; background-color: '
            + '#0055ff"><![endif]--><a ')
        expect(result.html).toContain(`>Buy</a>${GHOST_CLOSE}</td>`)
        expect(result.html).toContain('<p>Read <a href="https://example.test" style="padding:2px">more</a>')
        expect(scanOutlook(result.html).findings.find((finding) => finding.id === 'outlook-link-padding')?.refs)
            .toHaveLength(1)
    })

    it('adds align, mso-line-height-rule and image widths', () => {
        const html = page('<table style="margin:0 auto"><tr><td>A</td></tr></table>'
            + '<p style="font-size:14px;line-height:20px">B</p>'
            + '<img src="https://example.test/a.png" alt="" style="width:100%;max-width:560px">'
            + '<img src="https://example.test/b.png" alt="" style="width: 120px" />'
            + '<img src="https://example.test/c.png" alt="">')
        const result = fixOutlook(html, new Set(['center-table', 'line-height', 'image-width']))

        expect(result.html).toContain('<table style="margin:0 auto" align="center">')
        expect(result.html).toContain('style="font-size:14px;mso-line-height-rule: exactly; line-height:20px"')
        expect(result.html).toContain('style="width:100%;max-width:560px" width="560">')
        expect(result.html).toContain('style="width: 120px" width="120" />')
        expect(result.html).toContain('<img src="https://example.test/c.png" alt="">')
        expect(findings(result.html)).not.toContain('outlook-margin-auto')
        expect(findings(result.html)).not.toContain('outlook-line-height')
        expect(scanOutlook(result.html).findings.find((finding) => finding.id === 'outlook-image-width')?.refs)
            .toHaveLength(1)
    })

    it('adds mso-font-alt with the next font of the stack', () => {
        const head = '<style>@font-face { font-family: "Brand"; src: url(https://example.test/b.woff2) }'
            + 'h1 { font-family: Brand, Georgia, serif }</style>'
        const html = page('<p style="font-family: Brand, \'Trebuchet MS\', sans-serif">A</p>'
            + '<p style=\'font-family: Brand, sans-serif\'>B</p><h1>C</h1>', head)
        const result = only(html, 'web-font')

        expect(result.html).toContain('font-family: Brand, \'Trebuchet MS\', sans-serif; mso-font-alt: '
            + '\'Trebuchet MS\'"')
        expect(result.html).toContain('font-family: Brand, sans-serif; mso-font-alt: Arial\'')
        expect(result.html).toContain('h1 { font-family: Brand, Georgia, serif; mso-font-alt: Georgia }')
        expect(findings(result.html)).not.toContain('outlook-web-font')
    })

    it('adds the PixelsPerInch setting and the Office namespaces', () => {
        const html = '<!DOCTYPE html><html lang="en"><head><title>A</title></head><body><!--[if mso]>'
            + '<v:rect></v:rect><![endif]--><p>A</p></body></html>'
        const result = only(html, 'dpi')

        expect(result.html).toContain('<html lang="en" xmlns:o="urn:schemas-microsoft-com:office:office" '
            + 'xmlns:v="urn:schemas-microsoft-com:vml"><head><!--[if gte mso 9]><xml><o:OfficeDocumentSettings>')
        expect(findings(result.html)).not.toContain('outlook-dpi')
        expect(fixOutlook('<p>No head</p>').fixes.find((fix) => fix.id === 'dpi')?.changes).toHaveLength(0)
    })

    it('lists every fix but applies only the selected ones and leaves the rest of the HTML untouched', () => {
        const html = page('<div style="padding:10px;line-height:20px">A</div><!--[if !mso]><!--><div '
            + 'style="padding:10px">Modern</div><!--<![endif]-->')
        const result = fixOutlook(html, new Set(['line-height']))
        const all = fixOutlook(html)

        expect(result.fixes.find((fix) => fix.id === 'ghost-table')).toMatchObject({
            applied: false,
        })
        expect(result.fixes.find((fix) => fix.id === 'ghost-table')?.changes).toHaveLength(1)
        expect(result.fixes.find((fix) => fix.id === 'line-height')?.applied).toBe(true)
        expect(result.html).toBe(html.replace('line-height', 'mso-line-height-rule: exactly; line-height'))
        expect(all.html).toContain('<div style="padding:10px">Modern</div>')
        expect(all.html.split('<!--[if mso]><table').length - 1).toBe(1)
        expect(fixOutlook(all.html).fixes.every((fix) => fix.changes.length === 0)).toBe(true)
    })
})
