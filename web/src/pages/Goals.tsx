import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { addMonths, lastDay } from '../../../shared/report.ts'
import type { FixedCost, GoalPlan } from '../../../shared/types.ts'
import { api, showDate, today, useApp, useData } from '../api.ts'
import { CategoryIcon } from '../icons.tsx'
import { PLAN_TABS } from '../nav.ts'
import { Button, Empty, ErrorNote, Figure, List, ListHeading, MonthSwitcher, Page, Progress, Row, Section, Sheet, Skeleton } from '../ui.tsx'
import { isTotal, keyOf, pace, sum, type PlanGoal } from './plan/goals.ts'
import { GoalsForm } from './plan/GoalsForm.tsx'
import { BarRow, MissingRecords, monthName, More, PaymentRow, paymentsLink, soFar, Status, useGap, useGoalName, useWide } from './plan/parts.tsx'

export function Goals() {
  const app = useApp()
  // On a phone the answer comes first: only the month above it, and the notice and actions below.
  const wide = useWide('48rem')
  const [params, setParams] = useSearchParams()
  const asked = params.get('month') ?? '', now = today().slice(0, 7)
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : now
  const next = addMonths(month, 1)
  // The form fills its boxes once, so it asks for the plan itself and never starts from an older answer.
  const planning = useMutation({ mutationFn: (m: string) => api<GoalPlan>(`/goals/${m}`) })
  const [opened, setOpened] = useState<string | null>(null)
  const { data, error } = useData<GoalPlan>(`/goals/${month}`)
  const plan = data?.month === month ? data : null
  const show = (m: string) => setParams({ month: m })
  // Home links here to set a limit, which opens the form at once.
  const set = params.has('set')
  useEffect(() => { if (set) { planning.mutate(month); setParams({ month }, { replace: true }) } }, [set])

  const total = plan?.goals.find(isTotal)
  const others = plan?.goals.filter(g => !isTotal(g)) ?? []
  const goal = plan?.goals.find(g => keyOf(g) === opened)
  const has = plan ? plan.goals.length > 0 : app.goalMonths.includes(month)
  // Planning ahead is the main thing to do once the next month is near.
  const ahead = has && next >= now && next <= addMonths(now, 1) && !app.goalMonths.includes(next)
  const near = next === now || Number(today().slice(8)) >= 20

  const actions = <>
    {has && <Button onClick={() => planning.mutate(month)}>Edit goals</Button>}
    {ahead && <Button look={near ? 'main' : 'plain'} onClick={() => planning.mutate(next)}>Plan {monthName(next).split(' ')[0]}</Button>}</>

  return (
    <Page title="Plan" tabs={PLAN_TABS} actions={<>
      <MonthSwitcher value={month} onChange={show} min={[...app.months, ...app.goalMonths, now].sort()[0]} max={addMonths(now, 12)} />
      {wide && actions}</>}>
      <ErrorNote error={error ?? planning.error} again={error ? undefined : () => planning.mutateAsync(planning.variables!).catch(() => {})} />
      {!plan ? !error && <Skeleton figure /> : !plan.goals.length ? (
        <div className="panel"><Empty title={`No goals for ${monthName(month)}`} action={<div className="space-y-4">
          <Button look="main" onClick={() => planning.mutate(month)}>Set goals</Button>
          {plan.previous && <p><Link to={`/goals?month=${plan.previous.month}`} className="link">See your goals for {monthName(plan.previous.month)}</Link></p>}</div>}>
          Set a limit for all spending or for a few categories, and an amount to invest. Suggestions come from your past months.</Empty></div>
      ) : <>
        {wide && <MissingRecords plan={plan} />}
        {total ? <Left plan={plan} g={total} onOpen={() => setOpened(keyOf(total))} /> : <Kept plan={plan} />}
        {!wide && <div className="mt-4"><MissingRecords plan={plan} /><div className="flex flex-wrap gap-2">{actions}</div></div>}
        <div className={others.length ? 'mt-8 grid items-start gap-x-8 gap-y-8 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]' : 'mt-8'}>
          {others.length > 0 && <Section title={`Goals for ${monthName(month)}`}>
            <List label="Goals">{others.map(g => <GoalRow key={keyOf(g)} g={g} plan={plan} onOpen={() => setOpened(keyOf(g))} />)}</List></Section>}
          <div className="min-w-0"><FixedCosts plan={plan} /></div>
        </div>
      </>}
      {plan && goal && <GoalSheet g={goal} plan={plan} onClose={() => setOpened(null)} />}
      {planning.data && <GoalsForm plan={planning.data} onClose={planning.reset} onSaved={() => planning.data.month !== month && show(planning.data.month)} />}
    </Page>
  )
}

