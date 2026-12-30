import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { amount as amountRule, canHaveCategory, SUBKINDS_BY_KIND, type ImportBatch, type ImportRow } from '../../../shared/types.ts'
import { api, describe, showDate, showTime, useApp, useData, useSaveOnce } from '../api.ts'
import { CategoryIcon, Icon, type IconName } from '../icons.tsx'
import { REVIEW_TABS } from '../nav.ts'
import { Button, Cancel, Dialog, ErrorNote, Field, Figure, List, Notice, Page, Row, Section, Sheet, Skeleton, useToast } from '../ui.tsx'
import { ledgerLink } from './Transactions.tsx'
import { AmountField, CategoryPicker, grouped, KindFields, Problem } from './transactions/fields.tsx'
import { filedAs } from './transactions/words.ts'

const STATUS: Record<ImportBatch['status'], [string, IconName]> = { staged: ['Waiting for review', 'review'], committed: ['Added', 'check'], undone: ['Undone', 'undo'], discarded: ['Discarded', 'trash'] }
const rowsOf = (n: number) => `${n} ${n === 1 ? 'row' : 'rows'}`
const transactions = (n: number) => `${n} ${n === 1 ? 'transaction' : 'transactions'}`

function HowTo() {
  const toast = useToast()
  const { data } = useData<{ text: string }>('/import-guide')
  const copy = async () => {
    try { await navigator.clipboard.writeText(data!.text); toast({ text: 'Instructions copied. Paste them into your AI chat.' }) }
    catch { toast({ text: 'Your browser did not allow copying. The same instructions are in IMPORT.md.', bad: true }) }
  }
  return <>
    <ol className="max-w-[65ch] list-decimal space-y-1 pl-5">
      <li>Open an AI chat that can read files, such as Claude or ChatGPT. Attach the statement (PDF, screenshot or CSV) and say whose account it is.</li>
      <li>Copy the instructions below and paste them into the chat. It gives you an import file.</li>
      <li>Open that file here and check the rows. Nothing counts in your totals until you add them.</li>
    </ol>
    <div className="mt-4"><Button disabled={!data} onClick={copy}>Copy instructions for the AI</Button></div>
    <p className="mt-3 max-w-[65ch] text-sm text-muted">The instructions include your names and account names. The chat service will see them and the statement; Spensy itself sends nothing.</p>
  </>
}

export function Imports() {
  const navigate = useNavigate()
  const file = useRef<HTMLInputElement>(null)
  const { data, error } = useData<ImportBatch[]>('/imports')
  const upload = useSaveOnce(async (f: File) => {
    let data: unknown
    try { data = JSON.parse(await f.text()) } catch { throw new Error(`“${f.name}” is not an import file. A statement from the bank cannot be opened here as it is: ask an AI chat to prepare it first, as described under “How to add a statement”.`) }
    return api<{ id: number }>('/imports', 'POST', { name: f.name.replace(/\.json$/i, ''), data })
  })
  const waiting = data?.filter(b => b.status === 'staged') ?? [], past = data?.filter(b => b.status !== 'staged') ?? []
  const row = (b: ImportBatch) => <Row key={b.id} to={`/import/${b.id}`} icon={<span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-sunken text-muted"><Icon name={STATUS[b.status][1]} /></span>}
    title={b.name} note={`${STATUS[b.status][0]} · ${showTime(b.created_at)}`}
    amount={b.status === 'staged' ? rowsOf(b.rows) : b.status === 'discarded' ? undefined : `${b.accepted} added`} amountNote={b.status === 'staged' ? undefined : `of ${rowsOf(b.rows)}`} />
  return (
    <Page title="Review" tabs={REVIEW_TABS} actions={<><input ref={file} type="file" accept=".json,application/json" className="hidden" aria-label="Import file"
      onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload.mutate(f, { onSuccess: r => navigate(`/import/${r.id}`) }) }} />
      <Button look="main" icon="upload" disabled={upload.isPending} onClick={() => file.current!.click()}>{upload.isPending ? 'Opening…' : 'Open an import file'}</Button></>}>
      {(upload.error ?? error) && <div className="mb-4"><ErrorNote error={upload.error ?? error} /></div>}
      {!data && !error && <Skeleton />}
      {data?.length === 0 && <section className="panel p-5"><h2>Add a bank or card statement</h2><p className="mb-3 text-muted">No imports yet. Your statements become rows that you check before they count.</p><HowTo /></section>}
      {data && data.length > 0 && <>
        {waiting.length > 0 && <Section title="Waiting for you"><List label="Waiting for you">{waiting.map(row)}</List></Section>}
        {past.length > 0 && <Section title="Earlier imports"><List label="Earlier imports">{past.map(row)}</List></Section>}
        <details className="group mt-6"><summary className="flex min-h-11 items-center gap-1 text-muted hover:text-ink [&::-webkit-details-marker]:hidden">How to add a statement<Icon name="down" size={16} className="group-open:rotate-180" /></summary><div className="pt-1"><HowTo /></div></details>
      </>}
    </Page>
  )
}

