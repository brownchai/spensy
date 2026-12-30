import { useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useNavigate } from 'react-router-dom'
import { amount as amountRule, canHaveCategory, KIND_LABELS, SUBKIND_LABELS, SUBKINDS_BY_KIND, type Kind, type Subkind, type Transaction } from '../../shared/types.ts'
import { api, badly, client, NoAnswer, query, showDate, showTime, today, useApp, useData, useSaveOnce, whyNot } from './api.ts'
import { Icon } from './icons.tsx'
import { MatchPanel } from './MatchPanel.tsx'
import { AmountField, CategoryPicker, grouped, KindFields, Problem } from './pages/transactions/fields.tsx'
import { PayeeField } from './pages/transactions/PayeeField.tsx'
import { Button, Cancel, ErrorNote, Field, Menu, Notice, Sheet, useLeave, useToast } from './ui.tsx'

type Saved = { group: string | null }
type Problems = Partial<Record<'amount' | 'payee' | 'date' | 'account', string>>
/** A payment as the form holds it. */
const formOf = (t: Transaction) => ({
  id: t.id, date: t.date, amount: grouped(t.amount_paise), kind: t.kind, subkind: t.subkind, category_id: t.category_id ?? '', payee: t.payee, description: t.description, collection_id: t.collection_id, account_id: t.account_id
})
const remembered = (key: string) => { try { return Number(localStorage.getItem(key)) } catch { return 0 } }

/**
 * Adds a payment, or shows and changes one. With `onSaved`, whoever opened it offers the Undo, and saving also marks the
 * payment as checked, in the same step.
 */
