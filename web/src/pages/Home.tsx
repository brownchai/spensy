import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { netBy, spend, type ReportRow } from '../../../shared/report.ts'
import { addDays, daysBetween } from '../../../shared/text.ts'
import type { GoalPlan, Recurring, RecurringItem, Transaction } from '../../../shared/types.ts'
import { api, query, today, useApp, useData } from '../api.ts'
import { CategoryIcon } from '../icons.tsx'
import { useFrame } from '../nav.ts'
import { Bar, Button, Empty, ErrorNote, Figure, List, ListHeading, MonthSwitcher, Page, Progress, Row, Section, Skeleton } from '../ui.tsx'
import { CategorySheet } from './home/CategorySheet.tsx'
import { explain, period } from './home/compare.ts'
import { when } from './plan/bills.ts'
import { isTotal, type PlanGoal } from './plan/goals.ts'
import { BarRow, MissingRecords, monthName, More, PaymentRow, paymentsLink, ShortStatus, soFar, StatusLine, useWide } from './plan/parts.tsx'

/** Everything one month needs, asked for together, so its figures always belong to the same month. */
interface Month { month: string; now: ReportRow[]; before: ReportRow[]; plan: GoalPlan; payments: Transaction[]; /** People without any record in these days. */ silent: number[] }

export function Home() {
  const app = useApp()
  const { add } = useFrame()
  const [params, setParams] = useSearchParams()
  const newest = app.months[0], asked = params.get('month') ?? ''
  const month = newest && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) && asked <= newest && asked >= app.months.at(-1)! ? asked : newest
  const { data, error, isPlaceholderData } = useQuery({
    queryKey: ['home', month, app.lastDate], enabled: Boolean(month), placeholderData: (p: Month | undefined) => p,
    queryFn: async (): Promise<Month> => {
      const p = period(month, app.lastDate!)
      const [now, before, plan, list] = await Promise.all([
        api<ReportRow[]>(`/reports/months${query({ from: p.from, to: p.to })}`), api<ReportRow[]>(`/reports/months${query({ from: p.prevFrom, to: p.prevTo })}`), api<GoalPlan>(`/goals/${month}`),
        api<{ rows: Transaction[] }>(month === newest ? '/transactions' : `/transactions${query({ kind: 'expense', from: p.from, to: p.to, sort: 'amount', dir: 'desc' })}`)])
      // The report leaves out the receiving side of a matched transfer, so someone who is not in it is looked up.
      const asked = app.people.filter(x => !now.some(r => r.person_id === x.id))
      const counts = await Promise.all(asked.map(x => api<{ count: number }>(`/transactions${query({ person: x.id, from: p.from, to: p.to })}`)))
      return { month, now, before, plan, payments: list.rows.slice(0, 5), silent: asked.filter((_, i) => !counts[i].count).map(x => x.id) }
    }
  })
  if (!month) return <Page title="Home"><div className="panel"><Empty title="No transactions yet" action={<div className="flex flex-wrap justify-center gap-2"><Button look="main" onClick={add}>Add the first one</Button><Button to="/import">Import a statement</Button></div>}>
    This page will show what you spent this month, where it went, and which bills are coming. Start with one payment, or bring in a whole statement.</Empty></div></Page>

  return (
    <Page title="Home" actions={<MonthSwitcher value={month} onChange={m => setParams(m === newest ? {} : { month: m })} min={app.months.at(-1)} max={newest} />}>
      <ErrorNote error={error} />
      {!data ? !error && <Skeleton figure /> : <div className={isPlaceholderData ? 'opacity-60' : ''}><Glance {...data} /></div>}
    </Page>
  )
}

function Glance({ month, now, before, plan, payments, silent }: Month) {
  const app = useApp()
  const newest = month === app.months[0]
  const p = period(month, app.lastDate!)
  // Records that stop well before today, or in an earlier month, must not look like a quiet month.
  const behind = newest && (month < today().slice(0, 7) || daysBetween(app.lastDate!, today()) > 7) ? app.lastDate! : undefined
  // On a phone what needs doing comes before the lists. The order of the page itself changes, so reading and Tab follow it.
  const columns = useWide('64rem')
  const where = <WhereItWent month={month} now={now} before={before} plan={plan} />, people = <People now={now} silent={silent} from={p.from} to={p.to} />, coming = newest && <ComingUp />, look = <NeedsALook />
  const list = (
    <Section title={newest ? 'Latest payments' : `Largest payments in ${monthName(month)}`} action={<More to={newest ? '/transactions' : paymentsLink({ kind: 'expense', from: p.from, to: p.to, sort: 'amount', dir: 'desc' })}>See all</More>}>
      {payments.length ? <List label={newest ? 'Latest payments' : 'Largest payments'}>{payments.map(t => <PaymentRow key={t.id} t={t} />)}</List> : <div className="panel"><Empty>No payments in {monthName(month)}.</Empty></div>}
    </Section>
  )
  return <>
    {/* On a phone the figure comes first; it already says "so far". */}
    {columns && <MissingRecords plan={plan} behind={behind} />}
    <Hero month={month} now={now} before={before} plan={plan} />
    {!columns && <div className="mt-4"><MissingRecords plan={plan} behind={behind} /></div>}
    {columns ? <div className="mt-8 grid grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] items-start gap-8"><div>{where}{list}</div><div>{people}{coming}{look}</div></div>
      : <div className="mt-8">{where}{coming}{look}{list}{people}</div>}
  </>
}

