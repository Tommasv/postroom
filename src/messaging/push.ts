export type PushPlatform = 'ios' | 'android' | 'web'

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

type Json = Record<string, unknown>

export const PUSH_LIMITS = {
    apns: 4096,
    fcm: 4096,
    webpush: 3993,
}

const TEXT_LIMITS: Record<PushPlatform, {
    title: number
    body: number
    collapsedBody: number | null
}> = {
    ios: {
        title: 40,
        body: 150,
        collapsedBody: null,
    },
    android: {
        title: 40,
        body: 240,
        collapsedBody: 45,
    },
    web: {
        title: 50,
        body: 120,
        collapsedBody: null,
    },
}

const PLATFORM_NAMES: Record<PushPlatform, string> = {
    ios: 'iOS',
    android: 'Android',
    web: 'browsers',
}

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null
    && ! Array.isArray(value)

const objectAt = (value: unknown, ...path: string[]): Json => {
    let current: unknown = value

    for (const key of path) {
        current = isObject(current) ? current[key] : undefined
    }

    return isObject(current) ? current : {}
}

const text = (...values: unknown[]): string => {
    for (const value of values) {
        if (typeof value === 'string' && value !== '') {
            return value
        }

        if (typeof value === 'number') {
            return String(value)
        }
    }

    return ''
}

const numberOrNull = (...values: unknown[]): number | null => {
    for (const value of values) {
        if (typeof value === 'number' && Number.isFinite(value)) {
            return value
        }

        if (typeof value === 'string' && value !== '' && Number.isFinite(Number(value))) {
            return Number(value)
        }
    }

    return null
}

const emptyView = (): PushView => ({
    title: '',
    subtitle: '',
    body: '',
    image: '',
    icon: '',
    badge: null,
    sound: '',
    silent: false,
    localized: false,
})

const apsView = (aps: Json, fallback: Json, image: string): PushView => {
    const alert = aps.alert
    const alertObject = isObject(alert) ? alert : {}
    const sound = isObject(aps.sound) ? text(aps.sound.name) : text(aps.sound)
    const view: PushView = {
        ...emptyView(),
        title: text(alertObject.title, alertObject['title-loc-key'], fallback.title),
        subtitle: text(alertObject.subtitle, alertObject['subtitle-loc-key']),
        body: text(typeof alert === 'string' ? alert : '', alertObject.body, alertObject['loc-key'], fallback.body),
        image,
        badge: numberOrNull(aps.badge),
        sound: text(sound, fallback.sound),
        localized: ['title-loc-key', 'subtitle-loc-key', 'loc-key'].some((key) => key in alertObject)
            || 'title_loc_key' in fallback || 'body_loc_key' in fallback,
    }

    view.silent = view.title === '' && view.subtitle === '' && view.body === ''
        && Number(aps['content-available']) === 1

    return view
}

export const fromApns = (payload: Json): PushView => apsView(objectAt(payload, 'aps'), {}, '')

export const fromFcm = (message: Json): {
    views: Partial<Record<PushPlatform, PushView>>
    data: Record<string, unknown>
} => {
    const notification = objectAt(message, 'notification')
    const android = objectAt(message, 'android', 'notification')
    const apnsPayload = objectAt(message, 'apns', 'payload')
    const aps = objectAt(apnsPayload, 'aps')
    const webpush = objectAt(message, 'webpush', 'notification')
    const views: Partial<Record<PushPlatform, PushView>> = {}
    const hasNotification = Object.keys(notification).length > 0
    const image = text(notification.image)

    if (hasNotification || Object.keys(android).length > 0 || ! isObject(message.webpush)) {
        const view: PushView = {
            ...emptyView(),
            title: text(android.title, android.title_loc_key, notification.title),
            body: text(android.body, android.body_loc_key, notification.body),
            image: text(android.image, image),
            icon: text(android.icon),
            badge: numberOrNull(android.notification_count),
            sound: text(android.sound),
            localized: 'title_loc_key' in android || 'body_loc_key' in android,
        }

        view.silent = view.title === '' && view.body === ''
        views.android = view
    }

    if (hasNotification || Object.keys(aps).length > 0 || ! isObject(message.webpush)) {
        views.ios = apsView(aps, notification, text(objectAt(message, 'apns', 'fcm_options').image, image))

        if (Object.keys(aps).length === 0 && ! hasNotification) {
            views.ios.silent = true
        }
    }

    if (isObject(message.webpush)) {
        views.web = {
            ...emptyView(),
            title: text(webpush.title, notification.title),
            body: text(webpush.body, notification.body),
            image: text(webpush.image, image),
            icon: text(webpush.icon),
            silent: text(webpush.title, notification.title, webpush.body, notification.body) === '',
        }
    }

    return {
        views,
        data: {
            ...objectAt(message, 'data'),
            ...Object.fromEntries(Object.entries(apnsPayload).filter(([key]) => key !== 'aps')),
        },
    }
}

