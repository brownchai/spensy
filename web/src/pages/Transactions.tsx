import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { canHaveCategory, isoDate, KIND_LABELS, SUBKIND_LABELS, type Subkind, type Totals, type Transaction } from '../../../shared/types.ts'
import { api, colorOf, describe, query, showDate, showDay, showMonth, today, useApp, useData, useSaveOnce } from '../api.ts'
import { CategoryIcon } from '../icons.tsx'
import { amountRange, nearPayees, readings } from '../find.ts'
import { useFrame } from '../nav.ts'
import { withoutName } from './reports/figures.ts'
import { Button, Dot, Empty, ErrorNote, List, ListHeading, Page, Row, Skeleton, useToast } from '../ui.tsx'
import { BulkBar } from './transactions/BulkBar.tsx'
import { Chips, countFilters, Dates, FilterSheet, Period, Sort } from './transactions/Filters.tsx'
import { filedAs, monthDates, shortReason } from './transactions/words.ts'

export const KindCell = ({ t }: { t: Pick<Transaction, 'kind' | 'subkind' | 'category_id'> }) => {
  const app = useApp()
  const c = app.category(t.category_id)
  if (canHaveCategory(t.kind)) return <span className="whitespace-nowrap">{c ? <><Dot color={colorOf(c)} />{c.label}</> : <span className="text-muted">No category</span>}{t.kind === 'refund' && <span className="text-muted"> · Refund</span>}</span>
  return <span className="whitespace-nowrap text-muted">{t.subkind ? SUBKIND_LABELS[t.subkind as Subkind] : KIND_LABELS[t.kind]}</span>
}
export const Amount = ({ t }: { t: Pick<Transaction, 'kind' | 'amount_paise'> }) => {
  const app = useApp()
  const incoming = t.kind === 'refund' || t.kind === 'income'
  return <span className={incoming ? 'text-good' : t.kind === 'expense' ? '' : 'text-muted'}>{app.money(t.amount_paise, { sign: incoming, exact: true })}</span>
}

type Listed = Transaction & { matched: number }
/** A list of one of these kinds has no spending, so it shows the total of the kind. */
const ONLY = { investment: 'Invested', transfer: 'Transfers', income: 'Income' }
type Answer = { rows: Listed[]; count: number; totals: Totals }
const PER_PAGE = 100
// With a mouse, the checkbox takes the place of the row's icon on hover, on focus, and while anything is selected. Otherwise it appears in Select mode.
const CHECKS = {
  off: 'not-md:[&_.row>label]:hidden not-md:[&_.row-main]:pl-4 md:pointer-coarse:[&_.row>label]:hidden md:pointer-coarse:[&_.row-main]:pl-5',
  hover: 'md:pointer-fine:[&_.row>label]:opacity-0 md:pointer-fine:[&_.row:hover>label]:opacity-100 md:pointer-fine:[&_.row:has(>label_:focus-visible)>label]:opacity-100 md:pointer-fine:[&_.row:hover_.row-main>:first-child]:opacity-0 md:pointer-fine:[&_.row:has(>label_:focus-visible)_.row-main>:first-child]:opacity-0',
  on: 'md:pointer-fine:[&_.row-main>:first-child]:opacity-0',
  place: 'md:pointer-fine:[&_.row]:relative md:pointer-fine:[&_.row]:isolate md:pointer-fine:[&_.row>label]:z-1 md:pointer-fine:[&_.row>label]:absolute md:pointer-fine:[&_.row>label]:inset-y-0 md:pointer-fine:[&_.row>label]:left-0 md:pointer-fine:[&_.row>label]:w-16 md:pointer-fine:[&_.row>label]:pl-[30px] md:pointer-fine:[&_.row-main]:pl-5'
}

