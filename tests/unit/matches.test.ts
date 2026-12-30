import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import * as ledger from '../../server/ledger.ts'
import { applyMatches, dismiss, linksOf, suggestions, unmatch } from '../../server/matches.ts'
import { recurring, saveRecurring } from '../../server/recurring.ts'
import { byMonth } from '../../server/reports.ts'
import { openDb, type DB } from '../../server/db.ts'
import { spend } from '../../shared/report.ts'
import type { Transaction } from '../../shared/types.ts'
import { input } from './helpers.ts'

/** Asha: 1 Axis Bank, 2 DCB Bank, 3 HDFC Card. Ravi: 4 ICICI Bank, 5 HDFC Card. */
function empty(): DB {
  const db = openDb(':memory:')
  db.exec(`INSERT INTO people VALUES (1,'Asha'),(2,'Ravi');
    INSERT INTO accounts (id, person_id, name, kind) VALUES (1,1,'Axis Bank','bank'),(2,1,'DCB Bank','bank'),(3,1,'HDFC Credit Card','card'),(4,2,'ICICI Bank','bank'),(5,2,'HDFC Credit Card','card')`)
  return db
}
const none = { category_id: null }
const income = { kind: 'income', subkind: 'other_income', ...none }
const refund = { kind: 'refund', ...none }
const ravi = { person_id: 2, account_id: 4 }
const adder = (db: DB) => (o: object) => ledger.create(db, input(o) as never).transaction.id
const all = (db: DB) => db.prepare('SELECT * FROM transactions ORDER BY id').all() as Transaction[]
const content = (db: DB) => all(db).map(({ updated_at, ...t }) => t)
const net = (db: DB) => spend(byMonth(db, '2000-01-01', '2099-12-31')).net

describe('match suggestions', () => {
  it('pairs a transfer between one person\'s banks even when both sides were saved as income', () => {
    const db = empty(), add = adder(db)
    const a = add({ ...income, payee: 'Transfer', description: 'Self Transfer to DCB Bank' })
    const b = add({ ...income, payee: 'Transfer', description: 'Self Transfer from Axis Bank', account_id: 2, date: '2026-02-02' })
    const s = suggestions(db)
    expect(s.transfers).toMatchObject([{ clear: true, choice: { type: 'transfer', from: a, to: b }, effect: { spending: 0, income: -24690 }, other: null }])
    expect(s.singles).toEqual([])
  })
  it('tells apart a self transfer and a payment from the other person of the same amount and day', () => {
    const db = empty(), add = adder(db)
    const out = add({ ...income, description: 'Self Transfer to DCB Bank' }), back = add({ ...income, account_id: 2, description: 'Self Transfer from Axis Bank' })
    const paid = add({ ...income, ...ravi, payee: 'Transfer', description: 'Asha A (Transfer)' }), got = add({ ...refund, account_id: 2, payee: 'Received', description: 'Ravi S (Transfer)' })
    expect(suggestions(db).transfers.map(t => [t.choice, t.effect.spending])).toEqual(expect.arrayContaining([
      [{ type: 'transfer', from: out, to: back }, 0], [{ type: 'transfer', from: paid, to: got }, 12345]]))
  })
  it('treats rent paid back as a share, and leaves unrelated equal amounts alone', () => {
    const db = empty(), add = adder(db)
    const from = add({ ...ravi, payee: 'Rent', description: 'Asha A', category_id: 'house' }), to = add({ ...refund, payee: 'Received', description: 'Ravi S' })
    add({ payee: 'Cafe', amount: 50000 }); add({ ...refund, ...ravi, payee: 'Meera', amount: 50000 })
    add({ payee: 'Fees', description: 'Pax', account_id: 3, amount: 200 }); add({ ...refund, person_id: 2, account_id: 5, payee: 'Pax reversal', amount: 200 })
    expect(suggestions(db).transfers.map(t => t.choice)).toEqual([{ type: 'share', from, to }])
  })
  it('finds what a refund was for, within 90 days, before it and large enough', () => {
    const db = empty(), add = adder(db)
    const right = add({ payee: 'Croma', date: '2026-01-20' })
    add({ payee: 'Croma', date: '2025-09-01' }); add({ payee: 'Croma', date: '2026-02-05' }); add({ payee: 'Croma', amount: 100 })
    const r = add({ ...refund, payee: 'Refund', description: 'Croma refund' })
    expect(suggestions(db).refunds.map(x => [x.refund.id, x.clear, x.purchases.map(p => p.id)])).toEqual([[r, true, [right]]])
    dismiss(db, `refund:${r}`, true)
    expect(suggestions(db).refunds).toEqual([])
    dismiss(db, `refund:${r}`, false)
    expect(suggestions(db).refunds).toHaveLength(1)
  })
  it('does not offer salary, investments or matched rows', () => {
    const db = empty(), add = adder(db)
    add({ kind: 'income', subkind: 'salary', ...none, description: 'Transfer to DCB Bank' }); add({ ...income, account_id: 2, description: 'x' })
    const id = add({ ...income, description: 'Self transfer', amount: 999 })
    expect(suggestions(db).singles.map(x => x.key)).toEqual([`single:${id}`])
    applyMatches(db, [{ type: 'single', id }])
    expect(suggestions(db)).toEqual({ transfers: [], refunds: [], singles: [] })
  })
})

