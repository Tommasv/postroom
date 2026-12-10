const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/

const isIpAddress = (hostname: string): boolean => IPV4.test(hostname)
    || (hostname.includes(':') && /^[0-9a-f:.]+$/.test(hostname))

/** The host name of a Host header, lower-cased, without the port, brackets or a trailing dot. */
export const hostnameOf = (header: string): string => {
    const value = header.trim().toLowerCase()

    if (value.startsWith('[')) {
        const end = value.indexOf(']')

        return end === -1 ? value : value.slice(1, end)
    }

    const colon = value.lastIndexOf(':')
    const name = colon === -1 ? value : value.slice(0, colon)

    return name.endsWith('.') ? name.slice(0, -1) : name
}

const matches = (hostname: string, pattern: string): boolean => {
    const normalized = pattern.replace(/^\[|\]$/g, '')

    if (normalized.startsWith('*.')) {
        return hostname.endsWith(normalized.slice(1)) || hostname === normalized.slice(2)
    }

    return hostname === normalized
}

/**
 * Whether a request may reach the web UI and API under this Host header. A web page cannot read the API through DNS
 * rebinding, because its own domain is not on the list: IP addresses, single-label names such as `localhost` or a
 * container name, and the local host patterns are.
 */
export const isAllowedHost = (header: string | undefined, patterns: string[]): boolean => {
    if (header === undefined || header === '' || patterns.includes('*')) {
        return true
    }

    const hostname = hostnameOf(header)

    return isIpAddress(hostname)
        || ! hostname.includes('.')
        || patterns.some((pattern) => matches(hostname, pattern))
}