function AsOf({ plan }: { plan: GoalPlan }) {
  if (!plan.asOf) return plan.month > today().slice(0, 7) ? <>This month has not started yet.</> : <>There are no records for this month. <Link to="/import" className="link">Import a statement</Link></>
  if (!plan.final) return <>As of {showDate(plan.asOf)}, your latest record.</>
  return plan.quiet.length ? <>You have later records, but this month may not be complete.</> : <>Later records exist, so this month counts as complete.</>
}

function Meter({ g, plan }: { g: PlanGoal; plan: GoalPlan }) {
  const app = useApp()
  const name = useGoalName()(g)
  return <Progress label={name} text={`${app.money(g.actual)} of ${app.money(g.amount)}`} value={g.actual} max={g.amount} goal={g.type === 'invest'} expected={pace(plan, g)} />
}

function Left({ plan, g, onOpen }: { plan: GoalPlan; g: PlanGoal; onOpen: () => void }) {
  const app = useApp()
  const left = g.amount - g.actual - g.due
  const exact = (paise: number) => app.money(paise, { exact: true })
  const label = left < 0 ? (g.actual > g.amount ? `Over the limit${soFar(plan)}` : 'Over the limit once bills are paid')
    : plan.final ? `Under the limit${soFar(plan)}` : plan.asOf ? `Left to spend${soFar(plan)}` : 'To spend after fixed costs'
  return (
    <section className="panel p-5">
      <Figure label={label} value={app.money(Math.abs(left))}>
        <p>{exact(g.amount)} limit, less {[(g.actual !== 0 || !g.due) && `${exact(g.actual)} spent`, g.due > 0 && `${exact(g.due)} for bills still due`].filter(Boolean).join(' and ')}.</p>
        {!plan.final && plan.asOf && plan.daysLeft > 1 && left > 0 &&
          <p>About {app.money(left / plan.daysLeft)} a day for the {plan.daysLeft} days after {showDate(plan.asOf)}.</p>}
      </Figure>
      <div className="mt-4 mb-2"><Meter g={g} plan={plan} /></div>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <p><Status g={g} plan={plan} /><span className="tabular-nums"> · {app.money(g.actual)} of {app.money(g.amount)}</span></p>
        <button type="button" onClick={onOpen} className="link min-h-11 md:min-h-8">Biggest payments</button>
      </div>
      <p className="text-sm text-muted"><AsOf plan={plan} />{pace(plan, g) !== undefined && ' The mark on a bar is an even pace, after fixed costs. A little past it still counts as on track.'}</p>
    </section>
  )
}

/** Without a limit for all spending, the answer is how many goals are being kept. */
function Kept({ plan }: { plan: GoalPlan }) {
  const kept = plan.goals.filter(g => ['met', 'ontrack', 'open'].includes(g.status)).length, n = plan.goals.length
  const marks = plan.goals.some(g => pace(plan, g) !== undefined)
  return <section className="panel p-5"><Figure label={plan.final ? `Goals met${soFar(plan)}` : plan.asOf ? `Goals on track${soFar(plan)}` : 'Goals set'} value={plan.asOf ? `${kept} of ${n}` : n}>
    <p className="text-muted"><AsOf plan={plan} />{marks && ' The mark on a bar is an even pace, after fixed costs. A little past it still counts as on track.'}</p></Figure></section>
}

