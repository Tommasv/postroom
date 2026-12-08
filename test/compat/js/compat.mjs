import {
    CreateTemplateCommand,
    SESClient,
    SendBulkTemplatedEmailCommand,
    SendEmailCommand,
    SendRawEmailCommand,
    SendTemplatedEmailCommand,
} from '@aws-sdk/client-ses'
import {
    CreateEmailTemplateCommand,
    SESv2Client,
    SendBulkEmailCommand,
    SendEmailCommand as SendEmailV2Command,
} from '@aws-sdk/client-sesv2'
import { BrevoClient } from '@getbrevo/brevo'
import sendgridClient from '@sendgrid/client'
import sendgrid from '@sendgrid/mail'
import Mailgun from 'mailgun.js'
import postmark from 'postmark'

const base = process.env.POSTROOM_URL ?? 'http://localhost:8025'
const host = new URL(base).host
const run = Date.now().toString(36)
const keys = {
    sesId: 'AKIAPOSTROOMEXAMPLE',
    sesSecret: 'postroom-example-secret',
    mailgun: 'key-example',
    postmark: 'postmark-example-token',
    sendgrid: 'SG.example',
    brevo: 'xkeysib-example',
}
const pdf = Buffer.from('%PDF-1.4\n% Postroom test\n')
let failures = 0

const address = (name) => `${name}-${run}@example.test`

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

const all = async (recipientPart) => (await api(`/api/messages?to=${encodeURIComponent(recipientPart)}&limit=50`))
    .messages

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

const failure = async (action) => {
    try {
        await action()

        return null
    } catch (error) {
        return {
            name: error.name,
            status: error.$metadata?.httpStatusCode ?? error.status ?? error.statusCode ?? error.code
                ?? error.response?.status ?? error.response?.statusCode,
            message: String(error.message).slice(0, 160),
        }
    }
}

const withFaults = async (label, send, expectations) => {
    for (const [mode, expected] of Object.entries(expectations)) {
        await faults(mode)

        const error = await failure(send)

        await faults('off')
        check(error !== null && expected(error), `${label}: fault "${mode}" surfaces as the provider error`, error)
    }
}

