import type { StoredMessage } from '../store/store.js'
import { analyzeSms } from './sms.js'

type TextMeta = Record<string, unknown> & {
    sms?: {
        text?: string
        media?: string[]
        type?: string
    }
    push?: unknown
    request?: unknown
}

export const textDetail = (message: StoredMessage, raw: Buffer) => {
    const { sms, push, request, ...api } = message.meta === null ? {} : JSON.parse(message.meta) as TextMeta
    const text = sms?.text ?? ''
    const unicode = typeof sms?.type === 'string' && /unicode|ucs/i.test(sms.type)

    return {
        api: Object.keys(api).length === 0 ? null : api,
        request: request ?? null,
        body: raw.toString('utf8'),
        sms: message.kind === 'sms'
            ? {
                ...analyzeSms(text, unicode),
                text,
                media: sms?.media ?? [],
            }
            : null,
        push: message.kind === 'push' ? push ?? null : null,
    }
}
