import { lastDay, addMonths } from '../../../../shared/report.ts'

/**
 * Records may stop part-way through a month. Then only the same days of the month before are compared.
 * `last` is the latest record of all.
 */
export function period(month: string, last: string) {
  const prev = addMonths(month, -1), partial = last < lastDay(month)
  const to = partial ? last : lastDay(month)
  return { partial, from: `${month}-01`, to, prev, prevFrom: `${prev}-01`, prevTo: [partial ? `${prev}${to.slice(7)}` : lastDay(prev), lastDay(prev)].sort()[0] }
}

/**
 * The categories that explain most of a change, or none if that would mislead.
 * One is named if it makes up at least half of everything that moved the same way as the total, two if they make up two thirds.
 * If moves the other way cancel more than half, the total is a balance of many things, so nothing is named.
 */
export function explain(changes: { id: string | null; change: number }[]): string[] {
  const total = changes.reduce((n, c) => n + c.change, 0)
  const same = changes.filter(c => c.change * total > 0).map(c => ({ id: c.id, size: Math.abs(c.change) })).sort((a, b) => b.size - a.size)
  const moved = same.reduce((n, c) => n + c.size, 0)
  if (!moved || Math.abs(total) < moved / 2) return []
  const [a, b] = same
  if (a.size >= moved / 2) return a.id ? [a.id] : []
  return b && a.id && b.id && a.size + b.size >= (moved * 2) / 3 ? [a.id, b.id] : []
}
