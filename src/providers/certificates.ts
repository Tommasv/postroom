import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from
    'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export type Authority = {
    key: KeyObject
    certificate: Buffer
    pem: string
}

export type Leaf = {
    key: string
    cert: string
}

const DAY = 24 * 60 * 60 * 1000

const length = (size: number): Buffer => {
    if (size < 0x80) {
        return Buffer.from([size])
    }

    const bytes: number[] = []

    for (let rest = size; rest > 0; rest = Math.floor(rest / 256)) {
        bytes.unshift(rest % 256)
    }

    return Buffer.from([0x80 | bytes.length, ...bytes])
}

const tlv = (tag: number, ...content: Buffer[]): Buffer => {
    const body = Buffer.concat(content)

    return Buffer.concat([Buffer.from([tag]), length(body.length), body])
}

const sequence = (...content: Buffer[]): Buffer => tlv(0x30, ...content)

const set = (...content: Buffer[]): Buffer => tlv(0x31, ...content)

const integer = (value: Buffer): Buffer => tlv(0x02, value[0] >= 0x80
    ? Buffer.concat([Buffer.from([0]), value])
    : value)

const oid = (value: string): Buffer => {
    const parts = value.split('.').map(Number)
    const bytes = [parts[0] * 40 + parts[1]]

    for (const part of parts.slice(2)) {
        const chunk: number[] = [part & 0x7f]

        for (let rest = Math.floor(part / 128); rest > 0; rest = Math.floor(rest / 128)) {
            chunk.unshift((rest & 0x7f) | 0x80)
        }

        bytes.push(...chunk)
    }

    return tlv(0x06, Buffer.from(bytes))
}

const utf8 = (value: string): Buffer => tlv(0x0c, Buffer.from(value, 'utf8'))

const time = (date: Date): Buffer => {
    const iso = date.toISOString().replace(/[-:T]/g, '').slice(0, 14)

    return date.getUTCFullYear() < 2050
        ? tlv(0x17, Buffer.from(`${iso.slice(2)}Z`))
        : tlv(0x18, Buffer.from(`${iso}Z`))
}

const bitString = (value: Buffer, unused = 0): Buffer => tlv(0x03, Buffer.from([unused]), value)

const octetString = (value: Buffer): Buffer => tlv(0x04, value)

const boolean = (value: boolean): Buffer => tlv(0x01, Buffer.from([value ? 0xff : 0]))

const explicit = (tag: number, content: Buffer): Buffer => tlv(0xa0 | tag, content)

const name = (commonName: string): Buffer => sequence(
    set(sequence(oid('2.5.4.10'), utf8('Postroom'))),
    set(sequence(oid('2.5.4.3'), utf8(commonName))),
)

const extension = (id: string, critical: boolean, value: Buffer): Buffer => sequence(oid(id),
    ...(critical ? [boolean(true)] : []), octetString(value))

const ECDSA_SHA256 = sequence(oid('1.2.840.10045.4.3.2'))

const keyId = (key: KeyObject): Buffer => createHash('sha1').update(createPublicKey(key).export({
    type: 'spki',
    format: 'der',
})).digest()

const certificate = (options: {
    subject: string
    publicKey: KeyObject
    issuer: string
    issuerKey: KeyObject
    days: number
    extensions: Buffer[]
}): Buffer => {
    const now = Date.now()
    const tbs = sequence(
        explicit(0, integer(Buffer.from([2]))),
        integer(Buffer.concat([Buffer.from([0x40]), randomBytes(15)])),
        ECDSA_SHA256,
        name(options.issuer),
        sequence(time(new Date(now - DAY)), time(new Date(now + options.days * DAY))),
        name(options.subject),
        createPublicKey(options.publicKey).export({
            type: 'spki',
            format: 'der',
        }),
        explicit(3, sequence(...options.extensions)),
    )

    return sequence(tbs, ECDSA_SHA256, bitString(sign('sha256', tbs, options.issuerKey)))
}

const toPem = (der: Buffer): string => `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g)
    ?.join('\n')}\n-----END CERTIFICATE-----\n`

const fromPem = (pem: string): Buffer => Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ''), 'base64')

const newKey = (): KeyObject => generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
}).privateKey

const createAuthority = (): Authority => {
    const key = newKey()
    const der = certificate({
        subject: 'Postroom local CA',
        publicKey: key,
        issuer: 'Postroom local CA',
        issuerKey: key,
        days: 3650,
        extensions: [
            extension('2.5.29.19', true, sequence(boolean(true))),
            extension('2.5.29.15', true, bitString(Buffer.from([0x06]), 1)),
            extension('2.5.29.14', false, octetString(keyId(key))),
        ],
    })

    return {
        key,
        certificate: der,
        pem: toPem(der),
    }
}

export const loadAuthority = (directory: string | null): Authority => {
    if (directory === null) {
        return createAuthority()
    }

    const keyPath = join(directory, 'ca.key')
    const certPath = join(directory, 'ca.pem')

    if (existsSync(keyPath) && existsSync(certPath)) {
        const pem = readFileSync(certPath, 'utf8')

        return {
            key: createPrivateKey(readFileSync(keyPath, 'utf8')),
            certificate: fromPem(pem),
            pem,
        }
    }

    const authority = createAuthority()

    mkdirSync(directory, {
        recursive: true,
    })
    writeFileSync(keyPath, authority.key.export({
        type: 'pkcs8',
        format: 'pem',
    }), {
        mode: 0o600,
    })
    writeFileSync(certPath, authority.pem)

    return authority
}

const isIp = (host: string): boolean => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')

const ipBytes = (address: string): Buffer => ! address.includes(':')
    ? Buffer.from(address.split('.').map(Number))
    : Buffer.from(createIpv6(address))

const createIpv6 = (address: string): number[] => {
    const [head, tail = ''] = address.split('::')
    const groups = (part: string) => part === '' ? [] : part.split(':').map((group) => Number.parseInt(group, 16))
    const left = groups(head)
    const right = address.includes('::') ? groups(tail) : []
    const all = [...left, ...Array(8 - left.length - right.length).fill(0) as number[], ...right]

    return all.flatMap((group) => [group >> 8, group & 0xff])
}

export const issueLeaf = (authority: Authority, hosts: string[]): Leaf => {
    const key = newKey()
    const names = hosts.map((host) => ! isIp(host)
        ? tlv(0x82, Buffer.from(host))
        : tlv(0x87, ipBytes(host)))
    const der = certificate({
        subject: hosts[0],
        publicKey: key,
        issuer: 'Postroom local CA',
        issuerKey: authority.key,
        days: 397,
        extensions: [
            extension('2.5.29.19', true, sequence()),
            extension('2.5.29.15', true, bitString(Buffer.from([0x80]), 7)),
            extension('2.5.29.37', false, sequence(oid('1.3.6.1.5.5.7.3.1'))),
            extension('2.5.29.17', false, sequence(...names)),
            extension('2.5.29.35', false, sequence(tlv(0x80, keyId(authority.key)))),
        ],
    })

    return {
        key: key.export({
            type: 'pkcs8',
            format: 'pem',
        }).toString(),
        cert: `${toPem(der)}${authority.pem}`,
    }
}
