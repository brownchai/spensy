import { useState, type ReactNode } from 'react'
import { paiseToText } from '../../../../shared/money.ts'
import type { Goal, GoalPlan } from '../../../../shared/types.ts'
import { api, showMonth, useApp, useSaveOnce } from '../../api.ts'
import { CategoryIcon, Icon } from '../../icons.tsx'
import { Button, Cancel, ErrorNote, Sheet, useToast } from '../../ui.tsx'
import { grouped, isTotal, keyOf, parse, problemOf, sameAmount, suggested, sum, textOf } from './goals.ts'
import { monthName, useGoalName } from './parts.tsx'

type Line = { type: Goal['type']; category_id: string | null; usual: number; last: number | null; fixed: number; suggested: number }

/** All goals of one month in one form. It fills its boxes once, from the plan it is given. */
export function GoalsForm({ plan, onClose, onSaved }: { plan: GoalPlan; onClose: () => void; onSaved: () => void }) {
  const app = useApp()
  const toast = useToast()
  const nameOf = useGoalName()
  const { previous, usualMonths } = plan
  const had = plan.goals.length > 0
  // A category no longer in use keeps its goal in this month, but the goal is not copied to another.
  const known = new Set(plan.suggestions.map(keyOf))
  const extra = plan.goals.filter(g => !known.has(keyOf(g)))
  const toCopy = had ? [] : previous?.goals.filter(g => known.has(keyOf(g))) ?? []
  const [copied, setCopied] = useState(toCopy.length > 0)
  const [first] = useState<Record<string, string>>(() => textOf(had ? plan.goals : toCopy.length ? toCopy : suggested(plan)))
  const [text, setText] = useState(first)
  const [wrong, setWrong] = useState<Record<string, string>>({})
  // The box being typed in. Its text is left alone until the box is left: changing it on focus would lose the selection.
  const [editing, setEditing] = useState('')
  const put = (k: string, v: string) => { setWrong(({ [k]: _, ...rest }) => rest); setText(t => ({ ...t, [k]: v })) }
  const fill = (copy: boolean) => { setCopied(copy); setWrong({}); setText(textOf(copy ? toCopy : suggested(plan))) }
  const rows: Line[] = [...plan.suggestions.slice(0, -1), ...extra.map(g => ({ ...g, usual: 0, last: null, fixed: 0, suggested: 0 })), ...plan.suggestions.slice(-1)]
  const goals = rows.filter(r => text[keyOf(r)]?.trim()).map(r => ({ type: r.type, category_id: r.category_id, amount: text[keyOf(r)] }))
  const all = parse(text['limit|']), parts = goals.filter(g => g.category_id).reduce((n, g) => n + parse(g.amount), 0), fixed = sum(plan.fixed)
  // "2,62,500" is the same goal as "262500".
  const dirty = rows.some(r => { const k = keyOf(r); return !sameAmount(text[k], first[k]) })
  const save = useSaveOnce(() => api<{ previous: Goal[] }>(`/goals/${plan.month}`, 'PUT', { goals }))
  const submit = () => {
    const found = Object.fromEntries(goals.map(g => [keyOf(g), problemOf(g.amount)]).filter(([, problem]) => problem))
    setWrong(found)
    const first = goals.find(g => found[keyOf(g)])
    if (first) return document.getElementById(`goal-${keyOf(first)}`)?.focus()
    save.mutate(undefined, { onSuccess: ({ previous: before }) => {
      const undo = () => api(`/goals/${plan.month}`, 'PUT', { goals: before.map(g => ({ ...g, amount: paiseToText(g.amount) })), expect: goals })
      toast({ text: goals.length ? 'Goals saved' : 'Goals cleared', undo }); onClose(); onSaved()
    } })
  }

  const line = (r: Line) => {
    const k = keyOf(r), name = nameOf(r), on = parse(text[k]) === r.suggested
    const facts = [r.last ? `Last month ${app.money(r.last)}` : '', r.fixed > 0 ? `Fixed costs ${app.money(r.fixed)}` : '', usualMonths > 0 && r.suggested !== r.usual ? `Usually ${app.money(r.usual)}` : ''].filter(Boolean)
    return (
      <li key={k} className="flex flex-wrap items-center gap-x-2.5 py-2.5">
        {isTotal(r) ? <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-accent-soft text-accent"><Icon name="plan" /></span> : <CategoryIcon category={app.category(r.category_id)} kind={r.type === 'invest' ? 'investment' : undefined} />}
        <div className="min-w-0 flex-1"><div className="leading-5 font-medium wrap-anywhere">{name}</div>
          {/* It stays a button once used, so the keyboard keeps its place. */}
          {usualMonths > 0 && r.suggested > 0 && <button type="button" aria-label={on ? `Suggested ${app.money(r.suggested)} for ${name}, in use` : `Suggested ${app.money(r.suggested)}, use it for ${name}`} aria-disabled={on || undefined} onClick={() => { if (!on) put(k, paiseToText(r.suggested)) }}
            className={`relative -my-3.5 block py-3.5 text-left text-sm tabular-nums md:-my-1 md:py-1 ${on ? 'cursor-default text-muted' : 'link'}`}>Suggested {app.money(r.suggested)}</button>}
          {facts.map(f => <div key={f} className="text-sm text-muted tabular-nums">{f}</div>)}</div>
        <input className={`field !w-30 shrink-0 text-right tabular-nums ${wrong[k] ? '!border-bad' : ''}`} inputMode="decimal" autoComplete="off" placeholder="No goal" aria-label={`Amount for ${name}`} id={`goal-${k}`} aria-invalid={wrong[k] ? true : undefined} aria-describedby={wrong[k] ? `goal-problem-${k}` : undefined}
          value={editing === k ? text[k] ?? '' : grouped(text[k])} onBlur={() => setEditing('')} onChange={e => { setEditing(k); put(k, e.target.value) }} />
        {wrong[k] && <p id={`goal-problem-${k}`} className="mt-1.5 w-full text-right text-sm text-bad">{wrong[k]}</p>}
      </li>
    )
  }
  const group = (title: string, note: ReactNode, list: Line[]) => list.length > 0 && <section className="mt-5"><h3 className="font-semibold">{title}</h3>{note && <p className="text-sm text-muted">{note}</p>}<ul className="divide-y divide-line">{list.map(line)}</ul></section>

  return (
    <Sheet title={`Goals for ${showMonth(plan.month)}`} onClose={onClose} dirty={dirty}
      onSubmit={submit}
      footer={<>
        <div className="mb-1 w-full space-y-0.5 text-sm">
          {parts > 0 && <Sum label="Category limits" value={all > 0 ? `${app.money(parts)} of ${app.money(all)}` : app.money(parts)} />}
          {all > 0 && fixed > 0 && <Sum label={fixed > all ? 'Fixed costs are over the limit by' : `Left after ${app.money(fixed)} of fixed costs`} value={app.money(Math.abs(all - fixed))} />}
          {all > 0 && parts > all && <p className="mt-1.5 rounded-lg bg-warn-soft px-2.5 py-1.5 text-warn-ink">Your category limits add up to {app.money(parts)}, which is more than the {app.money(all)} limit for all spending. You can still save.</p>}
          <ErrorNote error={save.error} />
        </div>
        <Button look="quiet" className="mr-auto -ml-3.5" disabled={!goals.length} onClick={() => { setWrong({}); setText({}) }}>Clear all</Button>
        <Cancel /><Button look="main" type="submit" disabled={save.isPending || (!goals.length && !had)}>Save goals</Button></>}>
      <p>Three to five goals are usually enough. Leave a row blank for no goal.</p>
      {previous && toCopy.length > 0 && <p className="mt-2">{copied ? `Copied from ${showMonth(previous.month)}.` : 'Filled from your past months.'} {usualMonths > 0 && <button type="button" className="link" onClick={() => fill(!copied)}>{copied ? 'Use suggestions instead' : `Copy ${monthName(previous.month)} instead`}</button>}</p>}
      {usualMonths > 0 && <details className="mt-2 text-muted"><summary className="py-2 md:py-0">How the suggestions are worked out</summary>
        <p className="mt-1 text-sm">Suggestions are {usualMonths === 1 ? 'your last recorded month' : `the middle of your last ${usualMonths} months`} without chapters, such as trips and big one-offs, and never less than your fixed costs. A trip this month still counts toward its limits.</p></details>}
      {group('Everything', '', rows.filter(isTotal))}
      {group('By category', 'Part of the limit for all spending.', rows.filter(r => r.category_id))}
      {group('Investments', 'At least this much.', rows.filter(r => r.type === 'invest'))}
    </Sheet>
  )
}
const Sum = ({ label, value }: { label: string; value: string }) => <p className="flex justify-between gap-4"><span className="text-muted">{label}</span><span className="font-medium tabular-nums">{value}</span></p>
