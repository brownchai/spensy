import { effectOf } from '../../../../shared/report.ts'
import { KIND_LABELS, type Effect, type Kind, type MatchChoice, type Transaction } from '../../../../shared/types.ts'
import { api, describe, showDate, useApp, useSaveOnce } from '../../api.ts'
import { CategoryIcon } from '../../icons.tsx'
import { Amount } from '../Transactions.tsx'
import { filedAs } from '../transactions/words.ts'

export const saveMatches = (choices: MatchChoice[]) => api<{ group: string; changed: number }>('/matches', 'POST', { choices })
export const useMatch = () => useSaveOnce(saveMatches)
export const undoGroup = (group: string) => () => api('/undo', 'POST', { group })

/** What a change does to the household's totals, in words. */
export function useEffectText() {
  const app = useApp()
  const part = (name: string, n: number) => n !== 0 && `${name} ${n > 0 ? 'goes up' : 'goes down'} by ${app.money(Math.abs(n), { exact: true })}`
  return (e: Effect) => [part('spending', e.spending), part('income', e.income)].filter(Boolean).join(', ').replace(/^\w/, c => c.toUpperCase()) || 'Household totals stay the same'
}
/** Totals without this payment. A transfer is not counted, so this is the same as making it one. */
export const without = (t: Pick<Transaction, 'kind' | 'amount_paise'>) => effectOf([{ from: t.kind, to: 'transfer' satisfies Kind, amount: t.amount_paise }])

/** One payment in full, as text. `label` says which side it is. */
export function Payment({ t, label }: { t: Transaction; label?: string }) {
  const app = useApp()
  const more = describe(t), filed = filedAs(t, app.category(t.category_id))
  return (
    <div className="min-w-0">
      {label && <p className="mb-1 text-sm font-medium text-muted md:mb-2">{label}</p>}
      <div className="flex items-start gap-3">
        <CategoryIcon category={app.category(t.category_id)} kind={t.kind} />
        {/* Only the payee gives way to the amount, so the lines below have the whole width. */}
        <div className="min-w-0 flex-1"><div className="flex items-start gap-3"><p className="min-w-0 flex-1 font-medium wrap-anywhere">{t.payee}</p><span className="shrink-0 tabular-nums"><Amount t={t} /></span></div>{more && <p className="wrap-anywhere">{more}</p>}
          <p className="text-sm text-muted">{showDate(t.date)} · {app.account(t.account_id)} · {app.person(t.person_id)} · {t.kind === 'expense' || t.kind === 'refund' || filed === KIND_LABELS[t.kind] ? filed : `${KIND_LABELS[t.kind]}, ${filed.toLowerCase()}`}</p></div>
      </div>
    </div>
  )
}
