import { Link } from 'react-router-dom'
import { addMonths, lastDay, monthRange, netBy, spend, type ReportRow } from '../../../shared/report.ts'
import type { Collection } from '../../../shared/types.ts'
import { colorOf, personColor, query, showDate, showMonth, useApp, useData } from '../api.ts'
import { ChartPanel, Columns, type Series } from '../charts.tsx'
import { CategoryIcon } from '../icons.tsx'
import { REPORT_TABS } from '../nav.ts'
import { Bar, Button, Chip, Empty, ErrorNote, Figure, MonthSwitcher, Page, Section, Segmented, Skeleton } from '../ui.tsx'
import { useWide } from './plan/parts.tsx'
import { average, isUnfinished, takeOut, weekOf } from './reports/figures.ts'
import { Choice, ledger, listWords, Matrix, monthColumns, monthName, monthSpan, QuietNotice, useAddress, useChapterPayments, useMonths, usePeriod } from './reports/parts.tsx'

const VIEWS = [['summary', 'Summary'], ['months', 'Months'], ['weeks', 'Weeks'], ['category', 'One category']] as const
type View = (typeof VIEWS)[number][0]
/** Everything the parts of the page share: the rows after chapters are left out, and links that agree with them. */
interface Shared { rows: ReportRow[]; link: (o: Record<string, string | number | undefined>) => string }

