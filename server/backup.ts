import Database from 'better-sqlite3'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir, type DB } from './db.ts'

export const backupDir = () => join(dataDir(), 'backups')
const DAILY = /^ledger-(\d{4}-\d{2}-\d{2})\.db$/
const EVENT = /^before-.*\.db$/

/** Copy the live database safely, check the copy, then give it its final name. */
export async function backup(db: DB, name: string): Promise<string> {
  mkdirSync(backupDir(), { recursive: true, mode: 0o700 })
  const target = join(backupDir(), name)
  const temp = `${target}.partial`
  await db.backup(temp)
  checkFile(temp)
  renameSync(temp, target)
  prune()
  return target
}

export const eventBackup = (db: DB, event: string) =>
  backup(db, `before-${event}-${new Date().toISOString().replace(/[:.]/g, '-')}.db`)

export async function dailyBackup(db: DB, today = localDate()): Promise<void> {
  const name = `ledger-${today}.db`
  if (!existsSync(join(backupDir(), name))) await backup(db, name)
}

export function localDate(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function checkFile(path: string) {
  const copy = new Database(path, { fileMustExist: true })
  try {
    const result = copy.pragma('integrity_check', { simple: true })
    if (result !== 'ok') throw new Error(`Backup check failed: ${result}`)
    copy.prepare('SELECT count(*) FROM transactions').get()
  } finally {
    copy.close()
  }
}

/** Which daily backups to drop: keep the latest 30, plus the first of each of the last 12 months. */
export function expired(names: string[]): string[] {
  const daily = names.filter(n => DAILY.test(n)).sort()
  const keep = new Set(daily.slice(-30))
  const firsts = new Map<string, string>()
  for (const n of daily) {
    const month = n.slice(7, 14)
    if (!firsts.has(month)) firsts.set(month, n)
  }
  for (const n of [...firsts.values()].slice(-12)) keep.add(n)
  const events = names.filter(n => EVENT.test(n)).sort((a, b) => stamp(a).localeCompare(stamp(b)))
  for (const n of events.slice(-20)) keep.add(n)
  return [...daily, ...events].filter(n => !keep.has(n))
}
const stamp = (n: string) => /\d{4}-\d{2}-\d{2}T.*/.exec(n)?.[0] ?? ''

function prune() {
  for (const n of expired(readdirSync(backupDir()))) rmSync(join(backupDir(), n))
}

export function listBackups() {
  if (!existsSync(backupDir())) return []
  return readdirSync(backupDir())
    .filter(n => DAILY.test(n) || EVENT.test(n))
    .map(name => {
      const s = statSync(join(backupDir(), name))
      return { name, size: s.size, at: s.mtime.toISOString() }
    })
    .sort((a, b) => b.at.localeCompare(a.at))
}
