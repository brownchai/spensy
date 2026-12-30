import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { join } from 'node:path'
import { createApp } from './app.ts'
import { dailyBackup } from './backup.ts'
import { dbPath, openDb } from './db.ts'

process.chdir(join(import.meta.dirname, '..'))
const port = Number(process.env.SPENSY_PORT ?? 4830)
const db = openDb()
const app = createApp(db, port)
app.use('*', serveStatic({ root: './dist/web' }))
app.get('*', serveStatic({ path: './dist/web/index.html' }))

const runBackup = () => dailyBackup(db).catch(e => console.error('Backup failed:', e))
await runBackup()
setInterval(runBackup, 60 * 60 * 1000).unref()

const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`Spensy is running at http://127.0.0.1:${port}`)
  console.log(`Database: ${dbPath()}`)
})
server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. The app may already be running: http://127.0.0.1:${port}` : e)
  process.exit(1)
})
const stop = () => server.close(() => { db.close(); process.exit(0) })
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