export function Reports() {
  const app = useApp()
  const { get, set } = useAddress()
  const period = usePeriod()
  const wide = useWide('48rem')
  const view = (VIEWS.find(v => v[0] === get('view'))?.[0] ?? 'summary') as View
  const category = app.categories.find(c => c.id === get('category')) ?? app.categories.find(c => c.id === 'dining_and_entertainment') ?? app.categories[0]
  const month = app.months.length && get('month') >= period.first && get('month') <= period.last && /^\d{4}-\d{2}$/.test(get('month')) ? get('month') : ''

  // One month makes a poor trend, so trends then start five months earlier.
  const shown = period.from === period.to ? monthRange([addMonths(period.to, -5), period.first].sort()[1], period.to) : period.months
  const focus = view === 'weeks' ? month || period.to : view === 'summary' ? (period.from === period.to ? month || period.to : shown.includes(month) ? month : '') : ''
  const range = focus ? { from: focus, to: focus } : view === 'summary' ? period : { from: shown[0], to: shown.at(-1)! }

  const touches = (c: Collection, from: string, to: string) => c.spending !== 0 && c.first! <= lastDay(to) && c.last! >= `${from}-01`
  const chapters = app.collections.filter(c => touches(c, view === 'weeks' ? addMonths(range.to, -1) : shown[0], view === 'weeks' ? range.to : shown.at(-1)!))
  const without = get('chapters') === 'out'
  const { data: all, error } = useMonths()
  const chapterRows = useChapterPayments(app.collections.filter(c => c.count > 0).map(c => c.id))
  const { data: weeks, error: weekError, isPlaceholderData: oldWeeks } = useData<{ current: ReportRow[]; previous: ReportRow[]; rough: string[] }>(view === 'weeks' && app.months.length ? `/reports/weeks${query({ month: focus })}` : null)

  if (!app.months.length) return <Page title="Reports" tabs={REPORT_TABS}><div className="panel"><Empty title="No spending yet" action={<Button look="main" to="/import">Import a statement</Button>}>Once there are payments, this page shows where the money goes, month by month.</Empty></div></Page>

  // Asked for in advance, so that the box answers at once.
  const out = !without ? [] : chapterRows.data && [...chapterRows.data.values()].flat()
  const inRange = (r: ReportRow) => r.period >= range.from && r.period <= range.to
  const shared: Shared | null = all && out ? { rows: takeOut(all, out, d => d.slice(0, 7)), link: o => ledger({ ...o, ...(without && { chapter: 'none' }) }) } : null
  const gone = !without || !out ? [] : out.filter(t => (t.kind === 'expense' || t.kind === 'refund') && t.date >= `${range.from}-01` && t.date <= lastDay(range.to) && (view !== 'category' || t.category_id === category.id))
  const left = gone.reduce((n, t) => n + (t.kind === 'expense' ? t.amount_paise : -t.amount_paise), 0)
  const leftNames = app.collections.filter(c => gone.some(t => t.collection_id === c.id)).map(c => c.name)

  // On a phone one row of controls comes before the figure. What only refines it is beside the figure itself.
  const views = { label: 'Report', value: view, onChange: (v: View) => set({ view: v === 'summary' ? null : v, month: v === 'weeks' ? focus || null : null }), options: VIEWS.map(v => [...v] as [View, string]) }
  const pick = <select aria-label="Category" className="field md:!w-auto" value={category.id} onChange={e => set({ category: e.target.value }, true)}>{app.categories.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
  const leave = (chapters.length > 0 || without) && <label className="flex min-h-11 cursor-pointer items-center gap-2 md:min-h-9"><input type="checkbox" checked={without} onChange={() => set({ chapters: without ? null : 'out' }, true)} />Leave out chapters</label>

  return (
    <Page title="Reports" tabs={REPORT_TABS} actions={wide && <Segmented {...views} />}>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        {!wide && <Choice {...views} />}
        {view !== 'weeks' ? period.control : wide ? <MonthSwitcher value={focus} min={period.first} max={period.last} onChange={m => set({ month: m }, true)} />
          : <Choice label="Month" value={focus} options={monthRange(period.first, period.last).reverse().map(m => [m, showMonth(m)])} onChange={m => set({ month: m }, true)} />}
        {wide && view === 'category' && pick}{wide && leave}
      </div>
      <ErrorNote error={error ?? weekError ?? (without ? chapterRows.error : null)} />
      {!shared ? !error && !(without && chapterRows.error) && <Skeleton figure /> : <>
        <section className="panel p-4 md:p-6">
          {!wide && view === 'category' && <div className="mb-3">{pick}</div>}
          <Answer {...shared} view={view} range={range} category={view === 'category' ? category.id : null}
            without={without ? { amount: left, names: leftNames } : null} named={wide} />
          {!wide && leave && <div className="mt-1 -mb-2">{leave}</div>}
          {view === 'summary' && <div className="mt-6">
            <Columns label="Net spending by month. Choose a month to see only that one." selected={focus || undefined} onSelect={m => set({ month: m === month ? null : m })}
              data={monthColumns(shown, m => ({ net: netBy(shared.rows, r => r.period === m) }))} series={[{ key: 'net', label: 'Net spending', color: focus ? 'var(--accent)' : 'var(--bar)' }]} />
            <div className="mt-1 -mb-2 flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted md:min-h-8">
              {month && period.from !== period.to ? <Chip onRemove={() => set({ month: null })}>{showMonth(month)}</Chip> : <span>Choose a month to see only that one.</span>}
              {focus && <Link className="link inline-flex min-h-11 items-center md:min-h-0" to={`/reports${query({ view: 'weeks', month: focus, chapters: without && 'out' })}`}>See its weeks</Link>}
            </div>
          </div>}
        </section>
        <div className="mt-3 empty:hidden"><QuietNotice show={range.to === period.last && !(view === 'weeks' && focus !== period.last)} /></div>
        {view === 'summary' ? <Summary {...shared} rows={shared.rows.filter(inRange)} range={{ from: `${range.from}-01`, to: lastDay(range.to) }} open={id => { set({ view: 'category', category: id, month: null }); scrollTo(0, 0) }} />
          : view === 'months' ? <Months {...shared} months={shown} />
          : view === 'category' ? <OneCategory {...shared} months={shown} id={category.id} />
          : weeks && out && <div className={oldWeeks ? 'invisible' : ''}><Weeks {...shared} month={focus} rough={weeks.rough} data={{
              current: takeOut(weeks.current, out.filter(t => t.date.startsWith(focus)), weekOf),
              previous: takeOut(weeks.previous, out.filter(t => t.date.startsWith(addMonths(focus, -1))), weekOf) }} /></div>}
      </>}
    </Page>
  )
}

/** The main figure of every view, with one plain sentence. */
function Answer({ rows, link, view, range, category, without, named }: Shared & { view: View; /** False when the category is chosen right above, so its name is not said twice. */ named: boolean; range: { from: string; to: string }; category: string | null; without: { amount: number; names: string[] } | null }) {
  const app = useApp()
  const mine = category ? rows.filter(r => r.category_id === category) : rows
  const months = monthRange(range.from, range.to)
  const net = (m: string) => netBy(mine, r => r.period === m)
  const sum = spend(mine.filter(r => r.period >= range.from && r.period <= range.to))
  const mean = average(months, app.lastDate, net)
  const open = months.find(m => isUnfinished(m, app.lastDate))
  const before = addMonths(range.from, -1), change = net(range.from) - net(before)
  const top = months.reduce((a, b) => (net(b) > net(a) ? b : a))
  const label = category ? app.category(category)!.label : 'Net spending'
  return <>
    <Figure label={category && !named ? `${without ? 'Without chapters, ' : ''}${monthSpan(range.from, range.to)}` : `${label}${without ? ' without chapters' : ''}, ${monthSpan(range.from, range.to)}`} value={<Link className="hover:underline decoration-line-strong decoration-2 underline-offset-8" to={link({ from: `${range.from}-01`, to: lastDay(range.to), ...(category ? { category } : { kind: 'expense,refund' }) })}>{app.money(sum.net)}</Link>}>
      {months.length === 1
        ? open ? `Records so far go up to ${showDate(app.lastDate!)}.` : before < app.months.at(-1)! ? 'This is the first month with records.'
          : change === 0 ? `The same as in ${monthName(before)}.` : `${app.money(Math.abs(change))} ${change > 0 ? 'more' : 'less'} than in ${monthName(before)}.`
        : <>{mean !== null && `${app.money(mean)} a month on average. `}{net(top) > 0 && `The highest was ${monthName(top)}, at ${app.money(net(top))}.`}{mean !== null && open && ` ${monthName(open)} is not finished, so it is not in the average.`}</>}
    </Figure>
    {(without || sum.refund > 0) && <p className="mt-1 max-w-[65ch] text-sm text-muted">
      {sum.refund > 0 && `${app.money(sum.gross)} spent, less ${app.money(sum.refund)} refunded. `}
      {without && (without.names.length ? `Not full spending: ${listWords(without.names)} ${without.names.length === 1 ? 'is' : 'are'} left out, ${app.money(without.amount)} in ${view === 'weeks' || months.length === 1 ? 'this month' : 'these months'}.` : 'No chapter has spending here, so nothing is left out.')}</p>}
  </>
}

function Summary({ rows, link, range, open }: Shared & { range: { from: string; to: string }; open: (category: string) => void }) {
  const app = useApp()
  const sum = spend(rows)
  const lines = app.categories.map(c => ({ c, net: netBy(rows, r => r.category_id === c.id) })).filter(x => x.c.active || x.net).sort((a, b) => b.net - a.net)
  const loose = rows.filter(r => r.category_id === null)
  const max = Math.max(1, ...lines.map(l => l.net))
  const list = [
    ...lines.map(({ c, net }) => ({ key: c.id, name: c.label, category: c, net, rows: rows.filter(r => r.category_id === c.id), filter: { category: c.id } as object, note: '' })),
    { key: 'none', name: 'No category', category: undefined, rows: loose.filter(r => r.kind === 'expense'), filter: { category: 'none', kind: 'expense' } as object, note: '' },
    { key: 'refunds', name: 'Refunds without a category', category: undefined, rows: loose.filter(r => r.kind === 'refund'), filter: { category: 'none', kind: 'refund' } as object, note: 'Give a refund a category, and it lowers that category.' }
  ].filter(l => l.category || spend(l.rows).net !== 0)
  const share = (n: number) => (n > 0 && sum.gross ? `${Math.round((n / sum.gross) * 100)}%` : '')
  const amount = (of: ReportRow[], filter: object, person?: number) => {
    const v = spend(person ? of.filter(r => r.person_id === person) : of).net
    return v ? { text: app.money(v), to: link({ ...range, ...filter, person }) } : null
  }
  const cell = (of: ReportRow[], filter: object, person?: number) => {
    const v = amount(of, filter, person)
    return <td key={person ?? 'all'} className="num !align-middle">{v ? <Link className="hover:underline" to={v.to}>{v.text}</Link> : <span className="text-muted">–</span>}</td>
  }
  const name = (l: (typeof list)[number]) => l.category
    ? <button type="button" className="inline-flex min-h-9 items-center gap-3 text-left font-medium hover:underline max-md:min-h-11" onClick={() => open(l.key)} aria-label={`${l.name}, see its history`}><CategoryIcon category={l.category} size={32} />{l.name}</button>
    : <span className="inline-flex min-h-9 items-center gap-3 max-md:min-h-11"><CategoryIcon size={32} />{l.name}</span>
  return (
    <Section title="What it went on" note="Choose a category to see its history, or an amount to see the payments.">
      <div className="panel hidden md:block"><table className="table" aria-label="Spending by category">
        <thead><tr><th>Category</th><th className="w-[30%]">Share of spending</th>{app.people.map(p => <th key={p.id} className="num">{p.name}</th>)}<th className="num">Total</th></tr></thead>
        <tbody>{list.map(l => { const net = spend(l.rows).net; return (
          <tr key={l.key}><td className="!py-1.5 !align-middle">{name(l)}</td>
            <td className="!align-middle">{l.note ? <span className="text-sm text-muted">{l.note}</span> : <span className="flex items-center gap-3"><Bar value={net} max={max} /><span className="w-9 shrink-0 text-right text-sm text-muted tabular-nums">{share(net)}</span></span>}</td>
            {app.people.map(p => cell(l.rows, l.filter, p.id))}{cell(l.rows, l.filter)}</tr>) })}</tbody>
        <tfoot><tr><td>Net spending</td><td />{app.people.map(p => cell(rows, { kind: 'expense,refund' }, p.id))}{cell(rows, { kind: 'expense,refund' })}</tr></tfoot>
      </table></div>
      <ul aria-label="Spending by category" className="panel divide-y divide-line md:hidden">
        {[...list, { key: 'net', name: 'Net spending', category: undefined, rows, filter: { kind: 'expense,refund' }, note: '' }].map(l => {
          const net = spend(l.rows).net, all = amount(l.rows, l.filter)
          return <li key={l.key} className="px-4 py-2">
            <div className="flex items-center justify-between gap-3">{l.key === 'net' ? <span className="font-semibold">Net spending</span> : name(l)}
              {all ? <Link to={all.to} className={`inline-flex min-h-11 shrink-0 items-center whitespace-nowrap tabular-nums underline decoration-line-strong underline-offset-3 ${l.key === 'net' ? 'font-semibold' : ''}`}>{all.text}</Link> : <span className="text-muted">–</span>}</div>
            {l.note ? <p className="text-sm text-muted">{l.note}</p> : l.key !== 'net' && net > 0 && <div className="flex items-center gap-3"><Bar value={net} max={max} /><span className="w-9 shrink-0 text-right text-sm text-muted tabular-nums">{share(net)}</span></div>}
            <div className="flex flex-wrap gap-x-5">{app.people.map(p => { const v = amount(l.rows, l.filter, p.id); return v && <Link key={p.id} to={v.to} className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted">{p.name}<span className="tabular-nums underline decoration-line-strong underline-offset-3">{v.text}</span></Link> })}</div>
          </li> })}
      </ul>
    </Section>
  )
}

const people = (app: ReturnType<typeof useApp>): Series[] => app.people.map(p => ({ key: String(p.id), label: p.name, color: personColor(p.id) }))

function Months({ rows, link, months }: Shared & { months: string[] }) {
  const app = useApp()
  const { get, set } = useAddress()
  const by = get('split') === 'person' ? 'person' : 'category'
  const mine = rows.filter(r => months.includes(r.period) && (r.kind === 'expense' || r.kind === 'refund'))
  const cats: Series[] = app.categories.filter(c => mine.some(r => r.category_id === c.id)).map(c => ({ key: c.id, label: c.label, color: colorOf(c) }))
  if (mine.some(r => !r.category_id)) cats.push({ key: 'none', label: 'No category', color: 'var(--series-other)' })
  const series = by === 'person' ? people(app) : cats
  const value = (m: string, k: string) => netBy(mine, r => r.period === m && (k === 'net' || (by === 'person' ? String(r.person_id) : r.category_id ?? 'none') === k))
  const data = monthColumns(months, m => Object.fromEntries(series.map(s => [s.key, value(m, s.key)])))
  const below = by === 'category' && data.some(d => d.values.none < 0)
  return <>
    <div className="mt-8 mb-3 flex flex-wrap items-center justify-between gap-3"><h2>Month by month</h2>
      <Segmented label="Split by" value={by} onChange={v => set({ split: v === 'person' ? v : null }, true)} options={[['category', 'By category'], ['person', 'By person']]} /></div>
    <ChartPanel title={by === 'person' ? 'Net spending by person' : 'Net spending by category'} series={series} note={below && 'Below zero are refunds that have no category yet.'}>
      <Columns label={by === 'person' ? 'Net spending by person' : 'Net spending by category'} data={data} series={series} stacked height={240} /></ChartPanel>
    <div className="mt-4"><Matrix label="Net spending by month" head="Month" columns={[...series, { key: 'net', label: 'Net spending' }]} main="net" lines={[...months].reverse().map(m => ({ key: m, label: showMonth(m, 'short') }))}
      cell={(m, k) => { const v = value(m, k); return v ? { text: app.money(v), to: link({ from: `${m}-01`, to: lastDay(m), kind: 'expense,refund', ...(k === 'net' ? {} : by === 'person' ? { person: k } : { category: k }) }) } : null }} /></div>
  </>
}

function Weeks({ data, month, link, rough }: Shared & { rough: string[]; data: { current: ReportRow[]; previous: ReportRow[] }; month: string }) {
  const app = useApp()
  const prev = addMonths(month, -1)
  const series: Series[] = [{ key: 'previous', label: showMonth(prev), color: 'var(--bar)' }, { key: 'current', label: showMonth(month), color: 'var(--accent)' }]
  const weeks = [['1', '1–7', '01', '07'], ['2', '8–14', '08', '14'], ['3', '15–21', '15', '21'], ['4', '22 to end', '22', '']]
  const value = (w: string, k: string) => netBy(data[k as 'current' | 'previous'], r => r.period === w)
  return <>
    <div className="mt-8"><ChartPanel title="Net spending by week of the month" series={series} note={<>“22 to end” can have up to 10 days, the others have 7.{rough.length > 0 && ` The payments of ${listWords(rough.map(m => showMonth(m)))} are recorded on only a few dates, so their days are approximate.`}</>}>
      <Columns label="Net spending by week of the month" series={series} height={220} data={weeks.map(([w, label]) => ({ key: w, label, title: label, values: { current: value(w, 'current'), previous: value(w, 'previous') } }))} /></ChartPanel></div>
    <div className="mt-4"><Matrix label="Net spending by week" head="Days" columns={[...series].reverse()} main="current" lines={weeks.map(([key, label]) => ({ key, label }))}
      cell={(w, k) => { const v = value(w, k), m = k === 'current' ? month : prev, [, , a, b] = weeks[Number(w) - 1]; return v ? { text: app.money(v), to: link({ from: `${m}-${a}`, to: b ? `${m}-${b}` : lastDay(m), kind: 'expense,refund' }) } : null }} /></div>
  </>
}

function OneCategory({ rows, link, months, id }: Shared & { months: string[]; id: string }) {
  const app = useApp()
  const series = people(app)
  const value = (m: string, k: string) => netBy(rows, r => r.period === m && r.category_id === id && (k === 'net' || String(r.person_id) === k))
  const name = app.category(id)!.label
  return <>
    <div className="mt-8"><ChartPanel title={`${name} by month`} series={series}><Columns label={`${name} by month and person`} data={monthColumns(months, m => Object.fromEntries(series.map(s => [s.key, value(m, s.key)])))} series={series} stacked height={220} /></ChartPanel></div>
    <div className="mt-4"><Matrix label={`${name} by month`} head="Month" columns={[...series, { key: 'net', label: 'Total' }]} main="net" lines={[...months].reverse().map(m => ({ key: m, label: showMonth(m, 'short') }))}
      cell={(m, k) => { const v = value(m, k); return v ? { text: app.money(v), to: link({ from: `${m}-01`, to: lastDay(m), category: id, person: k === 'net' ? undefined : k }) } : null }} /></div>
  </>
}
