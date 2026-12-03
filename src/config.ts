import { join } from 'node:path'

export type Config = {
    hostname: string
    smtpPort: number
    publishedSmtpPort: number
    httpPort: number
    databasePath: string
    caniemailPath: string
    uiDir: string | null
    maxMessages: number
    maxAgeMs: number
    maxMessageSize: number
    localHosts: string[]
    auth: Credentials | null
}

export type Credentials = {
    user: string
    password: string
}

const DEFAULT_LOCAL_HOSTS = ['localhost', '*.localhost', '*.test', '*.local', '*.internal', '127.0.0.1', '[::1]']

const numberFromEnv = (name: string, fallback: number): number => {
    const value = process.env[name]

    if (value === undefined || value === '') {
        return fallback
    }

    const parsed = Number(value)

    if (! Number.isFinite(parsed) || parsed < 0) {
        throw new Error(`${name} must be a non-negative number, got "${value}"`)
    }

    return parsed
}

export const parseCredentials = (value: string | undefined): Credentials | null => {
    if (value === undefined || value === '') {
        return null
    }

    const separator = value.indexOf(':')

    if (separator < 1 || separator === value.length - 1) {
        throw new Error('DEADLETTER_AUTH must look like user:password')
    }

    return {
        user: value.slice(0, separator),
        password: value.slice(separator + 1),
    }
}

export const parseHostList = (value: string | undefined): string[] => (value ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter((host) => host !== '')

export const loadConfig = (): Config => {
    const dataDir = process.env.DEADLETTER_DATA_DIR ?? '/app/data'

    return {
        hostname: process.env.DEADLETTER_LISTEN_HOST ?? '0.0.0.0',
        smtpPort: numberFromEnv('DEADLETTER_SMTP_LISTEN_PORT', 1025),
        publishedSmtpPort: numberFromEnv('DEADLETTER_PUBLISHED_SMTP_PORT',
            numberFromEnv('DEADLETTER_SMTP_LISTEN_PORT', 1025)),
        httpPort: numberFromEnv('DEADLETTER_HTTP_LISTEN_PORT', 8025),
        databasePath: dataDir === ':memory:' ? ':memory:' : join(dataDir, 'deadletter.sqlite'),
        caniemailPath: process.env.DEADLETTER_CANIEMAIL_FILE ?? join(process.cwd(), 'resources', 'caniemail.json'),
        uiDir: process.env.DEADLETTER_UI_DIR ?? join(process.cwd(), 'dist', 'ui'),
        maxMessages: numberFromEnv('DEADLETTER_MAX_MESSAGES', 1000),
        maxAgeMs: numberFromEnv('DEADLETTER_MAX_AGE_DAYS', 7) * 24 * 60 * 60 * 1000,
        maxMessageSize: numberFromEnv('DEADLETTER_MAX_MESSAGE_SIZE', 50 * 1024 * 1024),
        localHosts: [...DEFAULT_LOCAL_HOSTS, ...parseHostList(process.env.DEADLETTER_LOCAL_HOSTS)],
        auth: parseCredentials(process.env.DEADLETTER_AUTH),
    }
}
