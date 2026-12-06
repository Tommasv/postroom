import { randomUUID } from 'node:crypto'
import type { Caniemail, Support, SupportLevel } from './caniemail.js'
import { CLIENTS, type ClientProfile } from './clients.js'

export type SeznamResult = 'y' | 'a' | 'n'

export type SeznamProfile = {
    testedAt: string
    results: Record<string, SeznamResult>
}

export type SeznamTest = {
    slug: string
    title: string
    expect: string
}

type TestDefinition = SeznamTest & {
    html: string
    css?: string
}

const RED = '#d93025'
const GREEN = '#188038'
const GREEN_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQaLAAAAGEANHHnU0OAAAAAElFTkSuQmCC'
const GREEN_CID = 'green@postroom.test'
const BOX = 'width:80px;height:24px'
const GREEN_WHEN_WORKS = 'Green box'

const LEVELS: Record<SeznamResult, SupportLevel> = {
    y: 'supported',
    a: 'partial',
    n: 'unsupported',
}

const TESTS: TestDefinition[] = [
    {
        slug: 'html-style',
        title: '<style> in <head>',
        expect: GREEN_WHEN_WORKS,
        css: `.pr-style{background:${GREEN}}`,
        html: `<div class="pr-style" style="${BOX}"></div>`,
    },
    {
        slug: 'css-selector-id',
        title: 'ID selector (#id)',
        expect: GREEN_WHEN_WORKS,
        css: `#pr-id{background:${GREEN}}`,
        html: `<div id="pr-id" style="${BOX}"></div>`,
    },
    {
        slug: 'css-selector-attribute',
        title: 'Attribute selector ([attr])',
        expect: GREEN_WHEN_WORKS,
        css: `div[data-pr="attr"]{background:${GREEN}}`,
        html: `<div data-pr="attr" style="${BOX}"></div>`,
    },
    {
        slug: 'css-important',
        title: '!important in <style>',
        expect: 'Green box (the rule overrides a red inline style)',
        css: `.pr-important{background:${GREEN} !important}`,
        html: `<div class="pr-important" style="${BOX};background:${RED}"></div>`,
    },
    {
        slug: 'css-at-media',
        title: '@media queries',
        expect: GREEN_WHEN_WORKS,
        css: `@media screen{.pr-media{background:${GREEN}}}`,
        html: `<div class="pr-media" style="${BOX}"></div>`,
    },
    {
        slug: 'css-at-media-prefers-color-scheme',
        title: '@media (prefers-color-scheme)',
        expect: 'Green box in both light and dark mode',
        css: `@media (prefers-color-scheme: light), (prefers-color-scheme: dark){.pr-scheme{background:${GREEN}}}`,
        html: `<div class="pr-scheme" style="${BOX}"></div>`,
    },
    {
        slug: 'css-pseudo-class-hover',
        title: ':hover',
        expect: 'Turns green when you point at it',
        css: `.pr-hover:hover{background:${GREEN}}`,
        html: `<div class="pr-hover" style="${BOX}"></div>`,
    },
    {
        slug: 'css-pseudo-element-before',
        title: '::before',
        expect: GREEN_WHEN_WORKS,
        css: `.pr-before::before{content:"";display:block;height:24px;background:${GREEN}}`,
        html: `<div class="pr-before" style="${BOX}"></div>`,
    },
    {
        slug: 'css-variables',
        title: 'CSS variables (var())',
        expect: GREEN_WHEN_WORKS,
        html: `<div style="${BOX};--pr-green:${GREEN};background:var(--pr-green)"></div>`,
    },
    {
        slug: 'css-rgba',
        title: 'rgba() colors',
        expect: GREEN_WHEN_WORKS,
        html: `<div style="${BOX};background:rgba(24,128,56,1)"></div>`,
    },
    {
        slug: 'css-linear-gradient',
        title: 'linear-gradient()',
        expect: GREEN_WHEN_WORKS,
        html: `<div style="${BOX};background-image:linear-gradient(${GREEN},${GREEN})"></div>`,
    },
    {
        slug: 'css-background-image',
        title: 'background-image (embedded image)',
        expect: GREEN_WHEN_WORKS,
        html: `<div style="${BOX};background-image:url(cid:${GREEN_CID})"></div>`,
    },
    {
        slug: 'image-base64',
        title: 'Images in data: URLs',
        expect: GREEN_WHEN_WORKS,
        html: `<img src="data:image/png;base64,${GREEN_PNG}" width="80" height="24" alt="" style="display:block">`,
    },
    {
        slug: 'html-svg',
        title: 'Inline <svg>',
        expect: GREEN_WHEN_WORKS,
        html: `<svg width="80" height="24" style="display:block"><rect width="80" height="24" fill="${GREEN}"/></svg>`,
    },
    {
        slug: 'css-display-flex',
        title: 'display: flex',
        expect: GREEN_WHEN_WORKS,
        html: '<div style="display:flex;flex-direction:column;height:24px;overflow:hidden">'
            + `<div style="order:2;flex-shrink:0;height:24px;background:${RED}"></div>`
            + `<div style="order:1;flex-shrink:0;height:24px;background:${GREEN}"></div></div>`,
    },
    {
        slug: 'css-display-grid',
        title: 'display: grid',
        expect: GREEN_WHEN_WORKS,
        html: '<div style="display:grid;height:24px;overflow:hidden">'
            + `<div style="grid-row:2;height:24px;background:${RED}"></div>`
            + `<div style="grid-row:1;height:24px;background:${GREEN}"></div></div>`,
    },
    {
        slug: 'css-max-width',
        title: 'max-width',
        expect: 'Green fills only the left half of the red box',
        html: `<div style="height:24px;max-width:40px;background:${GREEN}"></div>`,
    },
    {
        slug: 'css-display-none',
        title: 'display: none',
        expect: 'Green box with no red stripe',
        html: `<div style="${BOX};background:${GREEN}">`
            + `<div style="display:none;height:12px;background:${RED}"></div></div>`,
    },
    {
        slug: 'css-border-radius',
        title: 'border-radius',
        expect: 'Green box with clearly rounded corners',
        html: `<div style="${BOX};background:${GREEN};border-radius:12px"></div>`,
    },
    {
        slug: 'css-box-shadow',
        title: 'box-shadow',
        expect: 'Green box with a blue outline',
        html: `<div style="${BOX};background:${GREEN};box-shadow:0 0 0 4px #1a73e8"></div>`,
    },
    {
        slug: 'css-opacity',
        title: 'opacity',
        expect: 'Pale green box (not dark green)',
        html: `<div style="${BOX};background:#ffffff">`
            + `<div style="${BOX};background:${GREEN};opacity:0.35"></div></div>`,
    },
]

