import { randomUUID } from 'node:crypto'
import { getSetting, now, UserError, type DB } from './db.ts'
import { priceDate, type Holding, type HoldingChange, type HoldingInput } from '../shared/types.ts'

export const listHoldings = (db: DB) =>
  db.prepare('SELECT * FROM holdings WHERE deleted_at IS NULL ORDER BY symbol COLLATE NOCASE').all() as Holding[]

export function saveHolding(db: DB, input: HoldingInput, id: string = randomUUID(), at = now()): Holding {
  return db.transaction(() => {
    db.prepare(`INSERT INTO holdings (id, symbol, type, person_id, qty, buy_avg, ltp, as_of, updated_at)
      VALUES (@id, @symbol, @type, @person_id, @qty, @buy_avg, @ltp, @as_of, @at)
      ON CONFLICT(id) DO UPDATE SET symbol=excluded.symbol, type=excluded.type, person_id=excluded.person_id,
        qty=excluded.qty, buy_avg=excluded.buy_avg, ltp=excluded.ltp, as_of=excluded.as_of, updated_at=excluded.updated_at`)
      .run({ ...input, id, at })
    db.prepare(`INSERT INTO holding_prices VALUES (@id, @as_of, @qty, @buy_avg, @ltp)
      ON CONFLICT DO UPDATE SET qty=excluded.qty, buy_avg=excluded.buy_avg, ltp=excluded.ltp`).run({ ...input, id })
    return db.prepare('SELECT * FROM holdings WHERE id = ?').get(id) as Holding
  })()
}

const find = (db: DB, id: string) => db.prepare('SELECT * FROM holdings WHERE id = ? AND deleted_at IS NULL').get(id) as (Holding & { deleted_at: null }) | undefined
const priceOn = (db: DB, id: string, date: string) =>
  (db.prepare('SELECT qty, buy_avg, ltp FROM holding_prices WHERE holding_id = ? AND as_of = ?').get(id, date) ?? null) as HoldingChange['beforePrice']

/** Changes a holding and says what was there before, so that it can be put back exactly. */
export const changeHolding = (db: DB, id: string, input: HoldingInput): HoldingChange => db.transaction(() => {
  const before = find(db, id), beforePrice = priceOn(db, id, input.as_of)
  if (!before) throw new UserError('That holding no longer exists.', 404)
  if (input.as_of !== before.as_of) priceDate.parse(input.as_of)
  if (input.as_of < before.as_of) throw new UserError(`The present price is from ${before.as_of.split('-').reverse().join('-')}, which is later. To record an older price, use Update prices.`)
  saveHolding(db, input, id)
  return { date: input.as_of, before, beforePrice, after: find(db, id)!, afterPrice: priceOn(db, id, input.as_of)! }
})()

/** A price older than the present one goes into the history only, with the quantity held at that time as far as it is known. */
const addOlderPrice = (db: DB, h: NonNullable<ReturnType<typeof find>>, date: string, ltp: number): HoldingChange => {
  const beforePrice = priceOn(db, h.id, date)
  const held = beforePrice ?? db.prepare('SELECT qty, buy_avg FROM holding_prices WHERE holding_id = ? ORDER BY as_of > ?, abs(julianday(as_of) - julianday(?)) LIMIT 1').get(h.id, date, date) as { qty: number; buy_avg: number } | undefined ?? h
  db.prepare(`INSERT INTO holding_prices VALUES (@id, @date, @qty, @buy_avg, @ltp) ON CONFLICT DO UPDATE SET ltp=excluded.ltp`).run({ id: h.id, date, qty: held.qty, buy_avg: held.buy_avg, ltp })
  return { date, before: h, beforePrice, after: h, afterPrice: priceOn(db, h.id, date)! }
}

/** New prices for several holdings on one date: all of them, or none. */
export const savePrices = (db: DB, as_of: string, prices: { id: string; ltp: number }[]) => db.transaction(() => prices.map(p => {
  const h = find(db, p.id)
  if (!h) throw new UserError('One of these holdings no longer exists. Nothing was saved.', 404)
  return as_of < h.as_of ? addOlderPrice(db, h, as_of, p.ltp) : changeHolding(db, p.id, { ...h, ltp: p.ltp, as_of })
}))()

/** Puts holdings back as they were before `changeHolding`, with their price history. If any changed since, nothing is done. */
export const restoreHoldings = (db: DB, changes: HoldingChange[]) => db.transaction(() => {
  for (const { date, before, beforePrice, after, afterPrice } of changes) {
    const now = find(db, after.id), price = priceOn(db, after.id, date)
    const same = now && price && (Object.keys(after) as (keyof typeof after)[]).every(k => now[k] === after[k])
      && (['qty', 'buy_avg', 'ltp'] as const).every(k => price[k] === afterPrice[k])
    if (!same) throw new UserError(`${now?.symbol ?? after.symbol} was changed again since, so nothing was undone.`, 409)
    db.prepare(`UPDATE holdings SET symbol=@symbol, type=@type, person_id=@person_id, qty=@qty, buy_avg=@buy_avg, ltp=@ltp, as_of=@as_of, updated_at=@updated_at WHERE id=@id`).run(before)
    if (beforePrice) db.prepare('UPDATE holding_prices SET qty=@qty, buy_avg=@buy_avg, ltp=@ltp WHERE holding_id=@id AND as_of=@date').run({ ...beforePrice, id: after.id, date })
    else db.prepare('DELETE FROM holding_prices WHERE holding_id = ? AND as_of = ?').run(after.id, date)
  }
})()

/** With `was`, only if the holding is still like that. */
export function setHoldingDeleted(db: DB, id: string, deleted: boolean, was?: HoldingChange['after']) {
  const at = was && find(db, id)
  if (was && at && (Object.keys(was) as (keyof typeof was)[]).some(k => at[k] !== was[k])) throw new UserError(`${at.symbol} was changed again since, so nothing was undone.`, 409)
  const r = db.prepare('UPDATE holdings SET deleted_at = ?, updated_at = ? WHERE id = ?').run(deleted ? now() : null, now(), id)
  if (!r.changes) throw new UserError('That holding no longer exists.', 404)
}

/** Portfolio value on each date a price was recorded, carrying earlier prices forward. */
export function valueHistory(db: DB) {
  const rows = db.prepare(`SELECT p.*, h.person_id FROM holding_prices p JOIN holdings h ON h.id = p.holding_id
    WHERE h.deleted_at IS NULL ORDER BY p.as_of`).all() as { holding_id: string; as_of: string; qty: number; buy_avg: number; ltp: number; person_id: number }[]
  const latest = new Map<string, (typeof rows)[number]>()
  const points = new Map<string, { date: string; people: Record<number, { value: number; cost: number }>; holdings: number }>()
  for (const r of rows) {
    latest.set(r.holding_id, r)
    const people: Record<number, { value: number; cost: number }> = {}
    for (const x of latest.values()) {
      const p = (people[x.person_id] ??= { value: 0, cost: 0 })
      p.value += x.qty * x.ltp
      p.cost += x.qty * x.buy_avg
    }
    points.set(r.as_of, { date: r.as_of, people, holdings: latest.size })
  }
  const from = getSetting(db, 'holdings_history_from') ?? ''
  return [...points.values()].filter(p => p.date >= from)
}
