import { z } from 'zod'
import { UserError, type DB } from './db.ts'
import { recurring } from './recurring.ts'
import { localDate } from './backup.ts'
import { byMonth, months as allMonths } from './reports.ts'
import { addDays, daysBetween } from '../shared/text.ts'
import { addMonths, lastDay, netBy, spend } from '../shared/report.ts'
import { amount, MONTHS, type FixedCost, type Goal, type GoalPlan, type GoalStatus, type Transaction } from '../shared/types.ts'

/** A limit without a category covers all spending. */
const goalList = z.array(z.strictObject({ type: z.enum(['limit', 'invest']), category_id: z.string().min(1, 'Choose a category from the list.').nullable(), amount })).max(30)
/** `expect` is for Undo: the goals that must still be there, or nothing is changed. */
export const goalsInput = z.strictObject({ goals: goalList, expect: goalList.optional() })

const goalsOf = (db: DB, month: string) =>
  db.prepare('SELECT type, category_id, amount_paise AS amount FROM goals WHERE month = ? ORDER BY type DESC, category_id IS NOT NULL, amount_paise DESC').all(month) as Goal[]

export const goalMonths = (db: DB) => db.prepare('SELECT DISTINCT month FROM goals ORDER BY month').pluck().all() as string[]

const sameGoals = (a: Goal[], b: Goal[]) => {
  const text = (list: Goal[]) => list.map(g => `${g.type}|${g.category_id ?? ''}|${g.amount}`).sort().join()
  return text(a) === text(b)
}

/** Replace the month's goals and return the ones before. An empty list clears them. */
export function saveGoals(db: DB, month: string, goals: Goal[], expect?: Goal[]): Goal[] {
  const keys = goals.map(g => `${g.type}|${g.category_id ?? ''}`)
  if (new Set(keys).size !== keys.length) throw new UserError('Set only one goal for each category.')
  for (const g of goals) {
    if (g.type === 'invest' && g.category_id) throw new UserError('An investment goal has no category.')
    if (g.category_id && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(g.category_id)) throw new UserError('Choose a category from the list.')
  }
  return db.transaction(() => {
    const before = goalsOf(db, month)
    if (expect && !sameGoals(before, expect)) throw new UserError('These goals have been changed since, so they were left as they are.', 409)
    db.prepare('DELETE FROM goals WHERE month = ?').run(month)
    const add = db.prepare('INSERT INTO goals (month, type, category_id, amount_paise) VALUES (?, ?, ?, ?)')
    for (const g of goals) add.run(month, g.type, g.category_id, g.amount)
    return before
  })()
}

const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7))

/**
 * The last month that has been paid for. Rent usually paid on the 3rd but sent on the 28th is next month's, unless this
 * month's is still unpaid. Rent usually paid on the 28th but sent on the 3rd is the month before's, if that is unpaid.
 */
function lastCovered(dates: string[], every: number): string {
  const usualDay = median(dates.map(d => Number(d.slice(8))))
  const covered: string[] = []
  const paidFor = (month: string) => covered.some(c => { const n = monthsBetween(c, month); return n >= 0 && n < every })
  for (const date of [...dates].sort()) {
    const day = Number(date.slice(8)), month = date.slice(0, 7), before = addMonths(month, -1)
    covered.push(usualDay <= 10 && day >= 21 && paidFor(month) ? addMonths(month, 1) : usualDay >= 21 && day <= 10 && !paidFor(before) ? before : month)
  }
  return covered.sort().at(-1)!
}

