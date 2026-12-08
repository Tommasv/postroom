import type { ApiDetails } from './api'

export type MessageKind = 'email' | 'sms' | 'push'

export type PushPlatform = 'ios' | 'android' | 'web'

export type SmsAnalysis = {
    text: string
    encoding: 'GSM-7' | 'UCS-2'
    characters: number
    units: number
    parts: number
    perPart: number
    remaining: number
    segments: string[]
    extendedCharacters: string[]
    unicodeCharacters: Array<{
        char: string
        count: number
        replacement: string | null
    }>
    withoutDiacritics: {
        text: string
        encoding: 'GSM-7' | 'UCS-2'
        parts: number
    } | null
    media: string[]
}

export type PushView = {
    title: string
    subtitle: string
    body: string
    image: string
    icon: string
    badge: number | null
    sound: string
    silent: boolean
    localized: boolean
}

export type PushCheck = {
    id: string
    level: 'error' | 'warning' | 'info'
    platform: PushPlatform | null
    title: string
    detail: string
}

export type PushContent = {
    views: Partial<Record<PushPlatform, PushView>>
    data: Record<string, unknown>
    payloadBytes: number
    limitBytes: number
    checks: PushCheck[]
}

export type TextMessage = {
    id: string
    kind: 'sms' | 'push'
    channel: string
    createdAt: string
    envelopeFrom: string
    envelopeTo: string[]
    subject: string
    snippet: string
    size: number
    read: boolean
    pinned: boolean
    source: string
    api: ApiDetails | null
    request: {
        method: string
        path: string
        headers: Record<string, string>
    } | null
    body: string
    sms: SmsAnalysis | null
    push: PushContent | null
}

export type WebPushSubscription = {
    id: string
    label: string
    createdAt: string
    applicationServerKey: string | null
    subscription: {
        endpoint: string
        expirationTime: null
        keys: {
            p256dh: string
            auth: string
        }
    }
}

export const KIND_NAMES: Record<MessageKind, string> = {
    email: 'Email',
    sms: 'SMS',
    push: 'Push',
}

export const PLATFORM_NAMES: Record<PushPlatform, string> = {
    ios: 'iOS',
    android: 'Android',
    web: 'Browser',
}

export const prettyBody = (body: string): string => {
    try {
        return JSON.stringify(JSON.parse(body), null, 2)
    } catch {
        const form = new URLSearchParams(body)
        const entries = [...form.entries()]

        return entries.length > 1 || (entries.length === 1 && entries[0][1] !== '')
            ? entries.map(([key, value]) => `${key} = ${value}`).join('\n')
            : body
    }
}
