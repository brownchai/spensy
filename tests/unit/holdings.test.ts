import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { createApp } from '../../server/app.ts'
import type { DB } from '../../server/db.ts'
import { saveHolding } from '../../server/holdings.ts'
import type { HoldingChange } from '../../shared/types.ts'
import { setup } from './helpers.ts'

let dir: string, db: DB, a: string, b: string
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'spensy-test-')); process.env.SPENSY_DATA_DIR = dir })
afterAll(() => rmSync(dir, { recursive: true }))
const FUND = { symbol: 'FUND A', type: 'mf' as const, person_id: 1, qty: 12.345, buy_avg: 10.01, ltp: 20.7, as_of: '2026-02-01' }
beforeEach(() => {
  db = setup()
  a = saveHolding(db, FUND, undefined, '2026-02-01T08:00:00.000Z').id
  b = saveHolding(db, { ...FUND, symbol: 'FUND B', person_id: 2, qty: 1 }, undefined, '2026-02-01T08:00:00.000Z').id
})
const call = async (method: string, path: string, body: unknown) => {
  const r = await createApp(db, 4830).request(path, { method, headers: { host: '127.0.0.1:4830', 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: r.status, json: await r.json() }
}
/** Every row of every table. */
const everything = () => Object.fromEntries((db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all() as { name: string }[])
  .map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}" ORDER BY 1, 2`).all()]))
const update = async (as_of: string, prices: { id: string; ltp: number }[]) => (await call('POST', '/api/holdings/prices', { as_of, prices })).json.changes as HoldingChange[]

it('new prices change only those prices, and undo removes the new history rows', async () => {
  const before = everything()
  const changes = await update('2026-03-01', [{ id: a, ltp: 25.123456 }, { id: b, ltp: 30 }])
  const now = everything()
  expect(now.holding_prices).toHaveLength(before.holding_prices.length + 2)
  expect(db.prepare('SELECT qty, buy_avg, ltp, as_of FROM holdings WHERE id = ?').get(a)).toEqual({ qty: 12.345, buy_avg: 10.01, ltp: 25.123456, as_of: '2026-03-01' })
  expect({ ...now, holdings: 0, holding_prices: 0 }).toEqual({ ...before, holdings: 0, holding_prices: 0 })
  expect((await call('POST', '/api/holdings/restore', { changes })).status).toBe(200)
  expect(everything()).toEqual(before)
})
it('undo gives an overwritten price of the same day its exact earlier value', async () => {
  const before = everything()
  const changes = await update('2026-02-01', [{ id: a, ltp: 99.9 }])
  expect(everything().holding_prices).toHaveLength(before.holding_prices.length)
  expect(everything()).not.toEqual(before)
  await call('POST', '/api/holdings/restore', { changes })
  expect(everything()).toEqual(before)
})
it('one bad price saves none of them', async () => {
  const before = everything()
  for (const bad of [{ id: 'gone', ltp: 5 }, { id: b, ltp: -1 }, { id: b, ltp: 'x' }, { id: a, ltp: 5 }, { id: b, ltp: 5, qty: 2 }])
    expect((await call('POST', '/api/holdings/prices', { as_of: '2026-03-01', prices: [{ id: a, ltp: 25 }, bad] })).status).toBeGreaterThanOrEqual(400)
  expect((await call('POST', '/api/holdings/prices', { as_of: '2026-02-30', prices: [{ id: a, ltp: 25 }] })).status).toBe(400)
  expect(everything()).toEqual(before)
})
it('an edit is undone whole, and the answer of the edit still holds the holding', async () => {
  const before = everything()
  const { json } = await call('PUT', `/api/holdings/${a}`, { ...FUND, symbol: 'Other name', person_id: 2, qty: 3, as_of: '2026-03-01' })
  expect(json).toMatchObject({ id: a, symbol: 'Other name', qty: 3 })
  await call('POST', '/api/holdings/restore', { changes: [json.change] })
  expect(everything()).toEqual(before)
})
it('undo is refused if any holding was changed again, and then changes nothing', async () => {
  const changes = await update('2026-03-01', [{ id: a, ltp: 25 }, { id: b, ltp: 30 }])
  await call('PUT', `/api/holdings/${b}`, { ...FUND, symbol: 'FUND B', person_id: 2, qty: 1, ltp: 31, as_of: '2026-03-02' })
  const before = everything()
  const r = await call('POST', '/api/holdings/restore', { changes })
  expect(r.status).toBe(409)
  expect(r.json.error).toContain('FUND B')
  expect(everything()).toEqual(before)
})
it('undo accepts nothing but a real change', async () => {
  const [change] = await update('2026-03-01', [{ id: a, ltp: 25 }])
  const before = everything()
  for (const bad of [{ ...change, extra: 1 }, { ...change, date: '2026-02-31' }, { ...change, date: '2026-02-01' }, { ...change, before: { ...change.before, id: b } }, { ...change, before: { ...change.before, qty: -1 } }, { ...change, before: { ...change.before, as_of: 'x' } }, { ...change, beforePrice: { ltp: 1 } }])
    expect((await call('POST', '/api/holdings/restore', { changes: [bad] })).status).toBe(400)
  expect(everything()).toEqual(before)
})
it('an older price goes into the history only, and is undone there', async () => {
  await update('2026-03-01', [{ id: a, ltp: 25 }])
  await call('PUT', `/api/holdings/${a}`, { ...FUND, qty: 20, ltp: 25, as_of: '2026-03-10' })
  const before = everything()
  const changes = await update('2026-02-15', [{ id: a, ltp: 22 }])
  const now = everything()
  expect(now.holdings).toEqual(before.holdings)
  // The quantity is the one held then, not the present one.
  expect(db.prepare("SELECT qty, ltp FROM holding_prices WHERE holding_id = ? AND as_of = '2026-02-15'").get(a)).toEqual({ qty: 12.345, ltp: 22 })
  await call('POST', '/api/holdings/restore', { changes })
  expect(everything()).toEqual(before)
  const again = await update('2026-02-01', [{ id: a, ltp: 21 }])
  expect(db.prepare("SELECT ltp FROM holding_prices WHERE holding_id = ? AND as_of = '2026-02-01'").pluck().get(a)).toBe(21)
  await call('POST', '/api/holdings/restore', { changes: again })
  expect(everything()).toEqual(before)
})
it('an edit cannot put an older price in place of the present one, and no price is from the future', async () => {
  const before = everything()
  const r = await call('PUT', `/api/holdings/${a}`, { ...FUND, ltp: 5, as_of: '2026-01-01' })
  expect(r.status).toBe(400)
  expect(r.json.error).toContain('Update prices')
  expect((await call('POST', '/api/holdings/prices', { as_of: '2999-01-01', prices: [{ id: a, ltp: 5 }] })).status).toBe(400)
  expect(everything()).toEqual(before)
})
it('a holding is not added or changed with a price from the future, but one that has such a date can be put right', async () => {
  const before = everything()
  expect((await call('POST', '/api/holdings', { ...FUND, as_of: '2999-01-01' })).json.error).toBe('The price date is in the future')
  expect((await call('PUT', `/api/holdings/${a}`, { ...FUND, as_of: '2999-01-01' })).json.error).toBe('The price date is in the future')
  expect(everything()).toEqual(before)
  const c = saveHolding(db, { ...FUND, as_of: '2999-01-01' }).id
  expect((await call('PUT', `/api/holdings/${c}`, { ...FUND, as_of: '2999-01-01', qty: 2 })).status).toBe(200)
  expect((await call('PUT', `/api/holdings/${c}`, { ...FUND, as_of: '2999-01-02' })).status).toBe(400)
})
it('a holding added a moment ago is taken back only as it was added', async () => {
  const h = (await call('POST', '/api/holdings', FUND)).json
  await call('PUT', `/api/holdings/${h.id}`, { ...FUND, qty: 99 })
  const r = await call('POST', `/api/holdings/${h.id}/deleted`, { deleted: true, was: h })
  expect(r.status).toBe(409)
  expect(r.json.error).toContain('changed again since')
  const now = (await call('PUT', `/api/holdings/${h.id}`, { ...FUND, qty: 98 })).json.change.after
  expect((await call('POST', `/api/holdings/${h.id}/deleted`, { deleted: true, was: now })).status).toBe(200)
})
