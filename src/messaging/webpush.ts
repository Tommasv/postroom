import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto'

export type SubscriptionKeys = {
    privateKey: string
    publicKey: string
    auth: string
}

export type VapidResult = {
    ok: true
    subject: string
    audience: string
    publicKey: string
} | {
    ok: false
    reason: string
}

const b64url = (value: Buffer): string => value.toString('base64url')

const fromB64url = (value: string): Buffer => Buffer.from(value.replace(/=+$/, ''), 'base64url')

export const createSubscriptionKeys = (): SubscriptionKeys => {
    const ecdh = createECDH('prime256v1')

    ecdh.generateKeys()

    return {
        privateKey: b64url(ecdh.getPrivateKey()),
        publicKey: b64url(ecdh.getPublicKey()),
        auth: b64url(randomBytes(16)),
    }
}

const sharedSecret = (keys: SubscriptionKeys, senderPublic: Buffer): Buffer => {
    const ecdh = createECDH('prime256v1')

    ecdh.setPrivateKey(fromB64url(keys.privateKey))

    return ecdh.computeSecret(senderPublic)
}

const hkdf = (ikm: Buffer, salt: Buffer, info: Buffer, length: number): Buffer => Buffer.from(
    hkdfSync('sha256', ikm, salt, info, length))

const decryptRecord = (key: Buffer, nonce: Buffer, sequence: number, record: Buffer): Buffer => {
    const iv = Buffer.from(nonce)

    iv.writeUInt32BE((iv.readUInt32BE(8) ^ sequence) >>> 0, 8)

    const decipher = createDecipheriv('aes-128-gcm', key, iv)

    decipher.setAuthTag(record.subarray(record.length - 16))

    return Buffer.concat([decipher.update(record.subarray(0, record.length - 16)), decipher.final()])
}

const decryptAes128gcm = (keys: SubscriptionKeys, body: Buffer): Buffer => {
    if (body.length < 21) {
        throw new Error('The body is shorter than the aes128gcm header')
    }

    const salt = body.subarray(0, 16)
    const recordSize = body.readUInt32BE(16)
    const idLength = body[20]
    const senderPublic = body.subarray(21, 21 + idLength)
    const receiverPublic = fromB64url(keys.publicKey)
    const ikm = hkdf(sharedSecret(keys, senderPublic), fromB64url(keys.auth),
        Buffer.concat([Buffer.from('WebPush: info\0'), receiverPublic, senderPublic]), 32)
    const key = hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
    const nonce = hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12)
    const content = body.subarray(21 + idLength)
    const plain: Buffer[] = []

    if (recordSize < 18) {
        throw new Error('Invalid record size')
    }

    for (let offset = 0, sequence = 0; offset < content.length; offset += recordSize, sequence++) {
        const record = decryptRecord(key, nonce, sequence, content.subarray(offset, offset + recordSize))
        let end = record.length - 1

        while (end >= 0 && record[end] === 0) {
            end--
        }

        if (end < 0 || (record[end] !== 1 && record[end] !== 2)) {
            throw new Error('Invalid padding delimiter')
        }

        plain.push(record.subarray(0, end))
    }

    return Buffer.concat(plain)
}

const headerParam = (header: string, name: string): string | null => {
    for (const part of header.split(/[;,]/)) {
        const [key, ...value] = part.trim().split('=')

        if (key.trim().toLowerCase() === name) {
            return value.join('=').trim().replace(/^"|"$/g, '')
        }
    }

    return null
}

const lengthPrefixed = (value: Buffer): Buffer => {
    const length = Buffer.alloc(2)

    length.writeUInt16BE(value.length)

    return Buffer.concat([length, value])
}

