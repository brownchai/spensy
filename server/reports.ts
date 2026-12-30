import type { DB } from './db.ts'
import type { ReportRow } from '../shared/report.ts'

/** Both sides of a matched transfer are one movement of money, so only the sending side is counted. */
const LIVE = "deleted_at IS NULL AND NOT (kind = 'transfer' AND linked_transaction_id IS NOT NULL)"

/** withoutChapters leaves out trips and big one-offs, to show what an ordinary month looks like. */
export const byMonth = (db: DB, from: string, to: string, withoutChapters = false) =>
  db.prepare(`SELECT substr(date,1,7) AS period, kind, subkind, category_id, person_id, sum(amount_paise) AS total, count(*) AS count
    FROM transactions WHERE ${LIVE} AND date BETWEEN ? AND ?${withoutChapters ? ' AND collection_id IS NULL' : ''} GROUP BY 1,2,3,4,5 ORDER BY 1`)
    .all(from, to) as ReportRow[]

/** Days 1–7, 8–14, 15–21 and 22 to month end. */
export const byWeek = (db: DB, month: string) =>
  db.prepare(`SELECT CAST(min((CAST(substr(date,9,2) AS INTEGER) - 1) / 7 + 1, 4) AS TEXT) AS period, kind, subkind, category_id, person_id,
      sum(amount_paise) AS total, count(*) AS count
    FROM transactions WHERE ${LIVE} AND substr(date,1,7) = ? GROUP BY 1,2,3,4,5 ORDER BY 1`)
    .all(month) as ReportRow[]

/** Old records can be dated to one of a few days, such as the 4th, 11th, 18th and 25th. Then their days say little, though the month is right. */
export const daysAreRough = (db: DB, month: string) => {
  const { payments, days } = db.prepare(`SELECT count(*) AS payments, count(DISTINCT date) AS days FROM transactions WHERE deleted_at IS NULL AND substr(date,1,7) = ?`).get(month) as { payments: number; days: number }
  return days > 0 && days <= 5 && payments >= days * 10
}

export const lastDate = (db: DB) =>
  db.prepare('SELECT max(date) FROM transactions WHERE deleted_at IS NULL').pluck().get() as string | null

export const months = (db: DB) =>
  db.prepare('SELECT DISTINCT substr(date,1,7) FROM transactions WHERE deleted_at IS NULL ORDER BY 1 DESC').pluck().all() as string[]
