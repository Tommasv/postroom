import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { parseMessage } from '../mail/parse.js'
import type { Store } from '../store/store.js'
import {
    awsQueryError,
    awsQueryResponse,
    memberIndexes,
    memberList,
    registerAwsQueryAction,
    xml,
} from './aws-query.js'
import type { ProviderContext, ProviderFault } from './context.js'
import { bodyOf, jsonBody, PROVIDER_ROUTE, sendJson } from './http.js'
import { verifySigV4, type SigV4Result } from './sigv4.js'
import {
    asArray,
    asRecord,
    asString,
    emptyMail,
    fillTemplate,
    hexId,
    parseAddressList,
    recipientsOf,
    uuid,
    type Address,
    type ComposedMail,
    type ProviderBatch,
    type ProviderMeta,
    type ProviderTemplate,
} from './types.js'

type SesTemplate = {
    subject: string
    html: string | null
    text: string | null
}

type Tag = {
    name: string
    value: string
}

type SesError = {
    status: number
    v1: string
    v2: string
    message: string
}

const sesMessageId = (): string => `0100${hexId(6)}-${uuid()}-000000`

const addresses = (values: string[]): Address[] => values.flatMap(parseAddressList)

const SIGV4_ERRORS: Record<string, string> = {
    MissingAuthenticationToken: 'MissingAuthenticationTokenException',
    IncompleteSignature: 'IncompleteSignatureException',
    InvalidClientTokenId: 'UnrecognizedClientException',
    SignatureDoesNotMatch: 'InvalidSignatureException',
}

const faultError = (fault: ProviderFault, recipients: string[]): SesError => {
    if (fault === 'auth') {
        return {
            status: 403,
            v1: 'InvalidClientTokenId',
            v2: 'UnrecognizedClientException',
            message: 'The security token included in the request is invalid. (simulated by Postroom)',
        }
    }

    if (fault === 'limit') {
        return {
            status: 429,
            v1: 'Throttling',
            v2: 'TooManyRequestsException',
            message: 'Maximum sending rate exceeded. (simulated by Postroom)',
        }
    }

    return {
        status: 400,
        v1: 'MessageRejected',
        v2: 'MessageRejected',
        message: 'Email address is not verified. The following identities failed the check in region '
            + `US-EAST-1: ${recipients.join(', ')} (simulated by Postroom)`,
    }
}

const sesTags = (tags: Tag[]): {
    tags: string[]
    metadata: Record<string, string>
} => ({
    tags: tags.map((tag) => `${tag.name}:${tag.value}`),
    metadata: {},
})

