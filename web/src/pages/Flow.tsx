import { Link } from 'react-router-dom'
import { lastDay, spend, type ReportRow } from '../../../shared/report.ts'
import type { Totals } from '../../../shared/types.ts'
import { query, showMonth, useApp, useData } from '../api.ts'
import { ChartPanel, Columns, Legend, type Series } from '../charts.tsx'
import { Icon } from '../icons.tsx'
import { REPORT_TABS } from '../nav.ts'
import { Button, Empty, ErrorNote, Figure, Notice, Page, Section, Segmented, Skeleton } from '../ui.tsx'
import { useWide } from './plan/parts.tsx'
import { isUnfinished } from './reports/figures.ts'
import { Choice, ledger, listWords, Matrix, monthColumns, monthName, monthSpan, useAddress, useMonths, usePeriod } from './reports/parts.tsx'

const KINDS = {
  salary: { label: 'Salary', filter: { kind: 'income', subkind: 'salary' } },
  other: { label: 'Other income', filter: { kind: 'income', subkind: 'other_income,none' } },
  spend: { label: 'Net spending', filter: { kind: 'expense,refund' } },
  invest: { label: 'Invested', filter: { kind: 'investment' } },
  card: { label: 'Card repayments', filter: { kind: 'transfer', subkind: 'credit_card_repayment', once: 1 } },
  between: { label: 'Other transfers', filter: { kind: 'transfer', subkind: 'between_us,none', once: 1 } }
} as const
type Key = keyof typeof KINDS
const isKey = (k: string): k is Key => k in KINDS
const columns = (keys: Key[]) => keys.map(key => ({ key, label: KINDS[key].label }))

