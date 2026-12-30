import { useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { paiseToText, toPaise } from '../../shared/money.ts'
import { plain } from '../../shared/text.ts'
import type { Transaction } from '../../shared/types.ts'
import { describe, query, showDate, showMonth, today, useApp, useData } from './api.ts'
import { amountRange, nearPayees, parseSearch } from './find.ts'
import { CategoryIcon, Icon, type IconName } from './icons.tsx'
import { MENU, SETTINGS } from './nav.ts'
import { monthDates } from './pages/transactions/words.ts'
import { Button, useModal } from './ui.tsx'

type Found = { rows: Transaction[]; count: number }
type Item = { key: string; group: string; icon: React.ReactNode; title: string; note?: string; amount?: string; aside?: string; incoming?: boolean; go: () => void }

const PAGES: { to: string; label: string; icon: IconName; note?: string; also?: string }[] = [
  ...[...MENU, SETTINGS].flatMap(p => p.tabs ? p.tabs.map(t => ({ ...t, icon: p.icon, note: p.label })) : [p]),
  { to: '/transactions?trash=1', label: 'Trash', icon: 'trash', note: 'Transactions', also: 'deleted restore' }
]
const asAmount = (text: string) => { try { return toPaise(text.trim()) } catch { return 0 } }

/** Finds pages, chapters and transactions from anywhere. The arrow keys move, Enter opens. */
export function Search({ onClose, onOpen, onAdd }: { onClose: () => void; onOpen: (t: Transaction) => void; onAdd: () => void }) {
  const app = useApp()
  const go = useNavigate()
  const id = useId()
  const [text, setText] = useState('')
  const [asked, setAsked] = useState('')
  const [at, setAt] = useState(0)
  const [waiting, setWaiting] = useState(false) // Enter was pressed before the answer came.
  useEffect(() => { const wait = setTimeout(() => setAsked(text.trim()), 150); return () => clearTimeout(wait) }, [text])

  // "1250" also finds ₹1,250 and ₹1,250.40.
  const amount = asAmount(asked)
  const range = amountRange(amount)
  const words = useData<Found>(asked ? `/transactions${query({ q: asked })}` : null)
  const sums = useData<Found>(amount ? `/transactions${query(range)}` : null)
  // "october", "october zomato", "1570 dec", "zomato 250": the same words within the month, and with the amount read as one.
  const p = parseSearch(asked, app.months, today().slice(0, 7))
  const dates = p.month ? monthDates(p.month) : {}
  const inMonth = useData<Found>(p.month ? `/transactions${query({ q: p.rest, ...dates })}` : null)
  const sumOf = p.amount && (p.month || p.words) ? { q: p.words, ...amountRange(p.amount), ...dates } : null
  const both = useData<Found>(sumOf ? `/transactions${query(sumOf)}` : null)
  const requests = [asked && words, amount && sums, p.month && inMonth, sumOf && both].filter(r => !!r)
  const answered = text.trim() === asked && requests.every(r => Boolean(r.data ?? r.error) && !r.isPlaceholderData)
  // Only when nothing fits, look for a payee with nearly this name.
  const lost = Boolean(p.rest) && answered && requests.every(r => r.data?.count === 0)
  const payees = useData<{ payee: string; n: number }[]>(lost ? '/payees' : null)
  const ready = answered && (!lost || Boolean(payees.data ?? payees.error))

  const needle = plain(text)
  const fits = (s: string) => ` ${plain(s)}`.includes(` ${needle}`)
  const leave = (to: string) => () => { onClose(); go(to) }
  // A page whose own name fits comes first. One that is only related comes last, after the records.
  const page = (group: string) => (p: (typeof PAGES)[number]): Item => ({ key: p.to, group, icon: <Mark name={p.icon} />, title: p.label, aside: p.note, go: leave(p.to) })
  const named = PAGES.filter(p => !needle || fits(p.label))
  const items: Item[] = [
    ...(!needle || fits('add new transaction') ? [{ key: 'add', group: 'Actions', icon: <Mark name="plus" />, title: 'Add transaction', go: () => { onClose(); onAdd() } }] : []),
    ...named.map(page('Pages')),
    ...(needle ? app.collections.filter(c => fits(c.name)).slice(0, 4).map(c => ({ key: `chapter-${c.id}`, group: 'Chapters', icon: <Mark name="chapters" />, title: c.name, amount: app.money(c.spending + c.invested), go: leave(`/chapters/${c.id}`) })) : [])
  ]
  if (needle && ready) {
    const byAmount = amount ? sums.data?.rows ?? [] : [], byWords = asked ? words.data?.rows ?? [] : []
    const close = [...(sumOf ? both.data?.rows ?? [] : []), ...(p.month && p.rest ? inMonth.data?.rows ?? [] : [])]
    const rows = [...new Map([...byAmount.slice(0, 5), ...close.slice(0, 6), ...byWords].map(t => [t.id, t])).values()].slice(0, 8)
    // The month itself comes first, unless it is more likely to be part of a name ("mar").
    const count = p.month && !p.rest ? inMonth.data?.count ?? 0 : 0
    const month: Item[] = count ? [{ key: 'month', group: 'Month', icon: <Mark name="calendar" />, title: showMonth(p.month!), aside: `${count.toLocaleString('en-IN')} ${count === 1 ? 'transaction' : 'transactions'}`, go: leave(`/transactions${query(dates)}`) }] : []
    if (p.sure || !rows.length) items.push(...month)
    for (const t of rows) {
      const incoming = t.kind === 'income' || t.kind === 'refund'
      items.push({
        key: t.id, group: 'Transactions', icon: <CategoryIcon category={app.category(t.category_id)} kind={t.kind} size={32} />, title: t.payee,
        note: [showDate(t.date), describe(t), app.person(t.person_id)].filter(Boolean).join(' · '), amount: app.money(t.amount_paise, { exact: true, sign: incoming }), incoming, go: () => { onClose(); onOpen(t) }
      })
    }
    const seeAll = (key: string, found: Found | undefined, label: string, to: string) => found && found.count > 1 && items.push({ key, group: 'Transactions', icon: <Mark name="right" />, title: `See all ${found.count.toLocaleString('en-IN')} ${label}${p.month ? '' : ' in Transactions'}`, go: leave(to) })
    const when = p.month ? ` in ${showMonth(p.month)}` : ''
    if (sumOf) seeAll('all-both', both.data, `for ${app.money(p.amount!, { exact: true })}${p.words && ` with “${p.words}”`}${when}`, `/transactions${query(sumOf)}`)
    if (p.month && p.rest) seeAll('all-month', inMonth.data, `with “${p.rest}”${when}`, `/transactions${query({ q: p.rest, ...dates })}`)
    if (amount) seeAll('all-amount', sums.data, `for ${app.money(amount, { exact: true })}`, `/transactions${query(range)}`)
    if (byWords.length) seeAll('all', words.data, `with “${asked}”`, `/transactions${query({ q: asked })}`)
    if (!p.sure && rows.length) items.push(...month)
  }
  if (needle) items.push(...PAGES.filter(p => !named.includes(p) && (fits(p.also ?? '') || fits(p.note ?? ''))).slice(0, 3).map(page('Related pages')))
  const input = useRef<HTMLInputElement>(null)
  // The amount is not part of the name, unless a payee does have such a number in it.
  const whole = nearPayees(p.rest, payees.data ?? []), apart = !whole.length && p.amount !== undefined
  if (!items.length && ready && lost) for (const name of apart ? nearPayees(p.words, payees.data ?? []) : whole) items.push({
    key: `near-${name}`, group: `Nothing found for “${asked}”`, icon: <Mark name="search" />, title: `Did you mean “${name}”?`, aside: [apart && app.money(p.amount!, { exact: true }), p.month && showMonth(p.month)].filter(Boolean).join(', ') || undefined,
    go: () => { setText([name, apart && paiseToText(p.amount!), p.monthText].filter(Boolean).join(' ')); setAt(0); input.current?.focus() }
  })
  const chosen = Math.min(at, items.length - 1)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [chosen, items.length])
  useEffect(() => { if (waiting && ready) { setWaiting(false); items[chosen]?.go() } }, [waiting, ready])

  return (
    <dialog {...useModal(onClose, false).dialog} aria-label="Search" className="flex-col overflow-hidden border-line bg-surface p-0 text-ink shadow-float open:flex max-md:h-dvh max-md:max-h-dvh max-md:w-screen max-md:max-w-none md:mx-auto md:mt-[12vh] md:max-h-[70vh] md:w-[600px] md:rounded-2xl md:border">
      <div className="flex shrink-0 items-center gap-3 border-b border-line pr-2 pl-5 md:pr-3">
        <Icon name="search" className="text-muted" />
        <input ref={input} data-autofocus type="text" role="combobox" aria-expanded aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={items[chosen] && `${id}-${chosen}`} aria-label="Search pages, chapters and transactions"
          placeholder="Search payees, amounts, months and pages" autoComplete="off" spellCheck={false} enterKeyHint="go" className="min-h-14 min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-muted" value={text}
          onChange={e => { setText(e.target.value); setAt(0); setWaiting(false) }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (items.length) setAt((chosen + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length) }
            if (e.key === 'Enter') { e.preventDefault(); if (needle && !ready) setWaiting(true); else items[chosen]?.go() }
          }} />
        <Button look="quiet" icon="close" aria-label="Close" onClick={onClose} />
      </div>
      <div ref={list} id={`${id}-list`} role="listbox" aria-label="Results" className={`min-h-0 overflow-y-auto overscroll-contain p-2 ${items.length ? 'flex-1' : 'hidden'}`}>
        {[...Map.groupBy(items.map((item, i) => ({ ...item, i })), x => x.group)].map(([group, some]) => (
          <div key={group} role="group" aria-label={group} className="not-first:mt-2">
            <div aria-hidden className="px-3 py-1.5 text-sm font-medium text-muted">{group}</div>
            {some.map(x => (
              <div key={x.key} id={`${id}-${x.i}`} role="option" aria-selected={x.i === chosen} onMouseMove={() => { if (x.i !== chosen) setAt(x.i) }} onClick={x.go}
                className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-1.5 aria-selected:bg-selected">
                {x.icon}<span className="min-w-0 flex-1"><span className="block truncate">{x.title}</span>{x.note && <span className="block truncate text-sm text-muted">{x.note}</span>}</span>
                {x.aside && <span className="text-sm text-muted">{x.aside}</span>}
                {x.amount && <span className={`tabular-nums ${x.incoming ? 'text-good' : ''}`}>{x.amount}</span>}
              </div>))}
          </div>))}
      </div>
      <p role="status" className={needle && !items.length ? 'px-5 py-10 text-center text-muted' : 'sr-only'}>
        {!needle ? '' : !ready ? 'Searching…' : items.length ? `${items.length} results` : words.error ? words.error.message : `Nothing found for “${text.trim()}”. Try part of a payee, an amount or a month.`}</p>
    </dialog>
  )
}
const Mark = ({ name }: { name: IconName }) => <span className="flex w-8 shrink-0 justify-center text-muted"><Icon name={name} /></span>
