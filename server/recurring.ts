import { z } from 'zod'
import { now, UserError, type DB } from './db.ts'
import { addDays, daysBetween, hasWords, plain } from '../shared/text.ts'
import { addMonths, lastDay } from '../shared/report.ts'
import { EVERY, MONTHS, type Recurring, type RecurringItem, type Transaction } from '../shared/types.ts'

export const recurringInput = z.strictObject({
  name: z.string().trim().min(1, 'Name is required').max(100),
  words: z.string().transform(s => s.split(',').map(plain).filter(Boolean).join(', ')).pipe(z.string().min(2, 'Enter the words to look for').max(500)),
  person_id: z.number().int(), kind: z.enum(['expense', 'investment']), every: z.enum(EVERY),
  status: z.enum(['active', 'stopped', 'ignored'])
})
type Input = z.output<typeof recurringInput>

export function saveRecurring(db: DB, r: Input, id?: number) {
  const args = { ...r, at: now(), id }
  if (id === undefined) return { id: Number(db.prepare('INSERT INTO recurring (name, words, person_id, kind, every, status, updated_at) VALUES (@name, @words, @person_id, @kind, @every, @status, @at)').run(args).lastInsertRowid) }
  if (!db.prepare('UPDATE recurring SET name=@name, words=@words, person_id=@person_id, kind=@kind, every=@every, status=@status, updated_at=@at WHERE id=@id').run(args).changes) throw new UserError('That recurring payment no longer exists.', 404)
  return { id }
}
export const deleteRecurring = (db: DB, id: number) => db.prepare('DELETE FROM recurring WHERE id = ?').run(id)

const median = (n: number[]) => { const s = [...n].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2) }
const near = (a: number, b: number, share: number) => Math.abs(a - b) <= share * Math.max(a, b)
const MONTH = 30.44

/** At least three payments, about whole months apart, of a similar amount. */
function looksMonthly(list: Transaction[]) {
  if (list.length < 3) return false
  const gaps = list.slice(1).map((t, i) => daysBetween(list[i].date, t.date))
  if (Math.abs(median(gaps) - MONTH) > 40) return false
  const regular = gaps.filter(g => { const k = Math.round(g / MONTH); return k >= 1 && k <= 3 && Math.abs(g - k * MONTH) <= 8 }).length
  const mid = median(list.map(t => t.amount_paise))
  return regular / gaps.length >= 0.66 && (mid >= 50_000 || list.every(t => near(t.amount_paise, mid, 0.05)) || list.length > 5 || list.some(t => /subscription/i.test(`${t.payee} ${t.description}`))) && list.filter(t => near(t.amount_paise, mid, 0.35)).length / list.length >= 0.75
}
const COMMON = new Set('subscription payment bill bills recharge upi international transfer monthly fee fees the and for via of to from bank card premium misc dining food groceries shopping entertainment travel utilities received paid'.split(' '))

interface Group { person_id: number; kind: 'expense' | 'investment'; names: string[]; label: string; list: Transaction[] }
function detect(rows: Transaction[]): Group[] {
  const groups = [...Map.groupBy(rows, t => `${t.person_id}|${t.kind}|${plain(t.description || t.payee)}`).values()].map((list): Group => ({
    person_id: list[0].person_id, kind: list[0].kind as Group['kind'], names: [plain(list[0].description || list[0].payee)], label: list.at(-1)!.description || list.at(-1)!.payee, list
  })).filter(g => g.names[0])
  // The same subscription is often written in different ways: "YouTube", "YouTube Premium".
  const byDate = (l: Transaction[]) => l.sort((a, b) => a.date.localeCompare(b.date))
  const seeds = groups.filter(g => looksMonthly(g.list)).sort((a, b) => b.list.length - a.list.length)
  const taken = new Set<Group>()
  const out: Group[] = []
  for (const seed of seeds) {
    if (taken.has(seed)) continue
    taken.add(seed)
    const key = (s: string) => s.split(' ').filter(w => w.length > 2 && !COMMON.has(w))
    const mine = new Set(key(seed.names[0]))
    const mid = median(seed.list.map(t => t.amount_paise))
    for (const g of groups) {
      if (taken.has(g) || g.person_id !== seed.person_id || g.kind !== seed.kind || !key(plain([g.names[0], ...g.list.map(t => t.payee)].join(' '))).some(w => mine.has(w))) continue
      if (!g.list.every(t => near(t.amount_paise, mid, 0.1))) continue
      const joined = byDate([...seed.list, ...g.list])
      if (!looksMonthly(joined)) continue
      taken.add(g); seed.list = joined; seed.names.push(g.names[0])
    }
    out.push(seed)
  }
  return out
}

