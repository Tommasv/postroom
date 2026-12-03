import { parseHostList } from './config.js'
import type { Store } from './store/store.js'

export type SettingsValues = {
    maxMessages: number
    maxAgeDays: number
    extraLocalHosts: string[]
}

export type Settings = {
    values: () => SettingsValues
    defaults: SettingsValues
    baseLocalHosts: string[]
    localHosts: () => string[]
    maxMessages: () => number
    maxAgeMs: () => number
    update: (change: Partial<SettingsValues>) => SettingsValues
}

const STORAGE_KEY = 'settings'

export const createSettings = (store: Store, defaults: SettingsValues, baseLocalHosts: string[]): Settings => {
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
            }
            store.setSetting(STORAGE_KEY, JSON.stringify(current))

            return current
        },
    }
}
