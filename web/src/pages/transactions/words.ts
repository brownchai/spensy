import { canHaveCategory, KIND_LABELS, SUBKIND_LABELS, type Category, type Kind, type Subkind } from '../../../../shared/types.ts'
import { addMonths, lastDay } from '../../../../shared/report.ts'
import { showDate, showMonth, today } from '../../api.ts'

/** How a payment is filed, in words: "Shopping", "No category", "Refund, Shopping", "Salary". */
export const filedAs = (t: { kind: Kind; subkind: Subkind | null }, category?: Pick<Category, 'label'>) =>
  canHaveCategory(t.kind) ? `${t.kind === 'refund' ? 'Refund, ' : ''}${category?.label ?? (t.kind === 'refund' ? 'no category' : 'No category')}` : t.subkind ? SUBKIND_LABELS[t.subkind] : KIND_LABELS[t.kind]

/** What is unclear about a payment. The stored reason is a sentence, so it is recognised by its words. */
export const doubt = (reason: string): 'duplicate' | 'income' | 'transfer' | 'other' =>
  /duplicate/i.test(reason) ? 'duplicate' : /was "other income"/i.test(reason) ? 'income' : /looks like a transfer/i.test(reason) ? 'transfer' : 'other'
/** A few words for a list. The full reason is in the editor. */
export const shortReason = (reason: string) => ({ duplicate: 'possible duplicate', income: 'income or a transfer?', transfer: 'may be a transfer', other: reason })[doubt(reason)]

export const monthOf = (from: string, to: string) => (from.endsWith('-01') && to === lastDay(from.slice(0, 7)) ? from.slice(0, 7) : null)
export const monthDates = (m: string) => ({ from: `${m}-01`, to: lastDay(m) })
/** The dates of a filter in words, or nothing for all time. */
export const periodText = (from: string, to: string) => {
  const m = monthOf(from, to)
  return m ? showMonth(m) : from && to ? (from === to ? showDate(from) : `${showDate(from)} to ${showDate(to)}`) : from ? `From ${showDate(from)}` : to ? `Until ${showDate(to)}` : ''
}
export const recentMonths = () => { const now = today().slice(0, 7); return { now, last: addMonths(now, -1) } }