const ses = async () => {
    const client = (secret = keys.sesSecret) => new SESClient({
        region: 'eu-central-1',
        endpoint: base,
        credentials: {
            accessKeyId: keys.sesId,
            secretAccessKey: secret,
        },
    })
    const sesV1 = client()
    const simpleTo = address('ses1-simple')
    const sent = await sesV1.send(new SendEmailCommand({
        Source: 'Shop <shop@example.test>',
        Destination: {
            ToAddresses: [simpleTo],
            CcAddresses: [address('ses1-cc')],
        },
        ReplyToAddresses: ['support@example.test'],
        Message: {
            Subject: {
                Data: 'Objednávka č. 1001',
            },
            Body: {
                Html: {
                    Data: '<p>Děkujeme za <b>objednávku</b>.</p>',
                },
                Text: {
                    Data: 'Děkujeme za objednávku.',
                },
            },
        },
        Tags: [{
            Name: 'type',
            Value: 'order',
        }],
        ConfigurationSetName: 'transactional',
    }))
    const simple = await received(simpleTo)

    check(simple?.channel === 'ses' && simple.subject === 'Objednávka č. 1001', 'SES v1 SendEmail is stored', simple)
    check(simple?.api?.messageId === sent.MessageId && simple.api.operation === 'SendEmail',
        'SES v1 returns the stored MessageId', [sent.MessageId, simple?.api])
    check(simple?.api?.tags.includes('type:order') && simple.api.options.configurationSet === 'transactional',
        'SES v1 keeps tags and configuration set', simple?.api)
    check(simple?.html.includes('<b>objednávku</b>') && simple.replyTo[0]?.address === 'support@example.test',
        'SES v1 keeps HTML and Reply-To', simple?.replyTo)

    const rawTo = address('ses1-raw')
    const raw = [
        'From: shop@example.test',
        `To: ${rawTo}`,
        'Subject: Raw message',
        'MIME-Version: 1.0',
        'Content-Type: multipart/mixed; boundary="b1"',
        '',
        '--b1',
        'Content-Type: text/html; charset=utf-8',
        '',
        '<p>Invoice attached</p>',
        '--b1',
        'Content-Type: application/pdf; name="invoice.pdf"',
        'Content-Disposition: attachment; filename="invoice.pdf"',
        'Content-Transfer-Encoding: base64',
        '',
        pdf.toString('base64'),
        '--b1--',
        '',
    ].join('\r\n')

    await sesV1.send(new SendRawEmailCommand({
        RawMessage: {
            Data: Buffer.from(raw),
        },
    }))

    const rawMessage = await received(rawTo)

    check(rawMessage?.api?.operation === 'SendRawEmail' && rawMessage.attachments[0]?.filename === 'invoice.pdf',
        'SES v1 SendRawEmail keeps the raw message and attachment', rawMessage?.attachments)

    await sesV1.send(new CreateTemplateCommand({
        Template: {
            TemplateName: `welcome-${run}`,
            SubjectPart: 'Vítejte, {{name}}',
            HtmlPart: '<h1>Ahoj {{name}}</h1><p>Plán: {{plan.name}}</p>',
            TextPart: 'Ahoj {{name}}',
        },
    }))

    const templatedTo = address('ses1-template')

    await sesV1.send(new SendTemplatedEmailCommand({
        Source: 'shop@example.test',
        Destination: {
            ToAddresses: [templatedTo],
        },
        Template: `welcome-${run}`,
        TemplateData: JSON.stringify({
            name: 'Jana',
            plan: {
                name: 'Pro',
            },
        }),
    }))

    const templated = await received(templatedTo)

    check(templated?.subject === 'Vítejte, Jana' && templated.html.includes('Plán: Pro')
        && templated.api.template.rendered === true, 'SES v1 renders a template created through the SDK',
    templated?.api)

    const bulk = await sesV1.send(new SendBulkTemplatedEmailCommand({
        Source: 'shop@example.test',
        Template: `welcome-${run}`,
        DefaultTemplateData: JSON.stringify({
            name: 'zákazníku',
        }),
        Destinations: [{
            Destination: {
                ToAddresses: [address('ses1-bulk-a')],
            },
            ReplacementTemplateData: JSON.stringify({
                name: 'Petr',
            }),
        }, {
            Destination: {
                ToAddresses: [address('ses1-bulk-b')],
            },
        }],
    }))
    const bulkMessages = await all(`ses1-bulk-`)

    check(bulk.Status.length === 2 && bulk.Status.every((status) => status.Status === 'Success'),
        'SES v1 SendBulkTemplatedEmail answers one status per destination', bulk.Status)
    check(bulkMessages.length === 2 && bulkMessages.some((message) => message.subject === 'Vítejte, Petr')
        && bulkMessages.some((message) => message.subject === 'Vítejte, zákazníku'),
    'SES v1 bulk send stores one message per destination', bulkMessages.map((message) => message.subject))

    const badSignature = await failure(() => client('wrong-secret').send(new SendEmailCommand({
        Source: 'shop@example.test',
        Destination: {
            ToAddresses: [address('ses1-bad')],
        },
        Message: {
            Subject: {
                Data: 'x',
            },
            Body: {
                Text: {
                    Data: 'x',
                },
            },
        },
    })))

    check(badSignature?.name === 'SignatureDoesNotMatch' && badSignature.status === 403,
        'SES v1 verifies the SigV4 signature', badSignature)

    await withFaults('SES v1', () => sesV1.send(new SendEmailCommand({
        Source: 'shop@example.test',
        Destination: {
            ToAddresses: [address('ses1-fault')],
        },
        Message: {
            Subject: {
                Data: 'x',
            },
            Body: {
                Text: {
                    Data: 'x',
                },
            },
        },
    })), {
        auth: (error) => error.name === 'InvalidClientTokenId',
        tempfail: (error) => error.name === 'Throttling',
        reject: (error) => error.name === 'MessageRejected',
    })

    const v2 = (secret = keys.sesSecret) => new SESv2Client({
        region: 'eu-central-1',
        endpoint: base,
        credentials: {
            accessKeyId: keys.sesId,
            secretAccessKey: secret,
        },
    })
    const sesV2 = v2()
    const v2To = address('ses2-simple')
    const v2Sent = await sesV2.send(new SendEmailV2Command({
        FromEmailAddress: 'Shop <shop@example.test>',
        Destination: {
            ToAddresses: [v2To],
            BccAddresses: [address('ses2-bcc')],
        },
        Content: {
            Simple: {
                Subject: {
                    Data: 'Faktura',
                },
                Body: {
                    Html: {
                        Data: '<p>Faktura v příloze</p>',
                    },
                },
                Headers: [{
                    Name: 'X-Order-Id',
                    Value: '1001',
                }],
                Attachments: [{
                    FileName: 'faktura.pdf',
                    ContentType: 'application/pdf',
                    RawContent: pdf,
                }],
            },
        },
        EmailTags: [{
            Name: 'campaign',
            Value: 'invoice',
        }],
    }))
    const v2Message = await received(v2To)

    check(v2Message?.api?.messageId === v2Sent.MessageId && v2Message.attachments[0]?.filename === 'faktura.pdf'
        && v2Message.headers.some(([name, value]) => name.toLowerCase() === 'x-order-id' && value === '1001')
        && v2Message.envelopeTo.includes(address('ses2-bcc')),
    'SES v2 SendEmail keeps attachments, headers and Bcc', v2Message?.api)

    const v2RawTo = address('ses2-raw')

    await sesV2.send(new SendEmailV2Command({
        Content: {
            Raw: {
                Data: Buffer.from(raw.replace(rawTo, v2RawTo)),
            },
        },
    }))
    check((await received(v2RawTo))?.api?.operation === 'SendEmail (raw)', 'SES v2 accepts a raw message')

    const inlineTo = address('ses2-inline')

    await sesV2.send(new SendEmailV2Command({
        FromEmailAddress: 'shop@example.test',
        Destination: {
            ToAddresses: [inlineTo],
        },
        Content: {
            Template: {
                TemplateContent: {
                    Subject: 'Kód {{code}}',
                    Html: '<p>Váš kód je {{code}}</p>',
                },
                TemplateData: JSON.stringify({
                    code: '518204',
                }),
            },
        },
    }))

    const inline = await received(inlineTo)

    check(inline?.subject === 'Kód 518204' && inline.api.template.id === 'inline', 'SES v2 renders inline templates',
        inline?.api)

    await sesV2.send(new CreateEmailTemplateCommand({
        TemplateName: `reset-${run}`,
        TemplateContent: {
            Subject: 'Reset hesla pro {{name}}',
            Html: '<a href="https://app.example.test/reset?t={{token}}">Reset</a>',
        },
    }))

    const bulkV2 = await sesV2.send(new SendBulkEmailCommand({
        FromEmailAddress: 'shop@example.test',
        DefaultContent: {
            Template: {
                TemplateName: `reset-${run}`,
                TemplateData: JSON.stringify({
                    name: 'všichni',
                    token: 'x',
                }),
            },
        },
        BulkEmailEntries: ['a', 'b', 'c'].map((suffix) => ({
            Destination: {
                ToAddresses: [address(`ses2-bulk-${suffix}`)],
            },
            ReplacementEmailContent: {
                ReplacementTemplate: {
                    ReplacementTemplateData: JSON.stringify({
                        name: suffix.toUpperCase(),
                        token: suffix,
                    }),
                },
            },
        })),
    }))
    const v2Bulk = await all('ses2-bulk-')
    const v2BulkDetail = v2Bulk.length === 0 ? null : await api(`/api/messages/${v2Bulk[0].id}`)

    check(bulkV2.BulkEmailEntryResults.length === 3 && v2Bulk.length === 3
        && v2BulkDetail?.api.batch.size === 3 && v2Bulk.some((message) => message.subject === 'Reset hesla pro B'),
    'SES v2 SendBulkEmail stores each entry with its batch', bulkV2.BulkEmailEntryResults)

    const v2Bad = await failure(() => v2('wrong').send(new SendEmailV2Command({
        FromEmailAddress: 'shop@example.test',
        Destination: {
            ToAddresses: [address('ses2-bad')],
        },
        Content: {
            Simple: {
                Subject: {
                    Data: 'x',
                },
                Body: {
                    Text: {
                        Data: 'x',
                    },
                },
            },
        },
    })))

    check(v2Bad?.name === 'InvalidSignatureException' && v2Bad.status === 403, 'SES v2 verifies the SigV4 signature',
        v2Bad)

    await withFaults('SES v2', () => sesV2.send(new SendEmailV2Command({
        FromEmailAddress: 'shop@example.test',
        Destination: {
            ToAddresses: [address('ses2-fault')],
        },
        Content: {
            Simple: {
                Subject: {
                    Data: 'x',
                },
                Body: {
                    Text: {
                        Data: 'x',
                    },
                },
            },
        },
    })), {
        auth: (error) => error.name === 'UnrecognizedClientException',
        tempfail: (error) => error.name === 'TooManyRequestsException',
        reject: (error) => error.name === 'MessageRejected',
    })
}

