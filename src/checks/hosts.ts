const PRIVATE_IPV4 = [/^10\./, /^127\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./, /^0\./]

const hostMatches = (host: string, pattern: string): boolean => {
    const candidate = host.toLowerCase()

    if (pattern.startsWith('*.')) {
        const suffix = pattern.slice(1)

        return candidate.endsWith(suffix) || candidate === pattern.slice(2)
    }

    return candidate === pattern
}

export const isLocalHost = (host: string, patterns: string[]): boolean => {
    const candidate = host.toLowerCase()

    if (PRIVATE_IPV4.some((pattern) => pattern.test(candidate)) || candidate === '[::1]') {
        return true
    }

    return patterns.some((pattern) => hostMatches(candidate, pattern))
}
