import { readdirSync, readFileSync, statSync, watch } from 'node:fs'
import { extname, join, relative, resolve } from 'node:path'

export type WatchOptions = {
    paths: string[]
    url: string
    project: string
}

const EXTENSIONS = new Set(['.html', '.htm', '.eml'])

export const WATCH_USAGE = `Usage: deadletter watch <directory|file>... [--url http://localhost:8025] [--project templates]

Imports every .html, .htm and .eml file into a running Deadletter and imports it again whenever it changes, so the
inbox shows live client checks while you edit email templates. Nothing is sent by SMTP.`

export const parseWatchArguments = (args: string[]): WatchOptions => {
    const options: WatchOptions = {
        paths: [],
        url: process.env.DEADLETTER_URL ?? 'http://localhost:8025',
        project: 'templates',
    }

    for (let index = 0; index < args.length; index++) {
        if (args[index] === '--url') {
            options.url = args[++index] ?? options.url
        } else if (args[index] === '--project') {
            options.project = args[++index] ?? options.project
        } else {
            options.paths.push(args[index])
        }
    }

    return options
}

const filesIn = (path: string): string[] => {
    const stats = statSync(path)

    if (stats.isFile()) {
        return EXTENSIONS.has(extname(path).toLowerCase()) ? [path] : []
    }

    return readdirSync(path, {
        withFileTypes: true,
    }).flatMap((entry) => entry.name.startsWith('.') || entry.name === 'node_modules'
        ? []
        : filesIn(join(path, entry.name)))
}

export const splitCredentials = (url: string): {
    base: string
    headers: Record<string, string>
} => {
    const parsed = new URL(url)
    const credentials = parsed.username === ''
        ? null
        : `${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password)}`

    parsed.username = ''
    parsed.password = ''

    return {
        base: parsed.toString().replace(/\/$/, ''),
        headers: credentials === null
            ? {}
            : {
                Authorization: `Basic ${Buffer.from(credentials).toString('base64')}`,
            },
    }
}

export const startWatch = async (options: WatchOptions): Promise<never> => {
    const { base: url, headers } = splitCredentials(options.url)
    const roots = options.paths.map((path) => resolve(path))
    const base = roots.length === 1 && statSync(roots[0]).isDirectory() ? roots[0] : process.cwd()
    const timers = new Map<string, ReturnType<typeof setTimeout>>()
    const lastContent = new Map<string, string>()

    const upload = async (file: string) => {
        let content: Buffer

        try {
            content = readFileSync(file)
        } catch {
            return
        }

        const fingerprint = content.toString('base64')

        if (content.length === 0 || lastContent.get(file) === fingerprint) {
            return
        }

        lastContent.set(file, fingerprint)

        const name = relative(base, file)
        const query = new URLSearchParams({
            source: options.project,
            name,
        })
        const response = await fetch(`${url}/api/messages/import?${query.toString()}`, {
            method: 'POST',
            headers: {
                ...headers,
                'Content-Type': extname(file).toLowerCase() === '.eml' ? 'message/rfc822' : 'text/html',
            },
            body: content,
        }).catch((error: Error) => error)

        if (response instanceof Error || ! response.ok) {
            const reason = response instanceof Error ? response.message : `HTTP ${response.status}`

            console.error(`✖ ${name}: ${reason}`)

            return
        }

        const { id } = await response.json() as {
            id: string
        }
        const report = await fetch(`${url}/api/messages/${id}/report`, {
            headers,
        })
            .then((result) => result.json() as Promise<{
                score: number | null
                errors: number
                warnings: number
            }>)

        console.log(`✔ ${name}  score ${report.score ?? '–'}%  ${report.errors} errors, ${report.warnings} warnings  `
            + `${url}/messages/${id}`)
    }

    const schedule = (file: string) => {
        clearTimeout(timers.get(file))
        timers.set(file, setTimeout(() => {
            timers.delete(file)
            upload(file)
        }, 250))
    }

    for (const root of roots) {
        for (const file of filesIn(root)) {
            await upload(file)
        }

        const isDirectory = statSync(root).isDirectory()

        watch(root, {
            recursive: isDirectory,
        }, (_event, filename) => {
            const file = isDirectory && filename !== null ? join(root, filename.toString()) : root

            if (EXTENSIONS.has(extname(file).toLowerCase())) {
                schedule(file)
            }
        })
    }

    console.log(`Watching ${roots.join(', ')} → ${url} (project "${options.project}"). Press Ctrl+C to stop.`)

    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
        process.once(signal, () => process.exit(0))
    }

    return new Promise<never>(() => undefined)
}
