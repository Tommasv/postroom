import { generateKeyPairSync } from 'node:crypto'
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns'
import apn from '@parse/node-apn'
import { SMS } from '@vonage/messages'
import { Vonage } from '@vonage/server-sdk'
import { cert, initializeApp } from 'firebase-admin/app'
import { getMessaging } from 'firebase-admin/messaging'
import twilio from 'twilio'
import * as webpush from 'web-push'

const base = process.env.POSTROOM_URL ?? 'http://localhost:8025'
const run = String(Date.now()).slice(-6)
let failures = 0
let sequence = 0

const phone = () => `+42077${run}${String(sequence++).padStart(2, '0')}`

const deviceToken = () => `${run}${String(sequence++).padStart(4, '0')}`.padEnd(64, 'a')

const check = (condition, message, detail) => {
    if (condition) {
        console.log(`ok - ${message}`)

        return
    }

    failures++
    console.log(`not ok - ${message}${detail === undefined ? '' : ` (${JSON.stringify(detail)})`}`)
}

const api = async (path, init) => {
    const response = await fetch(`${base}${path}`, init)

    return response.status === 204 ? null : await response.json()
}

const received = async (recipient) => {
    const summary = await api(`/api/messages/wait?to=${encodeURIComponent(recipient)}&timeout=5000`)

    return summary.id === undefined ? null : await api(`/api/messages/${summary.id}`)
}

const faults = async (mode) => {
    await api('/api/faults', {
        method: 'PUT',
        headers: {
            'content-type': 'application/json',
        },
        body: JSON.stringify({
            mode,
            probability: 1,
            recipient: '',
        }),
    })
}

const failure = async (mode, action) => {
    await faults(mode)

    try {
        await action()

        return null
    } catch (error) {
        return error
    } finally {
        await faults('off')
    }
}

const step = async (name, action) => {
    try {
        await action()
    } catch (error) {
        failures++
        console.log(`not ok - ${name} threw ${error?.stack ?? error}`)
    }
}

await step('Twilio', async () => {
    const client = twilio('AC00000000000000000000000000000000', 'postroom-token')
    const to = phone()
    const message = await client.messages.create({
        to,
        from: '+15005550006',
        body: 'Vaše objednávka č. 1234 je připravená k vyzvednutí.',
    })

    check(/^SM[0-9a-f]{32}$/.test(message.sid) && message.status === 'queued', 'Twilio: SDK gets a message SID',
        message.sid)

    const stored = await received(to)

    check(stored?.kind === 'sms' && stored.channel === 'twilio', 'Twilio: captured as SMS', stored?.kind)
    check(stored?.sms?.encoding === 'UCS-2' && stored.sms.parts === 1, 'Twilio: UCS-2 analysis', stored?.sms)

    const templated = phone()

    await client.messages.create({
        to: templated,
        messagingServiceSid: 'MG00000000000000000000000000000000',
        contentSid: 'HX00000000000000000000000000000000',
        contentVariables: JSON.stringify({
            1: 'Anna',
        }),
    })
    check((await received(templated))?.api?.template?.variables?.['1'] === 'Anna', 'Twilio: content template')

    const rejected = await failure('reject', () => client.messages.create({
        to: phone(),
        from: '+15005550006',
        body: 'x',
    }))

    check(rejected?.code === 21211 && rejected.status === 400, 'Twilio: rejected number error', rejected?.code)

    const limited = await failure('tempfail', () => client.messages.create({
        to: phone(),
        from: '+15005550006',
        body: 'x',
    }))

    check(limited?.status === 429, 'Twilio: rate limit error', limited?.status)

    const denied = await failure('auth', () => client.messages.create({
        to: phone(),
        from: '+15005550006',
        body: 'x',
    }))

    check(denied?.code === 20003 && denied.status === 401, 'Twilio: invalid key error', denied?.code)
})

