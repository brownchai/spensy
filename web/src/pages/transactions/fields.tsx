import { useId } from 'react'
import { amount as amountRule, KIND_LABELS, KINDS, SUBKIND_LABELS, SUBKINDS_BY_KIND, type Kind, type Subkind } from '../../../../shared/types.ts'
import { useApp } from '../../api.ts'
import { CategoryIcon } from '../../icons.tsx'

// Shared by the form for a payment and the form for a row of an import.

export const Problem = ({ id, children }: { id?: string; children?: string }) => children ? <p id={id} role="alert" className="mt-1 text-sm text-bad">{children}</p> : null

/** "1,250.50", easier to check at a glance. */
export const grouped = (paise: number) => (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })

export function AmountField({ value, onChange, error, focus }: { value: string; onChange: (v: string) => void; error?: string; focus?: boolean }) {
  const app = useApp()
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-muted">Amount</label>
      <div className={`flex items-baseline gap-1.5 border-b-2 pb-1 focus-within:border-accent ${error ? 'border-bad' : 'border-control'}`}>
        <span aria-hidden className="text-title text-muted">{app.currency}</span>
        <input id={id} className="figure w-full min-w-0 bg-transparent outline-none placeholder:text-muted/50" inputMode="decimal" autoComplete="off" placeholder="0" data-autofocus={focus ? true : undefined}
          aria-required aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-problem` : undefined} value={value} onChange={e => onChange(e.target.value)} onBlur={() => { const sum = amountRule.safeParse(value); if (sum.success && grouped(sum.data) !== value) onChange(grouped(sum.data)) }} />
      </div>
      <Problem id={`${id}-problem`}>{error}</Problem>
    </div>
  )
}

const NAMES = KINDS.map((k): [Kind, string] => [k, KIND_LABELS[k]])
const MEANING: Partial<Record<Kind, string>> = {
  refund: 'Takes this amount off what you spent.', transfer: 'Money moved between your own accounts. Not spending or income.', investment: 'Counts as invested, not as spending.'
}
/** Looks like Segmented, but is one Tab stop: the arrow keys change the choice. It fills the width, and five go on two lines on a very narrow phone. */
function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  const name = useId()
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-lg bg-selected p-0.5 max-[359px]:flex-wrap">
      {options.map(([v, text]) => (
        <label key={v} className="relative flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-md border border-transparent px-1 text-center text-muted hover:text-ink has-checked:border-line-strong has-checked:bg-surface has-checked:font-medium has-checked:text-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-[-2px] has-focus-visible:outline-accent max-md:text-sm max-[359px]:basis-[30%] md:min-h-8">
          <input type="radio" className="sr-only" name={name} value={v} checked={v === value} onChange={() => onChange(v)} />{text}</label>
      ))}
    </div>
  )
}
export function KindFields({ kind, subkind, onKind, onSubkind }: { kind: Kind; subkind: Subkind | null; onKind: (k: Kind) => void; onSubkind: (s: Subkind | null) => void }) {
  const subs = SUBKINDS_BY_KIND[kind]
  return (
    <div className="space-y-2">
      <Choice label="Type" value={kind} onChange={onKind} options={NAMES} />
      {MEANING[kind] && <p className="text-sm text-muted">{MEANING[kind]}</p>}
      {subs.length > 1 && <Choice<Subkind | ''> label="Detail" value={subkind ?? ''} onChange={s => onSubkind(s || null)} options={[...subs.map((s): [Subkind, string] => [s, SUBKIND_LABELS[s]]), ['', 'Not set']]} />}
    </div>
  )
}

/** One tap. The arrow keys move between the categories. */
export function CategoryPicker({ value, onChange, legend = 'Category', note }: { /** null when nothing is chosen yet. */ value: string | null; onChange: (id: string) => void; legend?: string; note?: string }) {
  const app = useApp()
  const name = useId()
  const items = [...app.categories.filter(c => c.active || c.id === value), null]
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium text-muted">{legend}{note && <span className="font-normal"> · {note}</span>}</legend>
      <div className="grid grid-cols-3 gap-2 max-[349px]:grid-cols-2 md:grid-cols-4">
        {items.map(c => (
          <label key={c?.id ?? 'none'} className="relative flex min-h-18 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-line-strong px-1 py-1.5 text-center text-sm leading-4 hover:bg-sunken has-checked:border-accent has-checked:bg-accent-soft has-checked:font-medium has-checked:ring-1 has-checked:ring-accent has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent">
            <input type="radio" className="sr-only" name={name} value={c?.id ?? ''} checked={value === (c?.id ?? '')} onChange={() => onChange(c?.id ?? '')} />
            <CategoryIcon category={c ?? undefined} size={28} /><span className="line-clamp-2 max-w-full wrap-anywhere">{c?.label ?? 'No category'}</span>
          </label>))}
      </div>
    </fieldset>
  )
}
