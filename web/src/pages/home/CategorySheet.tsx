import type { ReactNode } from 'react'
import type { Transaction } from '../../../../shared/types.ts'
import { useApp, useData } from '../../api.ts'
import { Bar, ErrorNote, Figure, List, Sheet, Skeleton } from '../../ui.tsx'
import { More, monthName, PaymentRow, paymentsLink } from '../plan/parts.tsx'
import { period } from './compare.ts'

/** Why a category changed: the same days of both months side by side, with the biggest payments of each. */
export function CategorySheet({ id, label, now, before, month, hasBefore, status, onClose }: { id: string; label: string; now: number; before: number; month: string; hasBefore: boolean; status?: ReactNode; onClose: () => void }) {
  const app = useApp()
  const p = period(month, app.lastDate!), top = Math.max(now, before, 1), change = now - before
  const days = (m: string, to: string) => (p.partial ? `1–${Number(to.slice(8))} ${monthName(m)}` : monthName(m))
  const months = [{ name: days(month, p.to), total: now, from: p.from, to: p.to }, ...(hasBefore ? [{ name: days(p.prev, p.prevTo), total: before, from: p.prevFrom, to: p.prevTo }] : [])]
  return (
    <Sheet title={label} onClose={onClose}>
      <Figure small label={`Spent, ${months[0].name}`} value={app.money(now)}>
        <p>{!hasBefore ? `There are no records for ${days(p.prev, p.prevTo)} to compare with.` : `${change ? `${app.money(Math.abs(change))} ${change > 0 ? 'more' : 'less'} than` : 'The same as'} ${months[1].name}.`}</p></Figure>
      {status && <p className="mt-1 text-sm">{status}</p>}
      {hasBefore && <dl className="mt-4 space-y-3">{months.map(m => (
        <div key={m.from}><div className="mb-1 flex justify-between gap-4"><dt>{m.name}</dt><dd className="tabular-nums">{app.money(m.total)}</dd></div><Bar value={m.total} max={top} /></div>))}</dl>}
      {months.map(m => <Biggest key={m.from} category={id} {...m} />)}
    </Sheet>
  )
}

function Biggest({ category, name, from, to }: { category: string; name: string; from: string; to: string }) {
  const { data, error } = useData<{ rows: Transaction[]; count: number }>(paymentsLink({ category, kind: 'expense,refund', from, to, sort: 'amount', dir: 'desc' }))
  const title = `Biggest payments, ${name}`
  return (
    <section className="mt-6">
      <div className="mb-2 flex items-baseline justify-between gap-4"><h3 className="font-semibold">{title}</h3>
        {data && data.count > 0 && <More to={paymentsLink({ category, kind: 'expense,refund', from, to, sort: 'amount', dir: 'desc' })}>{data.count === 1 ? 'See it' : `See all ${data.count.toLocaleString('en-IN')}`}</More>}</div>
      <ErrorNote error={error} />
      {!data ? !error && <Skeleton rows={3} /> : data.rows.length ? <div className="-mx-4 border-y border-line md:-mx-5"><List label={title} bare>{data.rows.slice(0, 5).map(t => <PaymentRow key={t.id} t={t} />)}</List></div> : <p className="text-muted">No payments.</p>}
    </section>
  )
}
