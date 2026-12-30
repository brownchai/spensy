import { useQueries } from '@tanstack/react-query'
import { Fragment, useId, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { Holding, HoldingChange, Totals } from '../../../shared/types.ts'
import { addDays, daysBetween } from '../../../shared/text.ts'
import { api, personColor, query, showDate, today, useApp, useData, useSaveOnce } from '../api.ts'
import { Lines } from '../charts.tsx'
import { Icon } from '../icons.tsx'
import { Button, Cancel, Empty, ErrorNote, Field, Figure, List, ListHeading, Notice, Page, Row, Section, Segmented, Sheet, Skeleton, useToast } from '../ui.tsx'
import { fundName } from './reports/figures.ts'
import { ledger, Matrix, useAddress } from './reports/parts.tsx'
import { jump, perUnit, priceAges, times } from './reports/prices.ts'

type Point = { date: string; people: Record<number, { value: number; cost: number }> }
const TYPES = { stock: 'Stock or ETF', mf: 'Mutual fund' }
const SORTS = { value: 'Value', cost: 'Invested', gain: 'Gain or loss', pct: 'Change', name: 'Name' }
type Sort = keyof typeof SORTS
const figures = (h: Holding) => {
  const cost = h.qty * h.buy_avg * 100, value = h.qty * h.ltp * 100
  return { cost, value, gain: value - cost, pct: cost ? ((value - cost) / cost) * 100 : 0 }
}
type Line = { h: Holding; name: string } & ReturnType<typeof figures>
const sum = (rows: Line[]) => { const cost = rows.reduce((n, r) => n + r.cost, 0), value = rows.reduce((n, r) => n + r.value, 0); return { cost, value, gain: value - cost, pct: cost ? ((value - cost) / cost) * 100 : 0 } }
const percent = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
const tone = (n: number) => (n > 0 ? 'text-good' : n < 0 ? 'text-bad' : '')
export function Investments() {
  const app = useApp()
  const toast = useToast()
  const { get, set } = useAddress()
  const { data, error } = useData<{ holdings: Holding[]; history: Point[] }>('/holdings')
  const [editing, setEditing] = useState<Holding | 'new' | 'prices' | null>(null)
  const remove = useSaveOnce(({ id, deleted }: { id: string; deleted: boolean }) => api(`/holdings/${id}/deleted`, 'POST', { deleted }))
  const person = app.people.some(p => String(p.id) === get('person')) ? get('person') : ''
  const sort = (get('sort') in SORTS ? get('sort') : 'value') as Sort, down = get('dir') ? get('dir') === 'desc' : sort !== 'name'
  const group = ['person', 'type'].includes(get('group')) ? get('group') : ''
  const holdings = (data?.holdings ?? []).filter(h => !person || String(h.person_id) === person)
  const rows: Line[] = holdings.map(h => ({ h, name: fundName(h.symbol), ...figures(h) }))
    .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : a[sort] - b[sort]) * (down ? -1 : 1))
  const all = sum(rows)
  const days = holdings.map(h => h.as_of).sort(), oldest = days[0], newest = days.at(-1)
  const ages = days.length ? priceAges(rows.map(r => ({ as_of: r.h.as_of, value: r.value })), today()) : null
  // Money put in after a person's prices may be missing from the value. Each person has their own dates, so that the parts add up to the whole.
  const owners = app.people.flatMap(p => { const own = rows.filter(r => r.h.person_id === p.id); return own.length ? [{ p, since: priceAges(own.map(r => ({ as_of: r.h.as_of, value: r.value })), today()).since }] : [] })
  const paths = owners.map(o => `/transactions${query({ kind: 'investment', from: addDays(o.since, 1), person: o.p.id })}`)
  const put = useQueries({ queries: paths.map(path => ({ queryKey: [path], queryFn: () => api<{ totals: Totals }>(path) })) })
  const later = put.every(x => x.data) ? owners.map((o, i) => ({ ...o, path: paths[i], amount: put[i].data!.totals.investment })).filter(o => o.amount > 0) : []
  const groups = group === 'person' ? app.people.map(p => ({ key: String(p.id), label: p.name, rows: rows.filter(r => r.h.person_id === p.id) }))
    : group === 'type' ? Object.entries(TYPES).map(([key, label]) => ({ key, label: key === 'mf' ? 'Mutual funds' : 'Stocks and ETFs', rows: rows.filter(r => r.h.type === key), title: label })) : [{ key: 'all', label: '', rows }]
  const history = (data?.history ?? []).map(p => ({ label: showDate(p.date), at: daysBetween('2000-01-01', p.date), ...Object.fromEntries(app.people.map(x => [String(x.id), p.people[x.id]?.value * 100 || 0])) }))
  const shown = app.people.filter(p => !person || String(p.id) === person)
  const note = (h: Holding) => [group !== 'type' && TYPES[h.type], group !== 'person' && !person && app.person(h.person_id), oldest !== newest && `price from ${showDate(h.as_of)}`].filter(Boolean).join(' · ')
  const Head = ({ k }: { k: Sort }) => <th className={k === 'name' ? '' : 'num'} aria-sort={sort === k ? (down ? 'descending' : 'ascending') : undefined}>
    <button type="button" className="hover:text-ink" onClick={() => set({ sort: k, dir: sort === k ? (down ? 'asc' : 'desc') : k === 'name' ? 'asc' : 'desc' }, true)}>{k === 'name' ? 'Holding' : SORTS[k]}{sort === k && (down ? ' ↓' : ' ↑')}</button></th>
  const update = rows.length > 0 && <Button look="main" onClick={() => setEditing('prices')}>Update prices</Button>

  return (
    <Page title="Investments" actions={data && data.holdings.length > 0 && <><Button icon="plus" onClick={() => setEditing('new')}>Add holding</Button>{update}</>}>
      <ErrorNote error={error ?? remove.error} />
      {!data ? !error && <Skeleton figure /> : data.holdings.length === 0 ? <div className="panel"><Empty title="No holdings yet" action={<Button look="main" icon="plus" onClick={() => setEditing('new')}>Add holding</Button>}>Add your funds and stocks to see what they are worth, and what they gained.</Empty></div> : <>
        <div className="mb-4"><Segmented label="Person" value={person} onChange={v => set({ person: v || null }, true)} options={[['', 'Everyone'], ...app.people.map(p => [String(p.id), p.name] as [string, string])]} /></div>
        {rows.length === 0 ? <div className="panel"><Empty>{app.person(Number(person))} has no holdings yet.</Empty></div> : <>
          <section className="panel flex flex-wrap items-end gap-x-14 gap-y-5 p-4 md:p-6">
            <Figure label={ages?.current ? 'Current value' : 'Value at the last prices'} value={app.money(all.value)}>{ages?.text}</Figure>
            <div className="flex gap-x-14 gap-y-5 max-md:w-full max-md:gap-x-4 max-md:*:flex-1 md:pb-1">
              <Figure small label="Gain or loss" value={<span className={tone(all.gain)}>{app.money(all.gain, { sign: true })}</span>}>{percent(all.pct)} on what was invested</Figure>
              <Figure small label="Invested" value={app.money(all.cost)}>In {rows.length} {rows.length === 1 ? 'holding' : 'holdings'}</Figure></div>
          </section>
          {(ages?.outdated || later.length > 0) && <div className="mt-3"><Notice tone={ages?.outdated ? 'warn' : 'info'}>{ages?.outdated && 'This is not today’s value: prices have moved since. '}
            {later.length > 0 && <>You also recorded {later.map((o, i) => <Fragment key={o.p.id}>{i > 0 && (i === later.length - 1 ? ' and ' : ', ')}<Link className="link" to={o.path}>{app.money(o.amount)} of investments</Link>{owners.length > 1 && ` by ${o.p.name}`} after {showDate(o.since)}</Fragment>)}. They count here only if you added them as holdings.</>}</Notice></div>}
          <div className="mt-8 mb-3 flex flex-wrap items-end justify-between gap-3"><h2>Holdings</h2>
            <div className="flex flex-wrap gap-2 max-md:w-full">
              <select aria-label="Group holdings" className="field max-md:flex-1 md:!w-auto" value={group} onChange={e => set({ group: e.target.value || null }, true)}><option value="">Not grouped</option><option value="person">Group by person</option><option value="type">Group by type</option></select>
              <select aria-label="Sort holdings" className="field max-md:flex-1 md:hidden" value={sort} onChange={e => set({ sort: e.target.value, dir: null }, true)}>{Object.entries(SORTS).map(([k, l]) => <option key={k} value={k}>Sort by {l.toLowerCase()}</option>)}</select>
            </div></div>
          <div className="panel hidden md:block"><table className="table" aria-label="Holdings">
            <thead><tr><Head k="name" /><Head k="cost" /><Head k="value" /><Head k="gain" /><Head k="pct" /></tr></thead>
            {groups.map(g => g.rows.length > 0 && <tbody key={g.key}>
              {g.label && <tr className="bg-sunken text-sm text-muted"><th scope="rowgroup" className="!py-1.5">{g.label}</th><td className="num !py-1.5">{app.money(sum(g.rows).cost)}</td><td className="num !py-1.5">{app.money(sum(g.rows).value)}</td><td className="num !py-1.5">{app.money(sum(g.rows).gain, { sign: true })}</td><td className="num !py-1.5">{percent(sum(g.rows).pct)}</td></tr>}
              {g.rows.map(({ h, name, ...f }) => <tr key={h.id} className="cursor-pointer hover:bg-sunken" onClick={e => { if (!(e.target as Element).closest('button')) setEditing(h) }}>
                <td><button type="button" className="text-left font-medium hover:underline" onClick={() => setEditing(h)}>{name}</button><div className="text-sm text-muted">{note(h)}</div></td>
                <td className="num">{app.money(f.cost)}</td><td className="num font-medium">{app.money(f.value)}</td><td className={`num ${tone(f.gain)}`}>{app.money(f.gain, { sign: true })}</td><td className={`num ${tone(f.gain)}`}>{percent(f.pct)}</td></tr>)}</tbody>)}
          </table></div>
          <div className="md:hidden"><List label="Holdings">{groups.flatMap(g => [
            g.label && g.rows.length > 0 && <ListHeading key={g.key} aside={app.money(sum(g.rows).value)}>{g.label}</ListHeading>,
            ...g.rows.map(({ h, name, ...f }) => <Row key={h.id} title={name} note={`${app.money(f.cost)} invested · ${note(h)}`} amount={app.money(f.value)} amountNote={<><span className={`block ${tone(f.gain)}`}>{app.money(f.gain, { sign: true })}</span><span className={`block ${tone(f.gain)}`}>{percent(f.pct)}</span></>} onClick={() => setEditing(h)} />)])}</List></div>
          <Section title="Over time">{history.length > 1 ? <><Lines title="Value over time" note="On each day a price was recorded." data={history} series={shown.map(p => ({ key: String(p.id), label: p.name, color: personColor(p.id) }))} />
            <details className="group/fold mt-2"><summary className="inline-flex min-h-11 list-none items-center gap-1.5 font-medium text-muted hover:text-ink [&::-webkit-details-marker]:hidden"><Icon name="down" size={18} className="group-open/fold:rotate-180" />The figures of this chart</summary>
              <Matrix label="Value on each date" head="Date" main={shown.length > 1 ? 'total' : person} lines={history.toReversed().map(p => ({ key: String(p.at), label: p.label }))} columns={[...shown.map(p => ({ key: String(p.id), label: p.name })), ...(shown.length > 1 ? [{ key: 'total', label: 'Total' }] : [])]}
                cell={(at, k) => { const point = history.find(p => String(p.at) === at)! as Record<string, unknown>, of = (id: number) => Number(point[id]) || 0; return { text: app.money(k === 'total' ? shown.reduce((n, p) => n + of(p.id), 0) : of(Number(k))) } }} /></details></>
            : <div className="panel"><p className="px-4 py-5 text-muted md:px-5">A chart of the value appears here after you update prices on a second date.</p></div>}</Section>
        </>}
      </>}
      {editing === 'prices' && <Prices holdings={rows.map(r => r.h)} onClose={() => setEditing(null)} />}
      {editing && editing !== 'prices' && <HoldingForm holding={editing === 'new' ? undefined : editing} person={Number(person) || (app.people[0]?.id ?? 0)} onClose={() => setEditing(null)}
        onRemove={h => remove.mutate({ id: h.id, deleted: true }, { onSuccess: () => { setEditing(null); toast({ text: `${fundName(h.symbol)} removed`, undo: () => api(`/holdings/${h.id}/deleted`, 'POST', { deleted: false }) }) } })} />}
    </Page>
  )
}

