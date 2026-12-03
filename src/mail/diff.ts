export type DiffLine = {
    op: 'same' | 'added' | 'removed'
    text: string
    left: number | null
    right: number | null
}

const MAX_CELLS = 6_000_000

export const diffLines = (before: string, after: string): DiffLine[] => {
    const left = before.split('\n')
    const right = after.split('\n')
    let start = 0

    while (start < left.length && start < right.length && left[start] === right[start]) {
        start++
    }

    let leftEnd = left.length
    let rightEnd = right.length

    while (leftEnd > start && rightEnd > start && left[leftEnd - 1] === right[rightEnd - 1]) {
        leftEnd--
        rightEnd--
    }

    const a = left.slice(start, leftEnd)
    const b = right.slice(start, rightEnd)
    const middle: DiffLine[] = []

    if (a.length * b.length > MAX_CELLS) {
        a.forEach((text, index) => middle.push({
            op: 'removed',
            text,
            left: start + index + 1,
            right: null,
        }))
        b.forEach((text, index) => middle.push({
            op: 'added',
            text,
            left: null,
            right: start + index + 1,
        }))
    } else {
        const width = b.length + 1
        const lengths = new Uint32Array((a.length + 1) * width)

        for (let i = a.length - 1; i >= 0; i--) {
            for (let j = b.length - 1; j >= 0; j--) {
                lengths[i * width + j] = a[i] === b[j]
                    ? lengths[(i + 1) * width + j + 1] + 1
                    : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1])
            }
        }

        let i = 0
        let j = 0

        while (i < a.length || j < b.length) {
            if (i < a.length && j < b.length && a[i] === b[j]) {
                middle.push({
                    op: 'same',
                    text: a[i],
                    left: start + i + 1,
                    right: start + j + 1,
                })
                i++
                j++
            } else if (i < a.length && (j === b.length || lengths[(i + 1) * width + j] >= lengths[i * width + j + 1])) {
                middle.push({
                    op: 'removed',
                    text: a[i],
                    left: start + i + 1,
                    right: null,
                })
                i++
            } else {
                middle.push({
                    op: 'added',
                    text: b[j],
                    left: null,
                    right: start + j + 1,
                })
                j++
            }
        }
    }

    const same = (text: string, index: number, offset: number): DiffLine => ({
        op: 'same',
        text,
        left: index + 1,
        right: index + 1 + offset,
    })

    return [
        ...left.slice(0, start).map((text, index) => same(text, index, 0)),
        ...middle,
        ...left.slice(leftEnd).map((text, index) => same(text, leftEnd + index, rightEnd - leftEnd)),
    ]
}
