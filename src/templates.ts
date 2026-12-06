import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

export type TemplateFolder = {
    path: string
    hostPath: string
}

export type TemplateMatch = {
    file: string
    relative: string
    line: number
    text: string
    url: string
}

const EXTENSIONS = /\.(latte|twig|html?|php|mjml|hbs|handlebars|njk|liquid|tpl|erb|jinja|j2|mustache|vue|jsx|tsx)$/i
const IGNORED = new Set(['node_modules', 'vendor', '.git', 'temp', 'tmp', 'cache', 'var', 'dist', 'build', 'log',
    'logs', 'coverage'])
const MAX_FILES = 5000
const MAX_SIZE = 1024 * 1024
const MAX_MATCHES = 5
const NEARBY = 200

export const DEFAULT_EDITOR_URL = 'phpstorm://open?file={file}&line={line}'

const SYSTEM_FOLDER = /^\/(proc|sys|dev|etc|run|boot|root|usr|bin|sbin|lib|lib64)?(\/|$)/

export const parseTemplateFolders = (entries: string[]): TemplateFolder[] => entries
    .map((entry) => entry.split('=', 2).map((part) => part.trim().replace(/\/+$/, '')))
    .filter(([path]) => path.startsWith('/') && ! SYSTEM_FOLDER.test(path) && ! path.split('/').includes('..'))
    .map(([path, hostPath]) => ({
        path,
        hostPath: hostPath || path,
    }))

const normalize = (text: string): string => text.toLowerCase().replace(/\s+/g, '').replace(/&nbsp;/g, '')

const templateFiles = (folders: TemplateFolder[]): Array<{
    file: string
    folder: TemplateFolder
}> => {
    const files: Array<{
        file: string
        folder: TemplateFolder
    }> = []
    const walk = (directory: string, folder: TemplateFolder) => {
        let entries: string[]

        try {
            entries = readdirSync(directory)
        } catch {
            return
        }

        for (const entry of entries.sort()) {
            if (files.length >= MAX_FILES || IGNORED.has(entry) || entry.startsWith('.')) {
                continue
            }

            const path = join(directory, entry)
            const stats = statSync(path, {
                throwIfNoEntry: false,
            })

            if (stats?.isDirectory() === true) {
                walk(path, folder)
            } else if (stats?.isFile() === true && stats.size <= MAX_SIZE && EXTENSIONS.test(entry)) {
                files.push({
                    file: path,
                    folder,
                })
            }
        }
    }

    for (const folder of folders) {
        walk(folder.path, folder)
    }

    return files
}

const startTagAround = (html: string, offset: number): string | null => {
    const open = html.lastIndexOf('<', offset)
    const close = html.indexOf('>', open)

    if (open === -1 || close === -1 || close < offset || ! /^<[a-z]/i.test(html.slice(open, open + 2))) {
        return null
    }

    return html.slice(open, close + 1)
}

export const searchTokens = (html: string, offset: number, length: number): {
    focus: string
    context: string[]
} | null => {
    const tag = startTagAround(html, offset)
    const exact = normalize(html.slice(offset, offset + length))

    if (tag !== null) {
        const name = /^<([a-z0-9-]+)/i.exec(tag)?.[1].toLowerCase() ?? ''
        const context = [`<${name}`]

        for (const match of tag.matchAll(/([a-z-:]+)\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
            const attribute = match[1].toLowerCase()
            const value = match[3] ?? match[4] ?? ''

            if (attribute === 'class') {
                context.push(...value.split(/\s+/).filter((part) => part.length > 1).map(normalize))
            } else if (attribute === 'style') {
                context.push(...value.split(';').map(normalize).filter((part) => part.includes(':')))
            } else if (! /[{}$]/.test(value) && value.length > 0 && value.length < 60) {
                context.push(normalize(`${attribute}="${value}"`))
            }
        }

        const focus = exact.length >= 4 ? exact : normalize(tag.slice(0, 40))

        return {
            focus,
            context: context.filter((token) => token !== focus),
        }
    }

    if (exact.length >= 4 && html.lastIndexOf('<style', offset) > html.lastIndexOf('</style', offset)) {
        return {
            focus: exact,
            context: [],
        }
    }

    const before = html.slice(Math.max(0, offset - 40), offset).split('>').pop() ?? ''
    const after = html.slice(offset + length, offset + length + 40).split('<')[0] ?? ''
    const words = (text: string) => text.split(/\s+/).filter((word) => word.length > 0)
    const focus = normalize([...words(before).slice(-2), ...words(after).slice(0, 2)].join(''))

    return focus.length < 4 ? null : {
        focus,
        context: [],
    }
}

export const findInTemplates = (html: string, offset: number, length: number, folders: TemplateFolder[],
    editorUrl: string): TemplateMatch[] => {
    const tokens = searchTokens(html, offset, length)

    if (tokens === null || folders.length === 0) {
        return []
    }

    const candidates: Array<TemplateMatch & {
        score: number
    }> = []

    for (const { file, folder } of templateFiles(folders)) {
        let lines: string[]

        try {
            lines = readFileSync(file, 'utf8').split('\n')
        } catch {
            continue
        }

        const normalized = lines.map(normalize)

        normalized.forEach((line, index) => {
            const next = normalized[index + 1] ?? ''
            const split = ! line.includes(tokens.focus) && ! next.includes(tokens.focus)
                && (line + next).includes(tokens.focus)

            if (! line.includes(tokens.focus) && ! split) {
                return
            }

            const at = line.indexOf(tokens.focus)
            const own = split ? line + next : line.slice(Math.max(0, at - NEARBY), at + tokens.focus.length + NEARBY)
            const window = [
                ...normalized.slice(Math.max(0, index - 3), index),
                ...normalized.slice(index + 1, index + 4),
            ].map((other) => other.slice(0, 2 * NEARBY)).join('') + own
            const score = 10 + tokens.context.filter((token) => window.includes(token)).length
            const hostFile = join(folder.hostPath, relative(folder.path, file))

            candidates.push({
                file: hostFile,
                relative: relative(folder.path, file),
                line: index + 1,
                text: lines[index].trim().slice(0, 160),
                url: editorUrl.replace('{file}', encodeURI(hostFile)).replace('{line}', String(index + 1)),
                score,
            })
        })
    }

    return candidates
        .sort((left, right) => right.score - left.score || left.file.localeCompare(right.file)
            || left.line - right.line)
        .slice(0, MAX_MATCHES)
        .map((match) => ({
            file: match.file,
            relative: match.relative,
            line: match.line,
            text: match.text,
            url: match.url,
        }))
}