/** Recurring expenses that were paid this month, or are still expected in it. */
function fixedCosts(db: DB, month: string, final: boolean): FixedCost[] {
  const category = db.prepare('SELECT category_id FROM transactions WHERE id = ?').pluck()
  const back = db.prepare("SELECT coalesce(sum(amount_paise), 0) FROM transactions WHERE linked_transaction_id = ? AND kind = 'refund' AND deleted_at IS NULL AND substr(date, 1, 7) = ?").pluck()
  const refunded = db.prepare("SELECT coalesce(sum(amount_paise), 0) FROM transactions WHERE linked_transaction_id = ? AND kind = 'refund' AND deleted_at IS NULL").pluck()
  return recurring(db).items.filter(r => r.kind === 'expense' && r.payments.length)
    // Something that varies and was only guessed to be recurring, such as petrol, is not a fixed cost.
    .filter(r => r.id !== null || !r.varies)
    .flatMap((r): FixedCost[] => {
      const base = { name: r.name, person_id: r.person_id, varies: false, late: false }
      const paid = [...Map.groupBy(r.payments.filter(p => p.date.startsWith(month)), p => category.get(p.id) as string | null)]
        .map(([category_id, list]): FixedCost => ({ ...base, category_id, amount: list.reduce((n, p) => n + p.amount - (back.get(p.id, month) as number), 0), paid: list[0].date }))
      if (final || r.state === 'stopped') return paid
      const every = MONTHS[r.every]
      const away = monthsBetween(lastCovered(r.payments.map(p => p.date), every), month)
      // Unpaid from the month before: keep holding the money, but not once a second payment has gone by.
      const overdue = every > 1 && away === every + 1 && r.next! < r.seen!
      const skipped = r.state === 'missing' && daysBetween(addMonths(r.next!.slice(0, 7), every) + r.next!.slice(7), r.seen!) > 7
      if (away <= 0 || (away % every && !overdue) || skipped) return paid
      const latest = r.payments[0], net = latest.amount - (refunded.get(latest.id) as number)
      return [...paid, { ...base, category_id: category.get(latest.id) as string | null, amount: r.varies || net <= 0 ? r.amount : net, paid: null, varies: r.varies, late: r.state === 'missing' }]
    }).sort((a, b) => b.amount - a.amount)
}

const median = (n: number[]) => { const s = [...n].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2 }
const round = (paise: number, up = false) => Math.max(0, (up ? Math.ceil : Math.round)(paise / 50_000) * 50_000)

/** What a normal month costs: the middle of the last six recorded months, leaving out trips and other chapters. */
function usual(db: DB, month: string, last: string | null) {
  const full = (m: string) => last !== null && (last.slice(0, 7) > m || (last.startsWith(m) && Number(last.slice(8)) >= 25))
  const first = db.prepare('SELECT min(date) FROM transactions WHERE deleted_at IS NULL').pluck().get() as string | null
  const recorded = new Set(allMonths(db))
  const months = [6, 5, 4, 3, 2, 1].map(n => addMonths(month, -n)).filter(m => recorded.has(m) && full(m) && !(first!.startsWith(m) && Number(first!.slice(8)) > 7))
  const rows = months.length ? byMonth(db, `${months[0]}-01`, lastDay(months.at(-1)!), true) : []
  const mid = (value: (m: string) => number) => (months.length ? round(median(months.map(value))) : 0)
  return {
    months: months.length,
    total: mid(m => netBy(rows, r => r.period === m)),
    invest: mid(m => rows.filter(r => r.period === m && r.kind === 'investment').reduce((n, r) => n + r.total, 0)),
    category: (id: string) => mid(m => netBy(rows, r => r.period === m && r.category_id === id))
  }
}

