import { describe, expect, it } from 'vitest'
import { goalPlan, saveGoals } from '../../server/goals.ts'
import { createCollection } from '../../server/collections.ts'
import { openDb } from '../../server/db.ts'
import { change, create } from '../../server/ledger.ts'
import type { Goal } from '../../shared/types.ts'
import { input, setup } from './helpers.ts'

const limit = (category_id: string | null, rupees: number): Goal => ({ type: 'limit', category_id, amount: rupees * 100 })
const invest = (rupees: number): Goal => ({ type: 'invest', category_id: null, amount: rupees * 100 })
function start() {
  const db = setup([])
  db.prepare("INSERT OR IGNORE INTO accounts (id, person_id, name, kind) VALUES (1, 1, 'Axis Bank', 'bank'), (2, 2, 'Card', 'card')").run()
  const add = (date: string, rupees: number, o = {}) => create(db, input({ date, amount: rupees * 100, payee: 'Shop', ...o })).transaction.id
  const rent = (...dates: string[]) => dates.forEach(d => add(d, 40000, { payee: 'Rent', description: 'Rent', category_id: 'house' }))
  const of = (month: string, category: string | null = null, type = 'limit') => goalPlan(db, month).goals.find(g => g.category_id === category && g.type === type)!
  return { db, add, rent, of }
}

