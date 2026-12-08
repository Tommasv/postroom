import type { FastifyInstance } from 'fastify'
import type { Inbox } from '../inbox.js'
import { createSubscriptionKeys } from '../messaging/webpush.js'
import { registerApns } from './apns.js'
import type { MessagingContext, ProviderFault, WebPushSubscription } from './capture.js'
import { registerFcm, registerGoogleOauth } from './fcm.js'
import { registerGoSms } from './gosms.js'
import { registerSns } from './sns.js'
import { registerTwilio } from './twilio.js'
import { registerVonage } from './vonage.js'
import { newSubscriptionId, registerWebPush } from './webpush.js'

const SUBSCRIPTIONS_KEY = 'webpush.subscriptions'

export type WebPushSubscriptions = ReturnType<typeof createWebPushSubscriptions>

export const createWebPushSubscriptions = (inbox: Inbox) => {
    const load = (): Record<string, WebPushSubscription> => {
        const stored = inbox.store.getSetting(SUBSCRIPTIONS_KEY)

        return stored === null ? {} : JSON.parse(stored) as Record<string, WebPushSubscription>
    }

    const save = (subscriptions: Record<string, WebPushSubscription>) => {
        inbox.store.setSetting(SUBSCRIPTIONS_KEY, JSON.stringify(subscriptions))
    }

    return {
        all: (): Array<WebPushSubscription & {
            id: string
        }> => Object.entries(load())
            .map(([id, subscription]) => ({
                id,
                ...subscription,
            }))
            .sort((a, b) => b.createdAt - a.createdAt),
        get: (id: string): WebPushSubscription | null => load()[id] ?? null,
        create: (label: string, applicationServerKey: string | null): {
            id: string
            subscription: WebPushSubscription
        } => {
            const subscriptions = load()
            const id = newSubscriptionId()
            const subscription: WebPushSubscription = {
                keys: createSubscriptionKeys(),
                applicationServerKey,
                label,
                createdAt: Date.now(),
            }

            subscriptions[id] = subscription
            save(subscriptions)

            return {
                id,
                subscription,
            }
        },
        remove: (id: string): boolean => {
            const subscriptions = load()

            if (subscriptions[id] === undefined) {
                return false
            }

            delete subscriptions[id]
            save(subscriptions)

            return true
        },
    }
}

export const createMessagingContext = (inbox: Inbox, subscriptions: WebPushSubscriptions): MessagingContext => ({
    capture: async (message, request) => {
        const { api, ...rest } = message.meta as {
            api: Record<string, unknown>
        }
        const project = request.headers['x-postroom-project']

        return await inbox.ingestText({
            kind: message.kind,
            channel: message.channel,
            from: message.from,
            to: message.to,
            title: message.title,
            text: message.text,
            meta: {
                provider: message.channel,
                ...api,
                ...rest,
            },
            raw: message.raw,
        }, {
            remoteAddress: request.ip,
            projectHeader: typeof project === 'string' ? project : null,
        })
    },
    fault: async (recipients): Promise<ProviderFault | null> => {
        const fault = inbox.faultFor(recipients)

        if (fault === null) {
            return null
        }

        if (fault.mode === 'delay') {
            await new Promise((resolve) => setTimeout(resolve, fault.delayMs))

            return null
        }

        return fault.mode === 'off' ? null : fault.mode
    },
    webPushKeys: (id) => subscriptions.get(id),
})

export const registerMessagingProviders = (app: FastifyInstance, context: MessagingContext,
    awsSecrets: () => Map<string, string> | null) => {
    registerTwilio(app, context)
    registerVonage(app, context)
    registerGoSms(app, context)
    registerGoogleOauth(app, context)
    registerFcm(app, context)
    registerApns(app, context)
    registerWebPush(app, context)
    registerSns(context, awsSecrets)
}
