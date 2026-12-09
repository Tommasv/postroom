import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { chromium } from 'playwright'

const base = process.env.POSTROOM_URL ?? 'http://localhost:8025'
const smtp = new URL(`smtp://${process.env.POSTROOM_SMTP ?? 'localhost:1025'}`)
const out = process.env.DEMO_OUTPUT ?? join(process.cwd(), 'out')
const emails = join(import.meta.dirname, 'emails')
const project = 'shop'
const shop = 'Fernwood & Co.'
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const crcTable = Array.from({
    length: 256,
}, (_, n) => {
    let c = n

    for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }

    return c >>> 0
})

const crc32 = (buffer) => {
    let c = 0xffffffff

    for (const byte of buffer) {
        c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
    }

    return (c ^ 0xffffffff) >>> 0
}

const chunk = (type, data) => {
    const length = Buffer.alloc(4)
    const crc = Buffer.alloc(4)
    const body = Buffer.concat([Buffer.from(type), data])

    length.writeUInt32BE(data.length)
    crc.writeUInt32BE(crc32(body))

    return Buffer.concat([length, body, crc])
}

const png = (width, height, pixel) => {
    const header = Buffer.alloc(13)
    const rows = []

    header.writeUInt32BE(width, 0)
    header.writeUInt32BE(height, 4)
    header.set([8, 2, 0, 0, 0], 8)

    for (let y = 0; y < height; y++) {
        const row = Buffer.alloc(1 + width * 3)

        for (let x = 0; x < width; x++) {
            row.set(pixel(x / width, y / height), 1 + x * 3)
        }

        rows.push(row)
    }

    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', header),
        chunk('IDAT', deflateSync(Buffer.concat(rows))),
        chunk('IEND', Buffer.alloc(0)),
    ])
}

const mix = (from, to, t) => from.map((value, index) => Math.round(value + (to[index] - value) * t))

const swatch = (from, to) => png(128, 128, (x, y) => mix(from, to, (x + y) / 2))

const logo = png(96, 96, (x, y) => ((x - 0.5) ** 2 + (y - 0.5) ** 2 < 0.2 ? mix([63, 120, 102], [36, 73, 63], y)
    : [243, 239, 232]))

const sendSmtp = (from, to, data) => new Promise((resolve, reject) => {
    const socket = connect(Number(smtp.port), smtp.hostname)
    const commands = [
        'EHLO shop.example.test',
        `MAIL FROM:<${from}>`,
        `RCPT TO:<${to}>`,
        'DATA',
        `${data.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..')}\r\n.`,
        'QUIT',
    ]
    let buffer = ''

    socket.setEncoding('utf8')
    socket.on('data', (text) => {
        buffer += text

        while (buffer.includes('\r\n')) {
            const line = buffer.slice(0, buffer.indexOf('\r\n'))

            buffer = buffer.slice(line.length + 2)

            if (/^\d{3}-/.test(line)) {
                continue
            }

            if (/^[45]/.test(line)) {
                socket.end()
                reject(new Error(line))

                return
            }

            const next = commands.shift()

            if (next !== undefined) {
                socket.write(`${next}\r\n`)
            }
        }
    })
    socket.on('error', reject)
    socket.on('close', resolve)
})

const base64 = (buffer) => buffer.toString('base64').replace(/.{76}/g, '$&\r\n')

const mime = ({ from, to, subject, html, text, images = {} }) => {
    const related = 'related_fernwood'
    const alternative = 'alternative_fernwood'

    return [
        `From: ${from}`,
        `To: ${to}`,
        `Subject: ${subject}`,
        `Date: ${new Date().toUTCString()}`,
        `Message-ID: <${Date.now().toString(36)}@shop.example.test>`,
        'MIME-Version: 1.0',
        `X-Postroom-Project: ${project}`,
        `Content-Type: multipart/related; boundary="${related}"`,
        '',
        `--${related}`,
        `Content-Type: multipart/alternative; boundary="${alternative}"`,
        '',
        `--${alternative}`,
        'Content-Type: text/plain; charset=utf-8',
        'Content-Transfer-Encoding: base64',
        '',
        base64(Buffer.from(text)),
        `--${alternative}`,
        'Content-Type: text/html; charset=utf-8',
        'Content-Transfer-Encoding: base64',
        '',
        base64(Buffer.from(html)),
        `--${alternative}--`,
        ...Object.entries(images).flatMap(([name, content]) => [
            `--${related}`,
            `Content-Type: image/png; name="${name}.png"`,
            'Content-Transfer-Encoding: base64',
            `Content-Disposition: inline; filename="${name}.png"`,
            `Content-ID: <${name}@fernwood.example.test>`,
            '',
            base64(content),
        ]),
        `--${related}--`,
        '',
    ].join('\r\n')
}

