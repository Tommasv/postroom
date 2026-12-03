import { createDeadletter } from './app.js'
import { loadConfig } from './config.js'

const config = loadConfig()
const deadletter = createDeadletter(config)

await deadletter.start()

console.log(`Deadletter: SMTP on ${config.hostname}:${config.smtpPort}, web UI and API on `
    + `http://${config.hostname}:${config.httpPort}${config.auth === null ? '' : ' (password protected)'}. `
    + 'Messages are stored locally and never delivered.')

const shutdown = async () => {
    await deadletter.stop()
    process.exit(0)
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
