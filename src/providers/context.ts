import MailComposer from 'nodemailer/lib/mail-composer'
import type { Inbox } from '../inbox.js'
import type { Address, ComposedMail, OutgoingMail, ProviderId } from './types.js'

export type ProviderFault = 'auth' | 'reject' | 'limit'

export type ProviderKeys = Partial<Record<ProviderId, string[]>>

export type ProviderContext = {
    deliver: (mail: OutgoingMail) => Promise<string>
    fault: (recipients: string[]) => Promise<ProviderFault | null>
    keys: (provider: ProviderId) => string[] | null
}

const formatAddress = (address: Address) => address.name === undefined || address.name === ''
    ? address.address
    : {
        name: address.name,
        address: address.address,
    }

export const composeMessage = async (mail: ComposedMail, messageId: string): Promise<Buffer> => {
    const composer = new MailComposer({
        from: mail.from === null ? undefined : formatAddress(mail.from),
        to: mail.to.map(formatAddress),
        cc: mail.cc.map(formatAddress),
        replyTo: mail.replyTo.map(formatAddress),
        subject: mail.subject,
        html: mail.html ?? undefined,
        text: mail.text ?? undefined,
        amp: mail.amp ?? undefined,
        messageId,
        date: new Date(),
        headers: mail.headers.map(([key, value]) => ({
            key,
            value,
        })),
        attachments: mail.attachments.map((attachment) => ({
            filename: attachment.filename,
            content: attachment.content,
            contentType: attachment.contentType,
            cid: attachment.cid,
        })),
    })

    return await composer.compile().build()
}

export const createProviderContext = (inbox: Inbox, keys: ProviderKeys): ProviderContext => ({
    deliver: async (outgoing) => {
        const raw = 'raw' in outgoing
            ? outgoing.raw
            : await composeMessage(outgoing.mail, `<${outgoing.meta.messageId.replace(/^<|>$/g, '')}>`)

        return await inbox.ingest(raw, {
            from: outgoing.envelopeFrom,
            to: outgoing.envelopeTo,
            helo: '',
            remoteAddress: outgoing.remoteAddress,
            channel: outgoing.meta.provider,
            meta: outgoing.meta,
        })
    },
    fault: async (recipients) => {
        const fault = inbox.faultFor(recipients)

        if (fault === null) {
            return null
        }

        if (fault.mode === 'delay') {
            await new Promise((resolve) => setTimeout(resolve, fault.delayMs))

            return null
        }

        return fault.mode === 'auth' ? 'auth' : fault.mode === 'reject' ? 'reject' : 'limit'
    },
    keys: (provider) => keys[provider] ?? null,
})