const html = (name) => readFileSync(join(emails, `${name}.html`), 'utf8')

const post = async (path, headers, body) => {
    const response = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: {
            'X-Postroom-Project': project,
            ...headers,
        },
        body,
    })

    if (! response.ok) {
        throw new Error(`${path}: ${response.status} ${await response.text()}`)
    }
}

const json = (path, headers, body) => post(path, {
    'Content-Type': 'application/json',
    ...headers,
}, JSON.stringify(body))

const sendOrderConfirmation = () => sendSmtp('orders@shop.example.test', 'elena.marsh@example.test', mime({
    from: `"${shop}" <orders@shop.example.test>`,
    to: '"Elena Marsh" <elena.marsh@example.test>',
    subject: 'Thanks for your order #10482',
    html: html('order-confirmation'),
    text: 'Thanks for your order, Elena. Order #10482: linen apron, stoneware mug set, beeswax candles. '
        + 'Total €116.00. Track it at https://shop.example.test/orders/10482',
    images: {
        logo,
        apron: swatch([168, 188, 160], [111, 140, 112]),
        mugs: swatch([226, 214, 196], [176, 150, 124]),
        candles: swatch([240, 205, 120], [214, 158, 66]),
    },
}))

const seed = async () => {
    await sendSmtp('hello@shop.example.test', 'priya.raman@example.test', mime({
        from: `"${shop}" <hello@shop.example.test>`,
        to: '"Priya Raman" <priya.raman@example.test>',
        subject: 'Welcome to Fernwood & Co.',
        html: html('welcome'),
        text: 'Welcome, Priya. Your account is ready. Use HELLO10 for 10 % off your first order: '
            + 'https://shop.example.test/new-in',
    }))
    await json('/email', {
        'X-Postmark-Server-Token': 'demo-server-token',
    }, {
        From: `${shop} <billing@shop.example.test>`,
        To: 'Leo Hartmann <leo.hartmann@example.test>',
        Subject: 'Invoice FW-2026-0412',
        HtmlBody: html('invoice'),
        TextBody: 'Hi Leo, your invoice for order #10475 is attached. Amount paid: €72.50.',
        Tag: 'invoice',
        Metadata: {
            order: '10475',
        },
        Headers: [{
            Name: 'X-Postroom-Project',
            Value: project,
        }],
        Attachments: [{
            Name: 'FW-2026-0412.pdf',
            Content: Buffer.from('%PDF-1.4\n% Fernwood & Co. demo invoice\n').toString('base64'),
            ContentType: 'application/pdf',
        }],
        MessageStream: 'outbound',
    })
    await json('/v3/mail/send', {
        Authorization: 'Bearer SG.demo',
    }, {
        personalizations: [{
            to: [{
                email: 'oskar.brandt@example.test',
                name: 'Oskar Brandt',
            }],
        }],
        from: {
            email: 'security@shop.example.test',
            name: shop,
        },
        subject: 'Your password reset code',
        content: [{
            type: 'text/plain',
            value: 'Hi Oskar, your code is 482 913. Or open https://shop.example.test/reset?token=7f3a9c',
        }, {
            type: 'text/html',
            value: html('password-reset'),
        }],
        headers: {
            'X-Postroom-Project': project,
        },
        categories: ['password-reset'],
    })
    await json('/v3/smtp/email', {
        'api-key': 'xkeysib-demo',
    }, {
        sender: {
            name: shop,
            email: 'news@shop.example.test',
        },
        to: [{
            email: 'nora.ellis@example.test',
            name: 'Nora Ellis',
        }],
        subject: 'The winter collection is here ❄️',
        htmlContent: html('winter-collection'),
        tags: ['newsletter'],
        headers: {
            'X-Postroom-Project': project,
        },
    })
    await post('/sms/json', {
        'Content-Type': 'application/x-www-form-urlencoded',
    }, new URLSearchParams({
        api_key: 'demo',
        api_secret: 'demo',
        from: 'Fernwood',
        to: '447700900123',
        text: 'Fernwood & Co.: your order #10482 is on its way! Track it here: https://shop.example.test/t/10482 – '
            + 'arrives Thursday “before noon”.',
    }))
    await json('/v1/projects/fernwood/messages:send', {
        Authorization: 'Bearer demo',
    }, {
        message: {
            token: 'fcm-demo-device-token',
            notification: {
                title: 'Your order has shipped 📦',
                body: 'Order #10482 is on its way and should arrive on Thursday before noon. Tap to follow the '
                    + 'courier live.',
            },
            data: {
                order: '10482',
            },
        },
    })
}

const ready = async () => {
    for (let attempt = 0; attempt < 60; attempt++) {
        try {
            if ((await fetch(`${base}/api/health`)).ok) {
                return
            }
        } catch {
            // Postroom is still starting.
        }

        await wait(500)
    }

    throw new Error(`Postroom is not reachable at ${base}`)
}

