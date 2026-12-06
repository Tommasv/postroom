import { parseSeznamProfile, type SeznamProfile } from './checks/seznam.js'
import { parseHostList } from './config.js'
import type { Store } from './store/store.js'

export type SettingsValues = {
    maxMessages: number
    maxAgeDays: number
    extraLocalHosts: string[]
    templateFolders: string[]
    editorUrl: string
}

export type Settings = {
    values: () => SettingsValues
    defaults: SettingsValues
    baseLocalHosts: string[]
    localHosts: () => string[]
    maxMessages: () => number
    maxAgeMs: () => number
    update: (change: Partial<SettingsValues>) => SettingsValues
    seznamProfile: () => SeznamProfile | null
    setSeznamProfile: (profile: SeznamProfile | null) => void
}

const STORAGE_KEY = 'settings'
const SEZNAM_KEY = 'seznamProfile'

const loadSeznamProfile = (store: Store): SeznamProfile | null => {
    const stored = store.getSetting(SEZNAM_KEY)

    if (stored === null || stored === 'null') {
        return null
    }

    try {
        return parseSeznamProfile(JSON.parse(stored))
    } catch {
        return null
    }
}

export const createSettings = (store: Store, defaults: SettingsValues, baseLocalHosts: string[]): Settings => {
    let seznamProfile = loadSeznamProfile(store)
    let current: SettingsValues = {
        ...defaults,
        ...(JSON.parse(store.getSetting(STORAGE_KEY) ?? '{}') as Partial<SettingsValues>),
    }

    return {
        values: () => current,
        defaults,
        baseLocalHosts,
        localHosts: () => [...new Set([...baseLocalHosts, ...current.extraLocalHosts])],
        maxMessages: () => current.maxMessages,
        maxAgeMs: () => current.maxAgeDays * 24 * 60 * 60 * 1000,
        update: (change) => {
            current = {
                maxMessages: Math.max(10, Math.min(100000, Math.round(change.maxMessages ?? current.maxMessages))),
                maxAgeDays: Math.max(1, Math.min(3650, Math.round(change.maxAgeDays ?? current.maxAgeDays))),
                extraLocalHosts: change.extraLocalHosts === undefined
                    ? current.extraLocalHosts
                    : parseHostList(change.extraLocalHosts.join(',')),
                templateFolders: change.templateFolders === undefined
                    ? current.templateFolders
                    : change.templateFolders.map((entry) => entry.trim()).filter((entry) => entry.startsWith('/'))
                        .slice(0, 20),
                editorUrl: change.editorUrl === undefined
                    ? current.editorUrl
                    : change.editorUrl.trim().includes('{file}') ? change.editorUrl.trim() : defaults.editorUrl,
            }
            store.setSetting(STORAGE_KEY, JSON.stringify(current))

            return current
        },
        seznamProfile: () => seznamProfile,
        setSeznamProfile: (profile) => {
            seznamProfile = profile
            store.setSetting(SEZNAM_KEY, JSON.stringify(profile))
        },
    }
}
