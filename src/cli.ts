import { readFileSync } from 'node:fs'
import { loadCaniemail } from './checks/caniemail.js'
import { buildReport, type Report, type Severity } from './checks/report.js'
import { parseSeznamProfile, type SeznamProfile } from './checks/seznam.js'
import { loadConfig } from './config.js'
import { htmlToMessage, looksLikeHtml } from './mail/import.js'
import { parseMessage } from './mail/parse.js'
import { parseWatchArguments, startWatch, WATCH_USAGE } from './watch.js'

type Options = {
    files: string[]
    clients: string[] | null
    failOn: Severity | 'never'
    json: boolean
    seznamProfile: SeznamProfile | null
}

const USAGE = `Usage: postroom check <file.html|file.eml>... [--client <id,...>]
       [--fail-on error|warning|never] [--json] [--seznam-profile <profile.json>]

Checks email HTML offline against mail client support data. Exits with 1 when issues at the --fail-on level
(default: error) are found. --seznam-profile uses a Seznam Email profile exported from the web UI.`

const parseArguments = (args: string[]): Options => {
    const options: Options = {
        files: [],
        clients: null,
        failOn: 'error',
        json: false,
        seznamProfile: null,
    }

    for (let index = 0; index < args.length; index++) {
        const argument = args[index]

        if (argument === '--json') {
            options.json = true
        } else if (argument === '--client') {
            options.clients = (args[++index] ?? '').split(',').map((client) => client.trim()).filter(Boolean)
        } else if (argument === '--seznam-profile') {
            options.seznamProfile = parseSeznamProfile(JSON.parse(readFileSync(args[++index] ?? '', 'utf8')))
        } else if (argument === '--fail-on') {
            const level = args[++index]

            if (level !== 'error' && level !== 'warning' && level !== 'never') {
                throw new Error('--fail-on must be error, warning or never')
            }

            options.failOn = level
        } else {
            options.files.push(argument)
        }
    }

    return options
}

const SYMBOL: Record<Severity, string> = {
    error: '✖',
    warning: '▲',
    info: 'i',
}

const printReport = (file: string, report: Report, clients: string[] | null) => {
    console.log(`\n${file}  score ${report.score ?? '–'}%`)

    for (const client of report.clients.filter((candidate) => clients === null || clients.includes(candidate.id))) {
        const issues = client.issues.filter((issue) => issue.severity !== 'info')

        console.log(`  ${client.name.padEnd(32)} ${client.score === null ? ' no data' : `${client.score}%`.padStart(4)}`
            + `  ${client.errors} not supported, ${client.warnings} partial`)

        for (const issue of issues) {
            const lines = issue.locations.map((location) => location.line).slice(0, 8).join(', ')

            console.log(`    ${SYMBOL[issue.severity]} ${issue.title} (line ${lines})`)
        }
    }

    for (const issue of report.general.filter((candidate) => candidate.severity !== 'info')) {
        const lines = issue.locations.map((location) => location.line).slice(0, 8).join(', ')

        console.log(`  ${SYMBOL[issue.severity]} ${issue.title}${lines === '' ? '' : ` (line ${lines})`}`)
    }
}

const failed = (report: Report, clients: string[] | null, failOn: Options['failOn']): boolean => {
    if (failOn === 'never') {
        return false
    }

    const levels: Severity[] = failOn === 'error' ? ['error'] : ['error', 'warning']
    const clientIssues = report.clients
        .filter((client) => clients === null || clients.includes(client.id))
        .flatMap((client) => client.issues)

    return [...clientIssues, ...report.general].some((issue) => levels.includes(issue.severity))
}

const main = async (args: string[]): Promise<number> => {
    if (args[0] === 'watch') {
        const options = parseWatchArguments(args.slice(1))

        if (options.paths.length === 0 || args.includes('--help')) {
            console.log(WATCH_USAGE)

            return args.includes('--help') ? 0 : 2
        }

        return startWatch(options)
    }

    if (args[0] !== 'check' || args.length < 2 || args.includes('--help')) {
        console.log(`${USAGE}\n\n${WATCH_USAGE}`)

        return args.includes('--help') ? 0 : 2
    }

    const options = parseArguments(args.slice(1))
    const config = loadConfig()
    const caniemail = loadCaniemail(config.caniemailPath)
    const results: Array<{
        file: string
        report: Report
    }> = []

    for (const file of options.files) {
        const content = readFileSync(file)
        const raw = looksLikeHtml(content.subarray(0, 5000).toString('utf8')) ? htmlToMessage(content.toString('utf8'))
            : content

        results.push({
            file,
            report: buildReport(await parseMessage(raw), raw.length, {
                caniemail,
                localHosts: config.localHosts,
                seznamProfile: options.seznamProfile,
            }),
        })
    }

    if (options.json) {
        console.log(JSON.stringify(results, null, 2))
    } else {
        results.forEach((result) => printReport(result.file, result.report, options.clients))
    }

    return results.some((result) => failed(result.report, options.clients, options.failOn)) ? 1 : 0
}

main(process.argv.slice(2)).then((code) => process.exit(code), (error: Error) => {
    console.error(error.message)
    process.exit(2)
})
