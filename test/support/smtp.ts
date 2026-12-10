import { connect, type Socket } from 'node:net'
import { connect as tlsConnect, type TLSSocket } from 'node:tls'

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
    const boundary = 'b1_postroom_test'
    const alternative = 'b2_postroom_test'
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

export type SecureOptions = {
    port: number
    host: string
    mode: 'starttls' | 'implicit'
    ca: string
    servername: string
}

export type SecureResult = {
    /** Replies before the connection was encrypted (STARTTLS only). */
    plain: string[]
    transcript: string[]
    authorized: boolean
}

const lineReader = (socket: Socket) => {
    const lines: string[] = []
    let buffer = ''
    let wake: (() => void) | null = null
    const onData = (chunk: Buffer | string) => {
        buffer += chunk.toString()

        for (let index = buffer.indexOf('\r\n'); index !== -1; index = buffer.indexOf('\r\n')) {
            lines.push(buffer.slice(0, index))
            buffer = buffer.slice(index + 2)
        }

        wake?.()
    }

    socket.on('data', onData)

    return {
        reply: async (): Promise<string[]> => {
            const reply: string[] = []

            for (;;) {
                while (lines.length === 0) {
                    await new Promise<void>((resolve) => {
                        wake = resolve
                    })
                }

                const line = lines.shift() ?? ''

                reply.push(line)

                if (! /^\d{3}-/.test(line)) {
                    if (/^[45]/.test(line)) {
                        throw new Error(`SMTP error: ${line}`)
                    }

                    return reply
                }
            }
        },
        detach: () => socket.off('data', onData),
    }
}

/** Sends a message over STARTTLS or implicit TLS and verifies the server certificate against `ca`. */
export const sendSmtpSecure = async (options: SecureOptions, from: string, to: string[], data: string):
    Promise<SecureResult> => {
    const plain: string[] = []
    let socket: TLSSocket

    if (options.mode === 'starttls') {
        const raw = connect(options.port, options.host)
        const reader = lineReader(raw)

        plain.push(...await reader.reply())
        raw.write('EHLO test.example\r\n')
        plain.push(...await reader.reply())
        raw.write('STARTTLS\r\n')
        plain.push(...await reader.reply())
        reader.detach()
        socket = tlsConnect({
            socket: raw,
            ca: options.ca,
            servername: options.servername,
        })
    } else {
        socket = tlsConnect({
            port: options.port,
            host: options.host,
            ca: options.ca,
            servername: options.servername,
        })
    }

    await new Promise<void>((resolve, reject) => {
        socket.once('secureConnect', resolve)
        socket.once('error', reject)
    })

    const reader = lineReader(socket)
    const transcript: string[] = []

    if (options.mode === 'implicit') {
        transcript.push(...await reader.reply())
    }

    for (const command of [
        'EHLO test.example',
        `MAIL FROM:<${from}>`,
        ...to.map((recipient) => `RCPT TO:<${recipient}>`),
        'DATA',
        `${data.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..')}\r\n.`,
    ]) {
        socket.write(`${command}\r\n`)
        transcript.push(...await reader.reply())
    }

    socket.end('QUIT\r\n')

    return {
        plain,
        transcript,
        authorized: socket.authorized,
    }
}
