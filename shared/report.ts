import type { Effect, Kind, Subkind } from './types.ts'

export interface ReportRow {
  period: string; kind: Kind; subkind: Subkind | null; category_id: string | null; person_id: number; total: number; count: number
}
export interface Spend { gross: number; refund: number; net: number }

/** The one definition of spending: expenses minus refunds. Everything else is ignored. */
export function spend(rows: ReportRow[]): Spend {
  let gross = 0, refund = 0
  for (const r of rows) {
    if (r.kind === 'expense') gross += r.total
    else if (r.kind === 'refund') refund += r.total
  }
  return { gross, refund, net: gross - refund }
}
export const netBy = (rows: ReportRow[], match: (r: ReportRow) => boolean) => spend(rows.filter(match)).net

/** How much changing the type of some payments changes the household's totals. Every preview uses this. */
export function effectOf(changes: { from: Kind; to: Kind; amount: number }[]): Effect {
  const e = { spending: 0, income: 0 }
  for (const c of changes) {
    for (const [kind, sign] of [[c.from, -1], [c.to, 1]] as const) {
      if (kind === 'expense') e.spending += sign * c.amount
      if (kind === 'refund') e.spending -= sign * c.amount
      if (kind === 'income') e.income += sign * c.amount
    }
  }
  return e
}

export const addMonths = (month: string, n: number): string => {
  const [y, m] = month.split('-').map(Number)
  const i = y * 12 + (m - 1) + n
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}
export const monthRange = (from: string, to: string): string[] => {
  const out: string[] = []
  for (let m = from; m <= to && out.length < 600; m = addMonths(m, 1)) out.push(m)
  return out
}
export const lastDay = (month: string): string => {
  const [y, m] = month.split('-').map(Number)
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}