export function goalPlan(db: DB, month: string, today = localDate()): GoalPlan {
  const start = `${month}-01`, end = lastDay(month)
  // A mistyped future date must not make earlier months look finished.
  const last = db.prepare('SELECT max(date) FROM transactions WHERE deleted_at IS NULL AND date <= ?').pluck().get(today) as string | null
  const latest = db.prepare('SELECT max(date) FROM transactions WHERE deleted_at IS NULL AND date BETWEEN ? AND ?').pluck().get(start, [end, today].sort()[0]) as string | null
  // Later records exist, so this month's figures are complete as far as the app can tell.
  const final = latest !== null && last! > end
  const asOf = final ? end : latest
  const days = Number(end.slice(8)), day = asOf ? Number(asOf.slice(8)) : 0
  const rows = byMonth(db, start, end)
  const fixed = fixedCosts(db, month, final)
  const invested = rows.filter(r => r.kind === 'investment').reduce((n, r) => n + r.total, 0)
  const actualOf = (g: Goal) => g.type === 'invest' ? invested : g.category_id ? netBy(rows, r => r.category_id === g.category_id) : spend(rows).net
  const biggest = db.prepare(`SELECT * FROM transactions WHERE deleted_at IS NULL AND date BETWEEN @start AND @end AND kind = @kind
    AND (@category IS NULL OR category_id = @category) ORDER BY amount_paise DESC, date LIMIT 5`)

  const goals = goalsOf(db, month).map(g => {
    const actual = actualOf(g)
    const mine = g.type === 'limit' ? fixed.filter(f => !g.category_id || f.category_id === g.category_id) : []
    const paid = mine.filter(f => f.paid).reduce((n, f) => n + f.amount, 0)
    const due = mine.filter(f => !f.paid).reduce((n, f) => n + f.amount, 0)
    // Pace is judged on what is left after fixed costs, since rent on the 3rd is not a sign of overspending.
    const room = g.amount - paid - due
    const status: GoalStatus = g.type === 'invest' ? (actual >= g.amount ? 'met' : final ? 'missed' : asOf ? 'open' : 'waiting')
      : final ? (actual <= g.amount ? 'met' : 'missed') : !asOf ? 'waiting' : actual > g.amount ? 'over'
      : actual + due > g.amount || actual - paid > room * (day / days + 0.1) ? 'fast' : 'ontrack'
    return { ...g, actual, due, status, top: biggest.all({ start, end, kind: g.type === 'invest' ? 'investment' : 'expense', category: g.category_id }) as Transaction[] }
  })

  // Accounts in regular use that go quiet before the month ends, so a statement may be missing. A finished month needs
  // this too: one newer record from another account is enough to finish it. Long afterwards, take the silence as real.
  const quiet = asOf === null || last! > addDays(end, 60) ? [] : db.prepare(`SELECT account_id, max(date) AS last FROM transactions
    WHERE deleted_at IS NULL AND date <= @last AND account_id IN (SELECT id FROM accounts WHERE active = 1) GROUP BY 1
    HAVING max(date) < date(@asOf, '-7 days') AND count(DISTINCT CASE WHEN date >= @since THEN substr(date, 1, 7) END) >= 2 ORDER BY 2`)
    .all({ asOf, last, since: `${addMonths(month, -3)}-01` }) as { account_id: number; last: string }[]

  const normal = usual(db, month, last), before = addMonths(month, -1)
  const lastMonth = byMonth(db, `${before}-01`, lastDay(before))
  const categories = db.prepare('SELECT id FROM categories WHERE active = 1 ORDER BY sort, label').pluck().all() as string[]
  const suggest = (type: Goal['type'], category_id: string | null, usual: number, last: number) => {
    const known = type === 'invest' ? 0 : fixed.filter(f => !category_id || f.category_id === category_id).reduce((n, f) => n + f.amount, 0)
    return { type, category_id, usual, last, fixed: known, suggested: Math.max(usual, round(known, true)) }
  }
  const suggestions = [
    suggest('limit', null, normal.total, spend(lastMonth).net),
    ...categories.map(id => suggest('limit', id, normal.category(id), netBy(lastMonth, r => r.category_id === id))),
    suggest('invest', null, normal.invest, lastMonth.filter(r => r.kind === 'investment').reduce((n, r) => n + r.total, 0))
  ]
  const previous = db.prepare('SELECT max(month) FROM goals WHERE month < ?').pluck().get(month) as string | null
  return {
    month, asOf, final, daysLeft: days - day, goals, fixed, quiet,
    suggestions, usualMonths: normal.months, previous: previous ? { month: previous, goals: goalsOf(db, previous) } : null
  }
}
