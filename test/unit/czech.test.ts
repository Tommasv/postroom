import { describe, expect, it } from 'vitest'
import { czechFindings, isCzech } from '../../src/checks/czech.js'

const page = (body: string, lang = 'cs') => `<!DOCTYPE html><html lang="${lang}"><head><title>v Praze</title>`
    + `<style>p { color: red }</style></head><body>${body}</body></html>`

const refsOf = (html: string, id: string): string[] => (czechFindings(html, /lang="([^"]+)"/.exec(html)?.[1] ?? null)
    .find((finding) => finding.id === id)?.refs ?? []).map((ref) => html.slice(ref.offset - 1, ref.offset + ref.length
    + 1))

describe('Czech typography', () => {
    it('finds one-letter words followed by a breakable space', () => {
        const html = page('<p>Objednávka v Praze a\n Brně, s&nbsp;dopravou. K dispozici i <b>zítra</b>.</p>'
            + '<p>Vitamin C a D</p><pre>v pre</pre>')

        expect(refsOf(html, 'cs-one-letter-word')).toEqual(['v P', 'a\n B', 'K d', 'i <', 'a D'])
    })

    it('finds numbers split from units and straight quotes', () => {
        const html = page('<p>Cena 1 200 Kč, sleva 20 %, 3 ks. Produkt "Lux" je skladem.</p>')

        expect(refsOf(html, 'cs-number-unit')).toEqual(['0 K', '0 %', '3 k'])
        expect(refsOf(html, 'cs-quotes')).toEqual([' "Lux" '])
    })

    it('checks only Czech or Slovak emails', () => {
        expect(isCzech('<p>Hello</p>', 'en')).toBe(false)
        expect(isCzech('<p>Hello</p>', 'sk-SK')).toBe(true)
        expect(isCzech('<p>Příliš žluťoučký kůň</p>', null)).toBe(true)
        expect(czechFindings(page('<p>Meet me a bit later</p>', 'en'), 'en')).toEqual([])
    })
})
