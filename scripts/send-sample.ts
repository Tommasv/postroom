import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildMessage, sendSmtp } from '../test/support/smtp.js'

const [host, port] = (process.argv[2] ?? 'localhost:1025').split(':')
const html = readFileSync(join(process.cwd(), 'test', 'fixtures', 'newsletter.html'), 'utf8')

await sendSmtp(Number(port), host, 'newsletter@example.test', ['reader@example.test'], buildMessage({
    from: 'newsletter@example.test',
    to: ['reader@example.test'],
    subject: 'Sample newsletter',
    html,
    text: 'Hello',
    attachments: [{
        filename: 'logo.png',
        contentType: 'image/png',
        content: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADBwIAMCbHYQAAAABJRU5E'
            + 'rkJggg==', 'base64'),
        cid: 'logo@example.test',
    }],
}))

console.log(`Sample newsletter sent to ${host}:${port}`)
