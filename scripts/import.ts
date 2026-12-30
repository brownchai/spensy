// Usage: ./spensy import <file.json>
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { openDb, UserError } from '../server/db.ts'
import { review, stage } from '../server/imports.ts'

const file = process.argv[2]
if (!file) { console.error('Usage: ./spensy import <file.json>'); process.exit(1) }
const db = openDb()
try {
  const id = stage(db, JSON.parse(readFileSync(file, 'utf8')), basename(file, '.json'))
  const { rows } = review(db, id)
  const n = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).length
  console.log(`${rows.length} rows are ready to review. Nothing has been added to your records yet.`)
  console.log(`  Likely duplicates:   ${n(r => r.duplicate === 'likely')}`)
  console.log(`  Possible duplicates: ${n(r => r.duplicate === 'possible')}`)
  console.log(`  Without a category:  ${n(r => r.payload.kind === 'expense' && !r.payload.category_id)}`)
  const accounts = [...new Set(rows.filter(r => r.new_account).map(r => r.payload.account))]
  if (accounts.length) console.log(`  New accounts:        ${accounts.join(', ')}`)
  console.log(`Review them at http://127.0.0.1:${process.env.SPENSY_PORT ?? 4830}/import/${id}`)
} catch (e) {
  console.error(e instanceof UserError || e instanceof SyntaxError ? e.message : e)
  process.exitCode = 1
} finally { db.close() }