describe('goals', () => {
  it('judges pace on what is left after fixed costs, and says how current the records are', () => {
    const { db, add, rent, of } = start()
    rent('2025-10-03', '2025-11-03', '2025-12-03', '2026-01-03')
    add('2026-01-06', 1500, { category_id: 'house' })
    saveGoals(db, '2026-01', [limit(null, 60000), limit('house', 50000), limit('travel', 1000)])
    expect(goalPlan(db, '2026-01')).toMatchObject({ asOf: '2026-01-06', final: false, daysLeft: 25, fixed: [{ name: 'Rent', paid: '2026-01-03', category_id: 'house', amount: 4000000 }] })
    // 83% of the limit is gone on day 6, but nearly all of it is rent.
    expect(of('2026-01', 'house')).toMatchObject({ actual: 4150000, status: 'ontrack' })
    add('2026-01-06', 5000, { category_id: 'house' })
    expect(of('2026-01', 'house').status).toBe('fast')
    add('2026-01-07', 1001)
    expect(of('2026-01', 'travel').status).toBe('over')
  })
  it('counts bills still to come', () => {
    const { db, add, rent, of } = start()
    rent('2025-11-20', '2025-12-20', '2026-01-20')
    add('2026-02-02', 300, { category_id: 'house' })
    saveGoals(db, '2026-02', [limit('house', 40200)])
    expect(of('2026-02', 'house')).toMatchObject({ actual: 30000, due: 4000000, status: 'fast' })
    expect(goalPlan(db, '2026-04').fixed).toMatchObject([{ name: 'Rent', paid: null }])
  })
  it('stops holding money back for a bill that was skipped', () => {
    const { db, add, rent } = start()
    rent('2025-10-03', '2025-11-03', '2025-12-03')
    add('2026-01-20', 10)
    expect(goalPlan(db, '2026-01').fixed).toMatchObject([{ name: 'Rent', paid: null, late: true }])
    expect(goalPlan(db, '2026-02').fixed).toHaveLength(1)
    add('2026-02-11', 10)
    expect(goalPlan(db, '2026-02').fixed).toEqual([])
  })
  it('does not hold back a bill that was paid a few days early', () => {
    const { db, add, rent } = start()
    rent('2025-07-03', '2025-08-03', '2025-09-03', '2025-09-28')
    add('2025-10-05', 10)
    expect(goalPlan(db, '2025-10').fixed).toEqual([])
    expect(goalPlan(db, '2025-11').fixed).toHaveLength(1)
  })
  it('takes money paid back off a fixed cost', () => {
    const { db, rent, add, of } = start()
    rent('2025-11-03', '2025-12-03', '2026-01-03')
    const id = db.prepare("SELECT id FROM transactions WHERE date = '2026-01-03'").pluck().get() as string
    const back = add('2026-01-04', 20000, { kind: 'refund', category_id: 'house' })
    db.prepare('UPDATE transactions SET linked_transaction_id = ? WHERE id = ?').run(id, back)
    saveGoals(db, '2026-01', [limit('house', 30000)])
    add('2026-01-10', 1000, { category_id: 'house' })
    expect(of('2026-01', 'house')).toMatchObject({ actual: 2100000, status: 'ontrack' })
    expect(goalPlan(db, '2026-02').fixed).toMatchObject([{ amount: 2000000 }])
  })
  it('keeps a late quarterly bill in view', () => {
    const { db, add } = start()
    add('2025-09-20', 9000, { payee: 'Insurance' })
    db.prepare("INSERT INTO recurring (name, words, person_id, kind, every, status, updated_at) VALUES ('Insurance', 'insurance', 1, 'expense', 'quarter', 'active', 'x')").run()
    add('2026-01-02', 10)
    expect(goalPlan(db, '2026-01').fixed).toMatchObject([{ name: 'Insurance', late: true }])
    expect(goalPlan(db, '2026-02').fixed).toEqual([])
  })
  const bill = (db: ReturnType<typeof setup>, every: 'quarter' | 'year') =>
    db.prepare("INSERT INTO recurring (name, words, person_id, kind, every, status, updated_at) VALUES ('Insurance', 'insurance', 1, 'expense', ?, 'active', 'x')").run(every)
  const held = (db: ReturnType<typeof setup>, ...months: string[]) => months.map(m => goalPlan(db, m).fixed.filter(f => !f.paid).length)
  it('holds a quarterly or yearly bill in one month unless its date has passed', () => {
    for (const [every, first] of [['quarter', '2025-09'], ['year', '2024-12']] as const) {
      const { db, add } = start()
      bill(db, every)
      add(`${first}-20`, 1000, { payee: 'Insurance' }); add('2025-12-05', 10)
      expect(held(db, '2025-11', '2025-12', '2026-01', '2026-02')).toEqual([0, 1, 0, 0])
      add('2025-12-22', 10)
      expect(held(db, '2025-12', '2026-01', '2026-02')).toEqual([1, 1, 0])
    }
  })
  it('carries a bill due at the end of the month into the next, before it counts as missing', () => {
    const { db, add } = start()
    bill(db, 'quarter')
    add('2025-09-28', 1000, { payee: 'Insurance' }); add('2026-01-02', 10)
    expect(goalPlan(db, '2026-01').fixed).toMatchObject([{ amount: 100000, paid: null, late: false }])
  })
  it('knows a quarterly bill paid a few days early is for the next month', () => {
    const { db, add } = start()
    bill(db, 'quarter')
    for (const d of ['2025-03-03', '2025-06-03', '2025-09-03', '2025-11-28']) add(d, 1000, { payee: 'Insurance' })
    expect(held(db, '2025-12', '2026-02', '2026-03')).toEqual([0, 0, 1])
  })
  it('gives each payment a month, whether it was early or very late', () => {
    const next = (dates: string[], ...months: string[]) => { const { db, rent } = start(); rent(...dates); return held(db, ...months) }
    expect(next(['2025-06-07', '2025-07-07', '2025-08-07', '2025-09-07', '2025-09-28', '2025-10-28'], '2025-11', '2025-12')).toEqual([0, 1])
    expect(next(['2025-10-03', '2025-11-03', '2025-12-03', '2026-01-25'], '2026-01', '2026-02')).toEqual([0, 1])
    expect(next(['2025-09-28', '2025-10-28', '2025-11-28', '2026-01-03'], '2026-01', '2026-02')).toEqual([1, 1])
  })
  it('expects the last amount paid, less what was refunded on it', () => {
    const { db, add } = start()
    bill(db, 'quarter')
    const id = add('2025-09-20', 1000, { payee: 'Insurance' })
    const due = () => goalPlan(db, '2025-12').fixed.map(f => f.amount)
    expect(due()).toEqual([100000])
    const link = (rupees: number) => db.prepare('UPDATE transactions SET linked_transaction_id = ? WHERE id = ?').run(id, add('2025-10-02', rupees, { kind: 'refund' }))
    link(400)
    expect(due()).toEqual([60000])
    link(600)
    expect(due()).toEqual([100000])
  })
  it('does not take a refund off a bill that varies', () => {
    const { db, add } = start()
    db.prepare("INSERT INTO recurring (name, words, person_id, kind, every, status, updated_at) VALUES ('Power', 'power', 1, 'expense', 'month', 'active', 'x')").run()
    add('2025-10-05', 1000, { payee: 'Power' }); add('2025-11-05', 2000, { payee: 'Power' })
    const id = add('2025-12-05', 3000, { payee: 'Power' })
    db.prepare('UPDATE transactions SET linked_transaction_id = ? WHERE id = ?').run(id, add('2025-12-06', 500, { kind: 'refund' }))
    expect(goalPlan(db, '2026-01').fixed).toMatchObject([{ amount: 200000, varies: true }])
  })
  it('never claims a result for a month without records, whatever comes later', () => {
    const { db, add, of } = start()
    add('2026-01-10', 10); add('2026-03-10', 10); add('2027-06-01', 10)
    saveGoals(db, '2026-02', [limit(null, 100), invest(5)])
    expect(goalPlan(db, '2026-02', '2026-03-11')).toMatchObject({ asOf: null, final: false })
    expect(of('2026-02').status).toBe('waiting')
    expect(goalPlan(db, '2026-03', '2026-03-11').final).toBe(false)
  })
  it('warns late in the month when known bills will break the limit', () => {
    const { db, rent, add, of } = start()
    rent('2025-10-30', '2025-11-30', '2025-12-30')
    add('2026-01-29', 20500, { category_id: 'house' })
    saveGoals(db, '2026-01', [limit('house', 60000)])
    expect(of('2026-01', 'house')).toMatchObject({ due: 4000000, status: 'fast' })
  })
  it('never suggests less than the fixed costs', () => {
    const { db, rent } = start()
    rent('2025-10-03', '2025-11-03'); create(db, input({ date: '2025-12-03', amount: 9000000, payee: 'Rent', description: 'Rent', category_id: 'house' }))
    const s = goalPlan(db, '2026-01').suggestions.find(x => x.category_id === 'house')!
    expect(s.suggested).toBeGreaterThanOrEqual(s.fixed)
  })
  it('nets refunds, ignores transfers, and shows the payments behind a goal', () => {
    const { db, add, of } = start()
    saveGoals(db, '2026-01', [limit(null, 1000), invest(5000)])
    expect(of('2026-01').status).toBe('waiting')
    const big = add('2026-01-05', 1200); add('2026-01-06', 300, { kind: 'refund' }); add('2026-01-06', 99999, { kind: 'transfer', category_id: null })
    add('2026-01-07', 4000, { kind: 'investment', category_id: null })
    expect(of('2026-01')).toMatchObject({ actual: 90000, top: [{ id: big }] })
    expect(of('2026-01', null, 'invest')).toMatchObject({ actual: 400000, status: 'open' })
    add('2026-02-01', 1)
    expect(goalPlan(db, '2026-01').final).toBe(true)
    expect([of('2026-01').status, of('2026-01', null, 'invest').status]).toEqual(['met', 'missed'])
    add('2026-01-31', 101)
    expect(of('2026-01').status).toBe('missed')
  })
  it('suggests an ordinary month, leaving out chapters and half-recorded months', () => {
    const { db, add } = start()
    for (const [m, n] of [['2025-10', 10000], ['2025-11', 12000], ['2025-12', 11200]] as const) add(`${m}-05`, n)
    const { id } = createCollection(db, 'Trip')
    change(db, [add('2025-12-12', 200000)], { collection_id: id })
    add('2026-01-04', 100)
    const travel = (m: string) => goalPlan(db, m).suggestions.find(s => s.category_id === 'travel')
    expect(travel('2026-01')).toMatchObject({ usual: 1100000, last: 21120000 })
    expect(goalPlan(db, '2026-02').usualMonths).toBe(3)
  })
  it('replaces, clears and remembers the last plan', () => {
    const { db } = start()
    saveGoals(db, '2026-01', [limit(null, 100), limit('house', 50)])
    saveGoals(db, '2026-01', [limit('house', 60)])
    expect(goalPlan(db, '2026-03').previous).toEqual({ month: '2026-01', goals: [limit('house', 60)] })
    expect(() => saveGoals(db, '2026-01', [limit('house', 1), limit('house', 2)])).toThrow(/only one/)
    expect(() => saveGoals(db, '2026-01', [limit('cars', 1)])).toThrow(/from the list/)
    expect(() => saveGoals(db, '2026-01', [{ ...invest(1), category_id: 'house' }])).toThrow(/no category/)
    saveGoals(db, '2026-01', [])
    expect(goalPlan(db, '2026-03').previous).toBeNull()
  })
  it('returns the goals before, and restores them only over the goals it expects', () => {
    const { db } = start()
    const first = [limit(null, 100), limit('house', 50)], second = [limit('house', 60)]
    expect(saveGoals(db, '2026-01', first)).toEqual([])
    expect(saveGoals(db, '2026-01', second)).toEqual(first)
    expect(saveGoals(db, '2026-01', first, second)).toEqual(second)
    expect(() => saveGoals(db, '2026-01', [], second)).toThrow(/changed since/)
    expect(goalPlan(db, '2026-01').goals).toMatchObject(first)
  })
  it('points out an account that has gone quiet', () => {
    const { db, add } = start()
    add('2025-12-02', 10, { person_id: 2, account_id: 2 }); add('2026-01-02', 10, { person_id: 2, account_id: 2 }); add('2026-01-20', 10)
    expect(goalPlan(db, '2026-01').quiet).toEqual([{ account_id: 2, last: '2026-01-02' }])
    add('2026-02-01', 10)
    expect(goalPlan(db, '2026-01')).toMatchObject({ final: true, quiet: [{ account_id: 2 }] })
    add('2026-02-02', 10, { person_id: 2, account_id: 2 })
    expect(goalPlan(db, '2026-01').quiet).toEqual([])
  })
  it('works with no records at all', () => expect(goalPlan(openDb(':memory:'), '2026-01')).toMatchObject({ asOf: null, goals: [], usualMonths: 0 }))
})
