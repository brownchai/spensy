import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { GoalPlan, GoalStatus, Transaction } from '../../../../shared/types.ts'
import { describe, query, monthName, showDate, showDay, useApp } from '../../api.ts'
import { CategoryIcon, Icon } from '../../icons.tsx'
import { useFrame } from '../../nav.ts'
import { Button, Notice, Row } from '../../ui.tsx'
import type { GoalKey, PlanGoal } from './goals.ts'

export const paymentsLink = (o: Parameters<typeof query>[0]) => `/transactions${query(o)}`
/** "December", or "December 2025" when it is not this year. */
export { monthName }

/** True from this width on, as in `48rem`. Only for what a style cannot do, such as another reading order. */
export function useWide(from: string) {
  const [wide, setWide] = useState(() => matchMedia(`(min-width: ${from})`).matches)
  useEffect(() => {
    const m = matchMedia(`(min-width: ${from})`), change = () => setWide(m.matches)
    change()
    m.addEventListener('change', change)
    return () => m.removeEventListener('change', change)
  }, [from])
  return wide
}

export function useGoalName() {
  const app = useApp()
  return (g: GoalKey) => (g.type === 'invest' ? 'Investments' : g.category_id ? app.category(g.category_id)?.label ?? 'Unknown category' : 'All spending')
}

/** An account that has gone quiet may be missing records, so nothing is claimed as settled. */
export const soFar = (plan: GoalPlan) => (plan.quiet.length ? ' so far' : '')

const WORDS: Record<GoalStatus, string> = { met: 'Met', missed: 'Over the limit', over: 'Over the limit', fast: 'Spending fast', ontrack: 'On track', open: 'Not there yet', waiting: 'No records yet' }
const isWarning = (g: PlanGoal) => g.type === 'limit' && ['missed', 'over', 'fast'].includes(g.status)
const lookOf = (g: PlanGoal) => (g.status === 'met' ? 'text-good' : isWarning(g) ? 'rounded bg-warn-soft px-1.5 text-warn-ink' : 'text-muted')
const wordsOf = (g: PlanGoal, plan: GoalPlan) => `${g.type === 'invest' && g.status === 'missed' ? 'Not reached' : WORDS[g.status]}${g.status === 'waiting' ? '' : soFar(plan)}`
/** The state of a goal in words. Colour only repeats what the words say. */
export const Status = ({ g, plan }: { g: PlanGoal; plan: GoalPlan }) => <span className={`whitespace-nowrap ${lookOf(g)}`}>{wordsOf(g, plan)}</span>
/** For Home, where the hero already says "so far". Only "Met" repeats it, as it would sound settled. */
export const ShortStatus = ({ g, plan }: { g: PlanGoal; plan: GoalPlan }) => <span className={`whitespace-nowrap ${lookOf(g)}`}>{g.status === 'met' ? wordsOf(g, plan) : wordsOf(g, { ...plan, quiet: [] })}</span>
/**
 * The state of a limit and what is left of it, in one line: "On track, ₹6,096 left" or "₹3,329 over its limit".
 * If records may be missing, a finished month gets no verdict, only what is left.
 */
export function StatusLine({ g, plan }: { g: PlanGoal; plan: GoalPlan }) {
  const { money } = useApp()
  const left = g.amount - g.actual
  if (g.status === 'met' && plan.quiet.length) return <span className="text-muted">{money(left)} left</span>
  return <span className={`box-decoration-clone ${lookOf(g)}`}>{left < 0 ? `${money(-left)} over its limit` : `${wordsOf(g, { ...plan, quiet: [] })}, ${money(left)} left`}</span>
}
/** What is left of a goal, or how far past it is. */
export function useGap() {
  const { money } = useApp()
  return (g: PlanGoal) => {
    const left = g.amount - g.actual, gap = money(Math.abs(left))
    if (g.type === 'limit') return `${gap} ${left < 0 ? 'over' : 'left'}`
    return left > 0 ? `${gap} ${g.status === 'missed' ? 'short' : 'to go'}` : left < 0 ? `${gap} more` : 'Reached'
  }
}

/**
 * A row that also shows a bar: beside the words on a desktop, and below them on a phone.
 * The text column, bar and amount line up from one row to the next.
 */
