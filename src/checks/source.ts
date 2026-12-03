export type Position = {
    line: number
    column: number
}

export type SourceIndex = {
    position: (offset: number) => Position
    snippet: (offset: number) => string
}

export const indexSource = (source: string): SourceIndex => {
    const lineStarts = [0]

    for (let index = 0; index < source.length; index++) {
        if (source.charCodeAt(index) === 10) {
            lineStarts.push(index + 1)
        }
    }

    return {
        position: (offset) => {
            let low = 0
            let high = lineStarts.length - 1

            while (low < high) {
                const middle = Math.ceil((low + high) / 2)

                if (lineStarts[middle] <= offset) {
                    low = middle
                } else {
                    high = middle - 1
                }
            }

            return {
                line: low + 1,
                column: offset - lineStarts[low] + 1,
            }
        },
        snippet: (offset) => {
            const start = source.lastIndexOf('\n', offset - 1) + 1
            const newline = source.indexOf('\n', offset)
            const line = source.slice(start, newline === -1 ? source.length : newline)
            const column = offset - start
            const from = Math.max(0, Math.min(column - 40, line.length - 140))

            const prefix = from > 0 ? '… ' : ''
            const suffix = from + 140 < line.length ? ' …' : ''

            return `${prefix}${line.slice(from, from + 140).trim()}${suffix}`
        },
    }
}