describe('saving matches', () => {
  const setup = () => {
    const db = empty(), add = adder(db)
    const from = add({ payee: 'Transfer', description: 'Transfer to Ravi for AC' }), to = add({ ...income, ...ravi, description: 'Asha A (Transfer)' })
    const buy = add({ payee: 'Croma', category_id: 'shopping', amount: 1000 }), r1 = add({ ...refund, payee: 'Croma refund', amount: 600 }), r2 = add({ ...refund, payee: 'Croma refund', amount: 500 })
    db.prepare("UPDATE transactions SET review_reason = 'check'").run()
    return { db, from, to, buy, r1, r2 }
  }
  it('previews exactly what saving does, and undo restores every field', () => {
    const { db } = setup()
    const before = content(db), spent = net(db), [t] = suggestions(db).transfers
    const { group } = applyMatches(db, [t.choice])
    expect(net(db) - spent).toBe(t.effect.spending)
    expect(byMonth(db, '2026-01-01', '2026-12-31').filter(r => r.kind === 'transfer').reduce((n, r) => n + r.total, 0)).toBe(12345) // counted once
    ledger.undo(db, group)
    expect(content(db)).toEqual(before)
  })
  it('gives a refund its purchase\'s category without changing the total, and caps refunds at the purchase', () => {
    const { db, buy, r1, r2 } = setup()
    const spent = net(db)
    applyMatches(db, [{ type: 'refund', refund: r1, purchase: buy }])
    expect(ledger.get(db, r1)).toMatchObject({ category_id: 'shopping', linked_transaction_id: buy, review_reason: null })
    expect(ledger.get(db, buy).review_reason).toBe('check')
    expect(net(db)).toBe(spent)
    expect(() => applyMatches(db, [{ type: 'refund', refund: r2, purchase: buy }])).toThrow(/more than the purchase/)
    expect(ledger.get(db, r2).linked_transaction_id).toBeNull()
  })
  it('saves all or nothing, and never matches a row twice', () => {
    const { db, from, to, r1, buy } = setup()
    const before = content(db), good = { type: 'refund' as const, refund: r1, purchase: buy }
    expect(() => applyMatches(db, [good, { type: 'transfer', from, to: from }])).toThrow()
    expect(() => applyMatches(db, [good, { type: 'transfer', from, to: buy }])).toThrow(/same amount/)
    expect(content(db)).toEqual(before)
    applyMatches(db, [{ type: 'transfer', from, to }])
    expect(() => applyMatches(db, [{ type: 'transfer', from: to, to: from }])).toThrow(/already matched/)
  })
  it.each([['amount', { amount: 1 }], ['type', { kind: 'expense' as const }], ['Trash', { deleted: true }]])('releases the other side when the %s changes, and undo rejoins them', (_, patch) => {
    const { db, from, to } = setup()
    applyMatches(db, [{ type: 'transfer', from, to }])
    const matched = content(db)
    const { group } = ledger.change(db, [from], patch)
    expect(ledger.get(db, to).linked_transaction_id).toBeNull()
    ledger.undo(db, group!)
    expect(content(db)).toEqual(matched)
  })
  it('deleting both sides together can be undone, and harmless edits keep the match', () => {
    const { db, from, to } = setup()
    applyMatches(db, [{ type: 'transfer', from, to }])
    ledger.change(db, [from], { payee: 'AC money' })
    expect(linksOf(db, from, '').links.map(l => l.id)).toEqual([to])
    const matched = content(db)
    for (const ids of [[from, to], [to, from]]) {
      ledger.undo(db, ledger.change(db, ids, { deleted: true }).group!)
      expect(content(db)).toEqual(matched)
    }
  })
  it('will not undo into a broken match', () => {
    const { db, from, to } = setup()
    applyMatches(db, [{ type: 'transfer', from, to }])
    const { group } = unmatch(db, from)
    ledger.change(db, [from], { deleted: true })
    expect(() => ledger.undo(db, group)).toThrow(/other side/)
    expect(ledger.get(db, to).linked_transaction_id).toBeNull()
  })
  it('offers only purchases with enough left when matching by hand', () => {
    const { db, r1, r2, buy } = setup()
    expect(linksOf(db, r2, 'croma').options.map(o => o.id)).toEqual([buy])
    applyMatches(db, [{ type: 'refund', refund: r1, purchase: buy }])
    expect(linksOf(db, r2, 'croma').options).toEqual([])
  })
})