const restore = (changes: HoldingChange[]) => () => api('/holdings/restore', 'POST', { changes })
/** A price in the unit the person types it in, with all its decimals. */
const useRupees = () => { const { currency } = useApp(); return (n: number) => `${currency}${n.toLocaleString('en-IN', { maximumFractionDigits: 4 })}` }

/** Asks about a figure that is probably a slip, beside it and before it is saved. */
const Doubt = ({ children, fix, onKeep, keep }: { children: ReactNode; fix?: { label: string; use: () => void }; keep: string; onKeep: () => void }) => (
  <div role="alert" className="mt-2 rounded-lg bg-warn-soft px-3 pt-2.5 pb-3 text-sm text-warn-ink"><p>{children}</p>
    <div className="mt-2 flex flex-wrap gap-2 text-ink">{fix && <Button onClick={fix.use}>{fix.label}</Button>}<Button onClick={onKeep}>{keep}</Button></div></div>
)
/** "Worth ₹1,600, up ₹100 (+6.67%)" */
function Worth({ now, before, id }: { now: number; before: number; id?: string }) {
  const app = useApp(), change = now - before
  return <p id={id} className="mt-1.5 text-sm text-muted">Worth <span className="font-medium text-ink tabular-nums">{app.money(now)}</span>{Math.round(change / 100) === 0 ? ', the same as before' : <>, <span className={`tabular-nums ${tone(change)}`}>{change > 0 ? 'up' : 'down'} {app.money(Math.abs(change))}{before > 0 && ` (${percent((change / before) * 100)})`}</span></>}</p>
}

