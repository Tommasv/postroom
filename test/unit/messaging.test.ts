import { createCipheriv, createECDH, createSign, generateKeyPairSync, hkdfSync, randomBytes } from 'node:crypto'
import { connect } from 'node:http2'
import { request } from 'node:https'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPostroom } from '../../src/app.js'
import { parseCredentials } from '../../src/config.js'

const postroom = createPostroom({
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
    auth: parseCredentials('team:s3cret'),
    apiKeys: {},
    tlsPort: 0,
    tlsHosts: ['relay.example.test'],
    smtpStarttls: false,
    smtpsPort: null,
    allowedHosts: [],
})
const team = {
    authorization: `Basic ${Buffer.from('team:s3cret').toString('base64')}`,
}
const twilioAuth = `Basic ${Buffer.from('AC123:token').toString('base64')}`

type Detail = {
    kind: string
    channel: string
    subject: string
    envelopeFrom: string
    envelopeTo: string[]
    source: string
    api: {
        provider: string
        operation: string
        messageId: string
        template: {
            id: string
            variables: unknown
        } | null
        metadata: Record<string, string>
        options: Record<string, unknown>
    }
    sms: {
        encoding: string
        parts: number
        text: string
    } | null
    push: {
        views: Record<string, {
            title: string
            body: string
            silent: boolean
        }>
        checks: Array<{
            id: string
        }>
    } | null
}

const inject = postroom.http.inject.bind(postroom.http)

const detailFor = async (recipient: string): Promise<Detail> => {
    const list = await inject({
        url: `/api/messages?to=${encodeURIComponent(recipient)}`,
        headers: team,
    })
    const id = (list.json() as {
        messages: Array<{
            id: string
        }>
    }).messages[0].id

    return (await inject({
        url: `/api/messages/${id}`,
        headers: team,
    })).json() as Detail
}

const setFaults = async (mode: string) => {
    await inject({
        method: 'PUT',
        url: '/api/faults',
        headers: team,
        payload: {
            mode,
            probability: 1,
            recipient: '',
        },
    })
}

const form = (values: Record<string, string>) => new URLSearchParams(values).toString()

const b64url = (value: Buffer) => value.toString('base64url')

const vapidHeader = (audience: string, privateKey = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
}).privateKey) => {
    const jwk = privateKey.export({
        format: 'jwk',
    })
    const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x ?? '', 'base64url'),
        Buffer.from(jwk.y ?? '', 'base64url')])
    const header = b64url(Buffer.from(JSON.stringify({
        typ: 'JWT',
        alg: 'ES256',
    })))
    const claims = b64url(Buffer.from(JSON.stringify({
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 3600,
        sub: 'mailto:dev@example.test',
    })))
    const signer = createSign('sha256')

    signer.update(`${header}.${claims}`)

    const signature = signer.sign({
        key: privateKey,
        dsaEncoding: 'ieee-p1363',
    })

    return {
        authorization: `vapid t=${header}.${claims}.${b64url(signature)}, k=${b64url(publicKey)}`,
        publicKey: b64url(publicKey),
    }
}

const encryptAes128gcm = (receiverKey: string, authSecret: string, payload: string): Buffer => {
    const sender = createECDH('prime256v1')

    sender.generateKeys()

    const receiver = Buffer.from(receiverKey, 'base64url')
    const salt = randomBytes(16)
    const ikm = Buffer.from(hkdfSync('sha256', sender.computeSecret(receiver), Buffer.from(authSecret, 'base64url'),
        Buffer.concat([Buffer.from('WebPush: info\0'), receiver, sender.getPublicKey()]), 32))
    const key = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16))
    const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12))
    const cipher = createCipheriv('aes-128-gcm', key, nonce)
    const encrypted = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])),
        cipher.final(), cipher.getAuthTag()])
    const header = Buffer.alloc(21)

    salt.copy(header)
    header.writeUInt32BE(4096, 16)
    header[20] = 65

    return Buffer.concat([header, sender.getPublicKey(), encrypted])
}

let tlsPort = 0

beforeAll(async () => {
    await postroom.start()
    tlsPort = (postroom.tls?.server.address() as {
        port: number
    }).port
})

afterAll(async () => {
    await postroom.stop()
})

