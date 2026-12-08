const GSM_BASIC = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZ'
    + 'ÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'
const GSM_EXTENDED = '\f^{}\\[~]|€'

const SINGLE_GSM = 160
const PART_GSM = 153
const SINGLE_UCS2 = 70
const PART_UCS2 = 67

export type SmsEncoding = 'GSM-7' | 'UCS-2'

export type SmsCharacter = {
    char: string
    count: number
    replacement: string | null
}

export type SmsAnalysis = {
    encoding: SmsEncoding
    characters: number
    units: number
    parts: number
    perPart: number
    remaining: number
    segments: string[]
    extendedCharacters: string[]
    unicodeCharacters: SmsCharacter[]
    withoutDiacritics: {
        text: string
        encoding: SmsEncoding
        parts: number
    } | null
}

const gsmBasic = new Set(GSM_BASIC)
const gsmExtended = new Set(GSM_EXTENDED)

const isGsm = (char: string): boolean => gsmBasic.has(char) || gsmExtended.has(char)

const TYPOGRAPHY: Record<string, string> = {
    '\u2013': '-',
    '\u2014': '-',
    '\u2212': '-',
    '\u201C': '"',
    '\u201D': '"',
    '\u201E': '"',
    '\u2018': '\'',
    '\u2019': '\'',
    '\u201A': '\'',
    '\u2026': '...',
    '\u00A0': ' ',
}

const stripDiacritics = (char: string): string => {
    if (isGsm(char)) {
        return char
    }

    if (TYPOGRAPHY[char] !== undefined) {
        return TYPOGRAPHY[char]
    }

    const stripped = char.normalize('NFD').replace(/\p{M}/gu, '')

    return [...stripped].every(isGsm) ? stripped : char
}

const gsmUnits = (text: string): number[] => [...text].map((char) => gsmExtended.has(char) ? 2 : 1)

const ucs2Units = (text: string): number[] => [...text].map((char) => char.length)

const split = (chars: string[], units: number[], single: number, perPart: number): string[] => {
    const total = units.reduce((sum, unit) => sum + unit, 0)

    if (total <= single) {
        return total === 0 ? [] : [chars.join('')]
    }

    const segments: string[] = ['']
    let used = 0

    units.forEach((unit, index) => {
        if (used + unit > perPart) {
            segments.push('')
            used = 0
        }

        segments[segments.length - 1] += chars[index]
        used += unit
    })

    return segments
}

const measure = (text: string, forceUnicode = false): {
    encoding: SmsEncoding
    units: number
    parts: number
    perPart: number
    segments: string[]
} => {
    const gsm = ! forceUnicode && [...text].every(isGsm)
    const units = gsm ? gsmUnits(text) : ucs2Units(text)
    const single = gsm ? SINGLE_GSM : SINGLE_UCS2
    const part = gsm ? PART_GSM : PART_UCS2
    const total = units.reduce((sum, unit) => sum + unit, 0)
    const segments = split([...text], units, single, part)
    const parts = segments.length

    return {
        encoding: gsm ? 'GSM-7' : 'UCS-2',
        units: total,
        parts,
        perPart: parts > 1 ? part : single,
        segments,
    }
}

export const analyzeSms = (text: string, forceUnicode = false): SmsAnalysis => {
    const measured = measure(text, forceUnicode)
    const unicode = new Map<string, number>()
    const extended = new Set<string>()

    for (const char of text) {
        if (gsmExtended.has(char)) {
            extended.add(char)
        }

        if (! isGsm(char)) {
            unicode.set(char, (unicode.get(char) ?? 0) + 1)
        }
    }

    const stripped = [...text].map(stripDiacritics).join('')
    const strippedMeasure = measure(stripped)
    const last = measured.segments[measured.segments.length - 1] ?? ''
    const lastUnits = (measured.encoding === 'GSM-7' ? gsmUnits(last) : ucs2Units(last))
        .reduce((sum, unit) => sum + unit, 0)

    return {
        encoding: measured.encoding,
        characters: [...text].length,
        units: measured.units,
        parts: measured.parts,
        perPart: measured.perPart,
        remaining: Math.max(0, measured.perPart - lastUnits),
        segments: measured.segments,
        extendedCharacters: [...extended],
        unicodeCharacters: [...unicode].map(([char, count]) => {
            const replacement = stripDiacritics(char)

            return {
                char,
                count,
                replacement: replacement === char ? null : replacement,
            }
        }),
        withoutDiacritics: stripped === text
            ? null
            : {
                text: stripped,
                encoding: strippedMeasure.encoding,
                parts: strippedMeasure.parts,
            },
    }
}
