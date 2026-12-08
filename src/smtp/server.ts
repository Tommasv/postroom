import { SMTPServer } from 'smtp-server'
import type { Inbox } from '../inbox.js'

export type SmtpOptions = {
    inbox: Inbox
    maxMessageSize: number
    hostname?: string
}

export const createSmtpServer = (options: SmtpOptions): SMTPServer => new SMTPServer({
    name: options.hostname ?? 'postroom',
    banner: 'Postroom test inbox - messages are stored locally and never delivered',
    secure: false,
    disabledCommands: ['STARTTLS'],
    hideSTARTTLS: true,
    authOptional: true,
    allowInsecureAuth: true,
    authMethods: ['PLAIN', 'LOGIN', 'CRAM-MD5'],
    size: options.maxMessageSize,
    logger: false,
    disableReverseLookup: true,
    onAuth: (auth, _session, callback) => {
        callback(null, {
            user: auth.username ?? 'anonymous',
        })
    },
    onRcptTo: (address, _session, callback) => {
        const fault = options.inbox.faultFor([address.address])

        if (fault?.mode === 'reject') {
            callback(Object.assign(new Error('Mailbox unavailable (simulated by Postroom)'), {
                responseCode: 550,
            }))

            return
        }

        if (fault?.mode === 'auth') {
            callback(Object.assign(new Error('Authentication credentials invalid (simulated by Postroom)'), {
                responseCode: 535,
            }))

            return
        }

        if (fault?.mode === 'tempfail') {
            callback(Object.assign(new Error('Try again later (simulated by Postroom)'), {
                responseCode: 451,
            }))

            return
        }

        callback()
    },
    onData: (stream, session, callback) => {
        const chunks: Buffer[] = []

        stream.on('data', (chunk: Buffer) => {
            chunks.push(chunk)
        })
        stream.on('end', () => {
            if (stream.sizeExceeded) {
                const error = new Error('Message exceeds the maximum size') as Error & {
                    responseCode: number
                }

                error.responseCode = 552
                callback(error)

                return
            }

            const envelopeFrom = session.envelope.mailFrom === false ? '' : session.envelope.mailFrom.address
            const recipients = session.envelope.rcptTo.map((recipient) => recipient.address)
            const delay = options.inbox.faultFor(recipients)?.mode === 'delay' ? options.inbox.faults().delayMs : 0

            setTimeout(() => {
                options.inbox.ingest(Buffer.concat(chunks), {
                    from: envelopeFrom,
                    to: recipients,
                    helo: session.hostNameAppearsAs ?? '',
                    remoteAddress: session.remoteAddress,
                }).then(() => callback(), (error: Error) => callback(error))
            }, delay)
        })
    },
})
