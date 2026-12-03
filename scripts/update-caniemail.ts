import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const response = await fetch('https://www.caniemail.com/api/data.json')

if (! response.ok) {
    throw new Error(`caniemail download failed: ${response.status}`)
}

const data = await response.json() as {
    last_update_date: string
    data: unknown[]
}

writeFileSync(join(process.cwd(), 'resources', 'caniemail.json'), JSON.stringify(data))
console.log(`caniemail data updated: ${data.data.length} features, ${data.last_update_date}`)
