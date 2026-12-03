import { readFileSync } from 'node:fs'

export type CaniemailFeature = {
    slug: string
    title: string
    description: string | null
    url: string
    category: string
    last_test_date: string
    notes_by_num: Record<string, string> | null
    stats: Record<string, Record<string, Record<string, string>>>
}

export type CaniemailData = {
    api_version: string
    last_update_date: string
    data: CaniemailFeature[]
}

export type SupportLevel = 'supported' | 'partial' | 'unsupported' | 'unknown'

export type Support = {
    level: SupportLevel
    version: string
    notes: string[]
}

export type Caniemail = {
    updatedAt: string
    slugs: Set<string>
    feature: (slug: string) => CaniemailFeature | null
    support: (slug: string, family: string, platform: string) => Support | null
}

const LEVELS: Record<string, SupportLevel> = {
    y: 'supported',
    a: 'partial',
    n: 'unsupported',
    u: 'unknown',
}

const compareVersions = (left: string, right: string): number => {
    const a = left.split(/[^0-9]+/).filter((part) => part !== '').map(Number)
    const b = right.split(/[^0-9]+/).filter((part) => part !== '').map(Number)

    for (let index = 0; index < Math.max(a.length, b.length); index++) {
        const difference = (a[index] ?? 0) - (b[index] ?? 0)

        if (difference !== 0) {
            return difference
        }
    }

    return 0
}

const stripMarkdown = (note: string): string => note
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')

export const createCaniemail = (data: CaniemailData): Caniemail => {
    const features = new Map(data.data.map((feature) => [feature.slug, feature]))

    return {
        updatedAt: data.last_update_date,
        slugs: new Set(features.keys()),
        feature: (slug) => features.get(slug) ?? null,
        support: (slug, family, platform) => {
            const feature = features.get(slug)
            const versions = feature?.stats[family]?.[platform]

            if (feature === undefined || versions === undefined) {
                return null
            }

            const version = Object.keys(versions).sort(compareVersions).at(-1)

            if (version === undefined) {
                return null
            }

            const [code, ...noteRefs] = versions[version].split(/\s+/)

            return {
                level: LEVELS[code] ?? 'unknown',
                version,
                notes: noteRefs
                    .map((ref) => feature.notes_by_num?.[ref.replace('#', '')])
                    .filter((note): note is string => note !== undefined)
                    .map(stripMarkdown),
            }
        },
    }
}

export const loadCaniemail = (path: string): Caniemail => createCaniemail(
    JSON.parse(readFileSync(path, 'utf8')) as CaniemailData,
)