const mailgun = async () => {
    const client = (key = keys.mailgun) => new Mailgun(FormData).client({
        username: 'api',
        key,
        url: base,
    })
    const mg = client()
    const to = address('mailgun-simple')
    const sent = await mg.messages.create('mg.example.test', {
        from: 'Shop <shop@mg.example.test>',
        to: [to],
        subject: 'Mailgun zpráva',
        html: '<p>Obrázek <img src="cid:logo.png"></p>',
        text: 'Zpráva',
        attachment: [{
            filename: 'invoice.pdf',
            data: pdf,
        }],
        inline: [{
            filename: 'logo.png',
            data: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==',
                'base64'),
        }],
        'o:tag': ['welcome', 'onboarding'],
        'v:user-id': '42',
        'h:X-Custom': 'yes',
        'h:Reply-To': 'help@example.test',
    })
    const message = await received(to)

    check(message?.channel === 'mailgun' && message.api.messageId === sent.id && sent.status === 200,
        'Mailgun messages.create is stored with the returned id', [sent, message?.api])
    check(message?.api?.tags.join(',') === 'welcome,onboarding' && message.api.metadata['user-id'] === '42'
        && message.attachments.length === 2 && message.replyTo[0]?.address === 'help@example.test',
    'Mailgun keeps tags, variables, attachments, inline images and Reply-To', message?.api)

    const templateTo = address('mailgun-template')

    await mg.messages.create('mg.example.test', {
        from: 'shop@mg.example.test',
        to: templateTo,
        subject: 'Šablona',
        template: 'order-confirmation',
        't:version': 'v2',
        't:variables': JSON.stringify({
            order: 1001,
        }),
    })

    const templated = await received(templateTo)

    check(templated?.api?.template?.id === 'order-confirmation @ v2' && templated.api.template.variables.order === 1001,
        'Mailgun keeps the template and its variables', templated?.api?.template)

    await mg.messages.create('mg.example.test', {
        from: 'shop@mg.example.test',
        to: [address('mailgun-batch-a'), address('mailgun-batch-b')],
        subject: 'Ahoj %recipient.name%',
        text: 'Kód %recipient.code%',
        'recipient-variables': JSON.stringify({
            [address('mailgun-batch-a')]: {
                name: 'Aleš',
                code: 'A1',
            },
            [address('mailgun-batch-b')]: {
                name: 'Bára',
                code: 'B2',
            },
        }),
    })

    const batch = await all('mailgun-batch-')

    check(batch.length === 2 && batch.some((entry) => entry.subject === 'Ahoj Bára'),
        'Mailgun batch sending with recipient-variables stores one message per recipient',
        batch.map((entry) => entry.subject))

    const mimeTo = address('mailgun-mime')

    await mg.messages.create('mg.example.test', {
        to: mimeTo,
        message: `From: shop@mg.example.test\r\nTo: ${mimeTo}\r\nSubject: MIME\r\n\r\nHello`,
    })
    check((await received(mimeTo))?.api?.operation === 'messages.mime', 'Mailgun accepts MIME messages')

    const bad = await failure(() => client('wrong').messages.create('mg.example.test', {
        from: 'shop@mg.example.test',
        to: address('mailgun-bad'),
        subject: 'x',
        text: 'x',
    }))

    check(bad?.status === 401, 'Mailgun rejects a wrong API key', bad)

    await withFaults('Mailgun', () => mg.messages.create('mg.example.test', {
        from: 'shop@mg.example.test',
        to: address('mailgun-fault'),
        subject: 'x',
        text: 'x',
    }), {
        auth: (error) => error.status === 401,
        tempfail: (error) => error.status === 429,
        reject: (error) => error.status === 400,
    })
}

