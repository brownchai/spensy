import { useId, useState, type ReactNode } from 'react'
import type { Effect, MatchChoice } from '../../../../shared/types.ts'
import { useApp, useSaveOnce } from '../../api.ts'
import { Icon } from '../../icons.tsx'
import { Button, Cancel, ErrorNote, List, Row, Sheet } from '../../ui.tsx'
import { saveMatches, useEffectText } from './pieces.tsx'

export interface Several { key: string; title: string; note: ReactNode; amount: number; /** Not needed with `save`. */ choice?: MatchChoice; effect: Effect }
/** Answers many questions at once, but only after showing every one of them and what they do to the totals together. */
export function SeveralSheet({ title, about, items, verb, save = some => saveMatches(some.map(x => x.choice!)), onClose, onDone }: { title: string; about: string; items: Several[]; verb: (n: number) => string; save?: (some: Several[]) => Promise<{ group: string | null }>; onClose: () => void; onDone: (group: string | null, n: number, effect: string) => void }) {
  const app = useApp()
  const effectText = useEffectText()
  const form = useId()
  const match = useSaveOnce(save)
  const [off, setOff] = useState<Set<string>>(new Set())
  const on = items.filter(x => !off.has(x.key))
  const total = on.reduce((e, x) => ({ spending: e.spending + x.effect.spending, income: e.income + x.effect.income }), { spending: 0, income: 0 })
  const flip = (key: string) => setOff(o => { const s = new Set(o); if (!s.delete(key)) s.add(key); return s })
  return (
    <Sheet title={title} onClose={onClose} question="Close without confirming? Your ticks will be lost." footer={<>
      <p aria-live="polite" className="w-full">{on.length ? `${effectText(total)}.` : 'Nothing is ticked.'}</p>
      {match.error && <div className="w-full"><ErrorNote error={match.error} /></div>}
      <Cancel look="quiet" />
      <Button look="main" type="submit" form={form} disabled={!on.length || match.isPending}>{match.isPending ? 'Saving…' : verb(on.length)}</Button></>}>
      {/* Apart from the ticks, so that Enter on one of them does not answer everything. */}
      <form id={form} hidden onSubmit={e => { e.preventDefault(); match.mutate(on, { onSuccess: r => onDone(r.group, on.length, effectText(total)) }) }} />
      <p className="mb-3">{about}</p>
      <div className="mb-1 flex items-center justify-between"><span className="text-sm text-muted">{on.length} of {items.length} ticked</span>
        <Button look="quiet" className="-mr-3.5" onClick={() => setOff(on.length ? new Set(items.map(x => x.key)) : new Set())}>{on.length ? 'Untick all' : 'Tick all'}</Button></div>
      <div className="-mx-5 border-y border-line"><List bare label={title}>
        {items.map(x => <Row key={x.key} title={x.title} note={x.note} amount={app.money(x.amount, { exact: true })} amountNote={(x.effect.spending !== 0 || x.effect.income !== 0) && 'Changes totals'} checked={!off.has(x.key)} onCheck={() => flip(x.key)} checkLabel={`${x.title}, ${app.money(x.amount, { exact: true })}`} onClick={() => flip(x.key)} />)}
      </List></div>
    </Sheet>
  )
}

/** Offers the sheet: how many can be answered together, and why. */
export const Together = ({ n, text, why, onClick }: { n: number; text: string; why: string; onClick: () => void }) => (
  <button type="button" aria-haspopup="dialog" onClick={onClick} className="flex min-h-12 w-full items-center gap-2.5 rounded-lg bg-selected px-3.5 py-2 text-left hover:bg-accent-soft-strong">
    <Icon name="check" className="text-accent" /><span className="min-w-0 flex-1"><strong className="font-semibold">{n} {text}</strong><span className="text-muted max-md:hidden"> · {why}</span></span><span className="shrink-0 font-medium text-accent max-md:hidden">Look through them</span><span className="shrink-0 font-medium text-accent md:hidden">Look</span><Icon name="right" size={16} className="text-accent" /></button>
)
