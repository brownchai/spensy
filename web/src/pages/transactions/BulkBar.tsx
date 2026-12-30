import type { ReactNode } from 'react'
import { useApp } from '../../api.ts'
import { Button, ErrorNote, Menu } from '../../ui.tsx'

/** Floats at the bottom while something is selected. It moves up while a message is on screen, so neither covers the other. */
export function BulkBar({ n, all, trash, busy, error, onAll, onClear, onChange }: { n: number; all: boolean; trash: boolean; busy: boolean; error: Error | null; onAll: () => void; onClear: () => void; onChange: (patch: object, verb: string) => void }) {
  const app = useApp()
  const pick = (label: string, onPick: (v: string) => void, options: ReactNode) => (
    <select aria-label={label} className="field" value="" disabled={busy || !n} onChange={e => onPick(e.target.value)}><option value="">{label}</option>{options}</select>
  )
  return (
    <div role="region" aria-label="Selection" className="fixed inset-x-0 bottom-[calc(60px+env(safe-area-inset-bottom))] z-20 border-t border-line bg-surface px-4 py-2 shadow-float md:right-6 md:bottom-6 md:left-[calc(236px+1.5rem)] md:mx-auto md:w-fit md:rounded-xl md:border md:px-3 [body:has([role=status]>:popover-open)_&]:bottom-[calc(132px+env(safe-area-inset-bottom))] md:[body:has([role=status]>:popover-open)_&]:bottom-20">
      <ErrorNote error={error} />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <div className="flex items-center max-md:w-full"><strong className="mr-1 font-semibold tabular-nums md:ml-1" aria-live="polite">{n} selected</strong>
          <Button look="quiet" className="text-accent" onClick={onAll}>{all ? 'Select none' : 'Select all on this page'}</Button>
          <Button look="quiet" icon="close" aria-label="Stop selecting" className="ml-auto md:hidden" onClick={onClear} /></div>
        {trash ? <Button disabled={busy || !n} onClick={() => onChange({ deleted: false }, 'restored')}>Restore</Button> : <div className="flex items-center gap-2 max-md:w-[calc(100%+12px)] [&>select]:min-w-0 md:[&>select]:!w-32 max-md:[&>select]:flex-1 max-md:-mr-3 max-md:gap-1.5 max-md:[&>select]:bg-[right_6px_center] max-md:[&>select]:pr-6 max-md:[&>select]:pl-2">
          {pick('Category', v => onChange({ category_id: v === 'none' ? null : v }, 'changed'), <>{app.categories.filter(c => c.active).map(c => <option key={c.id} value={c.id}>{c.label}</option>)}<option value="none">No category</option></>)}
          {pick('Type', v => { const [kind, subkind] = v.split('/'); onChange({ kind, subkind: subkind || null }, 'changed') }, <>
            <option value="expense">Spending</option><option value="refund">Refund</option><option value="income/other_income">Income</option><option value="transfer/between_us">Transfer between our accounts</option><option value="transfer/credit_card_repayment">Card repayment</option><option value="investment/investment">Investment</option></>)}
          {app.collections.length > 0 && pick('Chapter', v => onChange({ collection_id: Number(v) || null }, 'changed'), <>{app.collections.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="none">Remove from chapter</option></>)}
          {n > 0 && <Menu label="More for the selection" items={[{ label: 'Mark as checked', icon: 'check', onSelect: () => onChange({ reviewed: true }, 'marked as checked') }, { label: 'Move to Trash', icon: 'trash', danger: true, onSelect: () => onChange({ deleted: true }, 'moved to Trash') }]} />}</div>}
        <Button look="quiet" icon="close" aria-label="Clear selection" className="max-md:hidden" onClick={onClear} />
      </div>
    </div>
  )
}
