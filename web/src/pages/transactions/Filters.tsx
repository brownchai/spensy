import { useState, type ReactNode } from 'react'
import { KIND_LABELS, KINDS, SUBKIND_LABELS, type Kind, type Subkind } from '../../../../shared/types.ts'
import { showMonth, useApp } from '../../api.ts'
import { Button, Chip, Field, Segmented, Sheet } from '../../ui.tsx'
import { monthDates, monthOf, periodText, recentMonths } from './words.ts'

export type Get = (k: string) => string
export type Set = (o: Record<string, string>) => void

const SORTS: [string, string][] = [['date/desc', 'Newest first'], ['date/asc', 'Oldest first'], ['amount/desc', 'Largest first'], ['amount/asc', 'Smallest first'], ['payee/asc', 'Payee, A to Z'], ['payee/desc', 'Payee, Z to A'],
  ['category/asc', 'Category, A to Z'], ['category/desc', 'Category, Z to A'], ['account/asc', 'Account, A to Z'], ['account/desc', 'Account, Z to A']]
export function Sort({ get, set, quiet }: { get: Get; set: Set; quiet?: boolean }) {
  const sort = `${get('sort') || 'date'}/${get('dir') || 'desc'}`
  return (
    <select aria-label="Sort" className={`field ${quiet ? '-mr-1 !w-auto !border-transparent !bg-transparent font-medium text-muted hover:!bg-sunken' : ''}`} value={sort} onChange={e => { const [k, dir] = e.target.value.split('/'); set(e.target.value === 'date/desc' ? { sort: '', dir: '' } : { sort: k, dir }) }}>
      {SORTS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}{!SORTS.some(([v]) => v === sort) && <option value={sort}>Another order</option>}</select>
  )
}

/** All time, a month, or any dates. The address holds only the two dates. */
export function Period({ get, set, onDates }: { get: Get; set: Set; onDates: () => void }) {
  const app = useApp()
  const { now, last } = recentMonths()
  const from = get('from'), to = get('to'), month = monthOf(from, to)
  const rest = [...new Set([...app.months, ...(month ? [month] : [])])].filter(m => m !== now && m !== last).sort().reverse()
  return (
    <select aria-label="Period" className="field" value={month ?? (from || to ? 'custom' : '')} onChange={e => { const v = e.target.value; if (v === 'dates') onDates(); else set(v ? monthDates(v) : { from: '', to: '' }) }}>
      <option value="">All time</option><option value={now}>This month</option><option value={last}>Last month</option>
      {!month && (from || to) && <option value="custom">{periodText(from, to)}</option>}<option value="dates">Choose dates…</option>
      <optgroup label="Months">{rest.map(m => <option key={m} value={m}>{showMonth(m)}</option>)}</optgroup>
    </select>
  )
}

export function Dates({ get, set, onDone }: { get: Get; set: Set; onDone: () => void }) {
  return (
    <div className="mt-3 flex flex-wrap items-end gap-x-3 gap-y-2">
      <div className="min-w-36 flex-1 md:max-w-44"><Field label="From date"><input className="field" type="date" value={get('from')} onChange={e => set({ from: e.target.value })} /></Field></div>
      <div className="min-w-36 flex-1 md:max-w-44"><Field label="To date"><input className="field" type="date" value={get('to')} onChange={e => set({ to: e.target.value })} /></Field></div>
      <Button look="quiet" onClick={onDone}>Done</Button>
    </div>
  )
}

const FILTERS = ['person', 'kind', 'subkind', 'category', 'account', 'chapter', 'matched', 'once', 'review', 'min', 'max', 'batch']
export const countFilters = (get: Get) => FILTERS.filter(k => get(k)).length

