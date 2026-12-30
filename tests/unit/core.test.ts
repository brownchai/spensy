import { describe, expect, it } from 'vitest'
import { formatMoney, toPaise } from '../../shared/money.ts'
import { addMonths, lastDay, monthRange, spend } from '../../shared/report.ts'
import { expired } from '../../server/backup.ts'
import { setSetting, UserError } from '../../server/db.ts'
import { migrate, verify } from '../support/records.ts'
import * as ledger from '../../server/ledger.ts'
import * as reports from '../../server/reports.ts'
import { saveHolding, valueHistory } from '../../server/holdings.ts'
import { HOLDING, input, legacyOf, old, setup } from './helpers.ts'

describe('money', () => {
  it('converts exactly', () => {
    expect([0.1, 0.29, 1.15, '1,23,456.7', '₹ 8', 32137.32].map(toPaise)).toEqual([10, 29, 115, 12345670, 800, 3213732])
  })
  it('rejects bad amounts', () => {
    for (const bad of ['', '-5', '1.234', 'abc', '1e5', NaN]) expect(() => toPaise(bad)).toThrow()
  })
  it('keeps the minus sign', () => {
    expect(formatMoney(-123450)).toBe('−₹1,235')
    expect(formatMoney(12345600, '₹', { sign: true })).toBe('+₹1,23,456')
    expect(formatMoney(-10)).toBe('₹0')
    expect(formatMoney(150, '₹', { exact: true })).toBe('₹1.50')
  })
})

describe('dates', () => {
  it('crosses years in order', () => {
    expect(monthRange('2025-10', '2026-02')).toEqual(['2025-10', '2025-11', '2025-12', '2026-01', '2026-02'])
    expect(addMonths('2026-01', -1)).toBe('2025-12')
    expect(addMonths('2025-12', 1)).toBe('2026-01')
    expect([lastDay('2028-02'), lastDay('2026-02')]).toEqual(['2028-02-29', '2026-02-28'])
  })
})

describe('database rules', () => {
  const insert = (o: Record<string, unknown>) => {
    const db = setup()
    const row = { id: 'x', date: '2026-01-01', amount_paise: 1, kind: 'expense', subkind: null, category_id: null, payee: 'P', person_id: 1, account_id: 1, ...o }
    return () => db.prepare(`INSERT INTO transactions (id,date,amount_paise,kind,subkind,category_id,payee,person_id,account_id,source,created_at,updated_at)
      VALUES (@id,@date,@amount_paise,@kind,@subkind,@category_id,@payee,@person_id,@account_id,'t','t','t')`).run(row)
  }
  it('accepts a valid row', () => expect(insert({})).not.toThrow())
  it.each([
    ['zero amount', { amount_paise: 0 }], ['negative amount', { amount_paise: -1 }], ['fractional paise', { amount_paise: 1.5 }],
    ['impossible date', { date: '2026-02-30' }], ['badly formed date', { date: '1/2/2026' }], ['unknown kind', { kind: 'gift' }],
    ['unknown category', { category_id: 'nope' }], ['category on income', { kind: 'income', category_id: 'house' }],
    ['another person\'s account', { person_id: 2, account_id: 1 }], ['blank payee', { payee: ' ' }], ['duplicate id', { id: 'dup' }]
  ])('rejects %s', (_, o) => {
    if ('id' in o) { const db = setup([old({ id: 'dup' })]); expect(() => db.prepare("INSERT INTO transactions SELECT * FROM transactions").run()).toThrow(); return }
    expect(insert(o)).toThrow()
  })
})

