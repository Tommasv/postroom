import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { findInTemplates, parseTemplateFolders, searchTokens } from '../../src/templates.js'

const folder = join(process.cwd(), 'test', 'fixtures', 'templates')

describe('Template search', () => {
    it('accepts only project folders', () => {
        expect(parseTemplateFolders(['/app/templates/', '/srv/mail=/home/me/mail', 'relative', '/', '/etc',
            '/proc/self', '/app/../etc', ''])).toEqual([
            {
                path: '/app/templates',
                hostPath: '/app/templates',
            },
            {
                path: '/srv/mail',
                hostPath: '/home/me/mail',
            },
        ])
    })

    it('builds search tokens from the tag around a finding', () => {
        const html = '<td><div class="content wide" style="padding: 10px; max-width: 580px" data-x="{$id}">A</div>'

        expect(searchTokens(html, html.indexOf('max-width'), 16)).toEqual({
            focus: 'max-width:580px',
            context: ['<div', 'content', 'wide', 'padding:10px'],
        })
    })

    it('ranks lines by the surrounding tokens and fills the editor link', () => {
        const html = '<div class="content" style="padding: 10px; max-width: 580px">A</div>'
        const matches = findInTemplates(html, html.indexOf('padding'), 13, [
            {
                path: folder,
                hostPath: '/home/me/templates',
            },
        ], 'vscode://file{file}:{line}')

        expect(matches.map((match) => match.url)).toEqual([
            'vscode://file/home/me/templates/emails/order.latte:4',
            'vscode://file/home/me/templates/emails/layout.latte:5',
            'vscode://file/home/me/templates/emails/a-minified.html:1',
        ])
    })

    it('finds CSS from a <style> block by the exact declaration', () => {
        const html = '<style>@media only screen and (max-width: 620px) { .content { padding: 0 !important } }</style>'

        expect(findInTemplates(html, html.indexOf('@media'), 41, [
            {
                path: folder,
                hostPath: folder,
            },
        ], '{file}:{line}').map((match) => `${match.relative}:${match.line}`)).toEqual(['emails/layout.latte:3'])
    })
})