/** New prices for many holdings on one date. Only the ones with a new price are saved: all of them, or none. */
function Prices({ holdings, onClose }: { holdings: Holding[]; onClose: () => void }) {
  const app = useApp()
  const toast = useToast()
  const rupees = useRupees()
  const id = useId()
  const [date, setDate] = useState(today())
  const [typed, setTyped] = useState<Record<string, string>>({})
  // A price is judged once it is typed in full, and not again after "it is right". Both hold the text they are about.
  const [left, setLeft] = useState<Record<string, string>>({}), [right, setRight] = useState<Record<string, string>>({})
  const type = (h: Holding, v: string) => setTyped(t => ({ ...t, [h.id]: v }))
  const waiting = holdings.filter(h => typed[h.id]?.trim())
  const doubt = (h: Holding) => (typed[h.id]?.trim() && right[h.id] !== typed[h.id] ? jump(h.ltp, Number(typed[h.id])) : null)
  const save = useSaveOnce(() => api<{ changes: HoldingChange[] }>('/holdings/prices', 'POST', { as_of: date, prices: waiting.map(h => ({ id: h.id, ltp: Number(typed[h.id]) })) }))
  const submit = () => {
    const open = waiting.filter(h => doubt(h) !== null)
    if (open.length) { setLeft(typed); document.getElementById(`price-${open[0].id}`)?.focus(); return }
    if (waiting.length) save.mutate(undefined, { onSuccess: ({ changes }) => { onClose(); toast({ text: `${changes.length} ${changes.length === 1 ? 'price' : 'prices'} saved`, undo: restore(changes) }) } })
  }
  return (
    <Sheet title="Update prices" onClose={onClose} onSubmit={submit}
      footer={<><div className="w-full empty:hidden"><ErrorNote error={save.error} /></div><Cancel /><Button look="main" type="submit" disabled={!waiting.length || save.isPending}>{waiting.length ? `Save ${waiting.length} ${waiting.length === 1 ? 'price' : 'prices'}` : 'Save prices'}</Button></>}>
      <Field label="Price date, for all of them"><input className="field" type="date" required max={today()} value={date} onChange={e => setDate(e.target.value)} /></Field>
      <p className="mt-2 mb-4 text-sm text-muted">Leave a box empty to keep the old price. Nothing is saved until you press Save.</p>
      <ul className="divide-y divide-line border-t border-line">{holdings.map(h => {
        const text = typed[h.id]?.trim() ?? '', price = Number(text), total = h.qty === 1, ratio = left[h.id] === typed[h.id] ? doubt(h) : null, unit = perUnit(price, h.qty, h.ltp), own = `${id}-${h.id}`
        return <li key={h.id} className="py-3">
          <div className="flex items-end gap-4">
            <label id={`${own}-name`} htmlFor={`price-${h.id}`} className="min-w-0 flex-1"><span className="block font-medium wrap-anywhere">{fundName(h.symbol)}</span>
              <span className="block text-sm text-muted">{app.person(h.person_id)} · {rupees(h.ltp)} on {showDate(h.as_of)}</span></label>
            <div className="w-32 shrink-0"><span id={`${own}-kind`} className="mb-1 block text-sm text-muted">{total ? 'Total value' : 'Price per unit'}</span>
              <input id={`price-${h.id}`} aria-labelledby={`${own}-name ${own}-kind`} aria-describedby={text ? `${own}-worth` : undefined} className="field text-right tabular-nums" type="number" min="0" step="any" inputMode="decimal" placeholder="No change" value={typed[h.id] ?? ''}
                onChange={e => type(h, e.target.value)} onBlur={() => setLeft(l => ({ ...l, [h.id]: typed[h.id] }))} /></div></div>
          {text && (date < h.as_of ? <p id={`${own}-worth`} className="mt-1.5 text-sm text-muted">Goes into the history for {showDate(date)}. The present price from {showDate(h.as_of)} stays.</p> : <Worth id={`${own}-worth`} now={h.qty * price * 100} before={h.qty * h.ltp * 100} />)}
          {ratio !== null && <Doubt keep={`${rupees(price)} is right`} onKeep={() => setRight(r => ({ ...r, [h.id]: typed[h.id] }))} fix={unit === null ? undefined : { label: `Use ${rupees(unit)} per unit`, use: () => type(h, String(unit)) }}>
            {rupees(price)} is {times(ratio)} the last {total ? 'value' : 'price'}, {rupees(h.ltp)}. This box is for {total ? 'the value of the whole holding.' : `the price of one unit, and you have ${h.qty.toLocaleString('en-IN')} of them.`}</Doubt>}
        </li> })}</ul>
    </Sheet>
  )
}