describe('recurring payments', () => {
  const monthly = (add: (o: object) => string, months: string[], o: object | ((i: number) => object)) => months.map((m, i) => add({ date: `${m}-05`, ...(typeof o === 'function' ? o(i) : o) }))
  const M = ['2025-10', '2025-11', '2025-12', '2026-01', '2026-02']
  it('finds monthly payments under different spellings, with price changes', () => {
    const db = empty(), add = adder(db)
    monthly(add, M, i => ({ payee: 'Subscription', description: i === 1 ? 'YouTube' : 'YouTube Premium', amount: 29900 }))
    monthly(add, M, i => ({ payee: 'Rent', amount: i < 3 ? 4200000 : 4800000 }))
    ;[3, 9, 11, 30, 41, 44].forEach((d, i) => add({ payee: 'Swiggy', date: new Date(Date.UTC(2026, 0, d)).toISOString().slice(0, 10), amount: 20000 + i * 9000 }))
    const { items } = recurring(db)
    expect(items.map(i => [i.name, i.payments.length, i.amount, i.was, i.state])).toEqual([
      ['Rent', 5, 4800000, { amount: 4200000, since: '2026-01-05' }, 'expected'], ['YouTube Premium', 5, 29900, null, 'expected']])
    expect(items[0].next).toBe('2026-03-05')
  })
  it('only calls a payment missing when that account has later records', () => {
    const db = empty(), add = adder(db)
    monthly(add, M.slice(0, 3), { payee: 'Gym', amount: 90000 })
    const state = () => recurring(db).items[0].state
    add({ payee: 'Tea', account_id: 2, date: '2026-01-20' })
    expect(state()).toBe('expected')
    add({ payee: 'Tea', date: '2026-01-20' })
    expect(state()).toBe('missing')
    add({ payee: 'Tea', date: '2026-04-20' })
    expect(state()).toBe('stopped')
  })
  it('uses saved words as whole words, and takes shares paid back off the monthly cost', () => {
    const db = empty(), add = adder(db)
    const ids = monthly(add, M, { payee: 'Rent', amount: 4000000 })
    add({ payee: 'Current bill' })
    applyMatches(db, [{ type: 'refund', refund: add({ ...refund, ...ravi, payee: 'Asha', amount: 1500000 }), purchase: ids[4] }])
    saveRecurring(db, { name: 'Flat', words: 'rent', person_id: 1, kind: 'expense', every: 'quarter', status: 'active' })
    expect(recurring(db).items).toMatchObject([{ name: 'Flat', amount: 4000000, monthly: Math.round(2500000 / 3), next: '2026-05-05' }])
    expect(recurring(db).items[0].payments).toHaveLength(5)
  })
  it('hides ignored payments', () => {
    const db = empty(), add = adder(db)
    monthly(add, M, { payee: 'Gym', amount: 90000 })
    saveRecurring(db, { name: 'Gym', words: 'gym', person_id: 1, kind: 'expense', every: 'month', status: 'ignored' })
    expect(recurring(db)).toMatchObject({ items: [], ignored: [{ name: 'Gym' }] })
  })
})

it('keeps a copy of an older database before updating it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hf-update-')), path = join(dir, 'ledger.db')
  try {
    openDb(path).close()
    const old = new Database(path)
    old.exec('DROP TABLE recurring; DROP TABLE match_dismissals; DROP INDEX transactions_linked; DROP INDEX transactions_collection; ALTER TABLE transactions DROP COLUMN collection_id; DROP TABLE collections; DROP TABLE goals')
    old.pragma('user_version = 1')
    old.close()
    const db = openDb(path)
    expect(db.pragma('user_version', { simple: true })).toBe(4)
    db.close()
    openDb(path).close()
    const copies = readdirSync(join(dir, 'backups'))
    expect(copies).toHaveLength(1)
    const copy = new Database(join(dir, 'backups', copies[0]))
    expect(copy.pragma('user_version', { simple: true })).toBe(1)
    copy.close()
  } finally { rmSync(dir, { recursive: true }) }
})
