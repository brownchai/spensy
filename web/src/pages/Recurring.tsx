import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { Every, Recurring as Data, RecurringItem } from '../../../shared/types.ts'
import { plain } from '../../../shared/text.ts'
import { api, showDate, useApp, useData, useSaveOnce } from '../api.ts'
import { CategoryIcon } from '../icons.tsx'
import { PLAN_TABS } from '../nav.ts'
import { Button, Cancel, Empty, ErrorNote, Field, Figure, List, ListHeading, Page, Row, Section, Segmented, Sheet, Skeleton, useToast } from '../ui.tsx'
import { when } from './plan/bills.ts'
import { monthName, useWide } from './plan/parts.tsx'

const EVERY_LABELS: Record<Every, string> = { month: 'Every month', quarter: 'Every 3 months', year: 'Every year' }
const keyOf = (r: RecurringItem) => `${r.id ?? r.words}|${r.person_id}|${r.kind}`

export function Recurring() {
  const app = useApp()
  // On a phone the answer comes first, and the button below it.
  const wide = useWide('48rem')
  const add = <Button look="main" icon="plus" onClick={() => setEditing('new')}>Add a bill</Button>
  const [params, setParams] = useSearchParams()
  const person = app.people.some(p => String(p.id) === params.get('person')) ? params.get('person')! : ''
  const [editing, setEditing] = useState<RecurringItem | 'new' | null>(null)
  const { data, error } = useData<Data>('/recurring')
  const restore = useSaveOnce((id: number) => api(`/recurring/${id}`, 'DELETE'), id => id)
  const mine = <T extends { person_id: number }>(list: T[]) => list.filter(r => !person || r.person_id === Number(person))
  const items = mine(data?.items ?? []), ignored = mine(data?.ignored ?? [])
  const of = (state: RecurringItem['state']) => items.filter(r => r.state === state)
  const coming = of('expected').sort((a, b) => a.next!.localeCompare(b.next!) || b.amount - a.amount)
  const missing = of('missing').sort((a, b) => a.next!.localeCompare(b.next!)), none = of('none'), stopped = of('stopped')
  const current = items.length - stopped.length
  const monthly = (kind: string) => items.filter(r => r.state !== 'stopped' && r.kind === kind).reduce((n, r) => n + r.monthly, 0)
  const cost = monthly('expense'), invested = monthly('investment')
  const folded = stopped.length + ignored.length

  const priceNote = ({ was, amount }: RecurringItem) => was && `${app.money(Math.abs(amount - was.amount))} ${amount > was.amount ? 'more' : 'less'} since ${monthName(was.since.slice(0, 7), 'short')}`
  const row = (r: RecurringItem) => {
    const date = r.state === 'expected' ? when(r) : r.state === 'missing' ? `Expected ${showDate(r.next!)}` : r.state === 'stopped' ? (r.last ? `Last paid ${showDate(r.last)}` : 'Stopped') : 'No payments match yet'
    return <Row key={keyOf(r)} icon={<CategoryIcon category={app.category(r.category_id)} kind={r.kind} />} title={r.name} onClick={() => setEditing(r)}
      note={[date, app.person(r.person_id), r.kind === 'investment' && 'Investment', r.every !== 'month' && EVERY_LABELS[r.every]].filter(Boolean).join(' · ')}
      amount={r.state === 'none' ? undefined : <>{r.varies && <span className="text-muted">about </span>}{app.money(r.amount)}</>} amountNote={priceNote(r) || undefined} />
  }
  return (
    <Page title="Plan" tabs={PLAN_TABS} actions={<>
      <Segmented label="Person" value={person} onChange={v => setParams(v ? { person: v } : {}, { replace: true })} options={[['', 'Everyone'], ...app.people.map(p => [String(p.id), p.name] as [string, string])]} />
      {wide && add}</>}>
      <ErrorNote error={error ?? restore.error} />
      {!data ? !error && <Skeleton figure /> : <>
        {current > 0 && <section className="panel p-5">
          <div className="flex flex-wrap items-end gap-x-14 gap-y-4 max-md:gap-x-8">
            <Figure label="Expected each month" value={app.money(cost)} />
            <Figure small label="Over a year" value={app.money(cost * 12)} />
            {invested > 0 && <Figure small label="Invested each month" value={app.money(invested)} />}
          </div>
          <p className="mt-1 max-w-[65ch] text-muted">At today’s prices. Money paid back through a matched refund is taken off.</p>
        </section>}
        {!wide && <div className="mt-4">{add}</div>}
        {missing.length > 0 && <Section title="Not seen when expected" note="Your records for these accounts go past the date, but the payment is not in them."><List label="Not seen when expected">{missing.map(row)}</List></Section>}
        {coming.length + none.length > 0 && <Section title="Coming up"><List label="Coming up">
          {[...Map.groupBy(coming, r => r.next!.slice(0, 7))].map(([m, list]) => [<ListHeading key={m} aside={app.money(list.reduce((n, r) => n + r.amount, 0))}>{monthName(m)}</ListHeading>, ...list.map(row)])}
          {none.length > 0 && <ListHeading>No date yet</ListHeading>}{none.map(row)}
        </List></Section>}
        {!current && <div className="panel"><Empty title="No bills found yet">Bills and subscriptions appear after three payments about a month apart. You can also add one yourself.</Empty></div>}
        {folded > 0 && <details className="mt-8"><summary className="w-fit py-3 font-semibold md:py-1">Stopped or ignored <span className="ml-1 font-normal text-muted">{folded}</span></summary>
          <div className="mt-2"><List label="Stopped or ignored">{stopped.map(row)}
            {ignored.map(r => <Row key={`ignored-${r.id}`} title={r.name} note={`Not recurring · ${app.person(r.person_id)}`} action={<Button look="quiet" aria-label={`Show again: ${r.name}`} onClick={() => restore.mutate(r.id!)}>Show again</Button>} />)}</List></div></details>}
        <p className="mt-6 max-w-[65ch] text-sm text-muted">Found from payments about a month apart for a similar amount. Whether a payment was missed is judged by your latest records for that account, not by today’s date.</p>
      </>}
      {editing && <BillSheet item={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </Page>
  )
}

function BillSheet({ item: r, onClose }: { item?: RecurringItem; onClose: () => void }) {
  const app = useApp()
  const toast = useToast()
  const [f, setF] = useState({ name: r?.name ?? '', words: r?.words ?? '', person_id: r?.person_id ?? app.people[0].id, kind: r?.kind ?? 'expense', every: r?.every ?? 'month' })
  const [all, setAll] = useState(false)
  const set = (p: Partial<typeof f>) => setF(x => ({ ...x, ...p }))
  const save = useSaveOnce((status: 'active' | 'stopped' | 'ignored') => api<{ id: number }>(r?.id ? `/recurring/${r.id}` : '/recurring', r?.id ? 'PUT' : 'POST', { ...f, status }))
  const go = (status: 'active' | 'stopped' | 'ignored', text: string) => save.mutate(status, { onSuccess: ({ id }) => { toast({ text, ...(!r && { undo: () => takeBack(id) }) }); onClose() } })
  const takeBack = async (id: number) => {
    const now = (await api<Data>('/recurring')).items.find(x => x.id === id), words = f.words.split(',').map(plain).filter(Boolean).join(', ')
    if (!now || now.name !== f.name.trim() || now.words !== words || now.person_id !== f.person_id || now.kind !== f.kind || now.every !== f.every) throw new Error('This bill was changed again since, so nothing was undone.')
    return api(`/recurring/${id}`, 'DELETE')
  }
  const facts: [string, string][] = !r?.last ? [] : [
    ['Last paid', showDate(r.last)], r.state === 'stopped' ? ['Status', 'No payment since'] : ['Next', r.state === 'missing' ? `Not seen, expected ${showDate(r.next!)}` : when(r)],
    ...(r.was ? [[r.amount > r.was.amount ? 'Went up' : 'Went down', `From ${app.money(r.was.amount)} in ${monthName(r.was.since.slice(0, 7))}`] as [string, string]] : []),
    ['Last 12 months', app.money(r.yearTotal)]]
  return (
    <Sheet title={r ? r.name : 'Add a bill or subscription'} onClose={onClose} onSubmit={() => go('active', r ? 'Changes saved' : 'Bill added')}
      footer={<>{save.error && <div className="w-full"><ErrorNote error={save.error} /></div>}<Cancel /><Button look="main" type="submit" disabled={save.isPending}>{r ? 'Save' : 'Add bill'}</Button></>}>
      {r && facts.length > 0 && <div className="mb-6"><Figure small label={`${r.varies ? 'About, ' : ''}${r.varies ? EVERY_LABELS[r.every].toLowerCase() : EVERY_LABELS[r.every]}`} value={app.money(r.amount)} />
        <dl className="mt-2">{facts.map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-1"><dt className="shrink-0 text-muted">{k}</dt><dd className="text-right tabular-nums">{v}</dd></div>)}</dl></div>}
      <div className="space-y-4">
        {!r?.last && <p className="text-muted">The date and amount appear once the first payment is recorded. Until then the bill is listed without them and is not in the totals.</p>}
        <Field label="Name"><input className="field" required data-autofocus={r ? undefined : true} value={f.name} onChange={e => set({ name: e.target.value })} /></Field>
        <Field label="Words to look for" hint="Matches the payee or description. Separate different spellings with commas."><input className="field" required value={f.words} onChange={e => set({ words: e.target.value })} /></Field>
        <Field label="How often"><select className="field" value={f.every} onChange={e => set({ every: e.target.value as Every })}>{Object.entries(EVERY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Person"><select className="field" value={f.person_id} onChange={e => set({ person_id: Number(e.target.value) })}>{app.people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Type"><select className="field" value={f.kind} onChange={e => set({ kind: e.target.value as typeof f.kind })}><option value="expense">Spending</option><option value="investment">Investment</option></select></Field>
        </div>
        {r && <div className="flex flex-wrap gap-2">
          {r.state !== 'stopped' && <Button onClick={() => go('stopped', `${f.name} marked as stopped`)}>It has stopped</Button>}
          <Button look="quiet" onClick={() => go('ignored', `${f.name} won’t be shown as recurring`)}>Not recurring</Button></div>}
      </div>
      {r && r.payments.length > 0 && <section className="mt-6 border-t border-line pt-5"><h3 className="mb-1 font-semibold">{r.payments.length} {r.payments.length === 1 ? 'payment' : 'payments'}</h3>
        <ul aria-label="Payments">{(all ? r.payments : r.payments.slice(0, 6)).map(p => <li key={p.id} className="flex justify-between py-1"><span>{showDate(p.date)}</span><span className="tabular-nums">{app.money(p.amount, { exact: true })}</span></li>)}</ul>
        {r.payments.length > 6 && !all && <button type="button" className="link min-h-11 md:min-h-8" onClick={() => setAll(true)}>Show all {r.payments.length}</button>}</section>}
    </Sheet>
  )
}