const needsCategory = (r: ImportRow) => r.payload.kind === 'expense' && !r.payload.category_id
/** What to look at in a row, in words, or nothing. */
function reasons(r: ImportRow): string[] {
  const of = r.duplicate_of
  return [
    r.duplicate && (of ? `${r.duplicate === 'likely' ? 'Likely' : 'Possible'} duplicate of ${of.payee}${describe(of) ? ` (${describe(of)})` : ''}, ${showDate(of.date)}` : 'Appears more than once in this import'),
    needsCategory(r) && 'No category', r.new_account && 'New account'
  ].filter(x => !!x) as string[]
}

export function ImportReview() {
  const { id } = useParams()
  const app = useApp()
  const toast = useToast()
  const navigate = useNavigate()
  const { data, error } = useData<{ batch: ImportBatch; rows: ImportRow[] }>(`/imports/${id}`)
  const [skip, setSkip] = useState<Set<number> | null>(null)
  const [look, setLook] = useState<Set<number>>(new Set())
  const [editing, setEditing] = useState<ImportRow | null>(null)
  const [asking, setAsking] = useState<'discard' | 'undo' | null>(null)
  // Set once: likely duplicates start unticked, and a row stays where it is after you put it right.
  useEffect(() => {
    if (!data || skip) return
    setSkip(new Set(data.rows.filter(r => r.duplicate === 'likely').map(r => r.id)))
    setLook(new Set(data.rows.filter(r => reasons(r).length > 0).map(r => r.id)))
  }, [data])
  const act = useSaveOnce(({ path, body }: { path: string; body?: object }) => api<{ added?: number; removed?: number }>(`/imports/${id}/${path}`, 'POST', body))
  const back = { to: '/import', label: 'Imports' }
  /** For the message after adding, which leads to the list of just this import. Undone, that list is empty, so go back to the import itself. */
  const takeBack = async () => {
    await api(`/imports/${id}/undo?unchanged=1`, 'POST')
    if (location.pathname === '/transactions' && new URLSearchParams(location.search).get('batch') === id) navigate(`/import/${id}`, { replace: true })
  }
  if (error) return <Page title="Import" back={back}><ErrorNote error={error} /></Page>
  if (!data || !skip) return <Page title="Import" back={back}><Skeleton figure /></Page>

  const { batch, rows } = data
  const open = batch.status === 'staged'
  const chosen = open ? rows.filter(r => !skip.has(r.id)) : rows.filter(r => r.status === 'accepted')
  const net = chosen.reduce((n, r) => n + (r.payload.kind === 'expense' ? r.payload.amount_paise : r.payload.kind === 'refund' ? -r.payload.amount_paise : 0), 0)
  const count = (kind: ImportRow['duplicate']) => rows.filter(r => r.duplicate === kind).length
  const likely = count('likely'), possible = count('possible'), bare = rows.filter(needsCategory).length
  const accounts = [...new Set(rows.filter(r => r.new_account && !skip.has(r.id)).map(r => `${r.payload.account} (${app.person(r.payload.person_id)})`))]
  const toggle = (r: number) => { const s = new Set(skip); if (!s.delete(r)) s.add(r); setSkip(s) }
  const looks = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : '')

  const row = (r: ImportRow) => {
    const p = r.payload, why = open ? reasons(r) : [], from = r.suggested_from === 'rule' ? ' (suggested from your rule)' : r.suggested_from === 'history' ? ' (suggested from past records)' : ''
    const note: ReactNode[] = [why.length > 0 && <span className="text-warn-ink">{why.join(' · ')}</span>, !(open && needsCategory(r)) && `${filedAs(p, app.category(p.category_id))}${open && p.category_id ? from : ''}`, describe(p), `${p.account} · ${app.person(p.person_id)}`]
    const incoming = p.kind === 'income' || p.kind === 'refund'
    return <Row key={r.id} icon={<CategoryIcon category={app.category(p.category_id)} kind={p.kind} />} title={p.payee} note={note.filter(Boolean).map((x, i) => <span key={i}>{i > 0 && ' · '}{x}</span>)}
      amount={<span className={incoming ? 'text-good' : ''}>{app.money(p.amount_paise, { exact: true, sign: incoming })}</span>} amountNote={showDate(p.date)}
      {...(open && { onClick: () => setEditing(r), checked: !skip.has(r.id), onCheck: () => toggle(r.id), checkLabel: `Add ${p.payee}, ${showDate(p.date)}` })} />
  }
  const part = (title: string, some: ImportRow[], note?: string) => {
    const on = some.some(r => !skip.has(r.id))
    return some.length > 0 && <Section title={`${title} (${some.length})`} note={note} action={open && <Button look="quiet" className="-mr-3.5" aria-label={`${on ? 'Untick' : 'Tick'} all: ${title}`} onClick={() => { const s = new Set(skip); for (const r of some) if (on) s.add(r.id); else s.delete(r.id); setSkip(s) }}>{on ? 'Untick all' : 'Tick all'}</Button>}>
      <List label={title}>{some.map(row)}</List></Section>
  }
  return (
    <Page title={batch.name} back={back} actions={batch.status === 'committed' && <><Button onClick={() => setAsking('undo')}>Undo import</Button><Button to={ledgerLink({ batch: id })}>See transactions</Button></>}>
      <Figure label={open ? 'Net spending of the ticked rows' : 'Net spending as imported'} value={app.money(net)}>
        {open ? <>{rowsOf(rows.length)}, {chosen.length} ticked. {[looks(likely, 'looks like a duplicate and starts unticked', 'look like duplicates and start unticked'), looks(possible, 'may be a duplicate', 'may be duplicates'), looks(bare, 'has no category', 'have no category')].filter(Boolean).map(x => `${x}.`).join(' ')}</>
          : `${STATUS[batch.status][0]} · ${batch.accepted} of ${rowsOf(rows.length)} ${batch.status === 'undone' ? 'had been' : 'were'} added.`}</Figure>
      {accounts.length > 0 && open && <div className="mt-4"><Notice>This adds {accounts.length === 1 ? 'a new account' : 'new accounts'}: {accounts.join(', ')}.</Notice></div>}
      <div className="mt-8">{open ? <>
        {part('Needs a look', rows.filter(r => look.has(r.id)), 'Tick what is really new.')}
        {part(look.size ? 'The rest' : 'All rows', rows.filter(r => !look.has(r.id)), look.size ? 'Nothing unusual in these.' : 'Nothing unusual. Open a row to change it.')}
      </> : batch.status === 'discarded' ? part('Rows', rows) : <>{part('Added', rows.filter(r => r.status === 'accepted'))}{part('Not added', rows.filter(r => r.status !== 'accepted'))}</>}</div>
      {open && <div role="region" aria-label="Add or discard" className="sticky bottom-[calc(60px+env(safe-area-inset-bottom))] z-10 mt-6 flex flex-wrap items-center gap-2 border-t border-line bg-surface py-3 max-md:-mx-4 max-md:px-4 md:bottom-4 md:rounded-xl md:border md:px-4 md:shadow-float">
        {act.error && <div className="w-full"><ErrorNote error={act.error} /></div>}
        <Button look="quiet" className="mr-auto max-md:-ml-2" onClick={() => setAsking('discard')}>Discard</Button>
        <span className="mr-2 text-muted tabular-nums max-md:hidden">Net {app.money(net)}</span>
        <Button look="main" disabled={!chosen.length || act.isPending} onClick={() => act.mutate({ path: 'commit', body: { rows: chosen.map(r => r.id) } }, { onSuccess: r => { toast({ text: `${transactions(r.added!)} added`, undo: takeBack }); navigate(ledgerLink({ batch: id })) } })}>{act.isPending ? 'Adding…' : `Add ${transactions(chosen.length)}`}</Button></div>}
      {editing && <RowForm row={editing} onClose={() => setEditing(null)} />}
      {asking === 'discard' && <Dialog title="Discard this import?" onClose={() => setAsking(null)}>
        <p>None of its {rowsOf(rows.length)} will be added. To use them later, open the file again.</p><ErrorNote error={act.error} />
        <div className="mt-5 flex justify-end gap-2"><Cancel look="quiet" /><Button look="danger" disabled={act.isPending} onClick={() => act.mutate({ path: 'discard' }, { onSuccess: () => { toast({ text: 'Import discarded' }); navigate('/import') } })}>Discard import</Button></div></Dialog>}
      {asking === 'undo' && <Dialog title="Undo this import?" onClose={() => setAsking(null)}>
        <p>Everything it added moves to Trash, including rows you have changed since. You can restore them from there.</p><ErrorNote error={act.error} />
        <div className="mt-5 flex justify-end gap-2"><Cancel look="quiet" /><Button look="danger" disabled={act.isPending} onClick={() => act.mutate({ path: 'undo' }, { onSuccess: r => { setAsking(null); toast({ text: `${transactions(r.removed!)} moved to Trash` }) } })}>Move to Trash</Button></div></Dialog>}
    </Page>
  )
}