await step('Vonage', async () => {
    const vonage = new Vonage({
        apiKey: 'postroom',
        apiSecret: 'postroom-secret',
    }, {
        restHost: base,
        apiHost: base,
    })
    const to = phone().slice(1)
    const result = await vonage.sms.send({
        to,
        from: 'Postroom',
        text: 'a'.repeat(200),
    })

    check(result.messageCount === '2' && result.messages[0].status === '0', 'Vonage SMS API: two parts accepted',
        result)
    check((await received(to))?.channel === 'vonage', 'Vonage SMS API: captured')

    const messagesTo = phone().slice(1)
    const sent = await vonage.messages.send(new SMS({
        to: messagesTo,
        from: 'Postroom',
        text: 'Messages API',
        clientRef: 'order-1',
    }))

    check(/^[0-9a-f-]{36}$/.test(sent.messageUUID), 'Vonage Messages API: message UUID', sent)
    check((await received(messagesTo))?.api?.options?.client_ref === 'order-1', 'Vonage Messages API: captured')

    const denied = await failure('auth', () => vonage.sms.send({
        to: phone().slice(1),
        from: 'Postroom',
        text: 'x',
    }))

    check(denied?.response?.messages?.[0]?.status === '4', 'Vonage SMS API: invalid key error',
        denied?.response ?? String(denied))

    const limited = await failure('tempfail', () => vonage.messages.send(new SMS({
        to: phone().slice(1),
        from: 'Postroom',
        text: 'x',
    })))

    check(limited?.response?.status === 429, 'Vonage Messages API: rate limit error', String(limited))
})

await step('AWS SNS', async () => {
    const sns = new SNSClient({
        region: 'eu-central-1',
        endpoint: base,
        credentials: {
            accessKeyId: 'AKIAPOSTROOMEXAMPLE',
            secretAccessKey: 'postroom-example-secret',
        },
    })
    const to = phone()
    const result = await sns.send(new PublishCommand({
        PhoneNumber: to,
        Message: 'SNS code 123456',
        MessageAttributes: {
            'AWS.SNS.SMS.SenderID': {
                DataType: 'String',
                StringValue: 'Postroom',
            },
            'AWS.SNS.SMS.SMSType': {
                DataType: 'String',
                StringValue: 'Transactional',
            },
        },
    }))

    check(/^[0-9a-f-]{36}$/.test(result.MessageId ?? ''), 'SNS: message ID', result.MessageId)

    const stored = await received(to)

    check(stored?.channel === 'sns' && stored.envelopeFrom === 'Postroom', 'SNS: captured with sender ID',
        stored?.envelopeFrom)

    const rejected = await failure('reject', () => sns.send(new PublishCommand({
        PhoneNumber: phone(),
        Message: 'x',
    })))

    check(rejected?.name === 'InvalidParameterException' || rejected?.name === 'InvalidParameter',
        'SNS: rejected number error', rejected?.name)
})

await step('Firebase Cloud Messaging', async () => {
    const { privateKey } = generateKeyPairSync('rsa', {
        modulusLength: 2048,
        privateKeyEncoding: {
            type: 'pkcs8',
            format: 'pem',
        },
        publicKeyEncoding: {
            type: 'spki',
            format: 'pem',
        },
    })
    const app = initializeApp({
        credential: cert({
            projectId: 'postroom-test',
            clientEmail: 'firebase-adminsdk@postroom-test.iam.gserviceaccount.com',
            privateKey,
        }),
    })
    const messaging = getMessaging(app)
    const token = `fcm-${run}-${sequence++}`
    const id = await messaging.send({
        token,
        notification: {
            title: 'Order shipped',
            body: 'Your order 1234 is on its way.',
        },
        data: {
            orderId: '1234',
        },
        android: {
            notification: {
                channelId: 'orders',
            },
        },
        apns: {
            payload: {
                aps: {
                    badge: 2,
                },
            },
        },
    })

    check(id.startsWith('projects/postroom-test/messages/'), 'FCM: SDK gets a message name', id)

    const stored = await received(token)

    check(stored?.kind === 'push' && stored.channel === 'fcm', 'FCM: captured as push')
    check(stored?.push?.views?.ios?.badge === 2 && stored.push.views.android.title === 'Order shipped',
        'FCM: platform views', stored?.push?.views)

    messaging.enableLegacyHttpTransport()

    const batch = await messaging.sendEach([1, 2, 3].map((number) => ({
        token: `fcm-batch-${run}-${number}`,
        notification: {
            title: `Batch ${number}`,
        },
    })))

    check(batch.successCount === 3, 'FCM: sendEach batch', batch.responses.map((item) => item.error?.message))

    const dry = await messaging.send({
        topic: 'news',
        notification: {
            title: 'Dry run',
        },
    }, true)

    check(dry.endsWith('/fake_message_id'), 'FCM: dry run is validated only', dry)

    const unregistered = await failure('reject', () => messaging.send({
        token: `fcm-${run}-gone`,
        notification: {
            title: 'x',
        },
    }))

    check(unregistered?.code === 'messaging/registration-token-not-registered', 'FCM: invalid device token error',
        unregistered?.code)

    const quota = await failure('tempfail', () => messaging.send({
        token: `fcm-${run}-quota`,
        notification: {
            title: 'x',
        },
    }))

    check(quota?.code === 'messaging/message-rate-exceeded' || quota?.code === 'messaging/quota-exceeded',
        'FCM: quota error', quota?.code)
})

