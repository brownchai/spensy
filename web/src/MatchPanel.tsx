import { useState } from 'react'
import type { MatchChoice, Transaction } from '../../shared/types.ts'
import { api, query, useApp, useData, useSaveOnce } from './api.ts'
import { Payment, useMatch } from './pages/review/pieces.tsx'
import { Button, ErrorNote } from './ui.tsx'

/** Shows what a transaction is matched to, or finds its other side by hand. */
export function MatchPanel({ t, onDone }: { t: Transaction; onDone: (text: string) => (r: { group: string | null }) => void }) {
  const app = useApp()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const { data } = useData<{ links: Transaction[]; options: Transaction[] }>(`/transactions/${t.id}/links${query({ q: open ? q || ' ' : '' })}`)
  const match = useMatch()
  const unmatch = useSaveOnce(() => api<{ group: string }>(`/transactions/${t.id}/unmatch`, 'POST'))
  if (!data || t.deleted_at || t.kind === 'investment') return null
  const refund = t.kind === 'refund'
  const pick = (o: Transaction, type: 'transfer' | 'share' | 'refund') => {
    const sends = t.kind === 'expense' || (t.kind !== 'income' && (o.kind === 'income' || o.kind === 'refund'))
    const choice: MatchChoice = type === 'refund' ? { type, refund: t.id, purchase: o.id } : { type, from: sends ? t.id : o.id, to: sends ? o.id : t.id }
    match.mutate([choice], { onSuccess: onDone('Matched') })
  }
  return (
    <section className="mt-5 border-t border-line pt-3" aria-label="Match">
      {data.links.length > 0 ? <>
        <div className="mb-1 flex items-center justify-between"><h3 className="font-semibold">Matched with</h3><Button look="quiet" className="-mr-3.5" disabled={unmatch.isPending} onClick={() => unmatch.mutate(undefined, { onSuccess: onDone('Unmatched') })}>Unmatch</Button></div>
        <div className="space-y-3">{data.links.map(l => <Payment key={l.id} t={l} />)}</div>
      </> : !open ? <Button look="quiet" icon="transfer" className="-ml-2.5" onClick={() => setOpen(true)}>{refund ? 'Find what this refund was for' : 'Find the other side of a transfer'}</Button> : <>
        <h3 className="mb-2 font-semibold">{refund ? 'What was this refund for?' : 'Where is the other side?'}</h3>
        <input className="field" type="search" autoFocus aria-label="Search for a match" placeholder="Search payee or description" value={q} onChange={e => setQ(e.target.value)} />
        <ul className="mt-1 divide-y divide-line">
          {data.options.map(o => <li key={o.id} className="py-3"><Payment t={o} />
            <div className="mt-2 flex flex-wrap justify-end gap-2">
              {refund ? <Button disabled={match.isPending} onClick={() => pick(o, 'refund')}>Match</Button> : <>
                {o.person_id !== t.person_id && <Button disabled={match.isPending} onClick={() => pick(o, 'share')}>Share of a cost</Button>}
                <Button disabled={match.isPending} onClick={() => pick(o, 'transfer')}>Same money, moved</Button></>}</div></li>)}
          {data.options.length === 0 && <li className="py-3 text-muted">{refund ? `No spending of ${app.money(t.amount_paise, { exact: true })} or more fits.` : `No other account has ${app.money(t.amount_paise, { exact: true })} within a month of this date.`}</li>}
        </ul></>}
      <ErrorNote error={match.error ?? unmatch.error} />
    </section>
  )
}