const step = (date: string, months: number) => {
  const month = addMonths(date.slice(0, 7), months)
  return [`${month}${date.slice(7)}`, lastDay(month)].sort()[0]
}

export function recurring(db: DB): Recurring {
  const rows = db.prepare("SELECT * FROM transactions WHERE deleted_at IS NULL AND kind IN ('expense','investment') ORDER BY date, id").all() as Transaction[]
  const paidBack = new Map(db.prepare("SELECT linked_transaction_id, sum(amount_paise) FROM transactions WHERE deleted_at IS NULL AND kind = 'refund' AND linked_transaction_id IS NOT NULL GROUP BY 1").raw().all() as [string, number][])
  const coverage = db.prepare('SELECT account_id, person_id, max(date) AS last FROM transactions WHERE deleted_at IS NULL GROUP BY 1, 2').all() as { account_id: number; person_id: number; last: string }[]
  const saved = db.prepare('SELECT * FROM recurring ORDER BY name').all() as (Input & { id: number })[]
  const texts = new Map(rows.map(t => [t.id, plain(`${t.payee} ${t.description}`)]))

  const build = (r: Input & { id: number | null }, list: Transaction[]): RecurringItem => {
    const base = { id: r.id, name: r.name, words: r.words, person_id: r.person_id, category_id: list.at(-1)?.category_id ?? null, kind: r.kind, every: r.every }
    const last = list.at(-1)
    if (!last) return { ...base, state: r.status === 'stopped' ? 'stopped' : 'none', amount: 0, monthly: 0, varies: false, was: null, last: null, next: null, seen: null, yearTotal: 0, payments: [] }
    const amounts = list.map(t => t.amount_paise)
    const steps = amounts.slice(1).filter((a, i) => !near(a, amounts[i], 0.05)).length
    const varies = amounts.length > 2 && steps / (amounts.length - 1) > 0.5
    // The start of the current price, and what it was before that.
    let from = amounts.length - 1
    while (from > 0 && near(amounts[from - 1], last.amount_paise, 0.05)) from--
    const was = !varies && from > 0 ? { amount: amounts[from - 1], since: list[from].date } : null
    const amount = varies ? median(amounts.slice(-3)) : last.amount_paise
    const net = Math.max(0, amount - (paidBack.get(last.id) ?? 0))
    const next = step(last.date, MONTHS[r.every])
    const seen = coverage.find(c => c.account_id === last.account_id)!.last
    const personSeen = coverage.filter(c => c.person_id === r.person_id).map(c => c.last).sort().at(-1)!
    const state = r.status === 'stopped' || daysBetween(next, personSeen) > 60 ? 'stopped' : daysBetween(next, seen) > 7 ? 'missing' : 'expected'
    const yearAgo = addDays(personSeen, -365)
    return {
      ...base, state, amount, monthly: Math.round(net / MONTHS[r.every]), varies, was, last: last.date, next, seen,
      yearTotal: list.filter(t => t.date > yearAgo).reduce((s, t) => s + t.amount_paise, 0),
      payments: list.map(t => ({ id: t.id, date: t.date, amount: t.amount_paise })).reverse()
    }
  }

  const taken = new Set<string>()
  const items: RecurringItem[] = [], ignored: Recurring['ignored'] = []
  for (const r of saved) {
    const phrases = r.words.split(', ')
    const list = rows.filter(t => t.person_id === r.person_id && t.kind === r.kind && !taken.has(t.id) && phrases.some(p => hasWords(texts.get(t.id)!, p)))
    for (const t of list) taken.add(t.id)
    if (r.status === 'ignored') ignored.push({ id: r.id, name: r.name, person_id: r.person_id })
    else items.push(build(r, list))
  }
  for (const g of detect(rows.filter(t => !taken.has(t.id))))
    items.push(build({ id: null, name: g.label, words: g.names.join(', '), person_id: g.person_id, kind: g.kind, every: 'month', status: 'active' }, g.list))
  return { items: items.sort((a, b) => b.monthly - a.monthly || a.name.localeCompare(b.name)), ignored }
}