function HoldingForm({ holding: h, person, onClose, onRemove }: { holding?: Holding; person: number; onClose: () => void; onRemove: (h: Holding) => void }) {
  const app = useApp()
  const toast = useToast()
  const rupees = useRupees()
  const [confirm, setConfirm] = useState(false)
  const [f, setF] = useState({ symbol: h?.symbol ?? '', type: h?.type ?? 'mf', person_id: h?.person_id ?? person, qty: String(h?.qty ?? ''), buy_avg: String(h?.buy_avg ?? ''), ltp: String(h?.ltp ?? ''), as_of: h?.as_of ?? today() })
  const set = (p: Partial<typeof f>) => setF(x => ({ ...x, ...p }))
  const save = useSaveOnce(() => api<Holding & { change?: HoldingChange }>(h ? `/holdings/${h.id}` : '/holdings', h ? 'PUT' : 'POST', f))
  const qty = Number(f.qty), buy = Number(f.buy_avg), price = Number(f.ltp), total = qty === 1, whole = [f.qty, f.buy_avg, f.ltp].every(x => x.trim() !== '')
  const now = qty * price * 100, cost = qty * buy * 100, before = h ? h.qty * h.ltp * 100 : 0
  // The figures are judged together, once the person leaves them or saves, and not again after "they are right".
  const key = [f.qty, f.buy_avg, f.ltp].join(' '), first = [h?.qty, h?.buy_avg, h?.ltp].join(' ')
  const [left, setLeft] = useState(''), [right, setRight] = useState(first)
  const grew = h ? jump(before, now) : null, gained = jump(cost, now, 10)
  const doubt = whole && right !== key ? (grew !== null ? `This would make the holding worth ${times(grew)} what it was, ${app.money(before)}.` : gained !== null ? `This would make the holding worth ${times(gained)} what was invested, ${app.money(cost)}.` : null) : null
  const unit = h && h.qty !== 1 ? perUnit(price, qty, h.ltp) : perUnit(price, qty, buy, 10)
  const submit = () => {
    if (doubt) { setLeft(key); document.getElementById('holding-price')?.focus(); return }
    save.mutate(undefined, { onSuccess: r => { onClose(); toast(r.change ? { text: `${fundName(f.symbol)} saved`, undo: restore([r.change]) } : { text: `${fundName(r.symbol)} added`, undo: () => api(`/holdings/${r.id}/deleted`, 'POST', { deleted: true, was: r }) }) } })
  }
  const number = (field: 'qty' | 'buy_avg' | 'ltp', label: string) => <Field label={label}><input id={field === 'ltp' ? 'holding-price' : undefined} className="field tabular-nums" type="number" min="0" step="any" required value={f[field]} onChange={e => set({ [field]: e.target.value, ...(field === 'ltp' && f.as_of === h?.as_of && { as_of: today() }) })} onBlur={() => setLeft(key)} /></Field>
  return (
    <Sheet title={h ? 'Update holding' : 'Add holding'} onClose={onClose} onSubmit={submit}
      footer={<>{h && <Button look="danger" className="mr-auto" onClick={() => (confirm ? onRemove(h) : setConfirm(true))}>{confirm ? 'Confirm removal' : 'Remove'}</Button>}
        <Cancel /><Button look="main" type="submit" disabled={save.isPending}>{h ? 'Save changes' : 'Add holding'}</Button></>}>
      <div className="space-y-4">
        <Field label="Symbol or fund name"><input className="field" required value={f.symbol} onChange={e => set({ symbol: e.target.value })} {...(!h && { 'data-autofocus': true })} /></Field>
        <div className="grid grid-cols-2 gap-x-3 gap-y-4">
          <Field label="Type"><select className="field" value={f.type} onChange={e => set({ type: e.target.value as Holding['type'] })}>{Object.entries(TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="Person"><select className="field" value={f.person_id} onChange={e => set({ person_id: Number(e.target.value) })}>{app.people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          {number('qty', 'Quantity')}{number('buy_avg', total ? 'Total invested' : 'Buy price per unit')}{number('ltp', total ? 'Total value' : 'Price per unit')}
          <Field label="Price date" hint={h && f.as_of && f.as_of < h.as_of ? `The present price is from ${showDate(h.as_of)}. Record an older one with Update prices.` : undefined}><input className="field" type="date" required min={h?.as_of} max={h && h.as_of > today() ? h.as_of : today()} value={f.as_of} onChange={e => set({ as_of: e.target.value })} /></Field>
        </div>
        {whole && <div className="-mt-1">{h && now !== before && <Worth now={now} before={before} />}
          <p className="mt-1.5 text-sm text-muted">{h && now !== before ? 'That is ' : <>Worth <span className="font-medium text-ink tabular-nums">{app.money(now)}</span>, </>}<span className={`tabular-nums ${tone(now - cost)}`}>{app.money(now - cost, { sign: true })}{cost > 0 && ` (${percent(((now - cost) / cost) * 100)})`}</span> on {app.money(cost)} invested.</p>
          {doubt && left === key && <Doubt keep="These figures are right" onKeep={() => setRight(key)} fix={unit === null ? undefined : { label: `Use ${rupees(unit)} per unit`, use: () => set({ ltp: String(unit) }) }}>
            {doubt} {total ? 'With quantity 1, both boxes take totals.' : 'Both price boxes are for one unit, not for the whole holding.'}</Doubt>}</div>}
        <p className="text-sm text-muted">{total ? 'With quantity 1, the boxes take the totals of the whole holding.' : 'If you bought more than once, use the average price. If you only know the totals, use quantity 1.'}</p>
        <ErrorNote error={save.error} />
      </div>
    </Sheet>
  )
}