await step('APNs', async () => {
    const { privateKey } = generateKeyPairSync('ec', {
        namedCurve: 'prime256v1',
        privateKeyEncoding: {
            type: 'pkcs8',
            format: 'pem',
        },
        publicKeyEncoding: {
            type: 'spki',
            format: 'pem',
        },
    })
    const provider = new apn.Provider({
        token: {
            key: privateKey,
            keyId: 'ABC123DEFG',
            teamId: 'DEF123GHIJ',
        },
        production: false,
    })
    const token = deviceToken()
    const note = new apn.Notification()

    note.alert = {
        title: 'New message',
        subtitle: 'From Anna',
        body: 'Are we still on for tonight?',
    }
    note.badge = 5
    note.sound = 'default'
    note.topic = 'com.example.app'
    note.payload = {
        conversation: '42',
    }

    const result = await provider.send(note, token)

    check(result.sent.length === 1, 'APNs: notification accepted', result.failed)

    const stored = await received(token)

    check(stored?.channel === 'apns' && stored.push?.views?.ios?.subtitle === 'From Anna', 'APNs: captured',
        stored?.push?.views)

    await faults('reject')

    const gone = await provider.send(note, deviceToken())

    await faults('off')
    check(gone.failed[0]?.status === 410 && gone.failed[0]?.response?.reason === 'Unregistered',
        'APNs: unregistered device error', gone.failed)

    const bad = await provider.send(note, 'not-a-token')

    check(bad.failed[0]?.response?.reason === 'BadDeviceToken', 'APNs: bad device token', bad.failed)
    await provider.shutdown()
})

await step('Web Push', async () => {
    const vapid = webpush.generateVAPIDKeys()

    webpush.setVapidDetails('mailto:dev@example.test', vapid.publicKey, vapid.privateKey)

    for (const contentEncoding of ['aes128gcm', 'aesgcm']) {
        const label = `browser-${run}-${contentEncoding}`
        const created = await api('/api/webpush/subscriptions', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                label,
                applicationServerKey: vapid.publicKey,
            }),
        })
        const response = await webpush.sendNotification(created.subscription, JSON.stringify({
            title: 'Web Push',
            body: `Encrypted with ${contentEncoding}`,
            icon: '/icon.png',
        }), {
            contentEncoding,
        })

        check(response.statusCode === 201, `Web Push ${contentEncoding}: accepted`, response.statusCode)

        const stored = await received(label)

        check(stored?.push?.views?.web?.body === `Encrypted with ${contentEncoding}`,
            `Web Push ${contentEncoding}: decrypted`, stored?.push?.views)
    }

    const created = await api('/api/webpush/subscriptions', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
        },
        body: '{}',
    })
    const gone = await failure('reject', () => webpush.sendNotification(created.subscription, 'x'))

    check(gone?.statusCode === 410, 'Web Push: expired subscription error', gone?.statusCode)

    const other = webpush.generateVAPIDKeys()
    const forged = await failure('off', () => webpush.sendNotification(created.subscription, 'x', {
        vapidDetails: {
            subject: 'mailto:dev@example.test',
            publicKey: other.publicKey,
            privateKey: vapid.privateKey,
        },
    }))

    check(forged?.statusCode === 403, 'Web Push: VAPID signature is verified', forged?.statusCode)
})

console.log(failures === 0 ? 'All messaging compatibility checks passed' : `${failures} checks failed`)
process.exit(failures === 0 ? 0 : 1)
