import { useEffect, useId, useState } from 'react'
import { plain } from '../../../../shared/text.ts'
import type { Transaction } from '../../../../shared/types.ts'
import { query, useApp, useData } from '../../api.ts'
import { CategoryIcon } from '../../icons.tsx'
import { Problem } from './fields.tsx'
import { filedAs } from './words.ts'

/** One payee written in several ways is offered once, as it is written most often. */
const usual = (rows: Transaction[]) => [...Map.groupBy(rows, t => t.payee)].sort((a, b) => b[1].length - a[1].length)[0][0]

/** Suggests earlier payees while typing. Picking one hands over its earlier payments, newest first. */
export function PayeeField({ value, onChange, onPick, onBlur, error }: { value: string; onChange: (v: string) => void; onPick: (payee: string, earlier: Transaction[]) => void; onBlur: () => void; error?: string }) {
  const app = useApp()
  const id = useId()
  const [asked, setAsked] = useState('')
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(-1)
  useEffect(() => { const wait = setTimeout(() => setAsked(value.trim()), 120); return () => clearTimeout(wait) }, [value])
  const needle = plain(value)
  const { data } = useData<{ rows: Transaction[] }>(open && asked.length > 1 ? `/transactions${query({ q: asked })}` : null)
  const starts = (s: string) => Number(plain(s).startsWith(needle))
  const found = !open || needle.length < 2 ? [] : [...Map.groupBy(data?.rows.filter(t => plain(t.payee).includes(needle)) ?? [], t => plain(t.payee)).values()]
    .map(rows => ({ rows, payee: usual(rows) })).sort((a, b) => starts(b.payee) - starts(a.payee)).slice(0, 5)
  const pick = (x: (typeof found)[number]) => { setOpen(false); setAt(-1); onPick(x.payee, x.rows) }
  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-muted">Payee</label>
      <input id={id} className="field" role="combobox" autoComplete="off" aria-required aria-autocomplete="list" aria-expanded={found.length > 0} aria-controls={`${id}-list`} aria-activedescendant={at >= 0 && found[at] ? `${id}-${at}` : undefined}
        aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-problem` : undefined} value={value}
        onChange={e => { onChange(e.target.value); setOpen(true); setAt(-1) }} onBlur={() => { setOpen(false); onBlur() }}
        onKeyDown={e => {
          if (!found.length || e.nativeEvent.isComposing) return
          if (e.key === 'ArrowDown') { e.preventDefault(); setAt((at + 1) % found.length) }
          if (e.key === 'ArrowUp') { e.preventDefault(); setAt(at <= 0 ? found.length - 1 : at - 1) }
          if (e.key === 'Enter' && at >= 0 && found[at]) { e.preventDefault(); pick(found[at]) }
          if (e.key === 'Escape') { e.preventDefault(); setOpen(false); setAt(-1) }
        }} />
      <Problem id={`${id}-problem`}>{error}</Problem>
      <div id={`${id}-list`} role="listbox" aria-label="Suggestions" hidden={!found.length} className="absolute inset-x-0 top-full z-10 mt-1 rounded-xl border border-line bg-surface p-1.5 shadow-float">
        {found.map((x, i) => (
          // Pressing must not take the focus, or the list would close before the click.
          <div key={x.payee} id={`${id}-${i}`} role="option" aria-selected={i === at} onMouseDown={e => e.preventDefault()} onMouseMove={() => { if (at !== i) setAt(i) }} onClick={() => pick(x)}
            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 py-1 aria-selected:bg-selected">
            <CategoryIcon category={app.category(x.rows[0].category_id)} kind={x.rows[0].kind} size={28} />
            <span className="min-w-0"><span className="block truncate">{x.payee}</span><span className="block truncate text-sm text-muted">{filedAs(x.rows[0], app.category(x.rows[0].category_id))}</span></span>
          </div>))}
      </div>
    </div>
  )
}
