import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPostroom } from '../../src/app.js'
import { parseCredentials } from '../../src/config.js'
import { parseProviderKeys } from '../../src/providers/index.js'
import { verifySigV4 } from '../../src/providers/sigv4.js'
import { fillTemplate, parseAddressList } from '../../src/providers/types.js'

const create = (auth: string | undefined, keys: string) => createPostroom({
    hostname: '127.0.0.1',
    smtpPort: 0,
    publishedSmtpPort: 1025,
    httpPort: 0,
    databasePath: ':memory:',
    caniemailPath: join(process.cwd(), 'resources', 'caniemail.json'),
    uiDir: null,
    maxMessages: 100,
    maxAgeMs: 60_000,
    maxMessageSize: 256 * 1024,
    localHosts: ['localhost'],
    templateFolders: [],
    editorUrl: 'phpstorm://open?file={file}&line={line}',
    auth: parseCredentials(auth),
    apiKeys: parseProviderKeys(keys),
    tlsPort: null,
    tlsHosts: [],
    smtpStarttls: false,
    smtpsPort: null,
    allowedHosts: [],
})

const postroom = create('team:s3cret', 'postmark=pm-token,mailgun=key-1,mailgun=key-2')
const team = `Basic ${Buffer.from('team:s3cret').toString('base64')}`

type Detail = {
    channel: string
    subject: string
    html: string | null
    envelopeTo: string[]
    api: {
        provider: string
        operation: string
        messageId: string
        tags: string[]
        metadata: Record<string, string>
        batch: {
            index: number
            size: number
        } | null
    }
}

const detailFor = async (recipient: string): Promise<Detail> => {
    const list = await postroom.http.inject({
        url: `/api/messages?to=${encodeURIComponent(recipient)}`,
        headers: {
            authorization: team,
        },
    })
    const id = (list.json() as {
        messages: Array<{
            id: string
        }>
    }).messages[0].id

    return (await postroom.http.inject({
        url: `/api/messages/${id}`,
        headers: {
            authorization: team,
        },
    })).json() as Detail
}

const setFaults = async (mode: string) => postroom.http.inject({
    method: 'PUT',
    url: '/api/faults',
    headers: {
        authorization: team,
    },
    payload: {
        mode,
        probability: 1,
        recipient: '',
    },
})

beforeAll(async () => {
    await postroom.http.ready()
})

afterAll(async () => {
    await postroom.http.close()
})

describe('SigV4', () => {
    const request = {
        method: 'GET',
        url: '/',
        headers: {
            host: 'example.amazonaws.com',
            'x-amz-date': '20150830T123600Z',
            authorization: 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, '
                + 'SignedHeaders=host;x-amz-date, '
                + 'Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31',
        },
        body: Buffer.alloc(0),
    }

    it('accepts the AWS get-vanilla test vector', () => {
        expect(verifySigV4(request, (id) => id === 'AKIDEXAMPLE'
            ? 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY'
            : null)).toEqual({
            ok: true,
            accessKeyId: 'AKIDEXAMPLE',
            region: 'us-east-1',
            service: 'service',
        })
    })

    it('rejects a wrong secret, an unknown key, a changed body and a missing header', () => {
        expect(verifySigV4(request, () => 'wrong')).toMatchObject({
            code: 'SignatureDoesNotMatch',
        })
        expect(verifySigV4(request, () => null)).toMatchObject({
            code: 'InvalidClientTokenId',
        })
        expect(verifySigV4({
            ...request,
            body: Buffer.from('changed'),
        }, () => 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY')).toMatchObject({
            code: 'SignatureDoesNotMatch',
        })
        expect(verifySigV4({
            ...request,
            headers: {},
        }, null)).toMatchObject({
            code: 'MissingAuthenticationToken',
        })
    })

    it('accepts any well-formed signature when no keys are configured', () => {
        expect(verifySigV4(request, null)).toMatchObject({
            ok: true,
        })
    })
})

describe('helpers', () => {
    it('parses address lists with names, quotes and separators', () => {
        expect(parseAddressList('"Novák, Jan" <jan@example.test>, eva@example.test; Petr <petr@example.test>'))
            .toEqual([{
                address: 'jan@example.test',
                name: 'Novák, Jan',
            }, {
                address: 'eva@example.test',
            }, {
                address: 'petr@example.test',
                name: 'Petr',
            }])
    })

    it('fills handlebars style variables and leaves unknown ones', () => {
        expect(fillTemplate('Hi {{name}}, {{ plan.name }} {{missing}}', {
            name: 'Jana',
            plan: {
                name: 'Pro',
            },
        })).toBe('Hi Jana, Pro {{missing}}')
    })

    it('validates POSTROOM_API_KEYS', () => {
        expect(parseProviderKeys('ses=AKID:secret, sendgrid=SG.x')).toEqual({
            ses: ['AKID:secret'],
            sendgrid: ['SG.x'],
        })
        expect(() => parseProviderKeys('ses=AKID')).toThrow(/ses=ACCESS_KEY_ID:SECRET/)
        expect(() => parseProviderKeys('resend=x')).toThrow(/provider one of/)
    })
})

