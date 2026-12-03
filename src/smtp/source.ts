import { readFileSync } from 'node:fs'
import { Resolver } from 'node:dns/promises'

const DOCKER_DNS = '127.0.0.11'
const PRIVATE = /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/

export type SourceResolver = (helo: string, remoteAddress: string, projectHeader: string | null) => Promise<string>

const isIp = (value: string): boolean => /^\[?[\d.:a-f]+\]?$/i.test(value) && /[.:]/.test(value)

const labelOf = (hostname: string): string | null => {
    const host = hostname.trim().toLowerCase().replace(/\.$/, '')

    if (host === '' || host === 'localhost' || isIp(host) || /^[0-9a-f]{12,64}$/.test(host)) {
        return null
    }

    return host.split('.')[0]
}

const dockerDnsAvailable = (): boolean => {
    try {
        return readFileSync('/etc/resolv.conf', 'utf8').split('\n')
            .some((line) => line.trim() === `nameserver ${DOCKER_DNS}`)
    } catch {
        return false
    }
}

export const createSourceResolver = (useDockerDns = dockerDnsAvailable()): SourceResolver => {
    const cache = new Map<string, string | null>()
    const resolver = new Resolver({
        timeout: 500,
        tries: 1,
    })

    resolver.setServers([DOCKER_DNS])

    const containerName = async (address: string): Promise<string | null> => {
        if (! useDockerDns || ! PRIVATE.test(address)) {
            return null
        }

        if (cache.has(address)) {
            return cache.get(address) ?? null
        }

        const name = await resolver.reverse(address)
            .then((names) => names.map(labelOf).find((label) => label !== null) ?? null, () => null)

        cache.set(address, name)

        return name
    }

    return async (helo, remoteAddress, projectHeader) => {
        const header = projectHeader?.trim().toLowerCase() ?? ''

        if (header !== '') {
            return header
        }

        const address = remoteAddress.replace(/^::ffff:/, '')

        return labelOf(helo) ?? await containerName(address) ?? (address === '' ? 'unknown' : address)
    }
}