describe('migration', () => {
  const rows = () => [
    old({ amount: 0.29 }), old({ type: 'refund', category: null, amount: 50.5 }),
    old({ type: 'non_expense', category: null, non_expense_sub_category: 'salary', amount: 90000 }),
    old({ type: 'non_expense', category: null, non_expense_sub_category: 'other_income' }),
    old({ type: 'non_expense', category: null, non_expense_sub_category: 'credit_card_repayment' }),
    old({ person: 'Ravi', account: 'SBI Bank', edited: true }), old({ person: 'Ravi', account: 'SBI Bank' }), old({ person: 'Ravi', account: 'SBI BANK' })
  ]
  it('passes every check and can be repeated', () => {
    const data = legacyOf(rows())
    const db = setup([])
    expect(migrate(db, data)).toMatchObject({ added: 8, conflicts: [] })
    expect(verify(db, data).filter(c => !c.ok)).toEqual([])
    expect(migrate(db, data)).toMatchObject({ added: 0, updated: 0, unchanged: 8 })
    expect(db.prepare("SELECT name FROM accounts WHERE person_id = 2").pluck().all()).toEqual(['SBI Bank'])
  })
  it('notices missing or altered data', () => {
    const data = legacyOf(rows())
    const db = setup([])
    migrate(db, data)
    db.prepare("UPDATE transactions SET amount_paise = amount_paise + 1 WHERE id = ?").run(data.ledger.transactions[0].id)
    expect(verify(db, data).filter(c => !c.ok).length).toBeGreaterThan(3)
  })
  it('cancels completely when a row is invalid', () => {
    expect(() => legacyOf([old(), old({ date: '2026-02-30' })])).toThrow(/invalid/)
    const db = setup([])
    expect(() => migrate(db, legacyOf([old(), old({ person: 'Stranger' })]))).toThrow(/Stranger/)
    expect(db.prepare('SELECT count(*) FROM transactions').pluck().get()).toBe(0)
  })
  it('picks up late changes but never overwrites edits made here', () => {
    const [a, b, c] = [old(), old(), old()]
    const db = setup([a, b, c])
    ledger.change(db, [b.id], { payee: 'Mine' })
    const later = legacyOf([{ ...a, payee: 'Late' }, { ...b, payee: 'Theirs' }, old({ id: 'new' })])
    const r = migrate(db, later)
    expect(r).toMatchObject({ added: 1, updated: 1 })
    expect(r.conflicts.map(x => x.id).sort()).toEqual([b.id, c.id].sort())
    expect([ledger.get(db, a.id).payee, ledger.get(db, b.id).payee]).toEqual(['Late', 'Mine'])
    expect(verify(db, later).filter(x => !x.ok)).toEqual([])
  })
  it('still passes after people and accounts are renamed', () => {
    const data = legacyOf(rows())
    const db = setup([])
    migrate(db, data)
    db.exec("UPDATE people SET name = 'Asha K' WHERE id = 1; UPDATE accounts SET name = 'Main' WHERE id = 1")
    expect(migrate(db, data).unchanged).toBe(8)
    expect(verify(db, data).filter(c => !c.ok)).toEqual([])
  })
  it('ignores calculated values left in old holdings', () => {
    expect(() => legacyOf([], [{ ...HOLDING, pnl: 5 }])).not.toThrow()
  })
})

describe('ledger', () => {
  it('undoes add, edit, bulk edit and delete', () => {
    const db = setup()
    const { group, transaction: t } = ledger.create(db, input())
    const edit = ledger.change(db, [t.id, 'old-1'].filter(id => db.prepare('SELECT 1 FROM transactions WHERE id=?').get(id)), { payee: 'Ola' })
    expect(ledger.get(db, t.id)).toMatchObject({ payee: 'Ola', edited: 1 })
    ledger.undo(db, edit.group!)
    expect(ledger.get(db, t.id)).toMatchObject({ payee: 'Uber', edited: 0 })
    const del = ledger.change(db, [t.id], { deleted: true })
    expect(ledger.list(db, { q: 'uber' }).count).toBe(0)
    expect(ledger.list(db, { trash: true }).count).toBe(1)
    ledger.undo(db, del.group!)
    ledger.undo(db, group)
    expect(ledger.get(db, t.id).deleted_at).not.toBeNull()
  })
  it('refuses to undo over a later change', () => {
    const db = setup()
    const { transaction: t } = ledger.create(db, input())
    const first = ledger.change(db, [t.id], { payee: 'A' })
    ledger.change(db, [t.id], { payee: 'B' })
    expect(() => ledger.undo(db, first.group!)).toThrow(UserError)
    expect(ledger.get(db, t.id).payee).toBe('B')
  })
  it('clears a category that no longer applies, and ignores empty edits', () => {
    const db = setup()
    const { transaction: t } = ledger.create(db, input())
    expect(ledger.change(db, [t.id], { payee: 'Uber' })).toEqual({ group: null, changed: 0 })
    ledger.change(db, [t.id], { kind: 'investment' })
    expect(ledger.get(db, t.id)).toMatchObject({ category_id: null, subkind: 'investment' })
  })
  it('changes all rows or none', () => {
    const db = setup()
    const { transaction: t } = ledger.create(db, input())
    expect(() => ledger.change(db, [t.id, 'missing'], { payee: 'X' })).toThrow()
    expect(ledger.get(db, t.id).payee).toBe('Uber')
  })
  it('filters, and treats % as text', () => {
    const db = setup([])
    db.exec("INSERT INTO accounts (person_id, name, kind) VALUES (1, 'Axis', 'bank')")
    ledger.create(db, input({ payee: '50% off' }))
    ledger.create(db, input({ kind: 'refund', category_id: null, amount: 345 }))
    expect(ledger.list(db, { q: '%' }).count).toBe(1)
    expect(ledger.list(db, { categories: ['none'] }).count).toBe(1)
    expect(ledger.list(db, { min: 346 }).count).toBe(1)
    expect(ledger.list(db, {}).totals).toMatchObject({ expense: 12345, refund: 345, net: 12000 })
  })
  it('merges payee spellings', () => {
    const db = setup([old({ payee: 'Misc' }), old({ payee: 'Misc' }), old({ payee: 'misc' })])
    expect(ledger.payeeVariants(db)[0].map(v => v.payee)).toEqual(['Misc', 'misc'])
    expect(ledger.mergePayees(db, ['Misc', 'misc'], 'Misc').changed).toBe(1)
    expect(ledger.payeeVariants(db)).toEqual([])
  })
})