const decryptAesgcm = (keys: SubscriptionKeys, body: Buffer, encryption: string, cryptoKey: string): Buffer => {
    const salt = headerParam(encryption, 'salt')
    const dh = headerParam(cryptoKey, 'dh')

    if (salt === null || dh === null) {
        throw new Error('The Encryption header needs salt and the Crypto-Key header needs dh')
    }

    const senderPublic = fromB64url(dh)
    const receiverPublic = fromB64url(keys.publicKey)
    const saltBytes = fromB64url(salt)
    const ikm = hkdf(sharedSecret(keys, senderPublic), fromB64url(keys.auth), Buffer.from('Content-Encoding: auth\0'),
        32)
    const context = Buffer.concat([Buffer.from('P-256\0'), lengthPrefixed(receiverPublic),
        lengthPrefixed(senderPublic)])
    const key = hkdf(ikm, saltBytes, Buffer.concat([Buffer.from('Content-Encoding: aesgcm\0'), context]), 16)
    const nonce = hkdf(ikm, saltBytes, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), context]), 12)
    const recordSize = Number(headerParam(encryption, 'rs') ?? 4096) + 16
    const plain: Buffer[] = []

    for (let offset = 0, sequence = 0; offset < body.length; offset += recordSize, sequence++) {
        const record = decryptRecord(key, nonce, sequence, body.subarray(offset, offset + recordSize))

        plain.push(record.subarray(2 + record.readUInt16BE(0)))
    }

    return Buffer.concat(plain)
}

export const decryptWebPush = (keys: SubscriptionKeys, body: Buffer, headers: Record<string, string>): Buffer => {
    const encoding = (headers['content-encoding'] ?? '').toLowerCase()

    if (encoding === 'aes128gcm') {
        return decryptAes128gcm(keys, body)
    }

    if (encoding === 'aesgcm') {
        return decryptAesgcm(keys, body, headers.encryption ?? '', headers['crypto-key'] ?? '')
    }

    throw new Error(`Unsupported Content-Encoding "${encoding}"`)
}

const vapidHeader = (headers: Record<string, string>): {
    token: string
    key: string
} | null => {
    const authorization = headers.authorization ?? ''
    const vapid = /^vapid\s+(.*)$/i.exec(authorization)

    if (vapid !== null) {
        return {
            token: headerParam(vapid[1], 't') ?? '',
            key: headerParam(vapid[1], 'k') ?? '',
        }
    }

    const webpush = /^webpush\s+(\S+)$/i.exec(authorization)

    if (webpush !== null) {
        return {
            token: webpush[1],
            key: headerParam(headers['crypto-key'] ?? '', 'p256ecdsa') ?? '',
        }
    }

    return null
}

export const verifyVapid = (headers: Record<string, string>, origin: string, now = Date.now()): VapidResult => {
    const header = vapidHeader(headers)

    if (header === null) {
        return {
            ok: false,
            reason: 'Missing VAPID Authorization header',
        }
    }

    const [encodedHeader, encodedClaims, signature] = header.token.split('.')

    if (signature === undefined || header.key === '') {
        return {
            ok: false,
            reason: 'Malformed VAPID token or key',
        }
    }

    try {
        const key = fromB64url(header.key)
        const jwtHeader = JSON.parse(fromB64url(encodedHeader).toString('utf8')) as Record<string, unknown>
        const claims = JSON.parse(fromB64url(encodedClaims).toString('utf8')) as Record<string, unknown>
        const publicKey = createPublicKey({
            key: {
                kty: 'EC',
                crv: 'P-256',
                x: b64url(key.subarray(1, 33)),
                y: b64url(key.subarray(33, 65)),
            },
            format: 'jwk',
        })
        const valid = verify('sha256', Buffer.from(`${encodedHeader}.${encodedClaims}`), {
            key: publicKey,
            dsaEncoding: 'ieee-p1363',
        }, fromB64url(signature))

        if (jwtHeader.alg !== 'ES256' || ! valid) {
            return {
                ok: false,
                reason: 'The VAPID signature does not match the key',
            }
        }

        if (claims.aud !== origin) {
            return {
                ok: false,
                reason: `The VAPID audience must be ${origin}`,
            }
        }

        const expires = Number(claims.exp) * 1000

        if (! Number.isFinite(expires) || expires < now || expires > now + 24 * 60 * 60 * 1000 + 60_000) {
            return {
                ok: false,
                reason: 'The VAPID token is expired or valid for more than 24 hours',
            }
        }

        return {
            ok: true,
            subject: typeof claims.sub === 'string' ? claims.sub : '',
            audience: origin,
            publicKey: header.key.replace(/=+$/, ''),
        }
    } catch {
        return {
            ok: false,
            reason: 'Malformed VAPID token or key',
        }
    }
}
