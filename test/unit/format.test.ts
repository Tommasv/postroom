import { describe, expect, it } from 'vitest'
import { formatHtml, hasLongLines } from '../../ui/src/format.js'

describe('formatHtml', () => {
    const source = '<!DOCTYPE html><html><head><style>.a{color:red;padding:0}@media screen{.b{margin:0}}</style>'
        + '</head><body><table><tr><td style="padding:4px">Hi <b>there</b></td></tr></table><br>'
        + '<!--[if mso]><table><tr><td><![endif]--><pre>  keep\n  this</pre></body></html>'

    it('puts tags and CSS rules on their own lines', () => {
        const view = formatHtml(source)

        expect(view.text).toBe([
            '<!DOCTYPE html>',
            '<html>',
            '  <head>',
            '    <style>',
            '      .a{',
            '        color:red;',
            '        padding:0',
            '      }',
            '      @media screen{',
            '        .b{',
            '          margin:0',
            '        }',
            '      }',
            '    </style>',
            '  </head>',
            '  <body>',
            '    <table>',
            '      <tr>',
            '        <td style="padding:4px">Hi <b>there</b>',
            '        </td>',
            '      </tr>',
            '    </table>',
            '    <br>',
            '    <!--[if mso]><table><tr><td><![endif]-->',
            '    <pre>  keep\n  this</pre>',
            '  </body>',
            '</html>',
        ].join('\n'))
    })

    it('maps every offset of the original to the same character in the view', () => {
        const view = formatHtml(source)

        for (let offset = 0; offset < source.length; offset++) {
            if (! /\s/.test(source[offset])) {
                expect(view.text[view.toView(offset)]).toBe(source[offset])
            }
        }

        expect(view.toView(source.length)).toBe(view.text.length)
    })

    it('re-indents HTML that already has line breaks', () => {
        expect(formatHtml('<div>\n<p>A</p>\n    </div>').text).toBe('<div>\n  <p>A</p>\n</div>')
    })

    it('detects minified HTML', () => {
        expect(hasLongLines(`<p>${'a'.repeat(500)}</p>`)).toBe(true)
        expect(hasLongLines('<p>\n</p>')).toBe(false)
    })
})
