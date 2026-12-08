import type { FastifyInstance } from 'fastify'
import type { Inbox } from '../inbox.js'
import { registerAwsQueryRoute } from './aws-query.js'
import { registerBrevo } from './brevo.js'
import { createProviderContext, type ProviderKeys } from './context.js'
import { registerEcomail } from './ecomail.js'
import { registerMailgun } from './mailgun.js'
import { registerPostmark } from './postmark.js'
import { registerSendgrid } from './sendgrid.js'
import { registerSes } from './ses.js'
import type { ProviderId } from './types.js'

export type ProviderOptions = {
    keys: ProviderKeys
    maxMessageSize: number
}

export const PROVIDERS: ProviderId[] = ['ses', 'mailgun', 'postmark', 'sendgrid', 'brevo', 'ecomail']

export const parseProviderKeys = (value: string | undefined): ProviderKeys => {
    const keys: ProviderKeys = {}

    for (const entry of (value ?? '').split(',').map((part) => part.trim()).filter((part) => part !== '')) {
        const separator = entry.indexOf('=')
        const provider = entry.slice(0, separator).trim().toLowerCase() as ProviderId
        const key = entry.slice(separator + 1).trim()

        if (separator < 1 || key === '' || ! PROVIDERS.includes(provider)
            || (provider === 'ses' && ! /^[^:]+:.+$/.test(key))) {
            throw new Error(`POSTROOM_API_KEYS entry "${entry}" must look like provider=key `
                + `(ses=ACCESS_KEY_ID:SECRET), provider one of ${PROVIDERS.join(', ')}`)
        }

        keys[provider] = [...keys[provider] ?? [], key]
    }

    return keys
}

export const registerProviders = (app: FastifyInstance, inbox: Inbox, options: ProviderOptions) => app.register(
    async (scope) => {
        const context = createProviderContext(inbox, options.keys)

        scope.removeAllContentTypeParsers()
        scope.addContentTypeParser('*', {
            parseAs: 'buffer',
            bodyLimit: options.maxMessageSize,
        }, (_request, body, done) => done(null, body))

        registerAwsQueryRoute(scope)
        registerSes(scope, context, inbox.store)
        registerMailgun(scope, context)
        registerPostmark(scope, context)
        registerSendgrid(scope, context)
        registerBrevo(scope, context)
        registerEcomail(scope, context)
    },
)
