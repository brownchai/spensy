import { daysBetween } from '../../../../shared/text.ts'
import { dates } from '../../api.ts'

/* What can be said about the prices of holdings, and which typed ones to ask about. */

const RECENT = 7, OLD = 31 // days
const months = (days: number) => Math.floor(days / 30.44)
/** "12 days old", "over 5 months old", or "10 days to 5 months old". */
const ages = (from: number, to: number) => {
  const words = (d: number, over = '') => (d < 60 ? `${d} ${d === 1 ? 'day' : 'days'}` : `${over}${months(d)} months`)
  return words(from) === words(to) ? `${words(to, 'over ')} old` : `${words(from)} to ${words(to)} old`
}

/** How old the prices are, by number and by value. "Current" only when every price is recent. */
export function priceAges(list: { as_of: string; value: number }[], today: string) {
  const days = list.map(h => ({ ...h, days: Math.max(0, daysBetween(h.as_of, today)) })).sort((a, b) => a.days - b.days)
  const recent = days.filter(h => h.days <= RECENT), rest = days.filter(h => h.days > RECENT), old = days.filter(h => h.days > OLD)
  const worth = (l: typeof days) => l.reduce((n, h) => n + h.value, 0)
  const share = (l: typeof days) => (worth(days) > 0 ? worth(l) / worth(days) : l.length / days.length)
  const allToday = recent.at(-1)?.days === 0
  const span = dates(days.at(-1)!.as_of, days[0].as_of)
  const part = share(rest), percent = part > 0.995 ? 'almost all' : part < 0.01 ? 'less than 1%' : `${Math.round(part * 100)}%`
  const text = !rest.length ? `Prices are from ${allToday ? 'today' : span}, so they are current.`
    : !recent.length ? `Prices are from ${span}, ${ages(rest[0].days, rest.at(-1)!.days)}.`
    : `${recent.length} of ${days.length} prices ${recent.length === 1 ? 'is' : 'are'} from ${allToday ? 'today' : `the last ${RECENT} days`}. The other ${rest.length === 1 ? 'one is' : `${rest.length} are`} ${ages(rest[0].days, rest.at(-1)!.days)}, and ${rest.length === 1 ? 'is' : 'are'} ${percent} of the value.`
  // A few small holdings with old prices do not make the whole figure old.
  const outdated = old.length > 0 && share(old) >= 0.05
  return { text, current: !rest.length, outdated, /** Money put in after this day may be missing from the value. */ since: (outdated ? old : days)[0].as_of }
}

/** How many times larger or smaller `to` is, if that is more than anyone expects. Otherwise null. */
export const jump = (from: number, to: number, limit = 3) => (from > 0 && (to > from * limit || to < from / limit) ? to / from : null)
/** "1,000 times", or for a fall "only 10% of". */
export const times = (r: number) => (r >= 1 ? `${r.toLocaleString('en-IN', { maximumFractionDigits: r < 10 ? 1 : 0 })} times` : r < 0.01 ? 'less than 1% of' : `only ${Math.round(r * 100)}% of`)
/** If a total was typed where the price of one unit belongs: that price. `near` is a price known to be right. */
export const perUnit = (typed: number, qty: number, near: number, limit = 3) =>
  qty > 0 && qty !== 1 && typed > 0 && jump(near, typed / qty, limit) === null ? Number((typed / qty).toFixed(4)) : null
