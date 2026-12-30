import { useState } from 'react'
import { useApp, useSaveOnce } from '../../api.ts'
import { Button, Cancel, ErrorNote, Field, Sheet } from '../../ui.tsx'

export interface Entered { value: string; kind?: 'bank' | 'card'; category?: string; active?: boolean }
export interface Edit {
  title: string; label: string; value: string; hint?: string; minLength?: number; /** Something new, so the button says Add. */ add?: boolean
  /** Accounts only. */ kind?: 'bank' | 'card'; /** Rules only: the category to suggest. */ category?: string
  /** Things that can be hidden from new payments. */ active?: boolean; hideNote?: string
  save: (v: Entered) => Promise<unknown>; done: string
  /** Puts the old values back, unless they are no longer as `v` left them. */ undo?: (v: Entered) => Promise<unknown>
}
/** One short sheet for everything in Settings that has a name. */
export function EditSheet({ edit: e, onClose, onDone }: { edit: Edit; onClose: () => void; onDone: (text: string, undo?: () => Promise<unknown>) => void }) {
  const app = useApp()
  const [value, setValue] = useState(e.value), [kind, setKind] = useState(e.kind), [category, setCategory] = useState(e.category)
  const save = useSaveOnce((active: boolean | undefined) => e.save({ value, kind, category, active }))
  const run = (active = e.active) => save.mutate(active, { onSuccess: () => { onClose(); onDone(active === e.active ? e.done : `${value} ${active ? 'is shown again' : 'is hidden'}`, e.undo && (value.trim() !== e.value || kind !== e.kind || active !== e.active) ? () => e.undo!({ value: value.trim(), kind, active }) : undefined) } })
  return (
    <Sheet fit title={e.title} onClose={onClose} onSubmit={() => run()} footer={<>
      {e.active !== undefined && <Button className="mr-auto" disabled={save.isPending} onClick={() => run(!e.active)}>{e.active ? 'Hide' : 'Show again'}</Button>}
      <Cancel /><Button look="main" type="submit" disabled={save.isPending}>{e.add ? 'Add' : 'Save'}</Button></>}>
      <div className="space-y-4">
        <Field label={e.label} hint={e.hint}><input className="field" data-autofocus required minLength={e.minLength} value={value} onChange={x => setValue(x.target.value)} /></Field>
        {kind && <Field label="Kind"><select className="field" value={kind} onChange={x => setKind(x.target.value as 'bank' | 'card')}><option value="bank">Bank</option><option value="card">Card</option></select></Field>}
        {category !== undefined && <Field label="Category to suggest"><select className="field" value={category} onChange={x => setCategory(x.target.value)}>{app.categories.filter(c => c.active).map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>}
        {e.hideNote && <p className="text-sm text-muted">{e.hideNote}</p>}
        <ErrorNote error={save.error} />
      </div>
    </Sheet>
  )
}