export const registerSes = (app: FastifyInstance, context: ProviderContext, store: Store) => {
    const secrets = (): Map<string, string> | null => {
        const keys = context.keys('ses')

        return keys === null ? null : new Map(keys.map((entry) => {
            const separator = entry.indexOf(':')

            return [entry.slice(0, separator), entry.slice(separator + 1)]
        }))
    }

    const verify = (request: FastifyRequest): SigV4Result => {
        const known = secrets()

        return verifySigV4({
            method: request.method,
            url: request.url,
            headers: request.headers,
            body: bodyOf(request),
        }, known === null ? null : (accessKeyId) => known.get(accessKeyId))
    }

    const templateKey = (name: string) => `ses.template.${name}`

    const loadTemplate = (name: string): SesTemplate | null => {
        const stored = store.getSetting(templateKey(name))

        return stored === null ? null : JSON.parse(stored) as SesTemplate
    }

    const saveTemplate = (name: string, template: SesTemplate | null) => {
        if (template === null) {
            store.deleteSetting(templateKey(name))
        } else {
            store.setSetting(templateKey(name), JSON.stringify(template))
        }
    }

    const applyTemplate = (mail: ComposedMail, name: string, data: unknown, inline: SesTemplate | null) => {
        const template = inline ?? loadTemplate(name)

        if (template !== null) {
            mail.subject = fillTemplate(template.subject, data) ?? ''
            mail.html = fillTemplate(template.html, data)
            mail.text = fillTemplate(template.text, data)
        }

        const result: ProviderTemplate = {
            id: name === '' ? 'inline' : name,
            variables: data,
            rendered: template !== null,
        }

        return result
    }

    const deliver = async (request: FastifyRequest, operation: string, account: string, mail: ComposedMail | Buffer,
        envelope: {
            from: string
            to: string[]
        }, extra: Partial<ProviderMeta>): Promise<string> => {
        const messageId = sesMessageId()
        const meta: ProviderMeta = {
            provider: 'ses',
            operation,
            messageId,
            account,
            template: null,
            tags: [],
            metadata: {},
            batch: null,
            options: {},
            ...extra,
        }

        await context.deliver({
            meta,
            envelopeFrom: envelope.from,
            envelopeTo: envelope.to,
            remoteAddress: request.ip,
            ...(Buffer.isBuffer(mail) ? {
                raw: mail,
            } : {
                mail,
            }),
        })

        return messageId
    }

    const rawRecipients = async (raw: Buffer): Promise<{
        from: string
        to: string[]
    }> => {
        const parsed = await parseMessage(raw)

        return {
            from: parsed.from[0]?.address ?? '',
            to: [...parsed.to, ...parsed.cc, ...parsed.bcc].map((address) => address.address),
        }
    }

    const v1Fail = (reply: FastifyReply, error: SesError) => awsQueryError(reply,
        error.status === 429 ? 400 : error.status, error.v1, error.message)

    const v1Auth = (request: FastifyRequest, reply: FastifyReply): string | null => {
        const result = verify(request)

        if (! result.ok) {
            awsQueryError(reply, 403, result.code, result.message)

            return null
        }

        return result.accessKeyId
    }

    const v1Destination = (params: URLSearchParams, prefix: string, mail: ComposedMail) => {
        mail.to = addresses(memberList(params, `${prefix}.ToAddresses`))
        mail.cc = addresses(memberList(params, `${prefix}.CcAddresses`))
        mail.bcc = addresses(memberList(params, `${prefix}.BccAddresses`))
    }

    const v1Tags = (params: URLSearchParams, prefix: string): Tag[] => memberIndexes(params, prefix)
        .map((index) => ({
            name: params.get(`${prefix}.member.${index}.Name`) ?? '',
            value: params.get(`${prefix}.member.${index}.Value`) ?? '',
        }))

    const v1Common = (params: URLSearchParams): ComposedMail => {
        const mail = emptyMail()

        mail.from = parseAddressList(params.get('Source') ?? '')[0] ?? null
        mail.replyTo = addresses(memberList(params, 'ReplyToAddresses'))
        v1Destination(params, 'Destination', mail)

        return mail
    }

    const v1Options = (params: URLSearchParams): Record<string, unknown> => Object.fromEntries([
        ['configurationSet', params.get('ConfigurationSetName')],
        ['returnPath', params.get('ReturnPath')],
    ].filter(([, value]) => value !== null))

    const v1Send = (action: string, build: (params: URLSearchParams) => {
        mail: ComposedMail
        template: ProviderTemplate | null
    }) => registerAwsQueryAction(action, async (params, request, reply) => {
        const account = v1Auth(request, reply)

        if (account === null) {
            return reply
        }

        const { mail, template } = build(params)
        const recipients = recipientsOf(mail)
        const fault = await context.fault(recipients)

        if (fault !== null) {
            return v1Fail(reply, faultError(fault, recipients))
        }

        const messageId = await deliver(request, action, account, mail, {
            from: mail.from?.address ?? '',
            to: recipients,
        }, {
            template,
            options: v1Options(params),
            ...sesTags(v1Tags(params, 'Tags')),
        })

        return awsQueryResponse(reply, action, `<MessageId>${messageId}</MessageId>`)
    })

    v1Send('SendEmail', (params) => {
        const mail = v1Common(params)

        mail.subject = params.get('Message.Subject.Data') ?? ''
        mail.html = params.get('Message.Body.Html.Data')
        mail.text = params.get('Message.Body.Text.Data')

        return {
            mail,
            template: null,
        }
    })

    v1Send('SendTemplatedEmail', (params) => {
        const mail = v1Common(params)
        const data = parseJson(params.get('TemplateData') ?? '{}')

        return {
            mail,
            template: applyTemplate(mail, params.get('Template') ?? '', data, null),
        }
    })

    registerAwsQueryAction('SendRawEmail', async (params, request, reply) => {
        const account = v1Auth(request, reply)

        if (account === null) {
            return reply
        }

        const raw = Buffer.from(params.get('RawMessage.Data') ?? '', 'base64')

        if (raw.length === 0) {
            return awsQueryError(reply, 400, 'InvalidParameterValue', 'RawMessage.Data is required.')
        }

        const fromHeaders = await rawRecipients(raw)
        const destinations = memberList(params, 'Destinations')
        const envelope = {
            from: parseAddressList(params.get('Source') ?? '')[0]?.address ?? fromHeaders.from,
            to: destinations.length > 0 ? addresses(destinations).map((address) => address.address) : fromHeaders.to,
        }
        const fault = await context.fault(envelope.to)

        if (fault !== null) {
            return v1Fail(reply, faultError(fault, envelope.to))
        }

        const messageId = await deliver(request, 'SendRawEmail', account, raw, envelope, {
            options: v1Options(params),
            ...sesTags(v1Tags(params, 'Tags')),
        })

        return awsQueryResponse(reply, 'SendRawEmail', `<MessageId>${messageId}</MessageId>`)
    })

    registerAwsQueryAction('SendBulkTemplatedEmail', async (params, request, reply) => {
        const account = v1Auth(request, reply)

        if (account === null) {
            return reply
        }

        const indexes = memberIndexes(params, 'Destinations')
        const defaults = parseJson(params.get('DefaultTemplateData') ?? '{}')
        const batchId = uuid()
        const results: string[] = []

        for (const [position, index] of indexes.entries()) {
            const prefix = `Destinations.member.${index}`
            const mail = v1Common(params)

            v1Destination(params, `${prefix}.Destination`, mail)

            const recipients = recipientsOf(mail)
            const fault = await context.fault(recipients)

            if (fault !== null) {
                const error = faultError(fault, recipients)

                if (fault !== 'reject') {
                    return v1Fail(reply, error)
                }

                results.push('<member><Status>MessageRejected</Status>'
                    + `<Error>${xml(error.message)}</Error></member>`)
                continue
            }

            const data = {
                ...asRecord(defaults),
                ...asRecord(parseJson(params.get(`${prefix}.ReplacementTemplateData`) ?? '{}')),
            }
            const batch: ProviderBatch = {
                id: batchId,
                index: position + 1,
                size: indexes.length,
            }
            const messageId = await deliver(request, 'SendBulkTemplatedEmail', account, mail, {
                from: mail.from?.address ?? '',
                to: recipients,
            }, {
                template: applyTemplate(mail, params.get('Template') ?? '', data, null),
                batch,
                options: v1Options(params),
                ...sesTags([...v1Tags(params, 'DefaultTags'), ...v1Tags(params, `${prefix}.ReplacementTags`)]),
            })

            results.push(`<member><Status>Success</Status><MessageId>${messageId}</MessageId></member>`)
        }

        return awsQueryResponse(reply, 'SendBulkTemplatedEmail', `<Status>${results.join('')}</Status>`)
    })

    const v1Template = (params: URLSearchParams): [string, SesTemplate] => [
        params.get('Template.TemplateName') ?? '',
        {
            subject: params.get('Template.SubjectPart') ?? '',
            html: params.get('Template.HtmlPart'),
            text: params.get('Template.TextPart'),
        },
    ]

    for (const action of ['CreateTemplate', 'UpdateTemplate']) {
        registerAwsQueryAction(action, async (params, request, reply) => {
            if (v1Auth(request, reply) === null) {
                return reply
            }

            const [name, template] = v1Template(params)

            if (name === '') {
                return awsQueryError(reply, 400, 'InvalidTemplate', 'Template.TemplateName is required.')
            }

            if (action === 'CreateTemplate' && loadTemplate(name) !== null) {
                return awsQueryError(reply, 400, 'AlreadyExists', `Template ${name} already exists.`)
            }

            saveTemplate(name, template)

            return awsQueryResponse(reply, action, '')
        })
    }

    registerAwsQueryAction('DeleteTemplate', async (params, request, reply) => {
        if (v1Auth(request, reply) === null) {
            return reply
        }

        saveTemplate(params.get('TemplateName') ?? '', null)

        return awsQueryResponse(reply, 'DeleteTemplate', '')
    })

    const v2Fail = (reply: FastifyReply, status: number, code: string, message: string) => sendJson(reply, status, {
        message,
    }, {
        'x-amzn-errortype': code,
    })

    const v2Auth = (request: FastifyRequest, reply: FastifyReply): string | null => {
        const result = verify(request)

        if (! result.ok) {
            v2Fail(reply, 403, SIGV4_ERRORS[result.code], result.message)

            return null
        }

        return result.accessKeyId
    }

    const v2Addresses = (value: unknown): Address[] => addresses(asArray(value).map(asString))

    const v2Destination = (mail: ComposedMail, destination: unknown) => {
        const record = asRecord(destination)

        mail.to = v2Addresses(record.ToAddresses)
        mail.cc = v2Addresses(record.CcAddresses)
        mail.bcc = v2Addresses(record.BccAddresses)
    }

    const v2Tags = (value: unknown): Tag[] => asArray(value).map((tag) => ({
        name: asString(asRecord(tag).Name),
        value: asString(asRecord(tag).Value),
    }))

    const v2Headers = (value: unknown): Array<[string, string]> => asArray(value)
        .map((entry) => [asString(asRecord(entry).Name), asString(asRecord(entry).Value)] as [string, string])
        .filter(([name]) => name !== '')

    const v2Content = (mail: ComposedMail, content: Record<string, unknown>, replacement: unknown) => {
        const simple = asRecord(content.Simple)
        const template = asRecord(content.Template)

        if (content.Simple !== undefined) {
            mail.subject = asString(asRecord(simple.Subject).Data)
            mail.html = asString(asRecord(asRecord(simple.Body).Html).Data) || null
            mail.text = asString(asRecord(asRecord(simple.Body).Text).Data) || null
            mail.headers.push(...v2Headers(simple.Headers))
            mail.attachments.push(...asArray(simple.Attachments).map((entry) => {
                const attachment = asRecord(entry)

                return {
                    filename: asString(attachment.FileName),
                    contentType: asString(attachment.ContentType) || undefined,
                    content: Buffer.from(asString(attachment.RawContent), 'base64'),
                    cid: asString(attachment.ContentId) || undefined,
                }
            }))

            return null as ProviderTemplate | null
        }

        const inline = asRecord(template.TemplateContent)
        const name = asString(template.TemplateName) || asString(template.TemplateArn).split('/').pop() || ''
        const data = {
            ...asRecord(parseJson(asString(template.TemplateData) || '{}')),
            ...asRecord(parseJson(asString(asRecord(replacement).ReplacementTemplateData) || '{}')),
        }

        mail.headers.push(...v2Headers(template.Headers))

        return applyTemplate(mail, name, data, template.TemplateContent === undefined ? null : {
            subject: asString(inline.Subject),
            html: asString(inline.Html) || null,
            text: asString(inline.Text) || null,
        })
    }

    const v2Options = (body: Record<string, unknown>): Record<string, unknown> => Object.fromEntries([
        ['configurationSet', body.ConfigurationSetName],
        ['listManagement', body.ListManagementOptions],
        ['feedbackForwarding', body.FeedbackForwardingEmailAddress],
    ].filter(([, value]) => value !== undefined))

    app.post('/v2/email/outbound-emails', PROVIDER_ROUTE, async (request, reply) => {
        const account = v2Auth(request, reply)

        if (account === null) {
            return reply
        }

        const body = asRecord(jsonBody(request))
        const content = asRecord(body.Content)
        const raw = asString(asRecord(content.Raw).Data)
        const mail = emptyMail()

        mail.from = parseAddressList(asString(body.FromEmailAddress))[0] ?? null
        mail.replyTo = v2Addresses(body.ReplyToAddresses)
        v2Destination(mail, body.Destination)

        const extra = {
            options: v2Options(body),
            ...sesTags(v2Tags(body.EmailTags)),
        }

        if (raw !== '') {
            const message = Buffer.from(raw, 'base64')
            const fromHeaders = await rawRecipients(message)
            const listed = recipientsOf(mail)
            const envelope = {
                from: mail.from?.address ?? fromHeaders.from,
                to: listed.length > 0 ? listed : fromHeaders.to,
            }
            const fault = await context.fault(envelope.to)

            if (fault !== null) {
                const error = faultError(fault, envelope.to)

                return v2Fail(reply, error.status, error.v2, error.message)
            }

            return sendJson(reply, 200, {
                MessageId: await deliver(request, 'SendEmail (raw)', account, message, envelope, extra),
            })
        }

        if (content.Simple === undefined && content.Template === undefined) {
            return v2Fail(reply, 400, 'BadRequestException', 'Content must contain Simple, Raw or Template.')
        }

        const template = v2Content(mail, content, null)
        const recipients = recipientsOf(mail)
        const fault = await context.fault(recipients)

        if (fault !== null) {
            const error = faultError(fault, recipients)

            return v2Fail(reply, error.status, error.v2, error.message)
        }

        return sendJson(reply, 200, {
            MessageId: await deliver(request, 'SendEmail', account, mail, {
                from: mail.from?.address ?? '',
                to: recipients,
            }, {
                ...extra,
                template,
            }),
        })
    })

    app.post('/v2/email/outbound-bulk-emails', PROVIDER_ROUTE, async (request, reply) => {
        const account = v2Auth(request, reply)

        if (account === null) {
            return reply
        }

        const body = asRecord(jsonBody(request))
        const entries = asArray(body.BulkEmailEntries)
        const batchId = uuid()
        const results: unknown[] = []

        for (const [position, entry] of entries.entries()) {
            const record = asRecord(entry)
            const mail = emptyMail()

            mail.from = parseAddressList(asString(body.FromEmailAddress))[0] ?? null
            mail.replyTo = v2Addresses(body.ReplyToAddresses)
            v2Destination(mail, record.Destination)

            const template = v2Content(mail, asRecord(body.DefaultContent), asRecord(record.ReplacementEmailContent)
                .ReplacementTemplate)

            mail.headers.push(...v2Headers(record.ReplacementHeaders))

            const recipients = recipientsOf(mail)
            const fault = await context.fault(recipients)

            if (fault !== null) {
                const error = faultError(fault, recipients)

                if (fault !== 'reject') {
                    return v2Fail(reply, error.status, error.v2, error.message)
                }

                results.push({
                    Status: 'MESSAGE_REJECTED',
                    Error: error.message,
                })
                continue
            }

            results.push({
                Status: 'SUCCESS',
                MessageId: await deliver(request, 'SendBulkEmail', account, mail, {
                    from: mail.from?.address ?? '',
                    to: recipients,
                }, {
                    template,
                    batch: {
                        id: batchId,
                        index: position + 1,
                        size: entries.length,
                    },
                    options: v2Options(body),
                    ...sesTags([...v2Tags(body.DefaultEmailTags), ...v2Tags(record.ReplacementTags)]),
                }),
            })
        }

        return sendJson(reply, 200, {
            BulkEmailEntryResults: results,
        })
    })

    const v2Template = (body: Record<string, unknown>): SesTemplate => {
        const content = asRecord(body.TemplateContent)

        return {
            subject: asString(content.Subject),
            html: asString(content.Html) || null,
            text: asString(content.Text) || null,
        }
    }

    app.post('/v2/email/templates', PROVIDER_ROUTE, async (request, reply) => {
        if (v2Auth(request, reply) === null) {
            return reply
        }

        const body = asRecord(jsonBody(request))
        const name = asString(body.TemplateName)

        if (name === '') {
            return v2Fail(reply, 400, 'BadRequestException', 'TemplateName is required.')
        }

        if (loadTemplate(name) !== null) {
            return v2Fail(reply, 400, 'AlreadyExistsException', `Template ${name} already exists.`)
        }

        saveTemplate(name, v2Template(body))

        return sendJson(reply, 200, {})
    })

    app.put<{
        Params: {
            name: string
        }
    }>('/v2/email/templates/:name', PROVIDER_ROUTE, async (request, reply) => {
        if (v2Auth(request, reply) === null) {
            return reply
        }

        saveTemplate(request.params.name, v2Template(asRecord(jsonBody(request))))

        return sendJson(reply, 200, {})
    })

    app.delete<{
        Params: {
            name: string
        }
    }>('/v2/email/templates/:name', PROVIDER_ROUTE, async (request, reply) => {
        if (v2Auth(request, reply) === null) {
            return reply
        }

        saveTemplate(request.params.name, null)

        return sendJson(reply, 200, {})
    })
}

const parseJson = (value: string): unknown => {
    try {
        return JSON.parse(value) as unknown
    } catch {
        return {}
    }
}