const postmarkTests = async () => {
    const client = (token = keys.postmark) => new postmark.ServerClient(token, {
        useHttps: false,
        requestHost: host,
    })
    const pm = client()
    const to = address('postmark-simple')
    const sent = await pm.sendEmail({
        From: 'shop@example.test',
        To: to,
        Subject: 'Postmark',
        HtmlBody: '<p>Ahoj</p>',
        TextBody: 'Ahoj',
        Tag: 'welcome',
        Metadata: {
            userId: '42',
        },
        MessageStream: 'outbound',
        Attachments: [{
            Name: 'invoice.pdf',
            Content: pdf.toString('base64'),
            ContentType: 'application/pdf',
            ContentID: null,
        }],
    })
    const message = await received(to)

    check(sent.ErrorCode === 0 && message?.api?.messageId === sent.MessageID && message.channel === 'postmark',
        'Postmark sendEmail is stored with the returned MessageID', [sent, message?.api])
    check(message?.api?.tags[0] === 'welcome' && message.api.metadata.userId === '42'
        && message.attachments[0]?.filename === 'invoice.pdf', 'Postmark keeps tag, metadata and attachments',
    message?.api)

    const templateTo = address('postmark-template')

    await pm.sendEmailWithTemplate({
        From: 'shop@example.test',
        To: templateTo,
        TemplateAlias: 'welcome',
        TemplateModel: {
            name: 'Jana',
        },
    })
    check((await received(templateTo))?.api?.template?.variables?.name === 'Jana',
        'Postmark keeps the template alias and model')

    const batch = await pm.sendEmailBatch(['a', 'b'].map((suffix) => ({
        From: 'shop@example.test',
        To: address(`postmark-batch-${suffix}`),
        Subject: `Batch ${suffix}`,
        TextBody: 'x',
    })))

    check(batch.length === 2 && (await all('postmark-batch-')).length === 2, 'Postmark sendEmailBatch stores each message')

    const templateBatch = await pm.sendEmailBatchWithTemplates(['a', 'b'].map((suffix) => ({
        From: 'shop@example.test',
        To: address(`postmark-tbatch-${suffix}`),
        TemplateId: 12345,
        TemplateModel: {
            suffix,
        },
    })))

    check(templateBatch.length === 2 && (await all('postmark-tbatch-')).length === 2,
        'Postmark sendEmailBatchWithTemplates stores each message')

    const bad = await failure(() => client('wrong').sendEmail({
        From: 'shop@example.test',
        To: address('postmark-bad'),
        Subject: 'x',
        TextBody: 'x',
    }))

    check(bad?.status === 401, 'Postmark rejects a wrong server token', bad)

    await withFaults('Postmark', () => pm.sendEmail({
        From: 'shop@example.test',
        To: address('postmark-fault'),
        Subject: 'x',
        TextBody: 'x',
    }), {
        auth: (error) => error.status === 401,
        tempfail: (error) => error.status === 429,
        reject: (error) => error.status === 422 && error.name === 'InactiveRecipientsError',
    })
}

