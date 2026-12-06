import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadCaniemail } from '../../src/checks/caniemail.js'
import { findClient } from '../../src/checks/clients.js'
import { darkenColor } from '../../src/preview/colors.js'
import { applyMsoConditionals, renderPreview, type PreviewOptions } from '../../src/preview/render.js'

const caniemail = loadCaniemail(join(process.cwd(), 'resources', 'caniemail.json'))
const html = readFileSync(join(process.cwd(), 'test', 'fixtures', 'newsletter.html'), 'utf8')

const render = (source: string, overrides: Partial<PreviewOptions>): string => renderPreview(source, {
    client: null,
    dark: false,
    images: 'local',
    caniemail,
    cidUrl: (cid) => `/cid/${cid}`,
    ...overrides,
})

describe('applyMsoConditionals', () => {
    it('reveals Outlook-only content and hides non-Outlook content', () => {
        const output = applyMsoConditionals(html, true)

        expect(output).toContain('<table width="600"><tr><td>')
        expect(output).not.toContain('Modern clients only')
    })

    it('leaves other clients untouched', () => {
        expect(applyMsoConditionals(html, false)).toBe(html)
    })
})

describe('renderPreview', () => {
    it('drops CSS that Outlook for Windows does not support', () => {
        const output = render(html, {
            client: findClient('outlook-windows'),
        })

        expect(output).not.toContain('border-radius')
        expect(output).not.toContain('display:flex')
        expect(output).toContain('.cards{}')
        expect(output).toContain('<div class="wrapper" style="">')
        expect(output).not.toContain('Modern clients only')
    })

    it('keeps modern CSS for Apple Mail and applies dark media queries', () => {
        const light = render(html, {
            client: findClient('apple-mail-ios'),
        })
        const dark = render(html, {
            client: findClient('apple-mail-ios'),
            dark: true,
        })

        expect(light).toContain('display:flex')
        expect(light).toContain('(max-width: 0px)')
        expect(dark).toContain('(min-width: 0px)')
        expect(dark).toContain('background:#1f1f1f')
    })

    it('removes Gmail styles in the body and unsupported elements', () => {
        const source = '<html><head></head><body><style>.a{color:red}</style><svg></svg><p>x</p></body></html>'
        const output = render(source, {
            client: findClient('gmail-web'),
        })

        expect(output).not.toContain('.a{color:red}')
        expect(output).not.toContain('<svg')
        expect(output).toContain('<p>x</p>')
    })

    it('inverts light backgrounds in partial dark mode', () => {
        const output = render('<html><body bgcolor="#ffffff"><div style="background-color:#ffffff;color:#222222">x'
            + '</div></body></html>', {
            client: findClient('outlook-com'),
            dark: true,
        })

        expect(output).not.toContain('#ffffff')
        expect(output).not.toContain('#222222')
    })

    it('replaces images with alt placeholders when images are blocked', () => {
        const output = render(html, {
            images: 'none',
        })

        expect(output).not.toContain('<img')
        expect(output).toContain('Logo')
    })

    it('rewrites cid images', () => {
        expect(render(html, {})).toContain('src="/cid/logo@example.test"')
    })

    it('clips Gmail previews over 102 kB', () => {
        const output = render(`<html><body><p>${'x'.repeat(120 * 1024)}</p></body></html>`, {
            client: findClient('gmail-android'),
        })

        expect(output).toContain('[Message clipped]')
        expect(Buffer.byteLength(output)).toBeLessThan(104 * 1024)
    })
})

describe('darkenColor', () => {
    it('only inverts light backgrounds and dark text in partial mode', () => {
        expect(darkenColor('#ffffff', 'background', 'partial')).not.toBe('#ffffff')
        expect(darkenColor('#111111', 'background', 'partial')).toBe('#111111')
        expect(darkenColor('#111111', 'text', 'partial')).not.toBe('#111111')
        expect(darkenColor('#111111', 'background', 'full')).not.toBe('#111111')
        expect(darkenColor('transparent', 'background', 'full')).toBe('transparent')
    })
})