function RowForm({ row, onClose }: { row: ImportRow; onClose: () => void }) {
  const app = useApp()
  const id = useId()
  const p = row.payload
  const [base] = useState({ date: p.date, amount: grouped(p.amount_paise), payee: p.payee, description: p.description, account: p.account, kind: p.kind, subkind: p.subkind, category_id: p.category_id ?? '' })
  const [f, setF] = useState(base)
  const [tried, setTried] = useState(false)
  const set = (x: Partial<typeof f>) => setF(o => ({ ...o, ...x }))
  const changed = Object.fromEntries(Object.entries(f).filter(([k, v]) => base[k as keyof typeof base] !== v))
  const save = useSaveOnce(() => api(`/import-rows/${row.id}`, 'PATCH', { ...changed, ...('category_id' in changed && { category_id: f.category_id || null }) }))
  const sum = amountRule.safeParse(f.amount)
  const problems = tried ? { amount: !f.amount.trim() ? 'Enter an amount' : sum.success ? undefined : sum.error.issues[0].message, date: f.date ? undefined : 'Enter a date', payee: f.payee.trim() ? undefined : 'Enter a payee', account: f.account.trim() ? undefined : 'Enter an account' } : {}
  const submit = () => {
    setTried(true)
    if (!sum.success || !f.date || !f.payee.trim() || !f.account.trim()) return
    save.mutate(undefined, { onSuccess: onClose })
  }
  const text = (label: string, k: 'payee' | 'description' | 'account', list?: string) => <div><Field label={label}><input className="field" list={list} aria-invalid={k in problems && problems[k as 'payee'] ? true : undefined} value={f[k]} onChange={e => set({ [k]: e.target.value })} /></Field><Problem>{problems[k as 'payee']}</Problem></div>
  return (
    <Sheet title="Edit row" onClose={onClose} onSubmit={submit} dirty={Object.keys(changed).length > 0} footer={<>
      {save.error && <div className="w-full"><ErrorNote error={save.error} /></div>}
      <Cancel look="quiet" /><Button look="main" type="submit" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save row'}</Button></>}>
      <div className="space-y-5">
        {reasons(row).length > 0 && <Notice tone="warn">{reasons(row).join('. ')}.</Notice>}
        <AmountField value={f.amount} onChange={amount => set({ amount })} error={problems.amount} />
        <KindFields kind={f.kind} subkind={f.subkind} onSubkind={subkind => set({ subkind })} onKind={kind => { const s = SUBKINDS_BY_KIND[kind]; set({ kind, subkind: s.length === 1 ? s[0] : kind === base.kind ? base.subkind : null }) }} />
        {text('Payee', 'payee')}
        {canHaveCategory(f.kind) && <CategoryPicker value={f.category_id} onChange={category_id => set({ category_id })} legend={f.kind === 'refund' ? 'Category it reduces' : 'Category'} note={row.suggested_from === 'rule' && f.category_id === base.category_id ? 'suggested from your rule' : row.suggested_from === 'history' && f.category_id === base.category_id ? 'suggested from past records' : undefined} />}
        <div className="grid gap-x-3 gap-y-5 md:grid-cols-[150px_minmax(0,1fr)]">
          <div><Field label="Date"><input className="field" type="date" value={f.date} onChange={e => set({ date: e.target.value })} /></Field><Problem>{problems.date}</Problem></div>
          {text(`Account of ${app.person(p.person_id)}`, 'account', id)}<datalist id={id}>{app.accounts.filter(a => a.person_id === p.person_id).map(a => <option key={a.id} value={a.name} />)}</datalist>
        </div>
        {text('Description', 'description')}
      </div>
    </Sheet>
  )
}
