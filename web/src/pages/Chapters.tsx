import { useEffect, useId, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import type { Category, Collection, Transaction } from '../../../shared/types.ts'
import { api, colorOf, monthName, monthWord, query, showDate, showDay, showMonth, today, useApp, useData, useSaveOnce } from '../api.ts'
import { Columns } from '../charts.tsx'
import { CategoryIcon, Icon } from '../icons.tsx'
import { useFrame } from '../nav.ts'
import { Bar, Button, Cancel, Dialog, Empty, ErrorNote, Field, Figure, List, ListHeading, Menu, Page, Section, Sheet, Skeleton, useToast } from '../ui.tsx'
import { cost, daysOf, total, tripOf, type Trip } from './reports/figures.ts'
import { ledger, listWords, Payment, payments, useChapterPayments } from './reports/parts.tsx'

/** "24 to 27 December", "30 September to 11 October", "12 November 2025 to 20 January". The year is left out when it is this one. */
function dateWords(from: string, to = from) {
  const day = (iso: string) => Number(iso.slice(8)), full = (iso: string) => `${day(iso)} ${monthName(iso)}`
  return from === to ? full(from) : from.slice(0, 7) === to.slice(0, 7) ? `${day(from)} to ${full(to)}` : `${full(from)} to ${full(to)}`
}
/** What stands for a chapter: the category most of it went on. For money put into a home, the house. */
function faceOf(app: ReturnType<typeof useApp>, name: string, rows: Transaction[] = []): Category | undefined {
  const sums = app.categories.map(c => ({ c, sum: total(rows.filter(t => t.category_id === c.id)) })).sort((a, b) => b.sum - a.sum)
  if (total(rows.filter(t => t.kind === 'investment')) > (sums[0]?.sum ?? 0)) return /\b(house|home|flat|apartment|villa|plot)\b/i.test(name) ? app.category('house') : undefined
  return sums[0]?.sum > 0 ? sums[0].c : undefined
}

export function Chapters() {
  const app = useApp()
  const go = useNavigate()
  const [adding, setAdding] = useState(false)
  const { data } = useChapterPayments(app.collections.filter(c => c.count > 0).map(c => c.id))
  const add = <Button look="main" icon="plus" onClick={() => setAdding(true)}>New chapter</Button>
  return (
    <Page title="Chapters" actions={app.collections.length > 0 && add}>
      {app.collections.length ? <>
        <p className="-mt-3 mb-6 max-w-[65ch] text-muted">The trips, homes and big moments your money went into. Their payments still count in your categories and months.</p>
        <ul aria-label="Chapters" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{app.collections.map(c => <Card key={c.id} chapter={c} rows={data?.get(c.id)} />)}</ul>
      </> : <div className="panel"><Empty title="No chapters yet" action={add}>Make one for a trip, a home or a big moment, then add its payments. You will see what all of it cost.</Empty></div>}
      {adding && <ChapterForm onClose={() => setAdding(false)} onSaved={id => go(`/chapters/${id}`)} />}
    </Page>
  )
}

function Card({ chapter: c, rows }: { chapter: Collection; rows?: Transaction[] }) {
  const app = useApp()
  const trip = rows ? tripOf(rows) : null
  const face = faceOf(app, c.name, rows), color = face ? colorOf(face) : 'var(--series-other)'
  // Its own small picture: what was spent on each of its days, or each day with payments if it was not a trip.
  const costs = rows?.filter(t => cost(t) > 0) ?? []
  const days = trip ? daysOf(trip.from, trip.to) : [...new Set(costs.map(t => t.date))].sort().slice(-24)
  const sums = days.map(d => total(costs.filter(t => t.date === d))), top = Math.max(1, ...sums)
  return (
    <li><Link to={`/chapters/${c.id}`} className="panel group flex h-full flex-col hover:border-control">
      <span aria-hidden className="flex h-22 items-end justify-between gap-6 px-5" style={{ background: `color-mix(in oklab, ${color} 10%, var(--surface))` }}>
        <span className="mb-5 flex rounded-2xl ring-4 ring-surface dark:ring-0"><CategoryIcon category={face} kind={face || !c.invested ? undefined : 'investment'} size={48} /></span>
        <span className="flex h-14 items-end gap-[3px]">{sums.map((s, i) => <span key={days[i]} className="w-2 rounded-t-[3px]" style={{ height: `${Math.max(5, (s / top) * 100)}%`, background: `color-mix(in oklab, ${color} 55%, var(--surface))` }} />)}</span>
      </span>
      <span className="flex flex-1 flex-col px-5 pt-4 pb-5">
        <span className="font-semibold group-hover:underline underline-offset-3 wrap-anywhere">{c.name}</span>
        <span className="text-muted">{!c.first ? 'No payments yet' : trip ? dateWords(trip.from, trip.to) : dateWords(c.first, c.last!)}</span>
        <span className="figure-small mt-4 block">{app.money(c.spending + c.invested)}</span>
        <span className="text-sm text-muted">{[trip && `${trip.days} days`, payments(c.count), c.invested > 0 && (c.spending ? `${app.money(c.invested)} of it invested` : 'all invested')].filter(Boolean).join(' · ')}</span>
      </span>
    </Link></li>
  )
}

function ChapterForm({ chapter, onClose, onSaved }: { chapter?: Collection; onClose: () => void; onSaved?: (id: number) => void }) {
  const [name, setName] = useState(chapter?.name ?? '')
  const save = useSaveOnce(() => api<{ id: number }>(chapter ? `/chapters/${chapter.id}` : '/chapters', chapter ? 'PUT' : 'POST', { name }))
  return (
    <Dialog title={chapter ? 'Rename chapter' : 'New chapter'} onClose={onClose} onSubmit={() => save.mutate(undefined, { onSuccess: r => { onClose(); onSaved?.(r.id) } })}
      footer={<><Cancel /><Button look="main" type="submit" disabled={save.isPending}>{chapter ? 'Save' : 'Create chapter'}</Button></>}>
      <div className="space-y-3.5">
        <Field label="Name"><input className="field" data-autofocus required maxLength={100} placeholder="For example, Goa trip" value={name} onChange={e => setName(e.target.value)} /></Field>
        <ErrorNote error={save.error} />
      </div>
    </Dialog>
  )
}

const sumBy = (rows: Transaction[], key: (t: Transaction) => string) =>
  [...Map.groupBy(rows.filter(t => cost(t)), key)].map(([k, list]) => ({ k, total: total(list) }))

export function Chapter() {
  const { id } = useParams()
  const app = useApp()
  const go = useNavigate()
  const toast = useToast()
  const { open } = useFrame()
  const remove = useSaveOnce(() => api<{ group: string | null }>(`/chapters/${id}`, 'DELETE'))
  // Once it is being removed, stop asking for it: the refresh after a change would only find it gone.
  const { data, error } = useData<Collection & { rows: Transaction[] }>(remove.isPending || remove.isSuccess ? null : `/chapters/${id}`)
  const [showing, setShowing] = useState<'rename' | 'remove' | 'add' | null>(null)
  const back = { to: '/chapters', label: 'Chapters' }
  if (error) return <Page title="Chapter" back={back}><ErrorNote error={error} /></Page>
  if (!data || data.id !== Number(id)) return <Page title="Chapter" back={back}><Skeleton figure /></Page>
  const rows = data.rows.toReversed(), trip = tripOf(rows)
  const sum = data.spending + data.invested
  const face = faceOf(app, data.name, rows), color = face ? colorOf(face) : 'var(--series-other)'
  const byPerson = sumBy(rows, t => String(t.person_id)).sort((a, b) => b.total - a.total)
  const byCategory = sumBy(rows, t => (t.kind === 'investment' ? 'investment' : t.category_id ?? '')).sort((a, b) => b.total - a.total)
  const byMonth = sumBy(rows, t => t.date.slice(0, 7)).sort((a, b) => a.k.localeCompare(b.k))
  const part = (title: string, list: { k: string; label: string; icon?: React.ReactNode; total: number }[]) => {
    const top = Math.max(...list.map(r => r.total))
    return <section className="panel p-5"><h2 className="mb-3">{title}</h2>
      <ul className="space-y-3">{list.map(r => <li key={r.k}><div className="mb-1 flex items-center gap-2.5">{r.icon}<span className="min-w-0 flex-1">{r.label}</span><span className="tabular-nums">{app.money(r.total)}</span></div>{list.length > 1 && <Bar value={r.total} max={top} />}</li>)}</ul></section>
  }
  const jump = (day: string) => { const h = document.getElementById(`day-${day}`); h?.scrollIntoView({ block: 'center' }); h?.focus({ preventScroll: true }) }
  const chart = trip && trip.days <= 45 ? daysOf(trip.from, trip.to) : null
  const sumOn = (d: string) => total(rows.filter(t => t.date === d))
  const groups = [...Map.groupBy(rows, t => t.date)]
  const listOf = (label: string, days: typeof groups) => <List label={label}>{days.flatMap(([d, list]) => [
    <ListHeading key={d} aside={total(list) ? app.money(total(list)) : undefined}><span id={`day-${d}`} tabIndex={-1} className="scroll-mt-20 rounded">{trip && d >= trip.from && d <= trip.to ? `Day ${daysOf(trip.from, d).length} · ` : ''}{showDay(d)}</span></ListHeading>,
    ...list.map(t => <Payment key={t.id} t={t} within={data.name} onClick={() => open(t)} />)])}</List>
  const stages = trip ? [['Before the trip', groups.filter(([d]) => d < trip.from)], ['On the trip', groups.filter(([d]) => d >= trip.from && d <= trip.to)], ['After the trip', groups.filter(([d]) => d > trip.to)]] as const : []

  return (
    <Page title={data.name} back={back} actions={<>
      <Button look={rows.length ? 'plain' : 'main'} icon="plus" onClick={() => setShowing('add')}>Add payments</Button>
      <Menu label="More actions" items={[{ label: 'Rename', icon: 'edit', onSelect: () => setShowing('rename') }, { label: 'Remove chapter', icon: 'trash', danger: true, onSelect: () => setShowing('remove') }]} /></>}>
      {rows.length === 0 ? <div className="panel"><Empty title="No payments yet">Add the payments that belong to {data.name}, from bookings to the last coffee. You can also do it from <Link className="link" to="/transactions">Transactions</Link>.</Empty></div> : <>
        <section className="panel">
          <div className="grid items-start gap-x-12 gap-y-5 p-4 md:p-6 lg:grid-cols-[auto_1fr_1fr]" style={{ background: `color-mix(in oklab, ${color} 7%, var(--surface))` }}>
            <div className="flex min-w-0 gap-4 max-md:flex-col max-md:gap-3"><CategoryIcon category={face} kind={face || !data.invested ? undefined : 'investment'} size={52} />
              <Figure label="Total cost" value={app.money(sum)}>{payments(data.count)}, {dateWords(data.first!, data.last!)}</Figure></div>
            {trip && <Figure small label="On the trip" value={`${app.money(trip.during / trip.days)} a day`}>{app.money(trip.during)} over {trip.days} days, {dateWords(trip.from, trip.to)}</Figure>}
            {trip && trip.before > 0 && <Figure small label="Paid before" value={app.money(trip.before)}>Bookings and preparation, from {showDate(data.first!)}</Figure>}
            {data.spending !== 0 && data.invested > 0 && <><Figure small label="Spending" value={app.money(data.spending)} /><Figure small label="Investment" value={app.money(data.invested)} /></>}
          </div>
          {chart && chart.length > 1 && <div className="border-t border-line p-4 md:p-6"><h2>Day by day</h2><p className="mb-3 text-sm text-muted">Choose a day to go to its payments. A stay or ticket counts on the day it was paid.</p>
            <Columns label="Cost of each day of the trip. Choose a day to go to its payments." height={130} onSelect={d => sumOn(d) || groups.some(g => g[0] === d) ? jump(d) : undefined} series={[{ key: 'cost', label: 'Cost', color: 'var(--bar)' }]}
              data={chart.map((d, i) => ({ key: d, label: String(Number(d.slice(8))), sub: i === 0 || d.endsWith('-01') ? monthWord(d, 'short') : undefined, title: `Day ${i + 1}, ${showDate(d)}`, values: { cost: sumOn(d) } }))} /></div>}
        </section>
        {data.uncounted > 0 && <p className="mt-3 text-muted">{payments(data.uncounted)} of income or transfers {data.uncounted === 1 ? 'is' : 'are'} listed below but not counted in the total.</p>}
        {byCategory.length > 0 && <div className="mt-4 grid items-start gap-4 md:grid-cols-3">
          {part('What it went on', byCategory.map(r => r.k === 'investment' ? { ...r, label: 'Investment', icon: <CategoryIcon kind="investment" size={24} /> } : { ...r, label: app.category(r.k)?.label ?? 'No category', icon: <CategoryIcon category={app.category(r.k)} size={24} /> }))}
          {part('Who paid', byPerson.map(r => ({ ...r, label: app.person(Number(r.k)) })))}
          {part('When it was paid', byMonth.map(r => ({ ...r, label: showMonth(r.k) })))}
        </div>}
        <div className="mt-8 mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1"><h2>Payments</h2><Link className="link inline-flex min-h-11 items-center text-muted md:min-h-0" to={ledger({ chapter: data.id })}>Search and filter in Transactions</Link></div>
        {trip ? <div className="space-y-5">{stages.map(([label, days]) => days.length > 0 && <section key={label}><h3 className="mb-2 flex justify-between gap-4 font-medium text-muted"><span>{label}</span><span className="pr-4 tabular-nums md:pr-5">{app.money(total(days.flatMap(d => d[1])))}</span></h3>{listOf(label, days)}</section>)}</div> : listOf('Payments', groups)}
      </>}
      {showing === 'add' && <AddPayments chapter={data} onClose={() => setShowing(null)} />}
      {showing === 'rename' && <ChapterForm chapter={data} onClose={() => setShowing(null)} />}
      {showing === 'remove' && <Dialog title={`Remove ${data.name}?`} onClose={() => setShowing(null)}>
        <p>The chapter will be removed. {data.count > 0 && 'Its payments stay in your records.'}</p>
        <ErrorNote error={remove.error} />
        <div className="mt-4 flex justify-end gap-2"><Cancel />
          <Button look="danger" disabled={remove.isPending} onClick={() => remove.mutate(undefined, { onSuccess: r => { go('/chapters'); toast({ text: `${data.name} removed`, group: r.group }) } })}>Remove chapter</Button></div>
      </Dialog>}
    </Page>
  )
}

/** Find payments and tick them. What is ticked stays ticked while searching for more. */
function AddPayments({ chapter, onClose }: { chapter: Collection; onClose: () => void }) {
  const app = useApp()
  const toast = useToast()
  const form = useId()
  const [text, setText] = useState(''), [asked, setAsked] = useState('')
  const [picked, setPicked] = useState<Map<string, Transaction>>(new Map())
  useEffect(() => { const wait = setTimeout(() => setAsked(text.trim()), 200); return () => clearTimeout(wait) }, [text])
  const { data, error } = useData<{ rows: Transaction[]; count: number }>(`/transactions${query({ q: asked })}`)
  const add = useSaveOnce(() => api<{ group: string | null; changed: number }>('/transactions', 'PATCH', { ids: [...picked.keys()], patch: { collection_id: chapter.id } }))
  const flip = (t: Transaction) => setPicked(old => { const m = new Map(old); if (!m.delete(t.id)) m.set(t.id, t); return m })
  const found = (data?.rows ?? []).filter(t => t.collection_id !== chapter.id)
  const moving = [...picked.values()].filter(t => t.collection_id)
  const submit = (e: FormEvent) => { e.preventDefault(); if (picked.size) add.mutate(undefined, { onSuccess: r => { onClose(); toast({ text: `${payments(r.changed)} added to ${chapter.name}`, group: r.group }) } }) }
  return (
    <Sheet title={`Add payments to ${chapter.name}`} onClose={onClose} dirty={picked.size > 0} question="Close without adding them? Your ticks will be lost." footer={<>
      {moving.length > 0 && <p role="status" className="flex w-full items-start gap-2 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn-ink"><Icon name="alert" size={18} />{payments(moving.length)} will move here from {listWords([...new Set(moving.map(t => app.collection(t.collection_id) ?? 'another chapter'))])}. A payment can only be in one chapter.</p>}
      <div className="w-full empty:hidden"><ErrorNote error={add.error} /></div>
      <Cancel /><Button look="main" type="submit" form={form} disabled={!picked.size || add.isPending}>{picked.size ? `Add ${payments(picked.size)}` : 'Add payments'}</Button></>}>
      <form id={form} onSubmit={submit}>
        <input aria-label="Search payee or description" placeholder="Search payee or description" type="search" className="field" data-autofocus value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} />
        <p className="mt-2 mb-3 text-sm text-muted" role="status">{!data ? !error && 'Searching' : !found.length ? 'No other payments match.' : data.count > data.rows.length ? `The latest ${data.rows.length} of ${data.count.toLocaleString('en-IN')}. Search to find older ones.` : 'Tick the ones that belong here.'}</p>
        <ErrorNote error={error} />
        <div className="-mx-5 border-t border-line"><List label="Payments to add" bare>{found.map(t => <Payment key={t.id} t={t} date within={app.collection(t.collection_id)} note={t.collection_id ? `In ${app.collection(t.collection_id)}` : undefined} checked={picked.has(t.id)} onCheck={() => flip(t)} onClick={() => flip(t)} checkLabel={`${t.payee}, ${showDate(t.date)}`} />)}</List></div>
      </form>
    </Sheet>
  )
}
