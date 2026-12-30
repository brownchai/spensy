import { backup, localDate } from '../server/backup.ts'
import { openDb } from '../server/db.ts'

const db = openDb()
console.log(`Backed up to ${await backup(db, `ledger-${localDate()}.db`)}`)
db.close()