export const SEZNAM_TESTS: SeznamTest[] = TESTS.map((test) => ({
    slug: test.slug,
    title: test.title,
    expect: test.expect,
}))

const escapeHtml = (value: string): string => value.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`)

export const seznamTestHtml = (): string => {
    const rows = TESTS.map((test, index) => `<tr>
<td style="padding:10px 8px;border-top:1px solid #e0e0e0;font:bold 15px Arial,sans-serif;color:#202124;\
vertical-align:top" width="28">${index + 1}</td>
<td style="padding:10px 8px;border-top:1px solid #e0e0e0;font:15px Arial,sans-serif;color:#202124;vertical-align:top">\
<strong>${escapeHtml(test.title)}</strong><br><span style="font-size:13px;color:#5f6368">Works when: \
${escapeHtml(test.expect)}</span></td>
<td style="padding:10px 8px;border-top:1px solid #e0e0e0;vertical-align:top" width="96">\
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>\
<td width="80" height="24" bgcolor="${RED}" style="background:${RED};width:80px;height:24px">${test.html}</td>\
</tr></table></td>
</tr>`).join('\n')

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Postroom: Seznam Email support test</title>
<style>
${TESTS.filter((test) => test.css !== undefined).map((test) => test.css).join('\n')}
</style>
</head>
<body style="margin:0;padding:0;background:#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px">
<tr><td colspan="3" style="padding:16px 8px;font:15px Arial,sans-serif;color:#202124">
<h1 style="margin:0 0 8px;font:bold 20px Arial,sans-serif">Seznam Email support test</h1>
Every box starts red. If the feature works, it turns green or shows what the row describes.
Write down the result of each row in Postroom (Settings, Seznam Email).
</td></tr>
${rows}
</table>
</td></tr></table>
</body>
</html>
`
}

const wrap = (value: string): string => value.replace(/.{1,76}/g, '$&\r\n')

