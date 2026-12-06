export type SourceView = {
    text: string
    toView: (offset: number) => number
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source',
    'track', 'wbr'])
const RAW = new Set(['script', 'style', 'textarea', 'pre', 'title'])
const INDENT = '  '
const MAX_DEPTH = 24
const LONG_LINE = 400

export const identityView = (source: string): SourceView => ({
    text: source,
    toView: (offset) => offset,
})

export const hasLongLines = (source: string): boolean => source.split('\n')
    .some((line) => line.length > LONG_LINE)

const isSpace = (char: string | undefined): boolean => char === ' ' || char === '\n' || char === '\t'
    || char === '\r' || char === '\f'

export const formatHtml = (source: string): SourceView => {
    const map = new Int32Array(source.length + 1)
    const parts: string[] = []
    let length = 0

    const copy = (start: number, end: number) => {
        for (let index = start; index < end; index++) {
            map[index] = length + index - start
        }

        parts.push(source.slice(start, end))
        length += end - start
    }

    const replace = (start: number, end: number, text: string) => {
        for (let index = start; index < end; index++) {
            map[index] = length
        }

        parts.push(text)
        length += text.length
    }

    const newline = (depth: number) => `\n${INDENT.repeat(Math.max(0, Math.min(depth, MAX_DEPTH)))}`

    const formatCss = (start: number, end: number, depth: number) => {
        let index = start

        while (index < end && isSpace(source[index])) {
            index++
        }

        if (index === end) {
            copy(start, end)

            return
        }

        replace(start, index, newline(depth))

        let run = index
        let level = 0
        let parens = 0
        let quote: string | null = null

        const breakAt = (position: number, nextLevel: (next: string | undefined) => number) => {
            copy(run, position)

            let next = position

            while (next < end && isSpace(source[next])) {
                next++
            }

            replace(position, next, newline(next < end ? depth + nextLevel(source[next]) : depth - 1))
            run = next

            return next
        }

        while (index < end) {
            const char = source[index]

            if (quote !== null) {
                index += char === '\\' ? 2 : 1
                quote = char === quote ? null : quote
                continue
            }

            if (source.startsWith('/*', index)) {
                const close = source.indexOf('*/', index + 2)

                index = close === -1 || close + 2 > end ? end : close + 2
                continue
            }

            if (char === '"' || char === '\'') {
                quote = char
            } else if (char === '(') {
                parens++
            } else if (char === ')') {
                parens = Math.max(0, parens - 1)
            }

            if (parens > 0 || quote !== null || ! ['{', '}', ';'].includes(char)) {
                index++
                continue
            }

            if (char === '}') {
                let trimmed = index

                while (trimmed > run && isSpace(source[trimmed - 1])) {
                    trimmed--
                }

                if (trimmed > run) {
                    copy(run, trimmed)
                    replace(trimmed, index, newline(depth + level - 1))
                    run = index
                }

                level = Math.max(0, level - 1)
            } else if (char === '{') {
                level++
            }

            index = breakAt(index + 1, (next) => next === '}' ? level - 1 : level)
        }

        if (run < end) {
            copy(run, end)
            replace(end, end, newline(depth - 1))
        }
    }

    let index = 0
    let depth = 0
    let previousMarkup = false
    let gap: number | null = null

    const flushGap = (until: number) => {
        if (gap !== null) {
            copy(gap, until)
            gap = null
        }
    }

    while (index < source.length) {
        const start = index
        let kind: 'open' | 'close' | 'other' | 'text'
        let name = ''

        if (source.startsWith('<!--', index)) {
            const close = source.indexOf('-->', index + 4)

            index = close === -1 ? source.length : close + 3
            kind = 'other'
        } else if (source[index] === '<' && /[a-zA-Z/!?]/.test(source[index + 1] ?? '')) {
            let quote: string | null = null

            index++

            while (index < source.length) {
                const char = source[index]

                if (quote !== null) {
                    quote = char === quote ? null : quote
                } else if (char === '"' || char === '\'') {
                    quote = char
                } else if (char === '>') {
                    break
                }

                index++
            }

            index = Math.min(source.length, index + 1)

            const tag = source.slice(start, index)

            name = (/^<\/?([a-zA-Z][\w:-]*)/.exec(tag)?.[1] ?? '').toLowerCase()
            kind = tag.startsWith('</') ? 'close' : /^<[a-zA-Z]/.test(tag) ? 'open' : 'other'
        } else {
            const next = source.indexOf('<', index + 1)

            index = next === -1 ? source.length : next
            kind = 'text'
        }

        if (kind === 'text') {
            const blank = [...source.slice(start, index)].every(isSpace)

            if (blank && previousMarkup) {
                gap = start
                continue
            }

            flushGap(start)
            copy(start, index)
            previousMarkup = false
            continue
        }

        if (kind === 'close') {
            depth = Math.max(0, depth - 1)
        }

        if (previousMarkup) {
            replace(gap ?? start, start, newline(depth))
            gap = null
        } else {
            flushGap(start)
        }

        copy(start, index)
        previousMarkup = true

        const selfClosing = source[index - 2] === '/'

        if (kind !== 'open' || VOID.has(name) || selfClosing) {
            continue
        }

        depth++

        if (! RAW.has(name)) {
            continue
        }

        const closing = new RegExp(`</${name}\\s*>`, 'i').exec(source.slice(index))
        const end = closing === null ? source.length : index + closing.index

        if (name === 'style') {
            formatCss(index, end, depth)
        } else {
            copy(index, end)
        }

        index = end
        previousMarkup = false
    }

    flushGap(source.length)
    map[source.length] = length

    const text = parts.join('')

    return {
        text,
        toView: (offset) => map[Math.max(0, Math.min(offset, source.length))],
    }
}