type Part = Omit<Month, 'payments' | 'silent'>
function Hero({ month, now, before, plan }: Part) {
  const app = useApp()
  const p = period(month, app.lastDate!), s = spend(now), diff = s.net - spend(before).net
  const goal = plan.goals.find(isTotal)
  const days = (m: string, to: string, style?: 'short') => (p.partial ? `1–${Number(to.slice(8))} ${monthName(m, style)}` : monthName(m, style))
  const ids = [...new Set([...now, ...before].map(r => r.category_id))]
  const causes = explain(ids.map(id => ({ id, change: netBy(now, r => r.category_id === id) - netBy(before, r => r.category_id === id) }))).map(id => app.category(id)?.label).filter(Boolean)
  const spent = <Link className="-my-1 inline-block py-1 hover:text-accent" to={paymentsLink({ kind: 'expense,refund', from: p.from, to: p.to })}>{app.money(s.net)}</Link>
  return (
    <section className="panel p-5">
      <div className="flex flex-wrap items-end gap-x-14 gap-y-3">
        <Figure label={`Spent${p.partial ? ',' : ' in'} ${days(month, p.to)}`} value={spent}>{goal && <p className="text-muted">of {app.money(goal.amount)}</p>}</Figure>
        {goal && <div className="w-full md:w-auto"><LeftFigure g={goal} plan={plan} /></div>}
      </div>
      {goal && <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1">
        <div className="min-w-0 flex-[1_1_16rem]"><Progress label="All spending" text={`${app.money(goal.actual)} of ${app.money(goal.amount)}`} value={goal.actual} max={goal.amount} /></div>
        {goal.actual <= goal.amount && <ShortStatus g={goal} plan={plan} />}</div>}
      <p className={goal ? 'mt-3' : 'mt-1'}>{!before.length ? `There are no records for ${days(p.prev, p.prevTo)} to compare with.`
        : `${diff === 0 ? 'The same as' : `${app.money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than`} ${days(p.prev, p.prevTo, p.partial ? 'short' : undefined)}${causes.length ? `, mostly ${causes.join(' and ')}` : ''}.`}</p>
      {s.refund > 0 && <p className="text-muted">{app.money(s.gross)} before {app.money(s.refund)} of refunds.</p>}
      {!goal && month === app.months[0] && <p className="mt-2"><Link className="link text-muted" to={`/goals?month=${month}&set=1`}>Set a limit</Link></p>}
    </section>
  )
}

function LeftFigure({ g, plan }: { g: PlanGoal; plan: GoalPlan }) {
  const app = useApp()
  const left = g.amount - g.actual - g.due
  const label = left < 0 ? (g.actual > g.amount ? 'Over the limit' : 'Over once bills are paid') : plan.final ? 'Under the limit' : 'Left to spend'
  return <Figure small label={left < 0 && g.actual <= g.amount ? label : `${label}${soFar(plan)}`} value={<Link className="-my-1.5 inline-block py-1.5 whitespace-nowrap hover:text-accent" to={`/goals?month=${plan.month}`}>{app.money(Math.abs(left))}</Link>}>
    {g.due > 0 && <p className="text-muted">after {app.money(g.due)} of bills still due</p>}</Figure>
}

function WhereItWent({ month, now, before, plan }: Part) {
  const app = useApp()
  const p = period(month, app.lastDate!)
  const [opened, setOpened] = useState<string | null>(null)
  const goalOf = (id: string) => plan.goals.find(g => g.type === 'limit' && g.category_id === id)
  const invest = plan.goals.find(g => g.type === 'invest')
  const change = (d: number) => (!before.length ? undefined : d === 0 ? 'no change' : `${app.money(Math.abs(d))} ${d > 0 ? 'more' : 'less'}`)
  const rows = [...app.categories.map(c => ({ id: c.id, label: c.label })), { id: 'none', label: spend(now.filter(r => !r.category_id)).gross ? 'No category' : 'Refunds without a category' }]
    .map(c => ({ ...c, goal: goalOf(c.id), now: netBy(now, r => (r.category_id ?? 'none') === c.id), before: netBy(before, r => (r.category_id ?? 'none') === c.id) }))
    .filter(c => c.now || c.before || c.goal).sort((a, b) => b.now - a.now)
  const top = Math.max(1, ...rows.map(c => c.now))
  const category = rows.find(c => c.id === opened)
  return (
    <Section title="Where it went" action={plan.goals.length > 0 && <More to={`/goals?month=${month}`}>See goals</More>}>
      {rows.length || invest ? <List label="Where it went">
        {rows.map(c => <BarRow key={c.id} icon={<CategoryIcon category={app.category(c.id)} />} title={c.label} note={c.goal && <StatusLine g={c.goal} plan={plan} />} bar={c.now > 0 && <Bar value={c.now} max={top} />}
          amount={app.money(c.now)} amountNote={change(c.now - c.before)} onClick={() => setOpened(c.id)} />)}
        {invest && <><ListHeading>Not part of spending</ListHeading>
          <BarRow icon={<CategoryIcon kind="investment" />} title="Investments" note={<ShortStatus g={invest} plan={plan} />} amount={app.money(invest.actual)} amountNote={`goal ${app.money(invest.amount)}`} to={paymentsLink({ kind: 'investment', from: p.from, to: p.to })}
            bar={<Progress goal label="Investments" text={`${app.money(invest.actual)} of ${app.money(invest.amount)}`} value={invest.actual} max={invest.amount} />} /></>}
      </List> : <div className="panel"><Empty>No spending in {monthName(month)}.</Empty></div>}
      {rows.length > 0 && before.length > 0 && <p className="mt-2 text-sm text-muted">Changes are against {p.partial ? `1–${Number(p.prevTo.slice(8))} ${monthName(p.prev)}` : monthName(p.prev)}.</p>}
      {category && <CategorySheet {...category} month={month} hasBefore={before.length > 0} status={category.goal && <StatusLine g={category.goal} plan={plan} />} onClose={() => setOpened(null)} />}
    </Section>
  )
}

function People({ now, silent, from, to }: { now: ReportRow[]; silent: number[]; from: string; to: string }) {
  const app = useApp()
  const people = app.people.map(x => ({ ...x, spent: netBy(now, r => r.person_id === x.id) }))
  const top = Math.max(1, ...people.map(x => x.spent))
  return (
    <Section title="By person">
      <ul className="panel divide-y divide-line" aria-label="By person">{people.map(x => (
        <li key={x.id} className="row flex"><Link to={paymentsLink({ person: x.id, kind: 'expense,refund', from, to })} className="row-main min-w-0 flex-1 px-4 pt-2.5 pb-3 md:px-5">
          <span className="mb-1 flex justify-between gap-4"><span className="min-w-0 truncate font-medium">{x.name}</span>{silent.includes(x.id) ? <span className="text-muted">No records</span> : <span className="tabular-nums">{app.money(x.spent)}</span>}</span><Bar value={x.spent} max={top} /></Link></li>))}</ul>
    </Section>
  )
}

/** Bills already due and those of the next 14 days. Only the server decides that one was missed. */
function ComingUp() {
  const app = useApp()
  const { data, error } = useData<Recurring>('/recurring')
  const now = today(), until = addDays(now, 14)
  // Something that varies and was only guessed to be recurring, such as petrol, is not a bill.
  const bills = data?.items.filter(r => r.kind === 'expense' && (r.id !== null || !r.varies)) ?? []
  const soon = bills.filter(r => r.state === 'expected' && r.next! <= until).sort((a, b) => a.next!.localeCompare(b.next!) || b.amount - a.amount)
  const groups: [string, RecurringItem[]][] = [['Already due', soon.filter(r => r.next! < now)], ['Next 14 days', soon.filter(r => r.next! >= now)]]
  const missing = bills.filter(r => r.state === 'missing').length
  if (error) return <Section title="Coming up"><ErrorNote error={error} /></Section>
  if (!data || !bills.length) return null
  return (
    <Section title="Coming up" action={<More to="/recurring">See all</More>}>
      {soon.length || missing ? <List label="Coming up">
        {groups.map(([title, list]) => list.length > 0 && [<ListHeading key={title} aside={app.money(list.reduce((n, r) => n + r.amount, 0))}>{title}</ListHeading>,
          ...list.map(r => <Row key={`${r.id ?? r.words}|${r.person_id}`} icon={<CategoryIcon category={app.category(r.category_id)} />} title={r.name} note={when(r)} amount={<>{r.varies && <span className="text-muted">about </span>}{app.money(r.amount)}</>} />)])}
        {missing > 0 && <Row to="/recurring" title={`${missing} ${missing === 1 ? 'bill' : 'bills'} not seen when expected`} />}
      </List> : <div className="panel"><Empty>No bills in the next 14 days.</Empty></div>}
    </Section>
  )
}

function NeedsALook() {
  const app = useApp()
  if (!app.matchCount && !app.reviewCount && !app.pendingImports) return null
  const count = (n: number) => n.toLocaleString('en-IN')
  return (
    <Section title="Needs a look"><List label="Needs a look">
      {app.pendingImports > 0 && <Row to="/import" title={app.pendingImports === 1 ? 'Import waiting' : 'Imports waiting'} note="Not in the figures until you add them." amount={count(app.pendingImports)} />}
      {app.matchCount > 0 && <Row to="/matches" title={app.matchCount === 1 ? 'Possible match' : 'Possible matches'} note="Start here: it also clears many checks." amount={count(app.matchCount)} />}
      {app.reviewCount > 0 && <Row to="/review" title={app.reviewCount === 1 ? 'Transaction to check' : 'Transactions to check'} note="They count in totals until you change them." amount={count(app.reviewCount)} />}
    </List></Section>
  )
}