/** Every filter that is on, except the search, which shows in its own field. */
export function Chips({ get, set, onClear }: { get: Get; set: Set; onClear: () => void }) {
  const app = useApp()
  const names = (k: string, name: (v: string) => string | undefined) => get(k).split(',').map(v => name(v) ?? v).join(', ')
  const chips: [string, ReactNode, Record<string, string>][] = []
  const add = (k: string, text: ReactNode, also: string[] = []) => { if (get(k)) chips.push([k, text, Object.fromEntries([k, ...also].map(x => [x, '']))]) }
  if (get('from') || get('to')) chips.push(['period', periodText(get('from'), get('to')), { from: '', to: '' }])
  add('person', app.person(Number(get('person'))), ['account'])
  add('kind', get('kind') === 'expense,refund' ? 'Spending and refunds' : names('kind', k => KIND_LABELS[k as Kind]), ['subkind', 'once'])
  add('subkind', names('subkind', s => (s === 'none' ? 'No detail' : SUBKIND_LABELS[s as Subkind])))
  add('category', names('category', c => (c === 'none' ? 'No category' : app.category(c)?.label)))
  add('account', app.account(Number(get('account'))))
  add('chapter', get('chapter') === 'none' ? 'No chapter' : app.collection(Number(get('chapter'))) ?? 'A removed chapter')
  add('matched', 'Matched')
  add('once', 'Matched transfers once')
  add('review', 'To check')
  if (get('min') || get('max')) chips.push(['amount', get('min') === get('max') ? `${app.currency}${get('min')}` : get('min') && get('max') ? `${app.currency}${get('min')} to ${app.currency}${get('max')}` : get('min') ? `${app.currency}${get('min')} or more` : `Up to ${app.currency}${get('max')}`, { min: '', max: '' }])
  add('batch', 'From one import')
  if (!chips.length) return null
  return <div role="group" aria-label="Filters that are on" className="mt-3 flex flex-wrap items-center gap-2">{chips.map(([k, text, off]) => <Chip key={k} onRemove={() => set(off)}>{text}</Chip>)}<Button look="quiet" onClick={onClear}>Clear all</Button></div>
}

/** Every choice applies at once, so the list behind already shows the answer. */
export function FilterSheet({ get, set, count, onClear, onClose }: { get: Get; set: Set; count?: number; onClear: () => void; onClose: () => void }) {
  const app = useApp()
  const kind = get('kind'), usual = ['', 'expense,refund', ...KINDS].includes(kind), category = get('category')
  // Applied already, so there is nothing to submit; this only remembers what the sheet opened with.
  const [had] = useState(countFilters(get) > 0)
  return (
    <Sheet title="Filters" onClose={onClose} dirty={false} footer={<>
      {(had || countFilters(get) > 0) && <Button look="quiet" className="mr-auto -ml-3.5" disabled={!countFilters(get)} onClick={onClear}>Clear all</Button>}
      <Button look="main" onClick={onClose}>{count === undefined ? 'Show' : `Show ${count.toLocaleString('en-IN')} ${count === 1 ? 'row' : 'rows'}`}</Button></>}>
      <div className="space-y-5">
        <div><p className="mb-1 text-sm font-medium text-muted">Person</p><Segmented label="Person" value={get('person')} onChange={person => set({ person, account: '' })} options={[['', 'Everyone'], ...app.people.map((p): [string, string] => [String(p.id), p.name])]} /></div>
        <Field label="Type"><select className="field" value={kind} onChange={e => set({ kind: e.target.value, subkind: '', once: '' })}>
          <option value="">All types</option><option value="expense,refund">Spending and refunds</option>{KINDS.map(k => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}{!usual && <option value={kind}>Several types</option>}</select></Field>
        <Field label="Category"><select className="field" value={category} onChange={e => set({ category: e.target.value })}>
          <option value="">All categories</option>{app.categories.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}<option value="none">No category</option>{category.includes(',') && <option value={category}>Several categories</option>}</select></Field>
        <Field label="Account"><select className="field" value={get('account')} onChange={e => set({ account: e.target.value })}>
          <option value="">All accounts</option>{app.accounts.filter(a => !get('person') || a.person_id === Number(get('person'))).map(a => <option key={a.id} value={a.id}>{a.name} · {app.person(a.person_id)}</option>)}</select></Field>
        <Field label="Chapter"><select className="field" value={get('chapter')} onChange={e => set({ chapter: e.target.value })}>
          <option value="">All chapters</option>{app.collections.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="none">No chapter</option></select></Field>
        <div className="md:hidden"><p aria-hidden className="mb-1 text-sm font-medium text-muted">Sort</p><Sort get={get} set={set} /></div>
        <div>
          <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={get('review') === '1'} onChange={e => set({ review: e.target.checked ? '1' : '' })} />Only to check ({app.reviewCount.toLocaleString('en-IN')})</label>
          <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={get('matched') === '1'} onChange={e => set({ matched: e.target.checked ? '1' : '' })} />Only matched</label>
        </div>
      </div>
    </Sheet>
  )
}