describe('provider endpoints', () => {
    it('skip the web UI password but check the provider key', async () => {
        const denied = await postroom.http.inject({
            method: 'POST',
            url: '/email',
            headers: {
                'x-postmark-server-token': 'wrong',
            },
            payload: {
                From: 'app@example.test',
                To: 'unit-denied@example.test',
                Subject: 'x',
            },
        })
        const ui = await postroom.http.inject({
            url: '/api/messages',
        })

        expect(denied.statusCode).toBe(401)
        expect(denied.json()).toMatchObject({
            ErrorCode: 10,
        })
        expect(ui.statusCode).toBe(401)
    })

    it('store a Postmark message with tags and metadata', async () => {
        const response = await postroom.http.inject({
            method: 'POST',
            url: '/email',
            headers: {
                'x-postmark-server-token': 'pm-token',
            },
            payload: {
                From: 'App <app@example.test>',
                To: 'unit-postmark@example.test',
                Subject: 'Hello',
                HtmlBody: '<p>Hello</p>',
                Tag: 'welcome',
                Metadata: {
                    userId: 42,
                },
            },
        })
        const message = await detailFor('unit-postmark@example.test')

        expect(response.statusCode).toBe(200)
        expect(message.channel).toBe('postmark')
        expect(message.api).toMatchObject({
            messageId: response.json<{
                MessageID: string
            }>().MessageID,
            tags: ['welcome'],
            metadata: {
                userId: '42',
            },
        })
    })

    it('accept any of several configured keys', async () => {
        for (const key of ['key-1', 'key-2']) {
            const response = await postroom.http.inject({
                method: 'POST',
                url: '/v3/mg.example.test/messages',
                headers: {
                    authorization: `Basic ${Buffer.from(`api:${key}`).toString('base64')}`,
                    'content-type': 'application/x-www-form-urlencoded',
                },
                payload: new URLSearchParams({
                    from: 'app@mg.example.test',
                    to: `unit-${key}@example.test`,
                    subject: 'x',
                    text: 'x',
                }).toString(),
            })

            expect(response.statusCode).toBe(200)
        }
    })

    it('split SendGrid personalizations into a batch and keep Bcc in the envelope', async () => {
        const response = await postroom.http.inject({
            method: 'POST',
            url: '/v3/mail/send',
            headers: {
                authorization: 'Bearer anything',
            },
            payload: {
                from: {
                    email: 'app@example.test',
                },
                subject: 'Hi -name-',
                content: [{
                    type: 'text/html',
                    value: '<p>Hi -name-</p>',
                }],
                personalizations: ['a', 'b'].map((name) => ({
                    to: [{
                        email: `unit-sg-${name}@example.test`,
                    }],
                    bcc: [{
                        email: `unit-sg-bcc-${name}@example.test`,
                    }],
                    substitutions: {
                        '-name-': name.toUpperCase(),
                    },
                })),
            },
        })
        const message = await detailFor('unit-sg-b@example.test')

        expect(response.statusCode).toBe(202)
        expect(response.headers['x-message-id']).toMatch(/^[\w-]{22}$/)
        expect(message.subject).toBe('Hi B')
        expect(message.envelopeTo).toEqual(['unit-sg-b@example.test', 'unit-sg-bcc-b@example.test'])
        expect(message.api.batch).toMatchObject({
            index: 2,
            size: 2,
        })
    })

    it('fill Ecomail merge tags', async () => {
        await postroom.http.inject({
            method: 'POST',
            url: '/transactional/send-message?',
            headers: {
                key: 'anything',
            },
            payload: {
                message: {
                    subject: 'Order *|order|*',
                    from_email: 'app@example.test',
                    html: '<p>{*|order|*}</p>',
                    to: [{
                        email: 'unit-ecomail@example.test',
                    }],
                    global_merge_vars: [{
                        name: 'order',
                        content: '1001',
                    }],
                },
            },
        })

        const message = await detailFor('unit-ecomail@example.test')

        expect(message.subject).toBe('Order 1001')
        expect(message.html).toContain('<p>1001</p>')
    })

    it('answer unknown AWS actions with an AWS error', async () => {
        const response = await postroom.http.inject({
            method: 'POST',
            url: '/',
            headers: {
                'content-type': 'application/x-www-form-urlencoded',
            },
            payload: 'Action=GetSendQuota',
        })

        expect(response.statusCode).toBe(400)
        expect(response.body).toContain('<Code>InvalidAction</Code>')
    })

    it('simulate provider failures and accept again when faults are off', async () => {
        const send = () => postroom.http.inject({
            method: 'POST',
            url: '/v3/smtp/email',
            headers: {
                'api-key': 'anything',
            },
            payload: {
                sender: {
                    email: 'app@example.test',
                },
                to: [{
                    email: 'unit-brevo@example.test',
                }],
                subject: 'x',
                textContent: 'x',
            },
        })
        const statuses: number[] = []

        for (const mode of ['auth', 'tempfail', 'reject', 'off']) {
            await setFaults(mode)
            statuses.push((await send()).statusCode)
        }

        expect(statuses).toEqual([401, 429, 400, 201])
    })

    it('filter the inbox by channel and batch', async () => {
        const list = async (query: string) => (await postroom.http.inject({
            url: `/api/messages?query=${encodeURIComponent(query)}`,
            headers: {
                authorization: team,
            },
        })).json<{
            total: number
        }>().total

        const batchId = (await postroom.http.inject({
            url: '/api/messages?query=via:sendgrid',
            headers: {
                authorization: team,
            },
        })).json<{
            messages: Array<{
                id: string
            }>
        }>().messages[0].id
        const detail = (await postroom.http.inject({
            url: `/api/messages/${batchId}`,
            headers: {
                authorization: team,
            },
        })).json<{
            api: {
                batch: {
                    id: string
                }
            }
        }>()

        expect(await list('via:sendgrid')).toBe(2)
        expect(await list('via:smtp')).toBe(0)
        expect(await list('via:api')).toBeGreaterThan(4)
        expect(await list(`batch:${detail.api.batch.id}`)).toBe(2)
    })
})
