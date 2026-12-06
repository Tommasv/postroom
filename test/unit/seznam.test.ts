import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadCaniemail } from '../../src/checks/caniemail.js'
import { buildReport } from '../../src/checks/report.js'
import { parseSeznamProfile, SEZNAM_TESTS, seznamTestEmail } from '../../src/checks/seznam.js'
import { htmlToMessage } from '../../src/mail/import.js'
import { parseMessage } from '../../src/mail/parse.js'

const caniemail = loadCaniemail(join(process.cwd(), 'resources', 'caniemail.json'))

describe('Seznam Email profile', () => {
    it('builds a test email with every test, the embedded image and a text part', async () => {
        const message = await parseMessage(seznamTestEmail())

        expect(SEZNAM_TESTS.length).toBeGreaterThan(15)
        expect(SEZNAM_TESTS.every((test) => caniemail.feature(test.slug) !== null)).toBe(true)
        expect(message.subject).toBe('Postroom: Seznam Email support test')
        expect(message.attachments.map((attachment) => attachment.cid)).toContain('green@postroom.test')
        expect(message.text).toContain(`${SEZNAM_TESTS.length}. `)

        for (const test of SEZNAM_TESTS) {
            expect(message.html).toContain(test.title.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`))
        }
    })

    it('validates profiles', () => {
        expect(parseSeznamProfile({
            testedAt: '2026-12-06',
            results: {
                'html-style': 'y',
                'css-at-media': 'a',
            },
        })).toEqual({
            testedAt: '2026-12-06',
            results: {
                'html-style': 'y',
                'css-at-media': 'a',
            },
        })
        expect(() => parseSeznamProfile(null)).toThrow('JSON object')
        expect(() => parseSeznamProfile({
            testedAt: '6. 12. 2026',
            results: {},
        })).toThrow('testedAt')
        expect(() => parseSeznamProfile({
            testedAt: '2026-12-06',
            results: [],
        })).toThrow('results')
        expect(() => parseSeznamProfile({
            testedAt: '2026-12-06',
            results: {
                'css-unknown': 'y',
            },
        })).toThrow('Unknown feature')
        expect(() => parseSeznamProfile({
            testedAt: '2026-12-06',
            results: {
                'html-style': 'yes',
            },
        })).toThrow('"y", "a" or "n"')
    })

    it('checks Seznam against the profile and falls back to general rules for untested features', async () => {
        const html = '<html><head><style>@font-face { font-family: B; src: url(https://example.test/b.woff2) }'
            + '@media screen { .x { color: red } }</style></head><body><div style="max-width:600px;'
            + 'border-radius:4px">A</div></body></html>'
        const raw = htmlToMessage(html)
        const parsed = await parseMessage(raw)
        const seznamOf = (profile: Parameters<typeof parseSeznamProfile>[0] | null) => buildReport(parsed,
            raw.length, {
                caniemail,
                localHosts: [],
                seznamProfile: profile === null ? null : parseSeznamProfile(profile),
            }).clients.find((client) => client.id === 'seznam')
        const without = seznamOf(null)
        const tested = seznamOf({
            testedAt: '2026-12-06',
            results: {
                'html-style': 'y',
                'css-at-media': 'y',
                'css-max-width': 'n',
                'css-border-radius': 'a',
            },
        })
        const issue = (slug: string) => tested?.issues.find((candidate) => candidate.slug === slug)

        expect(without?.hasData).toBe(false)
        expect(without?.score).toBeNull()
        expect(tested?.hasData).toBe(true)
        expect(tested?.dataNote).toContain('2026-12-06')
        expect(issue('css-max-width')?.severity).toBe('error')
        expect(issue('css-max-width')?.testedVersion).toBe('2026-12-06')
        expect(issue('css-border-radius')?.severity).toBe('warning')
        expect(issue('css-at-media')).toBeUndefined()
        expect(issue('css-at-font-face')?.support).toBe('unknown')
        expect(tested?.score).toBe(Math.round((1 + 1 + 0 + 0.5) / 4 * 100))
    })
})