export const seznamTestEmail = (): Buffer => {
    const boundary = `postroom-${randomUUID()}`
    const alternative = `postroom-alt-${randomUUID()}`
    const text = [
        'Seznam Email support test',
        '',
        'Open this email in the HTML view of Seznam Email and write down which boxes turn green in Postroom.',
        '',
        ...TESTS.map((test, index) => `${index + 1}. ${test.title}: ${test.expect}`),
    ].join('\r\n')
    const lines = [
        'From: Postroom <test@postroom.test>',
        'To: Seznam Email <test@postroom.test>',
        'Subject: Postroom: Seznam Email support test',
        `Date: ${new Date().toUTCString()}`,
        `Message-ID: <${randomUUID()}@postroom.test>`,
        'MIME-Version: 1.0',
        `Content-Type: multipart/related; boundary="${boundary}"`,
        '',
        `--${boundary}`,
        `Content-Type: multipart/alternative; boundary="${alternative}"`,
        '',
        `--${alternative}`,
        'Content-Type: text/plain; charset=utf-8',
        'Content-Transfer-Encoding: base64',
        '',
        wrap(Buffer.from(text).toString('base64')),
        `--${alternative}`,
        'Content-Type: text/html; charset=utf-8',
        'Content-Transfer-Encoding: base64',
        '',
        wrap(Buffer.from(seznamTestHtml()).toString('base64')),
        `--${alternative}--`,
        '',
        `--${boundary}`,
        'Content-Type: image/png; name="green.png"',
        'Content-Transfer-Encoding: base64',
        `Content-ID: <${GREEN_CID}>`,
        'Content-Disposition: inline; filename="green.png"',
        '',
        wrap(GREEN_PNG),
        `--${boundary}--`,
        '',
    ]

    return Buffer.from(lines.join('\r\n'))
}

export const parseSeznamProfile = (input: unknown): SeznamProfile => {
    if (typeof input !== 'object' || input === null) {
        throw new Error('The profile must be a JSON object')
    }

    const candidate = input as {
        testedAt?: unknown
        results?: unknown
    }
    const testedAt = typeof candidate.testedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(candidate.testedAt)
        ? candidate.testedAt
        : null

    if (testedAt === null || Number.isNaN(Date.parse(testedAt))) {
        throw new Error('testedAt must be a date (YYYY-MM-DD)')
    }

    if (typeof candidate.results !== 'object' || candidate.results === null || Array.isArray(candidate.results)) {
        throw new Error('results must be an object of feature: "y" | "a" | "n"')
    }

    const known = new Set(TESTS.map((test) => test.slug))
    const results: Record<string, SeznamResult> = {}

    for (const [slug, value] of Object.entries(candidate.results)) {
        if (! known.has(slug)) {
            throw new Error(`Unknown feature ${slug}`)
        }

        if (value !== 'y' && value !== 'a' && value !== 'n') {
            throw new Error(`The result of ${slug} must be "y", "a" or "n"`)
        }

        results[slug] = value
    }

    return {
        testedAt,
        results,
    }
}

const hasResults = (profile: SeznamProfile | null): profile is SeznamProfile => profile !== null
    && Object.keys(profile.results).length > 0

export const clientsWithProfile = (profile: SeznamProfile | null): ClientProfile[] => hasResults(profile)
    ? CLIENTS.map((client) => client.family === 'seznam'
        ? {
            ...client,
            hasData: true,
            dataNote: `Based on your own test from ${profile.testedAt} (${Object.keys(profile.results).length} `
                + 'features). Other features are checked with general rules only.',
        }
        : client)
    : CLIENTS

export const caniemailWithProfile = (caniemail: Caniemail, profile: SeznamProfile | null): Caniemail => {
    if (! hasResults(profile)) {
        return caniemail
    }

    return {
        ...caniemail,
        support: (slug, family, platform): Support | null => {
            if (family !== 'seznam') {
                return caniemail.support(slug, family, platform)
            }

            const result = profile.results[slug]

            return result === undefined
                ? null
                : {
                    level: LEVELS[result],
                    version: profile.testedAt,
                    notes: [result === 'a'
                        ? 'Partly worked in your own test in Seznam Email.'
                        : `${result === 'y' ? 'Worked' : 'Did not work'} in your own test in Seznam Email.`],
                }
        },
    }
}