function GoalRow({ g, plan, onOpen }: { g: PlanGoal; plan: GoalPlan; onOpen: () => void }) {
  const app = useApp()
  const name = useGoalName()(g), gap = useGap()(g)
  return <BarRow icon={<CategoryIcon category={app.category(g.category_id)} kind={g.type === 'invest' ? 'investment' : undefined} />} onClick={onOpen}
    title={name} note={<><Status g={g} plan={plan} />{g.type === 'limit' && g.due > 0 && <span className="block">{app.money(g.due)} of bills still due</span>}</>}
    amount={gap} amountNote={`${app.money(g.actual)} of ${app.money(g.amount)}`} bar={<Meter g={g} plan={plan} />} />
}

function GoalSheet({ g, plan, onClose }: { g: PlanGoal; plan: GoalPlan; onClose: () => void }) {
  const app = useApp()
  const name = useGoalName()(g), gap = useGap()(g)
  const invest = g.type === 'invest', left = g.amount - g.actual
  const all = paymentsLink({ kind: invest ? 'investment' : 'expense,refund', category: g.category_id, from: `${plan.month}-01`, to: lastDay(plan.month), sort: 'amount', dir: 'desc' })
  return (
    <Sheet title={`${name}, ${monthName(plan.month)}`} onClose={onClose} footer={<Button to={all}>See all in Transactions</Button>}>
      <Figure small label={invest ? 'Invested' : 'Spent'} value={app.money(g.actual)}><p className="tabular-nums">of {app.money(g.amount)} · {gap}</p></Figure>
      <div className="mt-3 mb-2"><Meter g={g} plan={plan} /></div>
      <p><Status g={g} plan={plan} /></p>
      {!invest && g.due > 0 && <p className="mt-1 text-muted">{g.due > left && left >= 0 ? `${app.money(left)} left, but ${app.money(g.due)} of bills still due.` : `${app.money(g.due)} of bills still due${left > 0 ? ', to come out of what is left' : ''}.`}</p>}
      <div className="mt-6"><h3 className="mb-2 font-semibold">Biggest payments</h3>
        {g.top.length ? <div className="-mx-4 border-y border-line md:-mx-5"><List label="Biggest payments" bare>{g.top.map(t => <PaymentRow key={t.id} t={t} />)}</List></div> : <p className="text-muted">No payments yet.</p>}</div>
    </Sheet>
  )
}

function FixedCosts({ plan }: { plan: GoalPlan }) {
  const app = useApp()
  const [all, setAll] = useState(false)
  const due = plan.fixed.filter(f => !f.paid), paid = plan.fixed.filter(f => f.paid)
  const few = paid.length > 6 ? 5 : 6
  const row = (f: FixedCost, i: number) => <Row key={`${f.name}|${f.paid}|${i}`} icon={<CategoryIcon category={app.category(f.category_id)} />} title={f.name}
    note={[f.paid ? showDate(f.paid) : f.late ? 'Not seen yet' : 'Expected', app.person(f.person_id)].join(' · ')} amount={<>{f.varies && <span className="text-muted">about </span>}{app.money(f.amount)}</>} />
  return (
    <Section title="Fixed costs" action={<More to="/recurring">See bills</More>}>
      {plan.fixed.length ? <List label="Fixed costs">
        {due.length > 0 && <ListHeading aside={app.money(sum(due))}>Still to come</ListHeading>}{due.map(row)}
        {paid.length > 0 && <ListHeading aside={app.money(sum(paid))}>Paid</ListHeading>}{(all ? paid : paid.slice(0, few)).map(row)}
        {!all && paid.length > few && <li><button type="button" onClick={() => setAll(true)} className="menu-item !rounded-none px-4 text-muted md:px-5">Show {paid.length - few} more</button></li>}
      </List> : <div className="panel"><Empty>No fixed costs found for this month.</Empty></div>}
      <p className="mt-2 text-sm text-muted">{plan.fixed.length > 0 && `${app.money(sum(plan.fixed))} in all, included in the limits, not extra. `}Add one the app has not found, or mark one as stopped, in Bills & subscriptions.</p>
    </Section>
  )
}