const latest = async (query) => {
    const response = await fetch(`${base}/api/messages?query=${encodeURIComponent(query)}&limit=1`)
    const { messages } = await response.json()

    return messages[0].id
}

const terminal = `<!DOCTYPE html>
<html><head><style>
    body { margin: 0; display: grid; grid-template-rows: 64px 1fr; height: 100vh; background: #111827;
        font-family: ui-monospace, Menlo, monospace; }
    #term { color: #e5e7eb; font-size: 16px; padding: 0 24px; display: flex; align-items: center; gap: 12px; }
    #term .prompt { color: #34d399; }
    #term .done { color: #93c5fd; }
    iframe { border: 0; width: 100%; height: 100%; background: #fff; }
</style></head>
<body><div id="term"><span class="prompt">shop $</span><span id="cmd"></span></div>
<iframe src="${base}/"></iframe></body></html>`

const shoot = async (page, name, theme) => {
    await wait(400)
    await page.screenshot({
        path: join(out, `${name}-${theme}.png`),
    })
}

const screenshots = async (browser, theme) => {
    const context = await browser.newContext({
        viewport: {
            width: 1440,
            height: 900,
        },
        deviceScaleFactor: 2,
        colorScheme: theme,
    })
    const page = await context.newPage()
    const order = await latest('subject:10482')

    await page.goto(`${base}/messages/${order}`)
    await page.getByRole('button', {
        name: /^Compatibility/,
    }).click()
    await page.getByText('Outlook for Windows (classic)').first().waitFor()
    await shoot(page, 'compatibility', theme)

    await page.getByRole('button', {
        name: /^HTML/,
    }).click()
    await page.locator('.marker').first().waitFor()
    await shoot(page, 'html-findings', theme)

    await page.getByRole('button', {
        name: /^Preview/,
    }).click()
    await page.getByLabel('Client').selectOption('outlook-windows')
    await shoot(page, 'outlook-preview', theme)

    await page.getByRole('button', {
        name: /^Compatibility/,
    }).click()
    await page.getByRole('button', {
        name: 'Fix for Outlook',
    }).first().click()
    await page.getByRole('heading', {
        name: 'Fix for Outlook',
    }).waitFor()
    await shoot(page, 'outlook-fix', theme)
    await page.keyboard.press('Escape')

    await page.goto(`${base}/messages/${await latest('is:sms')}`)
    await shoot(page, 'sms', theme)

    await page.goto(`${base}/messages/${await latest('is:push')}`)
    await shoot(page, 'push', theme)

    await context.close()
}

const animation = async (browser) => {
    const video = join(out, 'video')
    const context = await browser.newContext({
        viewport: {
            width: 1280,
            height: 760,
        },
        colorScheme: 'light',
        recordVideo: {
            dir: video,
            size: {
                width: 1280,
                height: 760,
            },
        },
    })
    const page = await context.newPage()

    await page.setContent(terminal)
    const inbox = page.frameLocator('iframe')

    await inbox.getByText('Your order has shipped').first().waitFor()
    await wait(300)
    for (const character of 'php bin/console app:checkout --order 10482') {
        await page.locator('#cmd').evaluate((element, text) => {
            element.textContent += text
        }, character)
        await wait(35)
    }

    await wait(250)
    await sendOrderConfirmation()
    await page.locator('#term').evaluate((element) => {
        element.insertAdjacentHTML('beforeend', '<span class="done">✓ order placed, confirmation email sent</span>')
    })
    await inbox.getByText('Thanks for your order #10482').first().waitFor()
    await wait(1200)
    await inbox.getByText('Thanks for your order #10482').first().click()
    await wait(1000)
    await inbox.getByRole('button', {
        name: /^Compatibility/,
    }).click()
    await wait(1800)
    await page.mouse.move(700, 500)
    await page.mouse.wheel(0, 420)
    await wait(1400)
    await context.close()

    const [file] = readdirSync(video)

    renameSync(join(video, file), join(out, 'demo.webm'))
    rmSync(video, {
        recursive: true,
    })
}

mkdirSync(out, {
    recursive: true,
})
await ready()
await fetch(`${base}/api/messages`, {
    method: 'DELETE',
})
await seed()

const browser = await chromium.launch()

await animation(browser)

for (const theme of ['light', 'dark']) {
    await screenshots(browser, theme)
}

await browser.close()

execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(out, 'demo.webm'), '-vf',
    'fps=12,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer',
    join(out, 'demo.gif')])
rmSync(join(out, 'demo.webm'))

for (const file of readdirSync(out).filter((name) => name.endsWith('.png'))) {
    execFileSync('pngquant', ['--force', '--skip-if-larger', '--quality=70-90', '--ext', '.png', join(out, file)])
}

console.log(`Screenshots and animation written to ${out}`)