describe('SMS providers', () => {
    it('captures Twilio messages without Postroom auth and answers like Twilio', async () => {
        const response = await inject({
            method: 'POST',
            url: '/2010-04-01/Accounts/AC123/Messages.json',
            headers: {
                authorization: twilioAuth,
                'content-type': 'application/x-www-form-urlencoded',
                'x-postroom-project': 'shop',
            },
            payload: form({
                To: '+420777000001',
                From: '+15005550006',
                Body: 'Vaše objednávka je připravená.',
                StatusCallback: 'https://example.test/status',
            }),
        })
        const body = response.json() as Record<string, string>

        expect(response.statusCode).toBe(201)
        expect(body.sid).toMatch(/^SM[0-9a-f]{32}$/)
        expect(body).toMatchObject({
            status: 'queued',
            num_segments: '1',
            to: '+420777000001',
        })

        const detail = await detailFor('+420777000001')

        expect(detail).toMatchObject({
            kind: 'sms',
            channel: 'twilio',
            source: 'shop',
            envelopeFrom: '+15005550006',
            sms: {
                encoding: 'UCS-2',
                parts: 1,
            },
            api: {
                provider: 'twilio',
                messageId: body.sid,
                options: {
                    StatusCallback: 'https://example.test/status',
                },
            },
        })
    })

    it('returns Twilio errors for missing parameters, auth and simulated faults', async () => {
        const send = (values: Record<string, string>, authorization = twilioAuth) => inject({
            method: 'POST',
            url: '/2010-04-01/Accounts/AC123/Messages.json',
            headers: {
                authorization,
                'content-type': 'application/x-www-form-urlencoded',
            },
            payload: form(values),
        })
        const missing = await send({
            From: '+15005550006',
            Body: 'x',
        })
        const wrongAccount = await send({
            To: '+420777000002',
            From: '+1',
            Body: 'x',
        }, `Basic ${Buffer.from('AC999:token').toString('base64')}`)

        expect([missing.statusCode, (missing.json() as {
            code: number
        }).code]).toEqual([400, 21604])
        expect(wrongAccount.statusCode).toBe(401)

        await setFaults('tempfail')

        const limited = await send({
            To: '+420777000003',
            From: '+15005550006',
            Body: 'x',
        })

        await setFaults('off')
        expect([limited.statusCode, (limited.json() as {
            code: number
        }).code]).toEqual([429, 20429])
    })

    it('answers the Vonage SMS API per part and reports failures in the body', async () => {
        const response = await inject({
            method: 'POST',
            url: '/sms/json',
            headers: {
                'content-type': 'application/json',
            },
            payload: {
                api_key: 'key',
                api_secret: 'secret',
                from: 'Postroom',
                to: '420777000004',
                text: 'a'.repeat(200),
            },
        })

        expect(response.json()).toMatchObject({
            'message-count': '2',
            messages: [{
                status: '0',
            }, {
                status: '0',
            }],
        })

        await setFaults('auth')

        const denied = await inject({
            method: 'POST',
            url: '/sms/json',
            headers: {
                'content-type': 'application/x-www-form-urlencoded',
            },
            payload: form({
                api_key: 'key',
                api_secret: 'secret',
                from: 'Postroom',
                to: '420777000005',
                text: 'x',
            }),
        })

        await setFaults('off')
        expect(denied.statusCode).toBe(200)
        expect(denied.json()).toMatchObject({
            messages: [{
                status: '4',
                'error-text': 'Bad Credentials',
            }],
        })
    })

    it('captures SNS Publish through the shared AWS query route', async () => {
        const response = await inject({
            method: 'POST',
            url: '/',
            headers: {
                'content-type': 'application/x-www-form-urlencoded',
                authorization: 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261208/eu-central-1/sns/aws4_request, '
                    + 'SignedHeaders=host;x-amz-date, Signature=abc',
                'x-amz-date': '20261208T120000Z',
            },
            payload: form({
                Action: 'Publish',
                Version: '2010-03-31',
                PhoneNumber: '+420777000006',
                Message: 'Code 1234',
                'MessageAttributes.entry.1.Name': 'AWS.SNS.SMS.SenderID',
                'MessageAttributes.entry.1.Value.DataType': 'String',
                'MessageAttributes.entry.1.Value.StringValue': 'Shop',
            }),
        })

        expect(response.statusCode).toBe(200)
        expect(response.body).toMatch(/<PublishResponse[^>]*><PublishResult><MessageId>[0-9a-f-]{36}<\/MessageId>/)
        expect(await detailFor('+420777000006')).toMatchObject({
            channel: 'sns',
            envelopeFrom: 'Shop',
            api: {
                metadata: {
                    'AWS.SNS.SMS.SenderID': 'Shop',
                },
            },
        })
    })

    it('handles the GoSMS token, send and test endpoints', async () => {
        const token = await inject({
            method: 'GET',
            url: '/oauth/v2/token?client_id=a&client_secret=b&grant_type=client_credentials',
        })
        const accessToken = (token.json() as {
            access_token: string
        }).access_token
        const sent = await inject({
            method: 'POST',
            url: '/api/v1/messages',
            headers: {
                authorization: `Bearer ${accessToken}`,
                'content-type': 'application/json',
            },
            payload: {
                message: 'Zásilka je na cestě',
                recipients: ['+420777000007', 'nonsense'],
                channel: 5,
            },
        })
        const anonymous = await inject({
            method: 'POST',
            url: '/api/v1/messages',
            headers: {
                'content-type': 'application/json',
            },
            payload: {},
        })

        expect(sent.statusCode).toBe(201)
        expect(sent.json()).toMatchObject({
            recipients: {
                invalid: ['nonsense'],
            },
            link: expect.stringMatching(/^api\/v1\/messages\/\d+$/) as string,
        })
        expect(anonymous.statusCode).toBe(401)
        expect((await detailFor('+420777000007')).channel).toBe('gosms')
    })

    it('keeps SMS and push out of the MailHog API and filters by kind', async () => {
        const mailhog = (await inject({
            url: '/api/v2/messages',
            headers: team,
        })).json() as {
            total: number
        }
        const sms = (await inject({
            url: '/api/messages?kind=sms',
            headers: team,
        })).json() as {
            messages: Array<{
                kind: string
            }>
        }
        const searched = (await inject({
            url: '/api/messages?query=is:sms',
            headers: team,
        })).json() as {
            total: number
        }

        expect(mailhog.total).toBe(0)
        expect(sms.messages.length).toBeGreaterThan(0)
        expect(sms.messages.every((message) => message.kind === 'sms')).toBe(true)
        expect(searched.total).toBe(sms.messages.length)
    })
})

