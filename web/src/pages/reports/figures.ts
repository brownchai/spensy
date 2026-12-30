import { addMonths, lastDay, type ReportRow } from '../../../../shared/report.ts'
import { addDays, daysBetween, plain } from '../../../../shared/text.ts'
import type { Transaction } from '../../../../shared/types.ts'

/* Plain rules behind the figures of the report, chapter and investment pages. No screens here, so they can be tested alone. */

export type Period = 'latest' | '3' | '6' | 'year' | 'all' | 'custom'
const isMonth = (m: string | null): m is string => /^\d{4}-(0[1-9]|1[0-2])$/.test(m ?? '')

/** The months a period covers. "Last 6 months" ends at the latest month with records, and never starts before the first. */
export function periodMonths(period: Period, first: string, last: string, from: string | null, to: string | null): { from: string; to: string } {
  const within = (m: string) => (m < first ? first : m > last ? last : m)
  if (period === 'custom') {
    const [a, b] = [isMonth(from) ? within(from) : first, isMonth(to) ? within(to) : last].sort()
    return { from: a, to: b }
  }
  const start = period === 'latest' ? last : period === 'year' ? `${last.slice(0, 4)}-01` : period === 'all' ? first : addMonths(last, 1 - Number(period))
  return { from: within(start), to: last }
}

/** The latest month is unfinished until its records come within three days of its end. An average must leave it out. */
export const isUnfinished = (month: string, lastDate: string | null) => lastDate !== null && lastDate.slice(0, 7) === month && daysBetween(lastDate, lastDay(month)) > 3

/** Average per whole month, or null when there are not two of them. */
export function average(months: string[], lastDate: string | null, value: (m: string) => number) {
  const whole = months.filter(m => !isUnfinished(m, lastDate))
  return whole.length < 2 ? null : whole.reduce((n, m) => n + value(m), 0) / whole.length
}

export const weekOf = (date: string) => String(Math.min(4, Math.floor((Number(date.slice(8, 10)) - 1) / 7) + 1))
/** Takes payments out of report rows, exactly: each one is added back with its amount reversed. */
export const takeOut = (rows: ReportRow[], payments: Transaction[], period: (date: string) => string): ReportRow[] => [
  ...rows, ...payments.map(t => ({ period: period(t.date), kind: t.kind, subkind: t.subkind, category_id: t.category_id, person_id: t.person_id, total: -t.amount_paise, count: -1 }))
]

/** What a payment adds to a chapter. Income and transfers are not costs. */
export const cost = (t: Pick<Transaction, 'kind' | 'amount_paise'>) => (t.kind === 'expense' || t.kind === 'investment' ? t.amount_paise : t.kind === 'refund' ? -t.amount_paise : 0)
export const total = (rows: Pick<Transaction, 'kind' | 'amount_paise'>[]) => rows.reduce((n, t) => n + cost(t), 0)

export interface Trip { from: string; to: string; days: number; during: number; before: number; after: number }
/**
 * The days away, or null when a cost per day would mean nothing. A chapter is a trip if most of its cost is travel, none of it is an
 * investment, and at least half its payments fall in one run of days (one quiet day in between is fine). Bookings made earlier stay out of the run.
 */
export function tripOf(rows: Transaction[]): Trip | null {
  const paid = rows.filter(t => t.kind === 'expense')
  if (!paid.length || rows.some(t => t.kind === 'investment') || total(paid.filter(t => t.category_id === 'travel')) * 2 <= total(paid)) return null
  let best: string[] = [], run: string[] = []
  for (const d of [...new Set(paid.map(t => t.date))].sort()) {
    run = run.length && daysBetween(run.at(-1)!, d) <= 2 ? [...run, d] : [d]
    if (run.length > best.length) best = run
  }
  const from = best[0], to = best.at(-1)!
  if (best.length < 2 || paid.filter(t => t.date >= from && t.date <= to).length * 2 < paid.length) return null
  const sum = (match: (date: string) => boolean) => total(rows.filter(t => match(t.date)))
  return { from, to, days: daysBetween(from, to) + 1, during: sum(d => d >= from && d <= to), before: sum(d => d < from), after: sum(d => d > to) }
}
export const daysOf = (from: string, to: string) => Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(from, i))

/** On the page of a chapter, "(Goa trip)" after a description only says it again. */
export const withoutName = (description: string, chapter?: string) =>
  (chapter ? description.replace(new RegExp(`\\s*\\(${chapter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`, 'giu'), '').trim() : description)
/** A payee such as "Travel" or "Dining" is only a category, left by the old app. */
export const isCategoryWord = (payee: string, labels: string[]) => labels.some(l => [l, ...l.split(/&|,|\band\b/i)].some(w => plain(w) === plain(payee)))

const SHORT = new Set('SBI HDFC ICICI LIC MF BSE NSE ETF UTI DSP IDFC IDBI PGIM HSBC NASDAQ PSU IT ELSS FOF US USA AI ESG REIT NFO BNP JM ITI NJ'.split(' '))
const SMALL = new Set(['of', 'and', 'the', 'in', 'for'])
/** Fund names often come in capitals. Shown in title case, never stored so. A single word is a market symbol and stays. */
export const fundName = (name: string) => (name !== name.toUpperCase() || !/\s/.test(name.trim()) ? name
  : name.trim().split(/\s+/).map((w, i) => {
    const small = w.toLowerCase()
    return SHORT.has(w) || /\d/.test(w) ? w : i > 0 && SMALL.has(small) ? small : small.replace(/\p{L}/u, c => c.toUpperCase())
  }).join(' ').replaceAll(' - ', ' – '))
