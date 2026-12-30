// Usage: ./spensy restore <backup name>   (run without a name to list backups)
import { copyFileSync, existsSync, renameSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import { backupDir, checkFile, eventBackup, listBackups } from '../server/backup.ts'
import { dbPath, openDb } from '../server/db.ts'

const name = process.argv[2]
if (!name) {
  for (const b of listBackups()) console.log(`${b.name}  ${b.at}  ${(b.size / 1e6).toFixed(1)} MB`)
  process.exit(0)
}
const running = await fetch(`http://127.0.0.1:${process.env.SPENSY_PORT ?? 4830}/api/health`).then(r => r.ok, () => false)
if (running) { console.error('Stop the app first, then restore.'); process.exit(1) }
const source = join(backupDir(), basename(name))
if (!existsSync(source)) { console.error(`No backup called ${name}`); process.exit(1) }
checkFile(source)

const temp = `${dbPath()}.restoring`
copyFileSync(source, temp)
if (existsSync(dbPath())) {
  const db = openDb()
  console.log(`Current data saved first: ${basename(await eventBackup(db, 'restore'))}`)
  db.pragma('wal_checkpoint(TRUNCATE)')
  db.close()
}
for (const suffix of ['-wal', '-shm']) rmSync(dbPath() + suffix, { force: true })
renameSync(temp, dbPath())
const db = openDb()
console.log(`Restored ${name}: ${db.prepare('SELECT count(*) FROM transactions WHERE deleted_at IS NULL').pluck().get()} transactions`)
db.close()
