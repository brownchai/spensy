import { useQueries } from '@tanstack/react-query'
import { Fragment, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { lastDay, monthRange, type ReportRow } from '../../../../shared/report.ts'
import { KIND_LABELS, SUBKIND_LABELS, type Collection, type GoalPlan, type Transaction } from '../../../../shared/types.ts'
import { api, dates, describe, monthName, monthWord, query, showDate, showMonth, today, useApp, useData } from '../../api.ts'
import { CategoryIcon, Icon } from '../../icons.tsx'
import type { Column } from '../../charts.tsx'
import { Button, Notice, Row } from '../../ui.tsx'
import { isCategoryWord, periodMonths, withoutName, type Period } from './figures.ts'

export const payments = (n: number) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'payment' : 'payments'}`
export const ledger = (o: Parameters<typeof query>[0]) => `/transactions${query(o)}`
/** "July to December 2026", with the year always given, as headings need it. */
export const monthSpan = (from: string, to: string) => (from === to ? showMonth(from)
  : `${from.slice(0, 4) === to.slice(0, 4) ? monthWord(from) : showMonth(from)} to ${showMonth(to)}`)
export { dates, monthName }
export const listWords = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`)
/** The columns of a chart by month. The year is written under the first one and under each January. */
export const monthColumns = (months: string[], values: (m: string) => Record<string, number>): Column[] => months.map((m, i) => ({
  key: m, label: monthWord(m, 'short'), sub: i === 0 || m.endsWith('-01') ? m.slice(0, 4) : undefined, title: showMonth(m), values: values(m)
}))

/** The address holds every choice on a page, so a reload, Back and a bookmark all bring it back. */
export function useAddress() {
  const [params, setParams] = useSearchParams()
  const set = (o: Record<string, string | null>, replace = false) => {
    // The address itself, not the last drawing of the page: two quick choices must both count.
    const p = new URLSearchParams(location.search)
    for (const [k, v] of Object.entries(o)) v ? p.set(k, v) : p.delete(k)
    setParams(p, { replace })
  }
  return { get: (k: string) => params.get(k) ?? '', set }
}

/* ---------- The period ---------- */

