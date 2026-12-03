import { randomUUID } from 'node:crypto'

export const looksLikeHtml = (head: string): boolean => {
    const firstBlock = head.split(/\r?\n\r?\n/)[0] ?? ''

    return ! /^[\w-]+:[ \t]/m.test(firstBlock) && /<(!doctype|html|head|body|table|div|p)\b/i.test(head)
}

export const htmlToMessage = (html: string, fallbackSubject = 'Imported HTML'): Buffer => {
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1].replace(/\s+/g, ' ').trim() ?? ''
    const subject = title === '' ? fallbackSubject : title
    const lines = [
        'From: Deadletter import <import@deadletter.local>',
        'To: preview@deadletter.local',
        `Subject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=`,
        `Date: ${new Date().toUTCString()}`,
        `Message-ID: <${randomUUID()}@deadletter.local>`,
        'MIME-Version: 1.0',
        'Content-Type: text/html; charset=utf-8',
        'Content-Transfer-Encoding: base64',
        '',
        Buffer.from(html).toString('base64').replace(/.{1,76}/g, '$&\r\n'),
    ]

    return Buffer.from(lines.join('\r\n'))
}
