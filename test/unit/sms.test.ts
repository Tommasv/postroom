import { describe, expect, it } from 'vitest'
import { analyzeSms } from '../../src/messaging/sms.js'

describe('SMS analysis', () => {
    it('counts GSM-7 messages and their parts', () => {
        expect(analyzeSms('a'.repeat(160))).toMatchObject({
            encoding: 'GSM-7',
            units: 160,
            parts: 1,
            remaining: 0,
        })
        expect(analyzeSms('a'.repeat(161))).toMatchObject({
            parts: 2,
            perPart: 153,
        })
        expect(analyzeSms('a'.repeat(306)).parts).toBe(2)
        expect(analyzeSms('a'.repeat(307)).parts).toBe(3)
        expect(analyzeSms('a'.repeat(200))).toMatchObject({
            segments: ['a'.repeat(153), 'a'.repeat(47)],
            remaining: 106,
        })
        expect(analyzeSms('').parts).toBe(0)
    })

    it('counts extension characters twice and never splits them', () => {
        const result = analyzeSms('Price: 10 €')

        expect(result.units).toBe(12)
        expect(result.extendedCharacters).toEqual(['€'])
        expect(analyzeSms(`${'a'.repeat(152)}€${'a'.repeat(10)}`).parts).toBe(2)
        expect(analyzeSms(`${'a'.repeat(158)}€`).parts).toBe(1)
        expect(analyzeSms(`${'a'.repeat(159)}€`).parts).toBe(2)
    })

    it('switches to UCS-2 because of Czech diacritics and shows what stripping them saves', () => {
        const text = 'Vaše objednávka č. 1234 je připravená k vyzvednutí. Děkujeme, že nakupujete u nás, '
            + 'těšíme se na další návštěvu.'
        const result = analyzeSms(text)

        expect(result.encoding).toBe('UCS-2')
        expect(result.parts).toBe(2)
        expect(result.perPart).toBe(67)
        expect(result.unicodeCharacters.map((entry) => entry.char)).toEqual(['š', 'á', 'č', 'ř', 'í', 'ě', 'ž'])
        expect(result.unicodeCharacters.find((entry) => entry.char === 'ě')).toEqual({
            char: 'ě',
            count: 3,
            replacement: 'e',
        })
        expect(result.withoutDiacritics).toMatchObject({
            encoding: 'GSM-7',
            parts: 1,
        })
    })

    it('keeps GSM letters with diacritics such as é and counts emoji as two UCS-2 units', () => {
        expect(analyzeSms('Café').encoding).toBe('GSM-7')
        expect(analyzeSms('Hi 👋')).toMatchObject({
            encoding: 'UCS-2',
            units: 5,
            withoutDiacritics: null,
        })
        expect(analyzeSms(`${'a'.repeat(66)}👋`).parts).toBe(1)
        expect(analyzeSms(`${'a'.repeat(69)}👋`).parts).toBe(2)
    })

    it('replaces typographic dashes and quotes but not emoji', () => {
        const result = analyzeSms('Akce – „Výprodej“ … 👋')

        expect(result.unicodeCharacters.map((entry) => [entry.char, entry.replacement])).toEqual([
            ['–', '-'],
            ['„', '"'],
            ['ý', 'y'],
            ['“', '"'],
            ['…', '...'],
            ['👋', null],
        ])
        expect(result.withoutDiacritics?.text).toBe('Akce - "Vyprodej" ... 👋')
        expect(analyzeSms('Akce – „Výprodej“').withoutDiacritics?.encoding).toBe('GSM-7')
    })

    it('counts forced Unicode messages as UCS-2', () => {
        expect(analyzeSms('a'.repeat(71), true)).toMatchObject({
            encoding: 'UCS-2',
            parts: 2,
        })
    })
})