const PERIODS: Period[] = ['latest', '3', '6', 'year', 'all', 'custom']
export function usePeriod() {
  const { months } = useApp()
  const { get, set } = useAddress()
  const last = months[0] ?? today().slice(0, 7), first = months.at(-1) ?? last
  const asked = get('period') as Period
  // An address with only from and to is a chosen period too.
  const period: Period = PERIODS.includes(asked) ? asked : get('from') || get('to') ? 'custom' : '6'
  const { from, to } = periodMonths(period, first, last, get('from'), get('to'))
  const names: Record<Period, string> = { latest: 'Latest month', 3: 'Last 3 months', 6: 'Last 6 months', year: last.slice(0, 4) === today().slice(0, 4) ? 'This year' : last.slice(0, 4), all: 'All records', custom: 'Choose months' }
  const months_ = monthRange(first, last).reverse()
  const month = (label: string, value: string, change: (m: string) => object) => (
    <select aria-label={label} className="field min-w-0 max-md:flex-1 md:!w-auto" value={value} onChange={e => set({ period: 'custom', from, to, month: null, ...change(e.target.value) }, true)}>
      {months_.map(m => <option key={m} value={m}>{showMonth(m)}</option>)}</select>
  )
  const control = <>
    <select aria-label="Period" className="field max-md:flex-1 md:!w-auto" value={period}
      onChange={e => set({ month: null, ...(e.target.value === 'custom' ? { period: 'custom', from, to } : { period: e.target.value === '6' ? null : e.target.value, from: null, to: null }) }, true)}>
      {PERIODS.map(p => <option key={p} value={p}>{names[p]}</option>)}</select>
    {period === 'custom' && <span className="flex items-center gap-2 max-md:w-full">
      {month('From month', from, m => ({ from: m, to: m > to ? m : to }))}<span className="text-muted">to</span>{month('To month', to, m => ({ to: m, from: m < from ? m : from }))}</span>}
  </>
  return { period, from, to, months: monthRange(from, to), first, last, control }
}
/** A choice in the one row of controls that a phone shows before the figure. */
export const Choice = <T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) => (
  <select aria-label={label} className="field min-w-0 flex-1" value={value} onChange={e => onChange(e.target.value as T)}>{options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select>
)
/** Every month at once: a few hundred small rows, so changing the period never waits and never shows old figures. */
export function useMonths() {
  const { months } = useApp()
  return useData<ReportRow[]>(months.length ? `/reports/months${query({ from: `${months.at(-1)}-01`, to: lastDay(months[0]) })}` : null)
}

/** The payments of several chapters, or undefined until all of them are here. */
export function useChapterPayments(ids: number[]) {
  const found = useQueries({ queries: ids.map(id => ({ queryKey: [`/chapters/${id}`], queryFn: () => api<Collection & { rows: Transaction[] }>(`/chapters/${id}`) })) })
  return { error: found.find(f => f.error)?.error ?? null, data: found.every(f => f.data) ? new Map(found.map(f => [f.data!.id, f.data!.rows])) : undefined }
}

/** Accounts in use that have gone quiet, so the latest month may be higher. */
export function QuietNotice({ show }: { show: boolean }) {
  const app = useApp()
  const { data } = useData<GoalPlan>(show && app.months.length ? `/goals/${app.months[0]}` : null)
  const quiet = show && data ? data.quiet : []
  if (!quiet.length) return null
  const first = quiet[0].last, last = quiet.at(-1)!.last
  return <Notice action={<Button to="/import">Import statements</Button>}>
    {quiet.length === 1 ? `${app.account(quiet[0].account_id)} has no records after ${showDate(first)}` : `The latest records of ${quiet.length} accounts are from ${dates(first, last)}`}, so {monthName(app.months[0])} may be higher.</Notice>
}

/* ---------- Tables that become lists ---------- */

export interface Cell { text: string; to?: string }
export interface Line { key: string; label: string; strong?: boolean }
/** A table on a desktop. On a phone, a list where each line opens to show its figures. `main` is the figure shown while it is closed. */
export function Matrix({ label, head, columns, lines, cell, main }: { label: string; head: string; columns: { key: string; label: ReactNode; name?: string }[]; lines: Line[]; cell: (line: string, column: string) => Cell | null; main: string }) {
  const wide = columns.length > 6 // Its last column, the total, stays in view if the rest has to scroll.
  const show = (c: Cell | null) => (!c ? <span className="text-muted">–</span> : c.to ? <Link className="hover:underline" to={c.to}>{c.text}</Link> : c.text)
  return <>
    <div className="panel hidden overflow-x-auto md:block"><table className={`table ${wide ? '[&_:is(th,td):not(:first-child,:last-child)]:px-2 [&_:is(th,td):last-child]:sticky [&_:is(th,td):last-child]:right-0 [&_:is(th,td):last-child]:bg-surface' : ''}`} aria-label={label}>
      <thead><tr><th>{head}</th>{columns.map(c => <th key={c.key} className="num">{c.label}</th>)}</tr></thead>
      <tbody>{lines.map(l => <tr key={l.key} className={l.strong ? 'font-semibold' : ''}><td className="whitespace-nowrap">{l.label}</td>{columns.map(c => <td key={c.key} className="num">{show(cell(l.key, c.key))}</td>)}</tr>)}</tbody></table></div>
    <div className="panel divide-y divide-line md:hidden" role="group" aria-label={label}>{lines.map(l => (
      <details key={l.key} className="group">
        <summary className="flex min-h-13 list-none items-center gap-2 px-4 focus-visible:outline-offset-[-3px] [&::-webkit-details-marker]:hidden"><Icon name="down" size={16} className="text-muted group-open:rotate-180" /><span className={`flex-1 ${l.strong ? 'font-semibold' : 'font-medium'}`}>{l.label}</span><span className="tabular-nums">{cell(l.key, main)?.text ?? '–'}</span></summary>
        <ul className="pb-2">{columns.map(c => { const v = cell(l.key, c.key); return <Fragment key={c.key}>{v && <li>{v.to
          ? <Link to={v.to} className="flex min-h-11 items-center justify-between gap-4 pr-4 pl-10 active:bg-selected"><span className="text-muted">{c.name ?? c.label}</span><span className="tabular-nums underline decoration-line-strong underline-offset-3">{v.text}</span></Link>
          : <span className="flex min-h-9 items-center justify-between gap-4 pr-4 pl-10"><span className="text-muted">{c.name ?? c.label}</span><span className="tabular-nums">{v.text}</span></span>}</li>}</Fragment> })}</ul>
      </details>))}</div>
  </>
}

/** One payment in a list. If its payee is only a category word, its description is the title. */
export function Payment({ t, date, within, ...row }: { t: Transaction; date?: boolean; /** The chapter this list is about: its name in brackets is not repeated on every row. */ within?: string; note?: string; onClick?: () => void; checked?: boolean; onCheck?: () => void; checkLabel?: string }) {
  const app = useApp()
  const incoming = t.kind === 'refund' || t.kind === 'income'
  const what = t.kind === 'expense' ? app.category(t.category_id)?.label ?? 'No category' : t.kind === 'refund' ? `Refund${t.category_id ? `, ${app.category(t.category_id)?.label}` : ''}` : t.subkind ? SUBKIND_LABELS[t.subkind] : KIND_LABELS[t.kind]
  const amount = app.money(t.amount_paise, { sign: incoming, exact: true })
  const text = withoutName(t.description, within), named = text !== '' && isCategoryWord(t.payee, app.categories.map(c => c.label))
  return <Row {...row} icon={<CategoryIcon category={app.category(t.category_id)} kind={t.kind} />} title={named ? text : t.payee}
    note={[row.note, date && showDate(t.date), named ? t.payee !== what && t.payee : describe({ ...t, description: text }), what, `${app.account(t.account_id)}, ${app.person(t.person_id)}`].filter(Boolean).join(' · ')}
    amount={<span className={incoming ? 'text-good' : t.kind === 'expense' ? '' : 'text-muted'}>{amount}</span>} />
}
