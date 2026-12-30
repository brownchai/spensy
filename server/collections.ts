import { z } from 'zod'
import { change } from './ledger.ts'
import { UserError, type DB } from './db.ts'
import type { Collection, Transaction } from '../shared/types.ts'

/** Shown as "Chapters" on screen. */
export const collectionInput = z.object({ name: z.string().trim().min(1, 'Name is required').max(100) })

/** An empty chapter that was removed stays hidden, unless an undo puts payments back in it. */
export const listCollections = (db: DB) => db.prepare(`SELECT c.id, c.name, count(t.id) AS count, min(t.date) AS first, max(t.date) AS last,
    coalesce(sum(CASE t.kind WHEN 'expense' THEN t.amount_paise WHEN 'refund' THEN -t.amount_paise END), 0) AS spending,
    coalesce(sum(CASE t.kind WHEN 'investment' THEN t.amount_paise END), 0) AS invested,
    count(CASE WHEN t.kind IN ('income','transfer') THEN 1 END) AS uncounted
  FROM collections c LEFT JOIN transactions t ON t.collection_id = c.id AND t.deleted_at IS NULL
  GROUP BY c.id HAVING c.active = 1 OR count(t.id) > 0 ORDER BY max(t.date) DESC NULLS FIRST, c.name`).all() as Collection[]

function one(db: DB, id: number): Collection {
  const c = listCollections(db).find(x => x.id === id)
  if (!c) throw new UserError('That chapter no longer exists.', 404)
  return c
}

export const collection = (db: DB, id: number) => ({
  ...one(db, id),
  rows: db.prepare('SELECT * FROM transactions WHERE collection_id = ? AND deleted_at IS NULL ORDER BY date DESC, created_at DESC, id').all(id) as Transaction[]
})

export function createCollection(db: DB, name: string) {
  const hidden = db.prepare('SELECT id FROM collections WHERE name = ? AND active = 0').pluck().get(name) as number | undefined
  if (hidden === undefined) return { id: Number(db.prepare('INSERT INTO collections (name) VALUES (?)').run(name).lastInsertRowid) }
  if (listCollections(db).some(c => c.id === hidden)) throw new UserError('That name is already in use.', 409)
  db.prepare('UPDATE collections SET name = ?, active = 1 WHERE id = ?').run(name, hidden)
  return { id: hidden }
}
export function renameCollection(db: DB, id: number, name: string) {
  one(db, id)
  db.prepare('UPDATE collections SET name = ? WHERE id = ?').run(name, id)
}

/** Take the payments out of the chapter, then hide it. The payments themselves are kept. */
export function removeCollection(db: DB, id: number) {
  return db.transaction(() => {
    one(db, id)
    const ids = db.prepare('SELECT id FROM transactions WHERE collection_id = ? AND deleted_at IS NULL').pluck().all(id) as string[]
    const result = change(db, ids, { collection_id: null })
    db.prepare('UPDATE collections SET active = 0 WHERE id = ?').run(id)
    return result
  })()
}
