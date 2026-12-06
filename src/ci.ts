import { createHash } from 'node:crypto'
import type { Report, Severity } from './checks/report.js'

export type CheckResult = {
    file: string
    report: Report
}

export type FlatIssue = {
    key: string
    file: string
    client: string | null
    slug: string
    severity: Severity
    title: string
    fix: string | null
    lines: number[]
}

const CODE_QUALITY_SEVERITY: Record<Severity, string> = {
    error: 'major',
    warning: 'minor',
    info: 'info',
}

const escapeXml = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const escapeGithub = (value: string): string => value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')

export const flatIssues = (result: CheckResult, clients: string[] | null): FlatIssue[] => [
    ...result.report.clients
        .filter((client) => clients === null || clients.includes(client.id))
        .flatMap((client) => client.issues.map((issue) => ({
            key: `${client.id}:${issue.slug}`,
            file: result.file,
            client: client.name,
            slug: issue.slug,
            severity: issue.severity,
            title: issue.title,
            fix: issue.fix,
            lines: issue.locations.map((location) => location.line),
        }))),
    ...result.report.general.map((issue) => ({
        key: `general:${issue.id}`,
        file: result.file,
        client: null,
        slug: issue.id,
        severity: issue.severity,
        title: issue.title,
        fix: issue.fix,
        lines: issue.locations.map((location) => location.line),
    })),
]

export const parseBaseline = (json: unknown): Map<string, Set<string>> => {
    if (! Array.isArray(json)) {
        throw new Error('The baseline must be the output of postroom check --format json')
    }

    const known = new Map<string, Set<string>>()

    for (const entry of json as CheckResult[]) {
        if (typeof entry?.file !== 'string' || ! Array.isArray(entry.report?.clients)
            || ! Array.isArray(entry.report.general)) {
            throw new Error('The baseline must be the output of postroom check --format json')
        }

        known.set(entry.file, new Set(flatIssues(entry, null).map((issue) => issue.key)))
    }

    return known
}

const label = (issue: FlatIssue): string => issue.client === null ? issue.title : `${issue.client}: ${issue.title}`

export const toJunit = (results: CheckResult[], issues: FlatIssue[], failLevels: Severity[],
    clients: string[] | null): string => {
    const suites = results.map((result) => {
        const own = issues.filter((issue) => issue.file === result.file && failLevels.includes(issue.severity))
        const groups = [
            ...result.report.clients.filter((client) => clients === null || clients.includes(client.id))
                .map((client) => client.name),
            'Content checks',
        ]
        const cases = groups.map((group) => {
            const failures = own.filter((issue) => (issue.client ?? 'Content checks') === group)
            const name = `<testcase classname="${escapeXml(result.file)}" name="${escapeXml(group)}"`

            if (failures.length === 0) {
                return `    ${name}/>`
            }

            const body = failures.map((issue) => `${issue.severity}: ${issue.title}`
                + `${issue.lines.length === 0 ? '' : ` (line ${issue.lines.slice(0, 8).join(', ')})`}`
                + `${issue.fix === null ? '' : `\n  Fix: ${issue.fix}`}`).join('\n')

            return `    ${name}>\n      <failure message="${failures.length} `
                + `${failures.length === 1 ? 'issue' : 'issues'}">${escapeXml(body)}</failure>\n    </testcase>`
        })
        const failed = cases.filter((testCase) => testCase.includes('<failure')).length

        return `  <testsuite name="${escapeXml(result.file)}" tests="${cases.length}" failures="${failed}">\n`
            + `${cases.join('\n')}\n  </testsuite>`
    })

    return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="postroom">\n${suites.join('\n')}\n</testsuites>\n`
}

export const toCodeQuality = (issues: FlatIssue[]): string => JSON.stringify(issues
    .filter((issue) => issue.severity !== 'info')
    .map((issue) => ({
        type: 'issue',
        check_name: `postroom/${issue.slug}`,
        description: label(issue),
        categories: ['Compatibility'],
        severity: CODE_QUALITY_SEVERITY[issue.severity],
        fingerprint: createHash('md5').update(`${issue.file}\n${issue.key}`).digest('hex'),
        location: {
            path: issue.file,
            lines: {
                begin: issue.lines[0] ?? 1,
            },
        },
    })), null, 2)

export const toGithub = (issues: FlatIssue[]): string => issues
    .filter((issue) => issue.severity !== 'info')
    .map((issue) => `::${issue.severity} file=${issue.file},line=${issue.lines[0] ?? 1},title=`
        + `${escapeGithub(`Postroom: ${issue.title}`).replace(/[,:]/g, ' ')}::${escapeGithub(label(issue)
            + (issue.fix === null ? '' : `\nFix: ${issue.fix}`))}`)
    .join('\n')
