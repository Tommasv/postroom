export type DarkModeStrategy = 'none' | 'respect' | 'partial' | 'full'

export type ClientProfile = {
    id: string
    name: string
    family: string
    platform: string
    dataNote: string | null
    hasData: boolean
    darkMode: DarkModeStrategy
    mso: boolean
    gmail: boolean
}

export const CLIENTS: ClientProfile[] = [
    {
        id: 'outlook-windows',
        name: 'Outlook for Windows (classic)',
        family: 'outlook',
        platform: 'windows',
        dataNote: 'Rendered by the Word engine. The preview applies the Word rules Postroom knows (padding only in '
            + 'table cells, max-width only on tables, no CSS sizes on images, margin: auto ignored, web fonts '
            + 'replaced) but is still a sketch, not a faithful rendering.',
        hasData: true,
        darkMode: 'full',
        mso: true,
        gmail: false,
    },
    {
        id: 'outlook-new',
        name: 'New Outlook for Windows',
        family: 'outlook',
        platform: 'outlook-com',
        dataNote: 'No dedicated data exists; it uses the Outlook.com web engine, so Outlook.com data is used '
            + 'as a proxy.',
        hasData: true,
        darkMode: 'partial',
        mso: false,
        gmail: false,
    },
    {
        id: 'outlook-com',
        name: 'Outlook.com',
        family: 'outlook',
        platform: 'outlook-com',
        dataNote: null,
        hasData: true,
        darkMode: 'partial',
        mso: false,
        gmail: false,
    },
    {
        id: 'gmail-web',
        name: 'Gmail (web)',
        family: 'gmail',
        platform: 'desktop-webmail',
        dataNote: null,
        hasData: true,
        darkMode: 'none',
        mso: false,
        gmail: true,
    },
    {
        id: 'gmail-android',
        name: 'Gmail (Android)',
        family: 'gmail',
        platform: 'android',
        dataNote: 'Data is for Google accounts; non-Google accounts in the Gmail app (GANGA) support less.',
        hasData: true,
        darkMode: 'partial',
        mso: false,
        gmail: true,
    },
    {
        id: 'gmail-ios',
        name: 'Gmail (iOS)',
        family: 'gmail',
        platform: 'ios',
        dataNote: 'Data is for Google accounts; non-Google accounts in the Gmail app (GANGA) support less.',
        hasData: true,
        darkMode: 'full',
        mso: false,
        gmail: true,
    },
    {
        id: 'apple-mail-macos',
        name: 'Apple Mail (macOS)',
        family: 'apple-mail',
        platform: 'macos',
        dataNote: null,
        hasData: true,
        darkMode: 'respect',
        mso: false,
        gmail: false,
    },
    {
        id: 'apple-mail-ios',
        name: 'Apple Mail (iOS)',
        family: 'apple-mail',
        platform: 'ios',
        dataNote: null,
        hasData: true,
        darkMode: 'respect',
        mso: false,
        gmail: false,
    },
    {
        id: 'seznam',
        name: 'Seznam Email',
        family: 'seznam',
        platform: 'webmail',
        dataNote: 'No public support data exists (caniemail issue #426). Only general safety rules are applied; '
            + 'verify in a real Seznam mailbox.',
        hasData: false,
        darkMode: 'none',
        mso: false,
        gmail: false,
    },
]

export const findClient = (id: string): ClientProfile | null => CLIENTS.find((client) => client.id === id) ?? null