export function Transactions() {
  const app = useApp()
  const toast = useToast()
  const frame = useFrame()
  const [address, setParams] = useSearchParams()
  // Dates that do not exist are ignored, as if they were not there.
  const params = useMemo(() => { const p = new URLSearchParams(address); for (const k of ['from', 'to']) if (p.get(k) && !isoDate.safeParse(p.get(k)).success) p.delete(k); return p }, [address])
  const get = (k: string) => params.get(k) ?? ''
  const set = (o: Record<string, string>) => {
    const p = new URLSearchParams(params)
    p.delete('page')
    for (const [k, v] of Object.entries(o)) v ? p.set(k, v) : p.delete(k)
    setParams(p, { replace: true })
  }
  const [text, setText] = useState(get('q'))
  useEffect(() => { setText(get('q')) }, [params.get('q')])
  useEffect(() => {
    if (text === get('q')) return
    const id = setTimeout(() => set({ q: text }), 250)
    return () => clearTimeout(id)
  }, [text])
  const [filtering, setFiltering] = useState(false)
  const [dating, setDating] = useState(false)

  const { data, error, isPlaceholderData: old } = useData<Answer>(`/transactions?${params}`)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [selecting, setSelecting] = useState(false)
  // Shift-click selects everything from the last one clicked to this one.
  const shift = useRef(false), anchor = useRef<string | null>(null)
  const stop = () => { setPicked(new Set()); setSelecting(false); anchor.current = null }
  useEffect(stop, [params])
  const change = useSaveOnce((patch: object) => api<{ group: string | null; changed: number }>('/transactions', 'PATCH', { ids: [...picked], patch }))
  const bulk = (patch: object, verb: string) => change.mutate(patch, {
    onSuccess: r => { toast({ text: r.changed ? `${r.changed} ${verb}` : 'Nothing needed changing', group: r.group }); stop(); document.getElementById('content')?.focus({ preventScroll: true }) }
  })
  const loading = old || text !== get('q') // From the first letter of a search until its answer.
  const choosing = selecting || picked.size > 0
  useEffect(() => {
    if (!choosing) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open], .popover:popover-open')) stop() }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [choosing])

  const rows = data?.rows ?? []
  const page = Number(get('page') || 0)
  const pages = Math.ceil((data?.count ?? 0) / PER_PAGE)
  const goto = (n: number) => { const p = new URLSearchParams(params); n ? p.set('page', String(n)) : p.delete('page'); setParams(p); scrollTo(0, 0) }
  const sort = `${get('sort') || 'date'}/${get('dir') || 'desc'}`, byDay = sort.startsWith('date/')
  const trash = get('trash') === '1', only = (get('kind') in ONLY ? get('kind') : null) as keyof typeof ONLY | null
  const filtered = countFilters(get) > 0 || Boolean(get('q') || get('from') || get('to'))
  // Nothing found: perhaps the payee is misspelt. Not if the words are found without the other filters, and names in Trash are not known.
  const lost = !trash && !loading && data?.count === 0 && get('q') ? get('q') : ''
  const same = useData<Answer>(lost ? `/transactions${query({ q: lost })}` : null), unknown = Boolean(lost) && !same.isPlaceholderData && same.data?.count === 0
  const { data: payees } = useData<{ payee: string; n: number }[]>(unknown ? '/payees' : null)
  const near = unknown && payees ? nearPayees(lost, payees) : []
  // Or it holds an amount or a month, which the global search understands. Then its words can be misspelt too.
  const meant = unknown && payees && !near.length ? readings(lost, app.months, today().slice(0, 7)) : []
  const guesses = meant.flatMap(r => nearPayees(r.q, payees!).map(q => ({ ...r, q })))
  const search = useRef<HTMLInputElement>(null)
  const clear = () => { setText(''); setDating(false); const p = new URLSearchParams(); for (const k of ['trash', 'sort', 'dir']) if (get(k)) p.set(k, get(k)); setParams(p) }
  const flip = (id: string) => {
    const s = new Set(picked), on = !s.has(id), to = rows.findIndex(r => r.id === id), from = shift.current ? rows.findIndex(r => r.id === anchor.current) : -1
    for (const r of from < 0 ? [rows[to]] : rows.slice(Math.min(from, to), Math.max(from, to) + 1)) if (on) s.add(r.id); else s.delete(r.id)
    anchor.current = id
    setPicked(s)
  }
  const all = rows.length > 0 && rows.every(r => picked.has(r.id))
  const pickAll = () => { setSelecting(true); setPicked(all ? new Set() : new Set(rows.map(r => r.id))) }

  // The first and last day of a page can go on in the next one, so their totals come from the server.
  const days = byDay ? [...Map.groupBy(rows, t => t.date)] : []
  const whole = (day?: string) => { const p = new URLSearchParams(params); for (const k of ['page', 'sort', 'dir']) p.delete(k); if (day) { p.set('from', day); p.set('to', day) } return day ? `/transactions?${p}` : null }
  const first = useData<Answer>(whole(!old && page > 0 ? days[0]?.[0] : undefined)), last = useData<Answer>(whole(!old && page + 1 < pages ? days.at(-1)?.[0] : undefined))
  const total = (day: string, some: Listed[]) => {
    if (trash || old) return undefined
    const edge = page > 0 && day === days[0][0] ? first : page + 1 < pages && day === days.at(-1)![0] ? last : null
    const known = edge && !edge.isPlaceholderData ? edge.data : undefined
    if (edge && !known) return undefined
    const counts = (t: Listed) => (only ? t.kind === only : canHaveCategory(t.kind))
    const sum = known ? known.totals[only ?? 'net'] : some.filter(counts).reduce((n, t) => n + (t.kind === 'refund' ? -t.amount_paise : t.amount_paise), 0)
    if (!sum && !some.some(counts)) return undefined
    return `${app.money(sum, { exact: true })}${known && known.count > some.length ? ' for the whole day' : ''}`
  }
  const row = (t: Listed) => {
    const parts: ReactNode[] = [
      t.review_reason && !trash && <span className="text-warn-ink">To check: {shortReason(t.review_reason)}</span>, filedAs(t, app.category(t.category_id)), describe({ ...t, description: withoutName(t.description, app.collection(t.collection_id)) }),
      `${app.account(t.account_id)} · ${app.person(t.person_id)}`, t.collection_id && app.collection(t.collection_id), t.matched === 1 && 'Matched']
    return <Row key={t.id} icon={<CategoryIcon category={app.category(t.category_id)} kind={t.kind} />} title={t.payee} note={parts.filter(Boolean).map((p, i) => <span key={i}>{i > 0 && ' · '}{p}</span>)}
      amount={<Amount t={t} />} amountNote={byDay ? undefined : showDate(t.date)} onClick={() => (selecting || (shift.current && picked.size > 0) ? flip(t.id) : frame.open(t))} checked={picked.has(t.id)} onCheck={() => flip(t.id)} checkLabel={`Select ${t.payee}, ${showDate(t.date)}`} />
  }

  return (
    <Page title={trash ? 'Trash' : 'Transactions'} back={trash ? { to: '/transactions', label: 'Transactions' } : undefined}
      actions={!trash && <Button look="quiet" icon="trash" className="-mr-3.5" to="/transactions?trash=1">Trash</Button>}>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-[minmax(0,1fr)_180px_auto]">
        <input ref={search} aria-label="Search payee or description" placeholder="Search payee or description" className="field col-span-2 md:col-span-1" type="search" value={text} onChange={e => setText(e.target.value)} />
        <Period get={get} set={o => { setDating(false); set(o) }} onDates={() => setDating(true)} />
        <Button icon="filter" aria-haspopup="dialog" onClick={() => setFiltering(true)}>Filters{countFilters(get) > 0 && ` (${countFilters(get)})`}</Button>
      </div>
      {dating && <Dates get={get} set={set} onDone={() => setDating(false)} />}
      <Chips get={get} set={set} onClear={clear} />
      {rows.length > 0 && <h2 className="sr-only">{byDay ? 'Payments by day' : 'Payments'}</h2>}
      {data && (data.count > 0 || filtered) && <div className="mt-3 mb-2 flex min-h-11 flex-wrap items-center gap-x-1 md:min-h-9">
        <p className={`mr-auto py-1 tabular-nums ${loading ? 'opacity-60' : ''}`} aria-busy={loading} aria-live="polite"><span className="text-muted">{data.count.toLocaleString('en-IN')} {data.count === 1 ? 'row' : 'rows'}{!trash && <> · {only ? ONLY[only] : 'Net spending'} </>}</span>{!trash && <strong className="font-semibold">{app.money(data.totals[only ?? 'net'])}</strong>}</p>
        {rows.length > 0 && !choosing && <Button look="quiet" className="max-md:-mr-3.5 md:pointer-fine:hidden" onClick={() => setSelecting(true)}>Select</Button>}
        <div className="max-md:hidden"><Sort get={get} set={set} quiet /></div>
      </div>}
      <ErrorNote error={error} />
      {!data && !error && <div className="mt-6"><Skeleton rows={8} /></div>}
      {rows.length > 0 && <div onPointerDownCapture={e => { shift.current = e.shiftKey }} onKeyDownCapture={e => { shift.current = e.shiftKey }} onMouseDown={e => { if (e.shiftKey) e.preventDefault() }} className={`${loading ? 'opacity-60' : ''} ${CHECKS.place} ${choosing ? CHECKS.on : `${CHECKS.off} ${CHECKS.hover}`}`}>
        <List label={trash ? 'Trash' : 'Transactions'}>{byDay ? days.flatMap(([day, some]) => [<ListHeading key={day} aside={total(day, some)}>{showDay(day)}</ListHeading>, ...some.map(row)]) : rows.map(row)}</List></div>}
      {data && rows.length === 0 && <div className="panel mt-3">{filtered ? <Empty title={`Nothing in ${trash ? 'Trash' : 'your records'} fits`} action={<div className="flex flex-wrap justify-center gap-2">{near.map(name => <Button key={name} icon="search" className="max-w-full !whitespace-normal" onClick={() => { setText(name); set({ q: name }); search.current?.focus() }}>Did you mean “{name}”?</Button>)}
          {meant.map((r, i) => <Reading key={i} r={r} address={params} onGo={() => search.current?.focus()} />)}{guesses.map((r, i) => <Reading key={`near-${i}`} guess r={r} address={params} onGo={() => search.current?.focus()} />)}<Button look={near.length || meant.length ? 'quiet' : 'plain'} onClick={clear}>Clear all</Button></div>}>No transactions match these filters.</Empty>
        : trash ? <Empty title="Trash is empty">What you move to Trash waits here, and can be restored.</Empty>
        : <Empty title="No transactions yet" action={<div className="flex justify-center gap-2"><Button onClick={frame.add}>Add one</Button><Button to="/import">Import a statement</Button></div>}>Everything you spend, earn, move and invest appears here, by day.</Empty>}</div>}
      {pages > 1 && (
        <nav aria-label="Pages" className="mt-4 flex items-center justify-center gap-3">
          <Button disabled={page === 0} onClick={() => goto(page - 1)}>Previous</Button>
          <span className="tabular-nums text-muted">Page {page + 1} of {pages}</span>
          <Button disabled={page + 1 >= pages} onClick={() => goto(page + 1)}>Next</Button>
        </nav>
      )}
      {choosing && <><div className="h-28" /><BulkBar n={picked.size} all={all} trash={trash} busy={change.isPending} error={change.error} onAll={pickAll} onClear={stop} onChange={bulk} /></>}
      {filtering && <FilterSheet get={get} set={set} count={old ? undefined : data?.count} onClear={clear} onClose={() => setFiltering(false)} />}
    </Page>
  )
}
/** What a search may have meant, as a link, if there are such payments: with the other filters, or else without them. */
function Reading({ r, guess, address, onGo }: { r: ReturnType<typeof readings>[number]; guess?: boolean; address: URLSearchParams; onGo: () => void }) {
  const app = useApp()
  const own = { q: r.q, ...(r.amount && amountRange(r.amount)), ...(r.month && monthDates(r.month)) }
  const kept = new URLSearchParams(address)
  kept.delete('page')
  for (const [k, v] of Object.entries(own)) if (v) kept.set(k, v); else kept.delete(k)
  const all = new URLSearchParams(query(own))
  const others = [...kept.keys()].some(k => !all.has(k) && k !== 'sort' && k !== 'dir')
  const first = useData<Answer>(`/transactions?${kept}`), second = useData<Answer>(others && first.data?.count === 0 ? `/transactions?${all}` : null)
  const to = first.isPlaceholderData ? null : first.data?.count ? kept : others && !second.isPlaceholderData && second.data?.count ? all : null
  if (!to) return guess && !first.isPlaceholderData && first.data && (!others || (!second.isPlaceholderData && second.data)) ? <Button icon="search" className="max-w-full !whitespace-normal" to={`/transactions${query({ q: r.q })}`} onClick={onGo}>Did you mean “{r.q}”?</Button> : null
  const sum = r.amount && app.money(r.amount, { exact: true }), when = r.month ? ` in ${showMonth(r.month)}` : '', rest = to === all && others ? ', without the other filters' : ''
  return <Button icon="search" className="max-w-full !whitespace-normal" to={`/transactions?${to}`} onClick={onGo}>{guess ? `Did you mean “${r.q}”${sum ? ` for ${sum}` : ''}${when}${rest}?`
    : `Show ${r.q ? `${r.q}${sum ? ` for ${sum}` : ''}` : sum ? `payments of ${sum}` : 'all payments'}${when}${rest}`}</Button>
}
export const ledgerLink = (o: Parameters<typeof query>[0]) => `/transactions${query(o)}`