const sendgridTests = async () => {
    const use = (key) => {
        sendgridClient.setApiKey(key)
        sendgridClient.setDefaultRequest('baseUrl', base)
        sendgrid.setClient(sendgridClient)
    }

    use(keys.sendgrid)

    const to = address('sendgrid-simple')
    const [response] = await sendgrid.send({
        to,
        from: {
            email: 'shop@example.test',
            name: 'Shop',
        },
        subject: 'SendGrid',
        html: '<p>Ahoj</p>',
        text: 'Ahoj',
        categories: ['welcome'],
        customArgs: {
            userId: '42',
        },
        attachments: [{
            content: pdf.toString('base64'),
            filename: 'invoice.pdf',
            type: 'application/pdf',
            disposition: 'attachment',
        }],
    })
    const message = await received(to)

    check(response.statusCode === 202 && message?.api?.messageId.startsWith(response.headers['x-message-id']),
        'SendGrid send answers 202 with X-Message-Id', [response.statusCode, response.headers['x-message-id']])
    check(message?.api?.tags[0] === 'welcome' && message.api.metadata.userId === '42'
        && message.attachments[0]?.filename === 'invoice.pdf', 'SendGrid keeps categories, custom args and attachments',
    message?.api)

    await sendgrid.send({
        from: 'shop@example.test',
        templateId: 'd-0123456789abcdef',
        personalizations: ['a', 'b'].map((suffix) => ({
            to: address(`sendgrid-batch-${suffix}`),
            dynamicTemplateData: {
                name: suffix,
            },
        })),
    })

    const batch = await all('sendgrid-batch-')
    const detail = batch.length === 0 ? null : await api(`/api/messages/${batch[0].id}`)

    check(batch.length === 2 && detail?.api.template.id === 'd-0123456789abcdef' && detail.api.batch.size === 2,
        'SendGrid stores each personalization with the dynamic template data', detail?.api)

    use('SG.wrong')

    const bad = await failure(() => sendgrid.send({
        to: address('sendgrid-bad'),
        from: 'shop@example.test',
        subject: 'x',
        text: 'x',
    }))

    check(bad?.status === 401, 'SendGrid rejects a wrong API key', bad)
    use(keys.sendgrid)

    await withFaults('SendGrid', () => sendgrid.send({
        to: address('sendgrid-fault'),
        from: 'shop@example.test',
        subject: 'x',
        text: 'x',
    }), {
        auth: (error) => error.status === 401,
        tempfail: (error) => error.status === 429,
        reject: (error) => error.status === 400,
    })
}

