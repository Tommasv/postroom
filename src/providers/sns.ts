import { randomUUID } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import { registerAwsQueryAction } from './aws-query.js'
import { apiMeta, rawBody, requestMeta, type MessagingContext } from './capture.js'
import { bodyOf } from './http.js'
import { verifySigV4 } from './sigv4.js'

export type SnsResult = {
    status: number
    xml: string
}

const NAMESPACE = 'http://sns.amazonaws.com/doc/2010-03-31/'

const escapeXml = (value: string): string => value.replace(/[<>&'"]/g, (char) => `&#${char.charCodeAt(0)};`)

export const snsError = (status: number, type: 'Sender' | 'Receiver', code: string, message: string): SnsResult => ({
    status,
    xml: `<ErrorResponse xmlns="${NAMESPACE}"><Error><Type>${type}</Type><Code>${code}</Code>`
        + `<Message>${escapeXml(message)}</Message></Error><RequestId>${randomUUID()}</RequestId></ErrorResponse>`,
})

const attributesOf = (params: URLSearchParams): Record<string, string> => {
    const attributes: Record<string, string> = {}

    for (const [key, name] of params) {
        const match = /^MessageAttributes\.entry\.(\d+)\.Name$/.exec(key)

        if (match !== null) {
            const prefix = `MessageAttributes.entry.${match[1]}.Value`

            attributes[name] = params.get(`${prefix}.StringValue`) ?? params.get(`${prefix}.BinaryValue`) ?? ''
        }
    }

    return attributes
}

export const snsPublish = async (params: URLSearchParams, request: FastifyRequest, context: MessagingContext,
    accessKeyId: string): Promise<SnsResult> => {
    const phone = params.get('PhoneNumber') ?? ''
    const message = params.get('Message') ?? ''

    if (phone === '') {
        return snsError(400, 'Sender', 'InvalidParameter', 'Invalid parameter: Postroom captures only SMS sent with '
            + 'PhoneNumber; TopicArn and TargetArn are not supported.')
    }

    if (message === '') {
        return snsError(400, 'Sender', 'InvalidParameter', 'Invalid parameter: Empty message')
    }

    if (! /^\+[1-9]\d{6,14}$/.test(phone)) {
        return snsError(400, 'Sender', 'InvalidParameter',
            'Invalid parameter: PhoneNumber Reason: input incorrectly formatted')
    }

    const fault = await context.fault([phone])

    if (fault === 'auth') {
        return snsError(403, 'Sender', 'InvalidClientTokenId',
            'The security token included in the request is invalid.')
    }

    if (fault === 'tempfail') {
        return snsError(400, 'Sender', 'Throttling', 'Rate exceeded')
    }

    if (fault === 'reject') {
        return snsError(400, 'Sender', 'InvalidParameter',
            `Invalid parameter: PhoneNumber Reason: ${phone} is opted out or unreachable`)
    }

    const attributes = attributesOf(params)
    const id = randomUUID()

    await context.capture({
        kind: 'sms',
        channel: 'sns',
        from: attributes['AWS.SNS.SMS.SenderID'] ?? attributes['AWS.MM.SMS.OriginationNumber'] ?? '',
        to: [phone],
        title: message,
        text: message,
        meta: {
            sms: {
                text: message,
                type: attributes['AWS.SNS.SMS.SMSType'] ?? 'Promotional',
            },
            api: apiMeta({
                operation: 'Publish',
                messageId: id,
                account: accessKeyId,
                metadata: attributes,
            }),
            request: requestMeta(request),
        },
        raw: rawBody(request),
    }, request)

    return {
        status: 200,
        xml: `<PublishResponse xmlns="${NAMESPACE}"><PublishResult><MessageId>${id}</MessageId></PublishResult>`
            + `<ResponseMetadata><RequestId>${randomUUID()}</RequestId></ResponseMetadata></PublishResponse>`,
    }
}

export const registerSns = (context: MessagingContext, secrets: () => Map<string, string> | null) => {
    registerAwsQueryAction('Publish', async (params, request, reply) => {
        const known = secrets()
        const auth = verifySigV4({
            method: request.method,
            url: request.url,
            headers: request.headers,
            body: bodyOf(request),
        }, known === null ? null : (accessKeyId) => known.get(accessKeyId))
        const result = auth.ok
            ? await snsPublish(params, request, context, auth.accessKeyId)
            : snsError(403, 'Sender', auth.code, auth.message)

        return reply.code(result.status).header('content-type', 'text/xml').send(result.xml)
    })
}
