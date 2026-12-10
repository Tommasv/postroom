import { createPostroom } from './app.js'
import { loadConfig } from './config.js'

const config = loadConfig()
const postroom = createPostroom(config)

await postroom.start()

console.log(`Postroom: SMTP on ${config.hostname}:${config.smtpPort}${config.smtpStarttls ? ' (STARTTLS)' : ''}`
    + `${config.smtpsPort === null ? '' : `, SMTPS on ${config.hostname}:${config.smtpsPort}`}, web UI and API on `
    + `http://${config.hostname}:${config.httpPort}${config.auth === null ? '' : ' (password protected)'}. `
    + 'Messages are stored locally and never delivered.')

const shutdown = async () => {
    await postroom.stop()
    process.exit(0)
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