describe('push providers', () => {
    it('issues Google tokens and captures FCM messages', async () => {
        const token = await inject({
            method: 'POST',
            url: '/token',
            headers: {
                'content-type': 'application/x-www-form-urlencoded',
            },
            payload: form({
                grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                assertion: 'a.b.c',
            }),
        })
        const accessToken = (token.json() as {
            access_token: string
        }).access_token
        const send = (message: unknown) => inject({
            method: 'POST',
            url: '/v1/projects/demo/messages:send',
            headers: {
                authorization: `Bearer ${accessToken}`,
                'content-type': 'application/json',
            },
            payload: {
                message,
            },
        })
        const sent = await send({
            token: 'device-fcm-1',
            notification: {
                title: 'Hello',
                body: 'World',
            },
        })
        const invalid = await send({
            token: 'device-fcm-2',
            data: {
                count: 1,
            },
        })

        expect(sent.json()).toMatchObject({
            name: expect.stringMatching(/^projects\/demo\/messages\//) as string,
        })
        expect(invalid.statusCode).toBe(400)
        expect(await detailFor('device-fcm-1')).toMatchObject({
            kind: 'push',
            channel: 'fcm',
            subject: 'Hello',
            push: {
                views: {
                    ios: {
                        title: 'Hello',
                    },
                    android: {
                        body: 'World',
                    },
                },
            },
        })

        await setFaults('reject')

        const gone = await send({
            token: 'device-fcm-3',
            notification: {
                title: 'x',
            },
        })

        await setFaults('off')
        expect(gone.statusCode).toBe(404)
        expect(gone.json()).toMatchObject({
            error: {
                details: [{
                    errorCode: 'UNREGISTERED',
                }],
            },
        })
    })

    it('serves the extra POSTROOM_TLS_HOSTS names to clients that send no server name', async () => {
        const ca = (await inject({
            url: '/api/ca.pem',
            headers: team,
        })).body
        const get = (host: string) => new Promise<string>((resolve) => {
            request({
                host,
                port: tlsPort,
                path: '/',
                ca,
                servername: '',
                lookup: (_hostname, _options, callback) => callback(null, [{
                    address: '127.0.0.1',
                    family: 4,
                }]),
            }, (response) => {
                response.resume()
                resolve(String(response.statusCode))
            }).on('error', (error: NodeJS.ErrnoException) => resolve(error.code ?? error.message)).end()
        })

        expect(await get('relay.example.test')).toMatch(/^\d{3}$/)
        expect(await get('postroom')).toMatch(/^\d{3}$/)
        expect(await get('other.example.test')).toBe('ERR_TLS_CERT_ALTNAME_INVALID')
    })

    it('accepts APNs over HTTP/2 without a content type on the HTTPS port with the local CA', async () => {
        const ca = (await inject({
            url: '/api/ca.pem',
            headers: team,
        })).body
        const token = 'ab'.repeat(32)
        const session = connect(`https://api.sandbox.push.apple.com:${tlsPort}`, {
            ca,
            lookup: (_hostname, _options, callback) => callback(null, [{
                address: '127.0.0.1',
                family: 4,
            }]),
        })
        const post = (path: string, body: string) => new Promise<{
            status: number
            id: string
            body: string
        }>((resolve, reject) => {
            const stream = session.request({
                ':method': 'POST',
                ':path': path,
                authorization: 'bearer eyJ.a.b',
                'apns-topic': 'com.example.app',
                'apns-push-type': 'alert',
            })
            const chunks: Buffer[] = []
            let status = 0
            let id = ''

            stream.on('response', (headers) => {
                status = Number(headers[':status'])
                id = String(headers['apns-id'] ?? '')
            })
            stream.on('data', (chunk: Buffer) => chunks.push(chunk))
            stream.on('end', () => resolve({
                status,
                id,
                body: Buffer.concat(chunks).toString(),
            }))
            stream.on('error', reject)
            stream.end(body)
        })

        try {
            const sent = await post(`/3/device/${token}`, JSON.stringify({
                aps: {
                    alert: {
                        title: 'Hi',
                        body: 'From APNs',
                    },
                },
            }))
            const bad = await post('/3/device/xyz', '{"aps":{"alert":"x"}}')

            expect(sent.status).toBe(200)
            expect(sent.id).toMatch(/^[0-9a-f-]{36}$/)
            expect(JSON.parse(bad.body)).toEqual({
                reason: 'BadDeviceToken',
            })
        } finally {
            session.close()
        }

        expect(await detailFor(token)).toMatchObject({
            channel: 'apns',
            envelopeFrom: 'com.example.app',
            push: {
                views: {
                    ios: {
                        body: 'From APNs',
                    },
                },
            },
        })
    })

    it('rejects APNs over HTTP/1.1', async () => {
        const response = await inject({
            method: 'POST',
            url: `/3/device/${'cd'.repeat(32)}`,
            headers: {
                authorization: 'bearer x',
                'apns-topic': 'com.example.app',
                'content-type': 'application/json',
            },
            payload: '{"aps":{"alert":"x"}}',
        })

        expect(response.statusCode).toBe(400)
    })

    it('decrypts Web Push messages for its own subscriptions and checks VAPID', async () => {
        const keys = generateKeyPairSync('ec', {
            namedCurve: 'prime256v1',
        }).privateKey
        const created = (await inject({
            method: 'POST',
            url: '/api/webpush/subscriptions',
            headers: {
                ...team,
                host: 'postroom:8025',
            },
            payload: {
                label: 'Chrome on laptop',
                applicationServerKey: vapidHeader('x', keys).publicKey,
                base: 'http://postroom:8025',
            },
        })).json() as {
            id: string
            subscription: {
                endpoint: string
                keys: {
                    p256dh: string
                    auth: string
                }
            }
        }

        expect(created.subscription.endpoint).toBe(`http://postroom:8025/push/${created.id}`)

        const push = (authorization: string, body: Buffer) => inject({
            method: 'POST',
            url: `/push/${created.id}`,
            headers: {
                host: 'postroom:8025',
                ttl: '60',
                'content-encoding': 'aes128gcm',
                'content-type': 'application/octet-stream',
                authorization,
            },
            payload: body,
        })
        const body = encryptAes128gcm(created.subscription.keys.p256dh, created.subscription.keys.auth,
            JSON.stringify({
                title: 'Web',
                body: 'Decrypted',
            }))
        const sent = await push(vapidHeader('http://postroom:8025', keys).authorization, body)
        const otherKey = await push(vapidHeader('http://postroom:8025').authorization, body)
        const wrongAudience = await push(vapidHeader('https://example.test', keys).authorization, body)

        expect(sent.statusCode).toBe(201)
        expect(sent.headers.location).toMatch(/^http:\/\/postroom:8025\/push\/messages\//)
        expect(otherKey.statusCode).toBe(403)
        expect(wrongAudience.statusCode).toBe(403)
        expect(await detailFor('Chrome on laptop')).toMatchObject({
            channel: 'webpush',
            push: {
                views: {
                    web: {
                        title: 'Web',
                        body: 'Decrypted',
                    },
                },
            },
        })

        const deleted = await inject({
            method: 'DELETE',
            url: `/api/webpush/subscriptions/${created.id}`,
            headers: team,
        })
        const unknown = await push(vapidHeader('http://postroom:8025', keys).authorization, body)

        expect(deleted.statusCode).toBe(204)
        expect(unknown.statusCode).toBe(404)
    })
})
