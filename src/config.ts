import { join } from 'node:path'
import type { ProviderKeys } from './providers/context.js'
import { parseProviderKeys } from './providers/index.js'
import { DEFAULT_EDITOR_URL } from './templates.js'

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
    templateFolders: string[]
    editorUrl: string
    auth: Credentials | null
    apiKeys: ProviderKeys
    tlsPort: number | null
    tlsHosts: string[]
    smtpStarttls: boolean
    smtpsPort: number | null
    allowedHosts: string[]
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

const switchFromEnv = (name: string): boolean => {
    const value = (process.env[name] ?? '').trim().toLowerCase()

    if (['', 'off', 'false', '0', 'no'].includes(value)) {
        return false
    }

    if (['on', 'true', '1', 'yes'].includes(value)) {
        return true
    }

    throw new Error(`${name} must be on or off, got "${process.env[name]}"`)
}

const optionalPortFromEnv = (name: string): number | null => {
    const value = process.env[name]

    return value === undefined || value === '' || value === 'off' ? null : numberFromEnv(name, 0)
}

export const parseCredentials = (value: string | undefined): Credentials | null => {
    if (value === undefined || value === '') {
        return null
    }

    const separator = value.indexOf(':')

    if (separator < 1 || separator === value.length - 1) {
        throw new Error('POSTROOM_AUTH must look like user:password')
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
    const dataDir = process.env.POSTROOM_DATA_DIR ?? '/app/data'

    return {
        hostname: process.env.POSTROOM_LISTEN_HOST ?? '0.0.0.0',
        smtpPort: numberFromEnv('POSTROOM_SMTP_LISTEN_PORT', 1025),
        publishedSmtpPort: numberFromEnv('POSTROOM_PUBLISHED_SMTP_PORT',
            numberFromEnv('POSTROOM_SMTP_LISTEN_PORT', 1025)),
        httpPort: numberFromEnv('POSTROOM_HTTP_LISTEN_PORT', 8025),
        databasePath: dataDir === ':memory:' ? ':memory:' : join(dataDir, 'postroom.sqlite'),
        caniemailPath: process.env.POSTROOM_CANIEMAIL_FILE ?? join(process.cwd(), 'resources', 'caniemail.json'),
        uiDir: process.env.POSTROOM_UI_DIR ?? join(process.cwd(), 'dist', 'ui'),
        maxMessages: numberFromEnv('POSTROOM_MAX_MESSAGES', 1000),
        maxAgeMs: numberFromEnv('POSTROOM_MAX_AGE_DAYS', 7) * 24 * 60 * 60 * 1000,
        maxMessageSize: numberFromEnv('POSTROOM_MAX_MESSAGE_SIZE', 50 * 1024 * 1024),
        localHosts: [...DEFAULT_LOCAL_HOSTS, ...parseHostList(process.env.POSTROOM_LOCAL_HOSTS)],
        templateFolders: (process.env.POSTROOM_TEMPLATE_FOLDERS ?? '').split(',').map((entry) => entry.trim())
            .filter((entry) => entry !== ''),
        editorUrl: process.env.POSTROOM_EDITOR_URL ?? DEFAULT_EDITOR_URL,
        auth: parseCredentials(process.env.POSTROOM_AUTH),
        apiKeys: parseProviderKeys(process.env.POSTROOM_API_KEYS),
        tlsPort: process.env.POSTROOM_TLS_LISTEN_PORT === 'off'
            ? null
            : numberFromEnv('POSTROOM_TLS_LISTEN_PORT', 443),
        tlsHosts: parseHostList(process.env.POSTROOM_TLS_HOSTS),
        smtpStarttls: switchFromEnv('POSTROOM_SMTP_STARTTLS'),
        smtpsPort: optionalPortFromEnv('POSTROOM_SMTPS_LISTEN_PORT'),
        allowedHosts: parseHostList(process.env.POSTROOM_ALLOWED_HOSTS),
    }
}
