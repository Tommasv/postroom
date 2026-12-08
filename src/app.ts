import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { loadCaniemail } from './checks/caniemail.js'
import type { Config } from './config.js'
import { createHttpApp } from './http/app.js'
import { createInbox } from './inbox.js'
import { loadAuthority } from './providers/certificates.js'
import { registerProviders } from './providers/index.js'
import { createMessagingContext, createWebPushSubscriptions } from './providers/messaging.js'
import { createTlsApp } from './providers/tls.js'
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
    const smtp = createSmtpServer({
        inbox,
        maxMessageSize: config.maxMessageSize,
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
        apiKeys: config.apiKeys,
        messaging,
        subscriptions,
        authorityPem: authority.pem,
        tlsPort: config.tlsPort,
    })
    const tls = config.tlsPort === null ? null : createTlsApp(authority, config.maxMessageSize, config.tlsHosts)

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
        http,
        tls,
        start: async () => {
            await inbox.refreshReports()
            await new Promise<void>((resolve, reject) => {
                smtp.once('error', reject)
                smtp.listen(config.smtpPort, config.hostname, () => {
                    smtp.off('error', reject)
                    resolve()
                })
            })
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
            await http.close()
            await tls?.close()
            store.close()
        },
    }
}