export function Flow() {
  const app = useApp()
  const { get, set } = useAddress()
  const { from, to, months, control } = usePeriod()
  const person = app.people.some(p => String(p.id) === get('person')) ? get('person') : ''
  const range = { from: `${from}-01`, to: lastDay(to) }
  const { data, error } = useMonths()
  const wide = useWide('48rem')
  const { data: unsure, isPlaceholderData: oldUnsure } = useData<{ totals: Totals }>(app.months.length ? `/transactions${query({ review: 1, kind: 'income', ...range, person })}` : null)
  if (!app.months.length) return <Page title="Reports" tabs={REPORT_TABS}><div className="panel"><Empty title="Nothing in or out yet" action={<Button look="main" to="/import">Import a statement</Button>}>Once there are payments and income, this page shows what is left of what comes in.</Empty></div></Page>

  const rows = (data ?? []).filter(r => r.period >= from && r.period <= to && (!person || String(r.person_id) === person))
  const matches: Record<Exclude<Key, 'spend'>, (r: ReportRow) => boolean> = {
    salary: r => r.kind === 'income' && r.subkind === 'salary', other: r => r.kind === 'income' && r.subkind !== 'salary', invest: r => r.kind === 'investment',
    card: r => r.subkind === 'credit_card_repayment', between: r => r.kind === 'transfer' && r.subkind !== 'credit_card_repayment'
  }
  const value = (key: Key, month?: string) => {
    const list = rows.filter(r => !month || r.period === month)
    return key === 'spend' ? spend(list).net : list.filter(matches[key]).reduce((n, r) => n + r.total, 0)
  }
  const income = (m?: string) => value('salary', m) + value('other', m)
  const came = income(), spent = value('spend'), invested = value('invest'), left = came - spent
  const cell = (line: string, k: string) => {
    const m = line === 'total' ? undefined : line
    if (k === 'left') return income(m) ? { text: app.money(income(m) - value('spend', m), { sign: true }) } : null
    if (!isKey(k)) return null
    const v = value(k, m)
    return v ? { text: app.money(v), to: ledger({ ...KINDS[k].filter, ...(m ? { from: `${m}-01`, to: lastDay(m) } : range), person }) } : null
  }
  const lines = [...[...months].reverse().map(m => ({ key: m, label: showMonth(m, 'short') })), { key: 'total', label: 'Total', strong: true }]

  // What makes the figure less certain: months without income, and a usual salary that is not there.
  const none = months.filter(m => !income(m) && value('spend', m))
  const salaryGaps = app.people.filter(p => !person || String(p.id) === person).flatMap(p => {
    const has = (m: string) => rows.some(r => r.period === m && r.person_id === p.id && matches.salary(r))
    const gaps = months.filter(m => !has(m) && !none.includes(m) && !isUnfinished(m, app.lastDate))
    return gaps.length && months.filter(has).length > gaps.length ? [`${p.name} in ${listWords(gaps.map(m => monthName(m)))}`] : []
  })
  const unclear = !oldUnsure && unsure ? unsure.totals.income : 0
  const flows: Series[] = [{ key: 'income', label: 'Income', color: 'var(--accent)' }, { key: 'spend', label: 'Net spending', color: 'var(--bar)' }]
  const who = { label: 'Person', value: person, onChange: (v: string) => set({ person: v || null }, true), options: [['', 'Everyone'], ...app.people.map(p => [String(p.id), p.name])] as [string, string][] }
  const put: Series[] = [{ key: 'invest', label: 'Invested', color: 'var(--series-other)' }]

  return (
    <Page title="Reports" tabs={REPORT_TABS} actions={wide && <Segmented {...who} />}>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">{!wide && <Choice {...who} />}{control}</div>
      <ErrorNote error={error} />
      {!data ? !error && <Skeleton figure /> : <>
        <section className="panel p-4 md:p-6">
          {came ? <Figure label={`Income less spending, ${monthSpan(from, to)}`} value={app.money(left, { sign: true })}>
            {app.money(came)} came in and {app.money(spent)} was spent{left < 0 ? `, so ${app.money(-left)} more went out than came in.` : '.'}</Figure>
            : <Figure label={`Net spending, ${monthSpan(from, to)}`} value={app.money(spent)}>No income is recorded for {months.length === 1 ? 'this month' : 'these months'}, so what was left cannot be worked out.</Figure>}
          <p className="mt-2 max-w-[65ch] text-sm text-muted">{invested > 0 ? <>The <Link className="link" to={ledger({ ...KINDS.invest.filter, ...range, person })}>{app.money(invested)} invested</Link> is not taken off{came > 0 && invested > left ? '. It is more than what was left, so this is not what stayed in the bank.' : ', so this is not what stayed in the bank.'}</> : 'Nothing was invested in this time.'} Transfers and card repayments only move money you already have, so they are not counted.</p>
          <div className="mt-6 mb-3 flex flex-wrap items-baseline justify-between gap-2"><h3 className="font-medium">Income and spending</h3><Legend series={flows} /></div>
          <Columns label="Income and net spending by month" series={flows} height={200} data={monthColumns(months, m => ({ income: income(m), spend: value('spend', m) }))} />
        </section>
        <div className="mt-3 space-y-3 empty:hidden">
          {came > 0 && (none.length > 0 || salaryGaps.length > 0) && <Notice tone="warn">{none.length > 0 && `No income is recorded in ${listWords(none.map(m => monthName(m)))}, but the spending of ${none.length === 1 ? 'that month' : 'those months'} is counted. `}{salaryGaps.length > 0 && `No salary is recorded for ${listWords(salaryGaps)}. `}The real figure may be higher.</Notice>}
          {unclear > 0 && <Notice action={<Button to={ledger({ review: 1, kind: 'income', ...range, person })}>Check them</Button>}>{app.money(unclear)} of the income is not certain. It came from the old app as “Other income” and may be transfers between your accounts.</Notice>}
        </div>
        {invested > 0 && <div className="mt-8"><ChartPanel title="Invested" note={months.length > 1 ? 'Drawn to its own scale, so do not compare its height with the chart above.' : undefined}>
          <Columns label="Invested by month, on its own scale" series={put} height={130} data={monthColumns(months, m => ({ invest: value('invest', m) }))} /></ChartPanel></div>}
        <Section title="Month by month" note="“Left” is income less net spending. It is empty for a month without income.">
          <Matrix label="Income and spending by month" head="Month" lines={lines} cell={cell} main="left" columns={[...columns(['salary', 'other', 'spend']), { key: 'left', label: 'Left' }, ...columns(['invest'])]} />
        </Section>
        <details className="group/fold mt-4" open={get('moved') === '1'} onToggle={e => { if (e.currentTarget.open !== (get('moved') === '1')) set({ moved: e.currentTarget.open ? '1' : null }, true) }}>
          <summary className="inline-flex min-h-11 list-none items-center gap-1.5 font-medium text-muted hover:text-ink [&::-webkit-details-marker]:hidden"><Icon name="down" size={18} className="group-open/fold:rotate-180" />Transfers and card repayments</summary>
          <p className="mb-3 max-w-[65ch] text-muted">These move money you already have, so they are neither income nor spending. A matched transfer is counted once.</p>
          <Matrix label="Transfers and card repayments by month" head="Month" lines={lines} cell={cell} main="between" columns={columns(['card', 'between'])} />
        </details>
      </>}
    </Page>
  )
}
