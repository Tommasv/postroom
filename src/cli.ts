import { readFileSync, writeFileSync } from 'node:fs'
import { loadCaniemail } from './checks/caniemail.js'
import { buildReport, type Severity } from './checks/report.js'
import { parseSeznamProfile, type SeznamProfile } from './checks/seznam.js'
import { flatIssues, parseBaseline, toCodeQuality, toGithub, toJunit, type CheckResult } from './ci.js'
import { loadConfig } from './config.js'
import { htmlToMessage, looksLikeHtml } from './mail/import.js'
import { parseMessage } from './mail/parse.js'
import { parseWatchArguments, startWatch, WATCH_USAGE } from './watch.js'

const FORMATS = ['text', 'json', 'junit', 'codequality', 'github'] as const

type Format = typeof FORMATS[number]

type Options = {
    files: string[]
    clients: string[] | null
    failOn: Severity | 'never'
    format: Format
    output: string | null
    baseline: Map<string, Set<string>> | null
    seznamProfile: SeznamProfile | null
}

const USAGE = `Usage: postroom check <file.html|file.eml>... [--client <id,...>]
       [--fail-on error|warning|never] [--format text|json|junit|codequality|github] [--output <file>]
       [--baseline <report.json>] [--seznam-profile <profile.json>]

Checks email HTML offline against mail client support data. Exits with 1 when issues at the --fail-on level
(default: error) are found.

  --format       junit and codequality are for GitLab merge request reports, github prints annotations;
                 --json is short for --format json
  --output       writes the formatted result to a file and prints the text summary
  --baseline     a --format json result of an earlier run (e.g. on the main branch); only findings that are
                 not in it are reported and can fail the check
  --seznam-profile  uses a Seznam Email profile exported from the web UI`

const parseArguments = (args: string[]): Options => {
    const options: Options = {
        files: [],
        clients: null,
        failOn: 'error',
        format: 'text',
        output: null,
        baseline: null,
        seznamProfile: null,
    }

    for (let index = 0; index < args.length; index++) {
        const argument = args[index]

        if (argument === '--json') {
            options.format = 'json'
        } else if (argument === '--format') {
            const format = FORMATS.find((candidate) => candidate === args[index + 1])

            if (format === undefined) {
                throw new Error(`--format must be one of ${FORMATS.join(', ')}`)
            }

            options.format = format
            index++
        } else if (argument === '--output') {
            options.output = args[++index] ?? null
        } else if (argument === '--baseline') {
            options.baseline = parseBaseline(JSON.parse(readFileSync(args[++index] ?? '', 'utf8')))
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

const FAIL_LEVELS: Record<Options['failOn'], Severity[]> = {
    error: ['error'],
    warning: ['error', 'warning'],
    info: ['error', 'warning', 'info'],
    never: [],
}

const lineList = (lines: number[]): string => lines.length === 0 ? '' : ` (line ${lines.slice(0, 8).join(', ')})`

const textReport = (result: CheckResult, clients: string[] | null, newKeys: Set<string> | null): string[] => {
    const report = result.report
    const output = [`\n${result.file}  score ${report.score ?? '–'}%`]
    const mark = (key: string) => newKeys !== null && newKeys.has(key) ? '  [new]' : ''

    for (const client of report.clients.filter((candidate) => clients === null || clients.includes(candidate.id))) {
        output.push(`  ${client.name.padEnd(32)} ${client.score === null ? ' no data' : `${client.score}%`.padStart(4)}`
            + `  ${client.errors} not supported, ${client.warnings} partial`)

        for (const issue of client.issues.filter((candidate) => candidate.severity !== 'info')) {
            output.push(`    ${SYMBOL[issue.severity]} ${issue.title}`
                + `${lineList(issue.locations.map((location) => location.line))}${mark(`${client.id}:${issue.slug}`)}`)
        }
    }

    for (const issue of report.general.filter((candidate) => candidate.severity !== 'info')) {
        output.push(`  ${SYMBOL[issue.severity]} ${issue.title}`
            + `${lineList(issue.locations.map((location) => location.line))}${mark(`general:${issue.id}`)}`)
    }

    return output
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
    const results: CheckResult[] = []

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

    const baseline = options.baseline
    const all = results.flatMap((result) => flatIssues(result, options.clients))
    const issues = baseline === null ? all : all.filter((issue) => ! baseline.get(issue.file)?.has(issue.key))
    const failLevels = FAIL_LEVELS[options.failOn]
    const fresh = issues.filter((issue) => issue.severity !== 'info').length
    const text = [
        ...results.flatMap((result) => textReport(result, options.clients, baseline === null
            ? null
            : new Set(issues.filter((issue) => issue.file === result.file).map((issue) => issue.key)))),
        ...baseline === null ? [] : [
            '',
            `${fresh} new ${fresh === 1 ? 'finding' : 'findings'} since the baseline.`,
        ],
    ].join('\n')
    const formatted: Record<Format, () => string> = {
        text: () => text,
        json: () => JSON.stringify(results, null, 2),
        junit: () => toJunit(results, issues, failLevels, options.clients),
        codequality: () => toCodeQuality(issues),
        github: () => toGithub(issues),
    }

    if (options.output === null) {
        console.log(formatted[options.format]())
    } else {
        writeFileSync(options.output, formatted[options.format]())
        console.log(text)
    }

    return issues.some((issue) => failLevels.includes(issue.severity)) ? 1 : 0
}

main(process.argv.slice(2)).then((code) => process.exit(code), (error: Error) => {
    console.error(error.message)
    process.exit(2)
})
