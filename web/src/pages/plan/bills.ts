import { daysBetween } from '../../../../shared/text.ts'
import type { RecurringItem } from '../../../../shared/types.ts'
import { showDate, today } from '../../api.ts'

/** When an expected bill is due, in words. A date that has passed is not called missed: the records may stop before it. */
export function when({ next, seen }: Pick<RecurringItem, 'next' | 'seen'>) {
  const days = daysBetween(today(), next!)
  // Within the year ahead, the day and month say enough.
  const date = days >= 0 && days < 300 ? showDate(next!, { year: false }) : showDate(next!)
  if (days < 0) return seen && seen < next! ? `Due ${date}, records for this account stop on ${showDate(seen)}` : `Due ${date}, not seen yet`
  if (days <= 1) return `${days ? 'Tomorrow' : 'Today'}, ${date}`
  return days <= 14 ? `${date}, in ${days} days` : date
}