describe('reports', () => {
  it('counts refunds against spending and leaves out everything else', () => {
    const db = setup([old({ amount: 100 }), old({ type: 'refund', category: null, amount: 30 }), old({ type: 'non_expense', category: null, non_expense_sub_category: 'salary', amount: 999 })])
    expect(spend(reports.byMonth(db, '2026-01-01', '2026-01-31'))).toEqual({ gross: 10000, refund: 3000, net: 7000 })
  })
  it('puts days in the right week', () => {
    const db = setup([1, 7, 8, 14, 15, 21, 22, 31].map((d, i) => old({ date: `2026-01-${String(d).padStart(2, '0')}`, amount: i + 1 })))
    expect(reports.byWeek(db, '2026-01').map(r => [r.period, r.count])).toEqual([['1', 2], ['2', 2], ['3', 2], ['4', 2]])
  })
  it('lists months newest first across years', () => {
    expect(reports.months(setup(['2025-10-01', '2025-11-01', '2025-12-01', '2026-01-01'].map(date => old({ date }))))).toEqual(['2026-01', '2025-12', '2025-11', '2025-10'])
  })
})

it('notices months whose payments are all dated to a few days', () => {
  const many = (month: string, days: string[], each: number) => days.flatMap(d => Array.from({ length: each }, () => old({ date: `${month}-${d}` })))
  const db = setup([...many('2025-10', ['04', '11', '18', '25'], 12), ...many('2025-11', ['04', '11'], 2), ...many('2025-12', ['01', '02', '03', '04', '05', '06'], 12)])
  expect(['2025-09', '2025-10', '2025-11', '2025-12'].map(m => reports.daysAreRough(db, m))).toEqual([false, true, false, false])
})

it('records holding value over time', () => {
  const db = setup([])
  const h = { symbol: 'X', type: 'mf' as const, person_id: 2, qty: 2, buy_avg: 10, ltp: 20, as_of: '2026-02-01' }
  const { id } = saveHolding(db, h)
  saveHolding(db, { ...h, ltp: 30, as_of: '2026-03-01' }, id)
  // Prices migrated on different days must not look like growth.
  expect(valueHistory(db).map(p => p.people[2]?.value)).toEqual([undefined, 40, 60])
  setSetting(db, 'holdings_history_from', '2026-02-01')
  expect(valueHistory(db).map(p => p.people[2]?.value)).toEqual([40, 60])
})

it('keeps 30 daily and 12 monthly backups', () => {
  const names = Array.from({ length: 500 }, (_, i) => `ledger-${new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10)}.db`)
  const gone = new Set(expired([...names, 'something-else.db']))
  const kept = names.filter(n => !gone.has(n))
  expect(kept.slice(-30)).toEqual(names.slice(-30))
  expect(kept.length).toBeGreaterThanOrEqual(40)
  expect(kept.length).toBeLessThanOrEqual(42)
  expect(gone.has('something-else.db')).toBe(false)
})
