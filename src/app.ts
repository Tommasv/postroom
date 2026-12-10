import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { SMTPServer } from 'smtp-server'
import { loadCaniemail } from './checks/caniemail.js'
import type { Config } from './config.js'
import { createHttpApp } from './http/app.js'
import { createInbox } from './inbox.js'
import { loadAuthority } from './providers/certificates.js'
import { registerProviders } from './providers/index.js'
import { createMessagingContext, createWebPushSubscriptions } from './providers/messaging.js'
import { createServerCertificates, createTlsApp } from './providers/tls.js'
import { createSettings } from './settings.js'
import { createSmtpServer } from './smtp/server.js'
import { createSourceResolver } from './smtp/source.js'
import { createStore } from './store/store.js'

const packageVersion = (): string => {
    try {
        return (JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
            version: string
        }).version
    } catch {
        return 'dev'
    }
}

const listenSmtp = (server: SMTPServer, port: number, host: string): Promise<void> => new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
        server.off('error', reject)
        resolve()
    })
})

export const createPostroom = (config: Config) => {
    const caniemail = loadCaniemail(config.caniemailPath)
    const store = createStore(config.databasePath)
    const settings = createSettings(store, {
        maxMessages: config.maxMessages,
        maxAgeDays: config.maxAgeMs / (24 * 60 * 60 * 1000),
        extraLocalHosts: [],
        templateFolders: config.templateFolders,
        editorUrl: config.editorUrl,
    }, config.localHosts)
    const inbox = createInbox({
        store,
        caniemail,
        settings,
        resolveSource: createSourceResolver(),
    })
    const authority = loadAuthority(config.databasePath === ':memory:'
        ? null
        : join(dirname(config.databasePath), 'ca'))
    const subscriptions = createWebPushSubscriptions(inbox)
    const messaging = createMessagingContext(inbox, subscriptions)
    const certificates = createServerCertificates(authority, config.tlsHosts)
    const smtp = createSmtpServer({
        inbox,
        maxMessageSize: config.maxMessageSize,
        certificates,
        starttls: config.smtpStarttls,
    })
    const smtps = config.smtpsPort === null ? null : createSmtpServer({
        inbox,
        maxMessageSize: config.maxMessageSize,
        certificates,
        secure: true,
    })
    const http = createHttpApp({
        inbox,
        caniemail,
        settings,
        uiDir: config.uiDir,
        version: packageVersion(),
        smtpPort: config.publishedSmtpPort,
        maxImportSize: config.maxMessageSize,
        auth: config.auth,
        allowedHosts: config.allowedHosts,
        apiKeys: config.apiKeys,
        messaging,
        subscriptions,
        authorityPem: authority.pem,
        tlsPort: config.tlsPort,
    })
    const tls = config.tlsPort === null ? null : createTlsApp(certificates, config.maxMessageSize)

    if (tls !== null) {
        registerProviders(tls, inbox, {
            keys: config.apiKeys,
            maxMessageSize: config.maxMessageSize,
            messaging,
        })
    }

    const pruneTimer = setInterval(() => inbox.prune(), 60 * 60 * 1000)

    pruneTimer.unref()

    return {
        inbox,
        smtp,
        smtps,
        http,
        tls,
        start: async () => {
            await inbox.refreshReports()
            await listenSmtp(smtp, config.smtpPort, config.hostname)

            if (smtps !== null && config.smtpsPort !== null) {
                await listenSmtp(smtps, config.smtpsPort, config.hostname)
            }

            await http.listen({
                port: config.httpPort,
                host: config.hostname,
            })

            if (tls !== null && config.tlsPort !== null) {
                await tls.listen({
                    port: config.tlsPort,
                    host: config.hostname,
                }).catch((error: NodeJS.ErrnoException) => {
                    console.warn(`Postroom: provider APIs over HTTPS are off, port ${config.tlsPort} is not available `
                        + `(${error.code ?? error.message}).`)
                })
            }
        },
        stop: async () => {
            clearInterval(pruneTimer)
            await new Promise<void>((resolve) => smtp.close(() => resolve()))

            if (smtps !== null) {
                await new Promise<void>((resolve) => smtps.close(() => resolve()))
            }

            await http.close()
            await tls?.close()
            store.close()
        },
    }
}
