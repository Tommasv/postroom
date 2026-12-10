import type { Http2ServerRequest } from 'node:http2'
import { createSecureContext, type SecureContext } from 'node:tls'
import Fastify, { type FastifyInstance } from 'fastify'
import { issueLeaf, type Authority } from './certificates.js'

export const DEFAULT_HOSTS = ['postroom', 'localhost', '127.0.0.1', '::1']

export const INTERCEPTED_HOSTS = [
    'fcm.googleapis.com',
    'oauth2.googleapis.com',
    'www.googleapis.com',
    'api.push.apple.com',
    'api.sandbox.push.apple.com',
    'api.development.push.apple.com',
    'api.twilio.com',
    'rest.nexmo.com',
    'api.nexmo.com',
    'app.gosms.cz',
    'app.gosms.eu',
]

const validHostname = (name: string): boolean => /^[a-z0-9.-]{1,253}$/i.test(name) && ! name.startsWith('.')

export type ServerCertificates = {
    key: string
    cert: string
    SNICallback: (servername: string, callback: (error: Error | null, context?: SecureContext) => void) => void
}

/**
 * Certificates from the local authority for a TLS server: a client that sends a host name (SNI) gets a certificate
 * for exactly that name, one that sends none gets the fallback names.
 */
export const createServerCertificates = (authority: Authority, extraHosts: string[]): ServerCertificates => {
    const fallbackHosts = [...new Set([...DEFAULT_HOSTS, ...extraHosts])]
    const contexts = new Map<string, SecureContext>()
    const contextFor = (hosts: string[]): SecureContext => {
        const key = hosts.join(',')
        const cached = contexts.get(key)

        if (cached !== undefined) {
            return cached
        }

        const leaf = issueLeaf(authority, hosts)
        const context = createSecureContext(leaf)

        if (contexts.size > 500) {
            contexts.clear()
        }

        contexts.set(key, context)

        return context
    }

    const fallback = issueLeaf(authority, fallbackHosts)

    return {
        key: fallback.key,
        cert: fallback.cert,
        SNICallback: (servername, callback) => {
            const name = servername.toLowerCase()

            try {
                callback(null, validHostname(name) ? contextFor([name]) : contextFor(fallbackHosts))
            } catch (error) {
                callback(error as Error)
            }
        },
    }
}

export const createTlsApp = (certificates: ServerCertificates, bodyLimit: number): FastifyInstance => {
    const app = Fastify({
        logger: false,
        bodyLimit,
        http2: true,
        https: {
            allowHTTP1: true,
            key: certificates.key,
            cert: certificates.cert,
            requestCert: true,
            rejectUnauthorized: false,
            SNICallback: certificates.SNICallback,
        },
    }) as unknown as FastifyInstance

    app.addHook('onRequest', async (request) => {
        const raw = request.raw as unknown as Partial<Http2ServerRequest>

        if (
            raw.stream !== undefined
            && ! raw.stream.endAfterHeaders
            && request.headers['content-type'] === undefined
            && request.headers['content-length'] === undefined
        ) {
            request.raw.headers['transfer-encoding'] = 'chunked'
        }
    })

    return app
}