export const fromWebPush = (payload: string): {
    view: PushView
    data: Record<string, unknown>
} => {
    let parsed: unknown

    try {
        parsed = JSON.parse(payload)
    } catch {
        parsed = null
    }

    if (! isObject(parsed)) {
        return {
            view: {
                ...emptyView(),
                body: payload,
                silent: payload === '',
            },
            data: {},
        }
    }

    const notification = isObject(parsed.notification) ? parsed.notification : parsed
    const options = objectAt(parsed, 'options')
    const view: PushView = {
        ...emptyView(),
        title: text(notification.title),
        body: text(notification.body, options.body, notification.message),
        image: text(notification.image, options.image),
        icon: text(notification.icon, options.icon),
        badge: null,
    }

    view.silent = view.title === '' && view.body === ''

    return {
        view,
        data: isObject(notification.data) ? notification.data : objectAt(options, 'data'),
    }
}

const lengthOf = (value: string): number => [...value].length

const viewChecks = (platform: PushPlatform, view: PushView): PushCheck[] => {
    const checks: PushCheck[] = []
    const limits = TEXT_LIMITS[platform]
    const name = PLATFORM_NAMES[platform]
    const add = (check: Omit<PushCheck, 'platform'>) => checks.push({
        ...check,
        platform,
    })

    if (view.silent) {
        add({
            id: 'silent',
            level: 'info',
            title: `Silent notification on ${name}`,
            detail: 'It has no title or text, so nothing is shown; the app only receives the data.',
        })

        return checks
    }

    if (view.title === '' && platform !== 'web') {
        add({
            id: 'no-title',
            level: 'info',
            title: `No title on ${name}`,
            detail: platform === 'android'
                ? 'Android shows the app name in its place.'
                : 'The text is shown under the app name only.',
        })
    }

    if (view.body === '') {
        add({
            id: 'no-body',
            level: 'warning',
            title: `No text on ${name}`,
            detail: 'Only the title is shown.',
        })
    }

    if (lengthOf(view.title) > limits.title) {
        add({
            id: 'long-title',
            level: 'warning',
            title: `Title is cut off on ${name}`,
            detail: `${lengthOf(view.title)} characters; about ${limits.title} fit on one line.`,
        })
    }

    if (lengthOf(view.body) > limits.body) {
        add({
            id: 'long-body',
            level: 'warning',
            title: `Text is cut off on ${name}`,
            detail: `${lengthOf(view.body)} characters; about ${limits.body} are shown`
                + (platform === 'ios' ? ' on the lock screen (4 lines).' : ' when expanded.'),
        })
    } else if (limits.collapsedBody !== null && lengthOf(view.body) > limits.collapsedBody) {
        add({
            id: 'collapsed-body',
            level: 'info',
            title: `Text needs expanding on ${name}`,
            detail: `About ${limits.collapsedBody} characters fit on the single line of a collapsed notification.`,
        })
    }

    if (view.image !== '' && ! view.image.startsWith('https://')) {
        add({
            id: 'image-https',
            level: 'warning',
            title: 'Image is not on HTTPS',
            detail: 'Notification images are loaded only from https:// addresses.',
        })
    }

    if (view.localized) {
        add({
            id: 'localized',
            level: 'info',
            title: `Localized text on ${name}`,
            detail: 'The device looks up the text by key; the preview shows the keys.',
        })
    }

    return checks
}

export const pushContent = (views: Partial<Record<PushPlatform, PushView>>, data: Record<string, unknown>,
    payloadBytes: number, limitBytes: number, extra: PushCheck[] = []): PushContent => {
    const checks = [...extra]

    if (payloadBytes > limitBytes) {
        checks.push({
            id: 'payload-size',
            level: 'error',
            platform: null,
            title: 'Payload is too large',
            detail: `${payloadBytes} bytes; the service accepts at most ${limitBytes}.`,
        })
    }

    for (const [platform, view] of Object.entries(views) as Array<[PushPlatform, PushView]>) {
        checks.push(...viewChecks(platform, view))
    }

    return {
        views,
        data,
        payloadBytes,
        limitBytes,
        checks,
    }
}

export const pushTitle = (views: Partial<Record<PushPlatform, PushView>>): string => {
    const view = views.ios ?? views.android ?? views.web

    if (view === undefined) {
        return ''
    }

    return text(view.title, view.body.split('\n')[0], view.silent ? 'Silent push (data only)' : '')
}

export const pushBody = (views: Partial<Record<PushPlatform, PushView>>): string => {
    const view = views.ios ?? views.android ?? views.web

    return view === undefined ? '' : [view.subtitle, view.body].filter((part) => part !== '').join(' · ')
}
