export type RawHeaders = Record<string, string[]>

export type RawEntity = {
    headers: RawHeaders
    body: string
    size: number
    parts: RawEntity[] | null
}

const splitHeadAndBody = (source: string): [string, string] => {
    const match = /\r?\n\r?\n/.exec(source)

    if (match === null) {
        return [source, '']
    }

    return [source.slice(0, match.index), source.slice(match.index + match[0].length)]
}

export const parseRawHeaders = (head: string): RawHeaders => {
    const headers: RawHeaders = {}
    const lines = head.split(/\r?\n/)
    const unfolded: string[] = []

    for (const line of lines) {
        if (/^[ \t]/.test(line) && unfolded.length > 0) {
            unfolded[unfolded.length - 1] += ' ' + line.trim()
            continue
        }

        unfolded.push(line)
    }

    for (const line of unfolded) {
        const separator = line.indexOf(':')

        if (separator <= 0) {
            continue
        }

        const name = line.slice(0, separator).trim()
        const value = line.slice(separator + 1).trim()

        headers[name] = [...(headers[name] ?? []), value]
    }

    return headers
}

const headerValue = (headers: RawHeaders, name: string): string | null => {
    const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name.toLowerCase())

    return key === undefined ? null : headers[key][0]
}

const boundaryOf = (contentType: string | null): string | null => {
    if (contentType === null || ! /^\s*multipart\//i.test(contentType)) {
        return null
    }

    const match = /boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(contentType)

    return match === null ? null : (match[1] ?? match[2])
}

const splitParts = (body: string, boundary: string): string[] => {
    const delimiter = `--${boundary}`
    const sections = body.split(new RegExp(`\\r?\\n?${delimiter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
    const parts: string[] = []

    for (const section of sections.slice(1)) {
        if (section.startsWith('--')) {
            break
        }

        parts.push(section.replace(/^[ \t]*\r?\n/, ''))
    }

    return parts
}

export const parseRawEntity = (source: string): RawEntity => {
    const [head, body] = splitHeadAndBody(source)
    const headers = parseRawHeaders(head)
    const boundary = boundaryOf(headerValue(headers, 'Content-Type'))

    return {
        headers,
        body,
        size: Buffer.byteLength(body),
        parts: boundary === null ? null : splitParts(body, boundary).map(parseRawEntity),
    }
}
