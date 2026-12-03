export type Rgb = {
    r: number
    g: number
    b: number
    a: number
}

const NAMED: Record<string, string> = {
    white: '#ffffff',
    black: '#000000',
    red: '#ff0000',
    green: '#008000',
    blue: '#0000ff',
    gray: '#808080',
    grey: '#808080',
    silver: '#c0c0c0',
    navy: '#000080',
    maroon: '#800000',
    yellow: '#ffff00',
    orange: '#ffa500',
    purple: '#800080',
    teal: '#008080',
    whitesmoke: '#f5f5f5',
    gainsboro: '#dcdcdc',
    lightgray: '#d3d3d3',
    lightgrey: '#d3d3d3',
    darkgray: '#a9a9a9',
    darkgrey: '#a9a9a9',
    dimgray: '#696969',
    dimgrey: '#696969',
    ivory: '#fffff0',
    beige: '#f5f5dc',
}

export const parseColor = (value: string): Rgb | null => {
    const input = value.trim().toLowerCase()
    const hex = NAMED[input] ?? input
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(hex)

    if (short !== null) {
        return {
            r: parseInt(short[1] + short[1], 16),
            g: parseInt(short[2] + short[2], 16),
            b: parseInt(short[3] + short[3], 16),
            a: 1,
        }
    }

    const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(hex)

    if (long !== null) {
        return {
            r: parseInt(long[1], 16),
            g: parseInt(long[2], 16),
            b: parseInt(long[3], 16),
            a: 1,
        }
    }

    const functional = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(input)

    if (functional !== null) {
        const alpha = functional[4] === undefined
            ? 1
            : functional[4].endsWith('%') ? parseFloat(functional[4]) / 100 : parseFloat(functional[4])

        return {
            r: Number(functional[1]),
            g: Number(functional[2]),
            b: Number(functional[3]),
            a: alpha,
        }
    }

    return null
}

const toHex = (color: Rgb): string => {
    const channel = (value: number) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0')
    const hex = `#${channel(color.r)}${channel(color.g)}${channel(color.b)}`

    const channels = [color.r, color.g, color.b].map(Math.round).join(', ')

    return color.a >= 1 ? hex : `rgba(${channels}, ${color.a})`
}

const lightness = (color: Rgb): number => (Math.max(color.r, color.g, color.b) + Math.min(color.r, color.g, color.b))
    / 2 / 255

const invertLightness = (color: Rgb): Rgb => {
    const r = color.r / 255
    const g = color.g / 255
    const b = color.b / 255
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const l = (max + min) / 2
    const d = max - min
    let h = 0
    let s = 0

    if (d !== 0) {
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min)

        if (max === r) {
            h = (g - b) / d + (g < b ? 6 : 0)
        } else if (max === g) {
            h = (b - r) / d + 2
        } else {
            h = (r - g) / d + 4
        }

        h /= 6
    }

    const target = Math.min(0.92, Math.max(0.1, 1 - l))
    const q = target < 0.5 ? target * (1 + s) : target + s - target * s
    const p = 2 * target - q
    const channel = (t: number) => {
        let value = t

        if (value < 0) {
            value += 1
        }

        if (value > 1) {
            value -= 1
        }

        if (value < 1 / 6) {
            return p + (q - p) * 6 * value
        }

        if (value < 1 / 2) {
            return q
        }

        if (value < 2 / 3) {
            return p + (q - p) * (2 / 3 - value) * 6
        }

        return p
    }

    return {
        r: (s === 0 ? target : channel(h + 1 / 3)) * 255,
        g: (s === 0 ? target : channel(h)) * 255,
        b: (s === 0 ? target : channel(h - 1 / 3)) * 255,
        a: color.a,
    }
}

export type ColorRole = 'background' | 'text'

export const darkenColor = (value: string, role: ColorRole, strategy: 'partial' | 'full'): string => {
    const color = parseColor(value)

    if (color === null) {
        return value
    }

    const light = lightness(color)
    const shouldInvert = strategy === 'full'
        || (role === 'background' && light > 0.5)
        || (role === 'text' && light < 0.5)

    return shouldInvert ? toHex(invertLightness(color)) : value
}

export const COLOR_PROPERTIES: Record<string, ColorRole> = {
    color: 'text',
    'background-color': 'background',
    background: 'background',
    'border-color': 'text',
    'border-top-color': 'text',
    'border-right-color': 'text',
    'border-bottom-color': 'text',
    'border-left-color': 'text',
}