export function BarRow({ icon, title, note, amount, amountNote, bar, to, onClick }: { icon: ReactNode; title: ReactNode; note?: ReactNode; amount: ReactNode; amountNote?: ReactNode; bar?: ReactNode; to?: string; onClick?: () => void }) {
  const body = <>
    {icon}
    <span className="min-w-0"><span className="block font-medium wrap-anywhere">{title}</span>{note && <span className="block text-sm text-muted">{note}</span>}</span>
    <span className="text-right whitespace-nowrap tabular-nums sm:col-start-4 sm:row-start-1"><span className="block">{amount}</span>{amountNote && <span className="block text-sm text-muted">{amountNote}</span>}</span>
    {bar && <span className="col-span-2 col-start-2 block sm:col-span-1 sm:col-start-3 sm:row-start-1">{bar}</span>}
  </>
  const style = 'row-main grid min-h-16 min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-2.5 text-left sm:grid-cols-[auto_minmax(0,1.7fr)_minmax(0,1fr)_10.5rem] md:px-5'
  return <li className="row flex">{to ? <Link to={to} className={style}>{body}</Link> : <button type="button" onClick={onClick} className={style}>{body}</button>}</li>
}

/** The link beside a section's title. On a phone it is 44px high without moving the title. */
export const More = ({ to, children }: { to: string; children: string }) => <Link to={to} className="link -my-3 py-3 md:my-0 md:py-0">{children}</Link>

/** One payment. It opens for editing over the page. */
export function PaymentRow({ t }: { t: Transaction }) {
  const app = useApp()
  const { open } = useFrame()
  const incoming = t.kind === 'refund' || t.kind === 'income'
  return <Row icon={<CategoryIcon category={app.category(t.category_id)} kind={t.kind} />} title={t.payee} onClick={() => open(t)}
    note={[showDay(t.date), app.person(t.person_id), describe(t)].filter(Boolean).join(' · ')}
    amount={<span className={incoming ? 'text-good' : t.kind === 'expense' ? '' : 'text-muted'}>{app.money(t.amount_paise, { sign: incoming, exact: true })}</span>} />
}

/** One message for everything that may be missing: records that end early (`behind`), and accounts that have gone quiet. */
export function MissingRecords({ plan, behind }: { plan: GoalPlan; behind?: string }) {
  const app = useApp()
  const { quiet } = plan
  if (!quiet.length && !behind) return null
  const list = quiet.map(q => ({ ...q, account: app.accounts.find(a => a.id === q.account_id)! }))
  const label = (a: (typeof list)[number]['account']) => `${a.name} (${app.person(a.person_id)})`
  const kind = list.every(q => q.account.kind === 'card') ? 'cards' : 'accounts'
  const effect = quiet.length === 0 ? '' : plan.final ? `, so ${monthName(plan.month)} may not be complete` : ', so spending may be higher'
  const one = list.length === 1 && `${label(list[0].account)} has no records after ${showDate(list[0].last)}`
  const text = `${behind ? `Your latest record is from ${showDate(behind)}` : ''}${behind && quiet.length ? '. ' : ''}${one || (quiet.length ? `${quiet.length} ${kind} have no recent records` : '')}${effect}.`
  return (
    <div className="mb-4">
      <Notice action={<Button to="/import">Import a statement</Button>}>
        {list.length > 1 ? <details className="group">
          <summary className="flex min-h-11 list-none items-center gap-1 md:min-h-0 [&::-webkit-details-marker]:hidden"><span>{text}</span><Icon name="down" size={16} className="text-muted group-open:rotate-180" /></summary>
          <div className="mt-1.5 mb-1 max-w-sm text-sm">
            <p className="flex justify-between gap-4 text-muted"><span>{kind === 'cards' ? 'Card' : 'Account'}</span><span>Last record</span></p>
            <ul>{list.map(q => <li key={q.account_id} className="flex justify-between gap-4 py-0.5"><span className="min-w-0">{label(q.account)}</span><span className="whitespace-nowrap">{showDate(q.last)}</span></li>)}</ul>
            <p className="mt-1 text-muted">If you have used them since, a newer statement brings these figures up to date.</p>
          </div>
        </details> : text}
      </Notice>
    </div>
  )
}