describe('VML in the Outlook preview', () => {
    const button = '<html><body><!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" '
        + 'href="https://x.test" style="height:40px;v-text-anchor:middle;width:200px;" arcsize="10%" '
        + 'strokecolor="#1e3650" fillcolor="#556270"><w:anchorlock/><center style="color:#ffffff;">Buy now</center>'
        + '</v:roundrect><![endif]--><!--[if !mso]><!--><a href="https://x.test">Buy now</a><!--<![endif]-->'
        + '</body></html>'

    it('draws bulletproof buttons for Outlook for Windows', () => {
        const output = render(button, {
            client: findClient('outlook-windows'),
        })

        expect(output).not.toContain('v:roundrect')
        expect(output).toContain('width:200px')
        expect(output).toContain('background-color:#556270')
        expect(output).toContain('border-radius:4px')
        expect(output).toContain('border:1px solid #1e3650')
        expect(output).toContain('Buy now</center>')
        expect(output).not.toContain('<a href')
    })

    it('renders background images from v:fill with a textbox', () => {
        const background = '<html><body><!--[if gte mso 9]><v:rect fill="true" stroke="false" style="width:600px;">'
            + '<v:fill type="tile" src="cid:bg@x" color="#7bceeb" /><v:textbox inset="10px,20px,10px,20px">'
            + '<![endif]--><p>Inside</p><!--[if gte mso 9]></v:textbox></v:rect><![endif]--></body></html>'
        const output = render(background, {
            client: findClient('outlook-windows'),
        })

        expect(output).toContain('background-image:url(\'/cid/bg@x\')')
        expect(output).toContain('padding:20px 10px 20px 10px')
        expect(output).toContain('<p>Inside</p>')
        expect(output).not.toContain('v:')
    })

    it('applies the Word engine rules to Outlook for Windows only', () => {
        const source = '<html><head><style>@font-face { font-family: Brand; src: url(https://x.test/b.woff2) }'
            + '</style></head><body><div style="max-width:600px;margin:0 auto;padding:16px;width:500px;color:red">'
            + '<span style="margin-left:8px">A</span><p style="font-family: Brand, Arial">B</p>'
            + '<p style="font-family: Brand; mso-font-alt: Georgia">C</p>'
            + '<img src="https://x.test/a.png" width="300" style="width:100%;max-width:600px;height:auto">'
            + '<table style="max-width:600px;margin:0 auto"><tr><td style="padding:8px">D</td></tr></table>'
            + '<table align="center" style="margin:0 auto;color:red"><tr><td>E</td></tr></table>'
            + '<p style="mso-hide:all">Hidden</p></div></body></html>'
        const outlook = render(source, {
            client: findClient('outlook-windows'),
        })
        const gmail = render(source, {
            client: findClient('gmail-web'),
        })

        expect(outlook).toContain('<div style="margin:0 0;color:red">')
        expect(outlook).toContain('<span style="">A</span>')
        expect(outlook).toContain('<p style="font-family:&quot;Times New Roman&quot;, serif">B</p>')
        expect(outlook).toContain('<p style="font-family:Georgia;mso-font-alt:Georgia">C</p>')
        expect(outlook).toContain('<img src="https://x.test/a.png" width="300" style="">')
        expect(outlook).toContain('<table style="max-width:600px;margin:0 0"><tbody><tr><td style="padding:8px">')
        expect(outlook).toContain('<table align="center" style="color:red">')
        expect(outlook).not.toContain('Hidden')
        expect(gmail).toContain('padding:16px')
        expect(gmail).toContain('Hidden')
    })

    it('leaves VML hidden for other clients', () => {
        expect(render(button, {
            client: findClient('gmail-web'),
        })).toContain('<!--[if mso]>')
    })
})
