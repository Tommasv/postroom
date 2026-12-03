import { connect } from 'node:net'

export type Attachment = {
    filename: string
    contentType: string
    content: Buffer
    cid?: string
}

export type BuildOptions = {
    from?: string
    fromName?: string
    to?: string[]
    subject?: string
    html?: string
    text?: string
    attachments?: Attachment[]
    headers?: Record<string, string>
}

const wrap = (value: string): string => value.replace(/.{1,76}/g, '$&\r\n').trimEnd()

export const buildMessage = (options: BuildOptions): string => {
    const boundary = 'b1_deadletter_test'
    const alternative = 'b2_deadletter_test'
    const to = options.to ?? ['recipient@example.test']
    const lines = [
        `From: ${options.fromName ?? 'Sender'} <${options.from ?? 'sender@example.test'}>`,
        `To: ${to.join(', ')}`,
        `Subject: =?UTF-8?B?${Buffer.from(options.subject ?? 'Test message').toString('base64')}?=`,
        'Date: Tue, 01 Dec 2026 10:00:00 +0100',
        `Message-ID: <${Math.random().toString(36).slice(2)}@example.test>`,
        'MIME-Version: 1.0',
        ...Object.entries(options.headers ?? {}).map(([name, value]) => `${name}: ${value}`),
        `Content-Type: multipart/related; boundary="${boundary}"`,
        '',
        `--${boundary}`,
        `Content-Type: multipart/alternative; boundary="${alternative}"`,
        '',
    ]

    if (options.text !== undefined) {
        lines.push(`--${alternative}`, 'Content-Type: text/plain; charset=utf-8',
            'Content-Transfer-Encoding: base64', '',
            wrap(Buffer.from(options.text).toString('base64')))
    }

    if (options.html !== undefined) {
        lines.push(`--${alternative}`, 'Content-Type: text/html; charset=utf-8',
            'Content-Transfer-Encoding: base64', '',
            wrap(Buffer.from(options.html).toString('base64')))
    }

    lines.push(`--${alternative}--`)

    for (const attachment of options.attachments ?? []) {
        lines.push(`--${boundary}`, `Content-Type: ${attachment.contentType}; name="${attachment.filename}"`,
            'Content-Transfer-Encoding: base64',
            attachment.cid === undefined
                ? `Content-Disposition: attachment; filename="${attachment.filename}"`
                : `Content-Disposition: inline; filename="${attachment.filename}"`,
            ...(attachment.cid === undefined ? [] : [`Content-ID: <${attachment.cid}>`]),
            '', wrap(attachment.content.toString('base64')))
    }

    lines.push(`--${boundary}--`, '')

    return lines.join('\r\n')
}

export const sendSmtp = (port: number, host: string, from: string, to: string[], data: string): Promise<string[]> =>
    new Promise((resolve, reject) => {
        const socket = connect(port, host)
        const transcript: string[] = []
        const commands = [
            'EHLO test.example',
            `MAIL FROM:<${from}>`,
            ...to.map((recipient) => `RCPT TO:<${recipient}>`),
            'DATA',
            `${data.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..')}\r\n.`,
            'QUIT',
        ]
        let buffer = ''

        socket.setEncoding('utf8')
        socket.on('data', (chunk: string) => {
            buffer += chunk

            while (/\r\n/.test(buffer)) {
                const index = buffer.indexOf('\r\n')
                const line = buffer.slice(0, index)

                buffer = buffer.slice(index + 2)
                transcript.push(line)

                if (/^\d{3}-/.test(line)) {
                    continue
                }

                if (/^[45]/.test(line)) {
                    socket.end()
                    reject(new Error(`SMTP error: ${line}`))

                    return
                }

                const next = commands.shift()

                if (next !== undefined) {
                    socket.write(`${next}\r\n`)
                }
            }
        })
        socket.on('error', reject)
        socket.on('close', () => resolve(transcript))
    })
