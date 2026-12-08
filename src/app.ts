import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadCaniemail } from './checks/caniemail.js'
import type { Config } from './config.js'
import { createHttpApp } from './http/app.js'
import { createInbox } from './inbox.js'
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
    })
    const pruneTimer = setInterval(() => inbox.prune(), 60 * 60 * 1000)

    pruneTimer.unref()

    return {
        inbox,
        smtp,
        http,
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
        },
        stop: async () => {
            clearInterval(pruneTimer)
            await new Promise<void>((resolve) => smtp.close(() => resolve()))
            await http.close()
            store.close()
        },
    }
}
