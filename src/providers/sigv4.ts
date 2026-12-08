import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export type SignedRequest = {
    method: string
    url: string
    headers: Record<string, string | string[] | undefined>
    body: Buffer
}

export type SigV4ErrorCode = 'MissingAuthenticationToken' | 'IncompleteSignature' | 'InvalidClientTokenId'
    | 'SignatureDoesNotMatch'

export type SigV4Result = {
    ok: true
    accessKeyId: string
    region: string
    service: string
} | {
    ok: false
    code: SigV4ErrorCode
    message: string
}

export type SecretLookup = (accessKeyId: string) => string | null | undefined

const ALGORITHM = 'AWS4-HMAC-SHA256'

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')

const hmac = (key: string | Buffer, data: string): Buffer => createHmac('sha256', key).update(data).digest()

const escapeUri = (value: string): string => encodeURIComponent(value)
    .replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)

const header = (headers: SignedRequest['headers'], name: string): string => {
    const value = headers[name]

    return Array.isArray(value) ? value.join(',') : value ?? ''
}

const canonicalPath = (path: string): string => {
    const segments: string[] = []

    for (const segment of path.split('/')) {
        if (segment === '' || segment === '.') {
            continue
        }

        if (segment === '..') {
            segments.pop()
        } else {
            segments.push(segment)
        }
    }

    const normalized = `/${segments.join('/')}${segments.length > 0 && path.endsWith('/') ? '/' : ''}`

    return escapeUri(normalized).replace(/%2F/g, '/')
}

const canonicalQuery = (query: string): string => query
    .split('&')
    .filter((pair) => pair !== '')
    .map((pair) => {
        const separator = pair.indexOf('=')
        const [key, value] = separator === -1 ? [pair, ''] : [pair.slice(0, separator), pair.slice(separator + 1)]
        const decode = (part: string) => decodeURIComponent(part.replace(/\+/g, ' '))

        return [escapeUri(decode(key)), escapeUri(decode(value))]
    })
    .filter(([key]) => key !== 'X-Amz-Signature')
    .sort(([a, aValue], [b, bValue]) => a < b ? -1 : a > b ? 1 : aValue < bValue ? -1 : aValue > bValue ? 1 : 0)
    .map(([key, value]) => `${key}=${value}`)
    .join('&')

const parseAuthorization = (value: string): {
    accessKeyId: string
    date: string
    region: string
    service: string
    signedHeaders: string[]
    signature: string
} | null => {
    if (! value.startsWith(`${ALGORITHM} `)) {
        return null
    }

    const parts = new Map(value.slice(ALGORITHM.length + 1).split(',').map((part) => {
        const [key, ...rest] = part.trim().split('=')

        return [key, rest.join('=')]
    }))
    const credential = (parts.get('Credential') ?? '').split('/')
    const signedHeaders = parts.get('SignedHeaders') ?? ''
    const signature = parts.get('Signature') ?? ''

    if (credential.length !== 5 || credential[4] !== 'aws4_request' || signedHeaders === '' || signature === '') {
        return null
    }

    return {
        accessKeyId: credential[0],
        date: credential[1],
        region: credential[2],
        service: credential[3],
        signedHeaders: signedHeaders.split(';'),
        signature,
    }
}

export const signingKey = (secret: string, date: string, region: string, service: string): Buffer => hmac(
    hmac(hmac(hmac(`AWS4${secret}`, date), region), service),
    'aws4_request',
)

export const verifySigV4 = (request: SignedRequest, secretFor: SecretLookup | null): SigV4Result => {
    const authorization = header(request.headers, 'authorization')

    if (authorization === '') {
        return {
            ok: false,
            code: 'MissingAuthenticationToken',
            message: 'Request is missing Authentication Token',
        }
    }

    const parsed = parseAuthorization(authorization)
    const amzDate = header(request.headers, 'x-amz-date')

    if (parsed === null || amzDate === '' || ! parsed.signedHeaders.includes('host')) {
        return {
            ok: false,
            code: 'IncompleteSignature',
            message: 'Authorization header requires \'Credential\', \'SignedHeaders\' and \'Signature\' parameters, '
                + 'and the X-Amz-Date and Host headers must be signed.',
        }
    }

    const identity = {
        ok: true as const,
        accessKeyId: parsed.accessKeyId,
        region: parsed.region,
        service: parsed.service,
    }

    if (secretFor === null) {
        return identity
    }

    const secret = secretFor(parsed.accessKeyId)

    if (secret === null || secret === undefined) {
        return {
            ok: false,
            code: 'InvalidClientTokenId',
            message: 'The security token included in the request is invalid.',
        }
    }

    const queryStart = request.url.indexOf('?')
    const path = queryStart === -1 ? request.url : request.url.slice(0, queryStart)
    const query = queryStart === -1 ? '' : request.url.slice(queryStart + 1)
    const headers = parsed.signedHeaders
        .map((name) => `${name}:${header(request.headers, name).trim().replace(/\s+/g, ' ')}\n`)
        .join('')
    const payloadHash = header(request.headers, 'x-amz-content-sha256') === 'UNSIGNED-PAYLOAD'
        ? 'UNSIGNED-PAYLOAD'
        : sha256(request.body)
    const canonicalRequest = [
        request.method.toUpperCase(),
        canonicalPath(path),
        canonicalQuery(query),
        headers,
        parsed.signedHeaders.join(';'),
        payloadHash,
    ].join('\n')
    const scope = `${parsed.date}/${parsed.region}/${parsed.service}/aws4_request`
    const stringToSign = [ALGORITHM, amzDate, scope, sha256(canonicalRequest)].join('\n')
    const expected = hmac(signingKey(secret, parsed.date, parsed.region, parsed.service), stringToSign)
    const given = Buffer.from(parsed.signature, 'hex')

    if (given.length !== expected.length || ! timingSafeEqual(given, expected)) {
        return {
            ok: false,
            code: 'SignatureDoesNotMatch',
            message: 'The request signature we calculated does not match the signature you provided. '
                + 'Check your AWS Secret Access Key and signing method. Consult the service documentation for '
                + 'details.',
        }
    }

    return identity
}