const brevoTests = async () => {
    const client = (apiKey = keys.brevo) => new BrevoClient({
        apiKey,
        baseUrl: `${base}/v3`,
        maxRetries: 0,
    })
    const brevo = client()
    const to = address('brevo-simple')
    const sent = await brevo.transactionalEmails.sendTransacEmail({
        sender: {
            name: 'Shop',
            email: 'shop@example.test',
        },
        to: [{
            email: to,
            name: 'Jana',
        }],
        subject: 'Ahoj {{params.name}}',
        htmlContent: '<p>Ahoj {{ params.name }}</p>',
        params: {
            name: 'Jano',
        },
        tags: ['welcome'],
        headers: {
            'X-Order-Id': '1001',
        },
        attachment: [{
            name: 'invoice.pdf',
            content: pdf.toString('base64'),
        }],
    })
    const message = await received(to)

    check(message?.api?.messageId === sent.messageId && message.subject === 'Ahoj Jano' && message.channel === 'brevo',
        'Brevo sendTransacEmail is stored with the returned messageId and params', [sent, message?.subject])
    check(message?.api?.tags[0] === 'welcome' && message.attachments[0]?.filename === 'invoice.pdf',
        'Brevo keeps tags and attachments', message?.api)

    const versions = await brevo.transactionalEmails.sendTransacEmail({
        sender: {
            email: 'shop@example.test',
        },
        subject: 'Verze {{params.v}}',
        htmlContent: '<p>{{params.v}}</p>',
        messageVersions: ['a', 'b'].map((suffix) => ({
            to: [{
                email: address(`brevo-batch-${suffix}`),
            }],
            params: {
                v: suffix,
            },
        })),
    })

    check(versions.messageIds?.length === 2 && (await all('brevo-batch-')).length === 2,
        'Brevo messageVersions store one message per version', versions)

    const templateTo = address('brevo-template')

    await brevo.transactionalEmails.sendTransacEmail({
        templateId: 7,
        to: [{
            email: templateTo,
        }],
        params: {
            order: 1001,
        },
    })
    check((await received(templateTo))?.api?.template?.id === '7', 'Brevo keeps the template id and params')

    const bad = await failure(() => client('wrong').transactionalEmails.sendTransacEmail({
        sender: {
            email: 'shop@example.test',
        },
        to: [{
            email: address('brevo-bad'),
        }],
        subject: 'x',
        textContent: 'x',
    }))

    check(bad?.status === 401, 'Brevo rejects a wrong API key', bad)

    await withFaults('Brevo', () => brevo.transactionalEmails.sendTransacEmail({
        sender: {
            email: 'shop@example.test',
        },
        to: [{
            email: address('brevo-fault'),
        }],
        subject: 'x',
        textContent: 'x',
    }), {
        auth: (error) => error.status === 401,
        tempfail: (error) => error.status === 429,
        reject: (error) => error.status === 400,
    })
}

const ecomailTests = async () => {
    const to = address('ecomail-fetch')
    const response = await fetch(`${base}/transactional/send-message`, {
        method: 'POST',
        headers: {
            key: 'ecomail-example',
            'content-type': 'application/json',
        },
        body: JSON.stringify({
            message: {
                subject: 'Objednávka *|order|*',
                from_name: 'Shop',
                from_email: 'shop@example.test',
                html: '<p>*|order|*</p>',
                to: [{
                    email: to,
                }],
                global_merge_vars: [{
                    name: 'order',
                    content: '1001',
                }],
            },
        }),
    })
    const body = await response.json()
    const message = await received(to)

    check(response.status === 200 && body.results.total_accepted_recipients === 1
        && message?.subject === 'Objednávka 1001', 'Ecomail without a library (fetch) is stored', body)
}

const suites = {
    ses,
    mailgun,
    postmark: postmarkTests,
    sendgrid: sendgridTests,
    brevo: brevoTests,
    ecomail: ecomailTests,
}

for (const [name, suite] of Object.entries(suites)) {
    console.log(`# ${name}`)

    try {
        await suite()
    } catch (error) {
        failures++
        console.log(`not ok - ${name} crashed: ${error.stack}`)
    }
}

await faults('off')
console.log(failures === 0 ? '# all JavaScript SDK checks passed' : `# ${failures} JavaScript SDK checks failed`)
process.exit(failures === 0 ? 0 : 1)
