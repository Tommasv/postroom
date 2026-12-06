import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadCaniemail } from '../../src/checks/caniemail.js'
import { buildReport } from '../../src/checks/report.js'
import { flatIssues, parseBaseline, toCodeQuality, toGithub, toJunit, type CheckResult } from '../../src/ci.js'
import { htmlToMessage } from '../../src/mail/import.js'
import { parseMessage } from '../../src/mail/parse.js'

const caniemail = loadCaniemail(join(process.cwd(), 'resources', 'caniemail.json'))

const check = async (file: string, body: string): Promise<CheckResult> => {
    const raw = htmlToMessage(`<!DOCTYPE html><html lang="en"><head><title>A</title></head><body>${body}</body></html>`)

    return {
        file,
        report: buildReport(await parseMessage(raw), raw.length, {
            caniemail,
            localHosts: [],
        }),
    }
}

describe('CI output', () => {
    it('keeps only findings that are not in the baseline', async () => {
        const before = await check('mail/a.html', '<div style="padding:10px">A</div>')
        const after = await check('mail/a.html', '<div style="padding:10px;max-width:600px">A</div>')
        const baseline = parseBaseline(JSON.parse(JSON.stringify([before])))
        const fresh = flatIssues(after, ['outlook-windows'])
            .filter((issue) => ! baseline.get(issue.file)?.has(issue.key))

        expect(fresh.map((issue) => issue.key)).toEqual(['outlook-windows:outlook-max-width'])
        expect(() => parseBaseline({
            file: 'a',
        })).toThrow('--format json')
    })

    it('writes GitLab Code Quality, JUnit and GitHub annotations', async () => {
        const result = await check('mail/a & b.html', '<div style="padding:10px">A</div>')
        const issues = flatIssues(result, ['outlook-windows'])
        const quality = JSON.parse(toCodeQuality(issues)) as Array<{
            check_name: string
            severity: string
            fingerprint: string
            location: {
                path: string
                lines: {
                    begin: number
                }
            }
        }>
        const padding = quality.find((entry) => entry.check_name === 'postroom/outlook-padding')
        const junit = toJunit([result], issues, ['error'], ['outlook-windows'])

        expect(padding).toMatchObject({
            severity: 'major',
            location: {
                path: 'mail/a & b.html',
                lines: {
                    begin: 1,
                },
            },
        })
        expect(padding?.fingerprint).toMatch(/^[0-9a-f]{32}$/)
        expect(quality.some((entry) => entry.check_name === 'postroom/outlook-dpi')).toBe(false)
        expect(junit).toContain('<testsuite name="mail/a &amp; b.html" tests="2" failures="1">')
        expect(junit).toContain('<testcase classname="mail/a &amp; b.html" name="Outlook for Windows (classic)">')
        expect(junit).toContain('error: Padding outside a table cell (line 1)')
        expect(junit).toContain('<testcase classname="mail/a &amp; b.html" name="Content checks"/>')
        expect(toGithub(issues)).toContain('::error file=mail/a & b.html,line=1,title=Postroom  Padding outside a '
            + 'table cell::Outlook for Windows (classic): Padding outside a table cell%0AFix: ')
    })
})