export function TransactionForm({ transaction: t, onClose, onSaved }: { transaction?: Transaction; onClose: () => void; onSaved?: (r: Saved, text: string) => void }) {
  const app = useApp()
  const toast = useToast()
  const accounts = app.accounts.filter(a => a.active || a.id === t?.account_id)
  // A new payment has its id from the start, so sending it again after a lost answer cannot add it twice.
  const blank = (keep?: { date: string; account_id: number }) => ({
    id: crypto.randomUUID() as string, date: today(), amount: '', kind: 'expense' as Kind, subkind: null as Subkind | null, category_id: '', payee: '', description: '', collection_id: null as number | null,
    account_id: (accounts.find(a => a.id === remembered('last-account')) ?? accounts.find(a => a.person_id === remembered('last-person')) ?? accounts[0])?.id ?? 0, ...keep
  })
  // The payment as this form last saw it. Another tab can change it meanwhile.
  const [now, setNow] = useState(t)
  const [base, setBase] = useState(() => (t ? formOf(t) : blank()))
  const [f, setF] = useState(base)
  const [touched, setTouched] = useState({ category: Boolean(t), account: Boolean(t) })
  const [suggested, setSuggested] = useState(false)
  const [problems, setProblems] = useState<Problems>({})
  const [shown, setShown] = useState({ description: Boolean(f.description), chapter: f.collection_id !== null })
  const [checked, setChecked] = useState(false)
  const [round, setRound] = useState(0) // Counts the payments this form has shown, so each starts with fresh fields.
  const form = useRef<HTMLFormElement>(null)
  const set = (p: Partial<typeof f>) => {
    setF(x => ({ ...x, ...p }))
    setProblems(x => ({ ...x, ...('amount' in p && { amount: undefined }), ...('payee' in p && { payee: undefined }), ...('date' in p && { date: undefined }), ...('account_id' in p && { account: undefined }) }))
  }
  // In a new payment, a suggested category and the account are the form's own guesses or quickly chosen again: nothing to lose.
  const changed = (Object.keys(base) as (keyof typeof base)[]).some(k => f[k] !== base[k] && (Boolean(t) || !(k === 'account_id' || (k === 'category_id' && !touched.category))))
  const name = (d: typeof f) => { const sum = amountRule.safeParse(d.amount); return [d.payee.trim(), sum.success ? app.money(sum.data, { exact: true }) : ''].filter(Boolean).join(', ') || 'A payment' }

  // "Save and add another" saves behind the form, one payment after the other. One that fails waits here, and so does what was in the form when it is opened again.
  type Aside = { id: number; f: typeof f; /** The category was chosen, even if it is none. */ chosen: boolean; error?: string }
  const [aside, showAside] = useState<Aside[]>([])
  const kept = useRef(aside)
  const setAside = (list: Aside[]) => { kept.current = list; showAside(list) }
  const [behind, showBehind] = useState(0)
  const saving = useRef(0), queue = useRef<Promise<unknown>>(Promise.resolve()), number = useRef(0), here = useRef(true), sent = useRef({ f: null as typeof f | null, at: -Infinity })
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  const inTurn = (d: Promise<typeof f>) => {
    const job = queue.current.then(async () => api<Saved>('/transactions', 'POST', bodyOf(await d))).catch(e => { throw e instanceof NoAnswer ? new NoAnswer('No answer came, so this may not have been saved. Check that the app is running, then save it again. It cannot be added twice.') : e })
    queue.current = job.catch(() => {})
    return job
  }
  const saveBehind = async (d: typeof f, full: Promise<typeof f>) => {
    showBehind(++saving.current)
    try {
      const r = await inTurn(full)
      setAdded({ text: addedText(d, await full) ?? `${name(d)} added`, group: r.group })
      void client.invalidateQueries()
    } catch (e) {
      // As it was sent: sent again with another category, it would be taken for another payment.
      if (here.current) setAside([...kept.current, { id: ++number.current, f: await full, chosen: true, error: whyNot(name(d), 'was not saved', e) }])
      else toast({ text: whyNot(name(d), 'was not saved', e), bad: badly(e) })
    }
    showBehind(--saving.current)
  }

  const dirty = changed || aside.length > 0
  // Nothing outside an open sheet can be clicked, so the Undo of the payment just added is shown in the sheet, and as a message after it closes.
  const [added, setAdded] = useState<{ text: string; group: string | null } | null>(null)
  const close = () => { if (added?.group) toast(added); onClose() }
  const formId = useId()

  const bodyOf = (d: typeof f) => ({
    ...d, person_id: app.accounts.find(a => a.id === d.account_id)!.person_id, category_id: canHaveCategory(d.kind) ? d.category_id || null : null, subkind: SUBKINDS_BY_KIND[d.kind].length ? d.subkind : null
  })
  const remember = () => { try { localStorage.setItem('last-person', String(bodyOf(f).person_id)); localStorage.setItem('last-account', String(f.account_id)) } catch { /* only a convenience */ } }
  /** Sends only what was changed here, and only if nobody changed the same things elsewhere since. */
  const saveChanges = async (more: object) => {
    const id = now!.id, mine = bodyOf(f), before = bodyOf(base)
    const patch = Object.fromEntries(Object.entries(mine).filter(([k, v]) => v !== before[k as keyof typeof before]))
    const filed = ['kind', 'subkind', 'category_id'], about = [...new Set(Object.keys(patch).flatMap(k => (filed.includes(k) ? filed : k === 'amount' ? 'amount_paise' : k)))] as (keyof Transaction)[]
    try {
      return await api<Saved>('/transactions', 'PATCH', { ids: [id], patch: { ...patch, ...more }, was: [{ id, deleted_at: now!.deleted_at, ...Object.fromEntries(about.map(k => [k, now![k] ?? null])) }] })
    } catch (e) {
      const latest = (await api<Step[]>(`/transactions/${id}/history`).catch(() => []))[0]?.after
      const other = latest ? about.filter(k => (latest[k] ?? null) !== (now![k] ?? null)) : []
      if (!latest || (!other.length && Boolean(latest.deleted_at) === Boolean(now!.deleted_at))) throw e
      const fresh = formOf(latest)
      setNow(latest); setBase(fresh); setF({ ...fresh, ...Object.fromEntries(Object.entries(f).filter(([k, v]) => v !== base[k as keyof typeof base])) })
      const said = [Boolean(latest.deleted_at) !== Boolean(now!.deleted_at) && (latest.deleted_at ? 'it was moved to Trash' : 'it was restored'), ...other.filter(k => k !== 'person_id').map(k => `${FIELDS[k]!.toLowerCase()} is now ${show(k, latest[k])}`)].filter(Boolean)
      throw new Error(`Not saved: this payment was changed somewhere else since you opened it (${said.join(', ')}). Save again to use what you have here.`)
    }
  }
  const show = useShown()
  const save = useSaveOnce(async (restore: boolean): Promise<Saved & { text?: string }> => {
    if (t) return saveChanges({ ...(onSaved && { reviewed: true }), ...(restore && { deleted: false }) })
    const full = await withCategory(f)
    // From here on the form shows what is sent, so that saving it again after a failure sends the same.
    if (full !== f) { setF(x => ({ ...x, category_id: full.category_id })); setSuggested(Boolean(full.category_id)) }
    looked.current = { of: about(full), found: Promise.resolve(full.category_id) }
    return { ...await inTurn(Promise.resolve(full)), text: addedText(f, full) }
  })
  const undo = useSaveOnce(() => api('/undo', 'POST', { group: added!.group }))
  const act = useSaveOnce((patch: object) => api<Saved>('/transactions', 'PATCH', { ids: [t!.id], patch }))
  const tell = (r: Saved, text: string) => { if (!r.group) return; if (onSaved) onSaved(r, text); else toast({ text, group: r.group }) }
  const done = (text: string) => (r: Saved) => { close(); tell(r, text) }

  const focusAmount = () => form.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
  /** Shows another payment in the form at once, ready to type. */
  const next = (d: typeof f, was = d, chosen = false) => {
    asked.current++; looked.current = null
    flushSync(() => {
      setBase(was); setF(d); setTouched({ category: chosen, account: true }); setSuggested(false); setProblems({})
      setShown({ description: Boolean(d.description), chapter: d.collection_id !== null }); setRound(n => n + 1)
    })
    focusAmount()
  }
  const open = (x: Aside, rest: Aside[]) => { sent.current = { f: null, at: -Infinity }; setAside(rest); next(x.f, blank({ date: x.f.date, account_id: x.f.account_id }), x.chosen) }
  const reopen = (x: Aside) => { const rest = kept.current.filter(o => o !== x); open(x, changed ? [...rest, { id: ++number.current, f, chosen: touched.category }] : rest) }
  const submit = (how?: 'another' | 'restore') => {
    // The second click of a double-click: that payment is on its way already.
    if (save.isPending || sent.current.f === f || (!changed && performance.now() - sent.current.at < 500)) return
    const sum = amountRule.safeParse(f.amount)
    const found: Problems = {
      amount: !f.amount.trim() ? 'Enter an amount' : sum.success ? undefined : sum.error.issues[0].message,
      payee: f.payee.trim() ? undefined : 'Enter a payee', date: f.date ? undefined : 'Enter a date', account: f.account_id ? undefined : 'Choose an account'
    }
    setProblems(found)
    if (Object.values(found).some(Boolean)) {
      setTimeout(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
      return
    }
    if (!t) remember()
    if (!t) asked.current++ // What is suggested from now on belongs to the save, not to the form.
    if (how === 'another') {
      sent.current = { f, at: performance.now() }
      void saveBehind(f, withCategory(f))
      return next(blank({ date: f.date, account_id: f.account_id }))
    }
    save.mutate(how === 'restore', { onSuccess: r => {
      // Still something to put right: go on to that instead of closing.
      const [x, ...rest] = kept.current
      if (x) { setAdded({ text: r.text ?? `${name(f)} added`, group: r.group }); return open(x, rest) }
      done(how === 'restore' ? 'Saved and restored' : t ? (onSaved ? 'Saved and marked as checked' : 'Changes saved') : r.text ?? 'Transaction added')(r)
    } })
  }

  // Only the answer to the latest question counts, and never over a category the person chose.
  const asked = useRef(0)
  /** The latest lookup, shared by typing, leaving the field and saving. Undefined means that it failed. */
  const looked = useRef<{ of: string; found: Promise<string | undefined> } | null>(null)
  /** The category of the earlier payment that was picked from the list, for when the records do not agree on one. */
  const picked = useRef({ payee: '', category_id: '' })
  const about = (d: Pick<typeof f, 'payee' | 'description'>) => JSON.stringify([d.payee.trim(), d.description.trim()])
  const look = (d: Pick<typeof f, 'payee' | 'description'>) => {
    const of = about(d), otherwise = picked.current.payee === d.payee ? picked.current.category_id : ''
    if (looked.current?.of === of) return looked.current.found
    const found = api<{ category_id: string } | null>(`/suggest${query({ payee: d.payee, description: d.description })}`).then(s => s?.category_id ?? otherwise, () => { if (looked.current?.found === found) looked.current = null; return undefined })
    looked.current = { of, found }
    return found
  }
  const suggest = async (payee = f.payee) => {
    if (touched.category || f.kind !== 'expense') return
    const n = ++asked.current, id = payee.trim() ? await look({ payee, description: f.description }) ?? '' : ''
    if (n !== asked.current) return
    setSuggested(Boolean(id)); setF(x => (x.category_id === id ? x : { ...x, category_id: id }))
  }
  // Also while typing, as a payment can be saved without leaving the field.
  useEffect(() => { const wait = setTimeout(suggest, 250); return () => clearTimeout(wait) }, [f.payee, f.description, f.kind, touched.category])
  /** The payment with the category that leaving the field would have given. A category the person chose stays, and so does a chosen "No category". Waits a second at most, and never fails. */
  const withCategory = async (d: typeof f) => {
    if (touched.category || d.kind !== 'expense') return d
    const id = await Promise.race([look(d), new Promise<undefined>(late => setTimeout(late, 1000))]) ?? ''
    return id === d.category_id ? d : { ...d, category_id: id }
  }
  /** Names a category that was not in the form yet when it was saved. */
  const addedText = (d: typeof f, full: typeof f) => full.category_id && full.category_id !== d.category_id ? `${name(d)} added to ${app.category(full.category_id)?.label}` : undefined
  const pickPayee = (payee: string, earlier: Transaction[]) => {
    const person = app.accounts.find(a => a.id === f.account_id)?.person_id
    const last = earlier.find(x => x.person_id === person && accounts.some(a => a.id === x.account_id))
    set({ payee, ...(!touched.account && last && { account_id: last.account_id }) })
    picked.current = { payee, category_id: earlier.find(x => x.kind === 'expense' && x.category_id)?.category_id ?? '' }
    looked.current = null
    void suggest(payee)
  }
  const pickCategory = (category_id: string) => { asked.current++; setTouched(x => ({ ...x, category: true })); setSuggested(false); set({ category_id }) }
  const reveal = (k: keyof typeof shown) => { setShown(x => ({ ...x, [k]: true })); setTimeout(() => form.current?.querySelector<HTMLElement>(`[data-field="${k}"]`)?.focus()) }

  const trashed = Boolean(now?.deleted_at), wide = Boolean(t && onSaved)
  return (
    <Sheet title={t ? 'Edit transaction' : 'Add transaction'} onClose={close} dirty={dirty} saving={{ on: behind > 0 || (!t && save.isPending), clear: () => { setF(base); setAside([]) } }} footer={<>
      {(save.error ?? act.error ?? undo.error) && <div className="w-full"><ErrorNote error={save.error ?? act.error ?? undo.error} /></div>}
      {t && !trashed && <div className="mr-auto -ml-2"><Menu label="More actions" align="start" items={[{ label: 'Move to Trash', icon: 'trash', danger: true, onSelect: () => act.mutate({ deleted: true }, { onSuccess: done('Moved to Trash') }) }]} /></div>}
      <Cancel look="quiet" className="max-[389px]:px-2.5" />
      {!t && <Button className="max-[389px]:px-2.5 max-[349px]:order-last max-[349px]:w-full" onClick={() => submit('another')} disabled={save.isPending}>Save and add another</Button>}
      {/* With only a failed payment left to lose, the empty form has nothing to save beside the question. */}
      {(!trashed || changed) && <Button look={trashed ? 'plain' : 'main'} className={wide ? 'max-[389px]:order-last max-[389px]:w-full' : 'max-[389px]:px-2.5'} disabled={save.isPending} {...(changed || !aside.length ? { type: 'submit', form: formId } : { onClick: () => submit() })}>{save.isPending ? 'Saving…' : wide ? 'Save and mark as checked' : 'Save'}</Button>}
      {trashed && <Button look="main" disabled={save.isPending || act.isPending} onClick={() => (changed ? submit('restore') : act.mutate({ deleted: false }, { onSuccess: done('Restored') }))}>{changed ? 'Save and restore' : 'Restore'}</Button>}</>}>
      {!t && <div role="status">{(behind > 0 || added) && <div className="mb-5 flex min-h-13 items-center gap-2 rounded-lg bg-accent-soft py-1 pr-1 pl-3.5 md:min-h-11">
        {behind > 0 ? <span className="min-w-0 flex-1 text-muted">{behind === 1 ? 'Saving…' : `Saving ${behind} payments…`}</span> : <>
          <Icon name="check" className="text-accent" /><span className="min-w-0 flex-1 wrap-anywhere">{added!.text}</span>
          {added!.group && <Button look="quiet" className="!text-accent" disabled={undo.isPending} onClick={() => undo.mutate(undefined, { onSuccess: () => { setAdded({ text: 'Undone', group: null }); focusAmount() } })}>Undo</Button>}</>}</div>}</div>}
      {aside.length > 0 && <div className="mb-5 space-y-3">{aside.map(x => <div key={x.id} role={x.error && 'alert'}><Notice tone={x.error ? 'warn' : 'info'} action={<Button onClick={() => reopen(x)}>Open it</Button>}>{x.error ?? `${name(x.f)} is not finished.`}</Notice></div>)}</div>}
      {t?.review_reason && !trashed && !checked && <div className="mb-5">
        <Notice tone="warn" action={<Button onClick={() => act.mutate({ reviewed: true }, { onSuccess: r => { if (!changed) return done('Marked as checked')(r); setChecked(true); tell(r, 'Marked as checked') } })}>It’s fine</Button>}>{t.review_reason}</Notice></div>}
      <form key={round} id={formId} ref={form} noValidate className="space-y-5" onSubmit={e => { e.preventDefault(); submit() }}>
        <AmountField focus={!t} value={f.amount} onChange={amount => set({ amount })} error={problems.amount} />
        <KindFields kind={f.kind} subkind={f.subkind} onSubkind={subkind => set({ subkind })}
          onKind={kind => { const s = SUBKINDS_BY_KIND[kind]; set({ kind, subkind: s.length === 1 ? s[0] : kind === base.kind ? base.subkind : null }) }} />
        <PayeeField value={f.payee} onChange={payee => set({ payee })} onPick={pickPayee} onBlur={() => suggest()} error={problems.payee} />
        {canHaveCategory(f.kind) && <CategoryPicker value={touched.category || f.category_id ? f.category_id : null} onChange={pickCategory} legend={f.kind === 'refund' ? 'Category it reduces' : 'Category'} note={suggested ? 'suggested from earlier payments' : undefined} />}
        <div className="grid gap-x-3 gap-y-5 md:grid-cols-[150px_minmax(0,1fr)]">
          <div><Field label="Date"><input className="field" type="date" aria-required aria-invalid={problems.date ? true : undefined} value={f.date} onChange={e => set({ date: e.target.value })} /></Field><Problem>{problems.date}</Problem></div>
          <div><Field label="Account"><select className="field" aria-invalid={problems.account ? true : undefined} value={f.account_id} onChange={e => { setTouched(x => ({ ...x, account: true })); set({ account_id: Number(e.target.value) }) }}>
            {!accounts.length && <option value={0}>No accounts yet</option>}
            {app.people.map(p => { const own = accounts.filter(a => a.person_id === p.id); return own.length > 0 && <optgroup key={p.id} label={p.name}>{own.map(a => <option key={a.id} value={a.id}>{a.name} · {p.name}</option>)}</optgroup> })}</select></Field><Problem>{problems.account}</Problem></div>
        </div>
        {shown.description && <Field label="Description"><input className="field" data-field="description" value={f.description} onChange={e => set({ description: e.target.value })} onBlur={() => suggest()} /></Field>}
        {shown.chapter && <div><Field label="Chapter"><select className="field" data-field="chapter" value={f.collection_id ?? ''} onChange={e => set({ collection_id: Number(e.target.value) || null })}>
          <option value="">No chapter</option>{app.collections.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          {t?.collection_id && f.collection_id === t.collection_id && <OpenChapter id={t.collection_id} />}</div>}
        {(!shown.description || (!shown.chapter && app.collections.length > 0)) && <div className="-ml-2.5 flex flex-wrap gap-1">
          {!shown.description && <Button look="quiet" icon="plus" onClick={() => reveal('description')}>Description</Button>}
          {!shown.chapter && app.collections.length > 0 && <Button look="quiet" icon="plus" onClick={() => reveal('chapter')}>Chapter</Button>}</div>}
        <button type="submit" hidden />
      </form>
      {t && (changed ? !trashed && t.kind !== 'investment' && <p className="mt-5 border-t border-line pt-3 text-sm text-muted">Save or discard your changes to see or change its match.</p> : <MatchPanel t={now!} onDone={done} />)}
      {t && <History id={t.id} />}
    </Sheet>
  )
}

function OpenChapter({ id }: { id: number }) {
  const app = useApp()
  const go = useNavigate(), leave = useLeave()
  return <Link to={`/chapters/${id}`} className="link mt-1 inline-flex min-h-11 items-center text-sm md:min-h-6" onClick={e => { e.preventDefault(); leave(() => go(`/chapters/${id}`)) }}>Open {app.collection(id)}</Link>
}

type Step = { id: number; action: string; at: string; before: Transaction | null; after: Transaction }
const FIELDS: Partial<Record<keyof Transaction, string>> = { amount_paise: 'Amount', category_id: 'Category', person_id: 'Person', account_id: 'Account', collection_id: 'Chapter', date: 'Date', kind: 'Type', subkind: 'Detail', payee: 'Payee', description: 'Description' }
/** The value of one field, in words. */
function useShown() {
  const app = useApp()
  return (k: string, v: unknown) => k === 'amount_paise' ? app.money(v as number, { exact: true }) : k === 'category_id' ? app.category(v as string)?.label ?? 'none'
    : k === 'person_id' ? app.person(v as number) : k === 'account_id' ? app.account(v as number) : k === 'collection_id' ? (v ? app.collection(v as number) ?? 'a removed chapter' : 'none') : k === 'date' ? showDate(v as string)
    : k === 'kind' ? KIND_LABELS[v as Kind] : k === 'subkind' ? SUBKIND_LABELS[v as Subkind] ?? 'none' : String(v || 'blank')
}
function History({ id }: { id: string }) {
  const show = useShown()
  const [open, setOpen] = useState(false)
  const { data } = useData<Step[]>(open ? `/transactions/${id}/history` : null)
  const verbs: Record<string, string> = { add: 'Added', edit: 'Edited', delete: 'Moved to Trash', restore: 'Restored', undo: 'Undone', review: 'Marked as checked', match: 'Matched', unmatch: 'Unmatched' }
  return (
    <details className="mt-5 border-t border-line pt-1" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary className="flex min-h-11 items-center gap-1 text-muted hover:text-ink md:min-h-9 [&::-webkit-details-marker]:hidden">History<Icon name="down" size={16} className={open ? 'rotate-180' : ''} /></summary>
      <ul className="mt-1 space-y-2">
        {data?.map(s => (
          <li key={s.id}><span className="font-medium">{verbs[s.action] ?? s.action}</span> <span className="text-muted">{showTime(s.at)}</span>
            {s.before && (Object.keys(FIELDS) as (keyof Transaction)[]).filter(k => (s.before![k] ?? null) !== (s.after[k] ?? null)).map(k =>
              <div key={k}>{FIELDS[k]}: {show(k, s.before![k])} → {show(k, s.after[k])}</div>)}</li>
        ))}
        {data?.length === 0 && <li className="text-muted">No changes since it was moved from the old app.</li>}
      </ul>
    </details>
  )
}
