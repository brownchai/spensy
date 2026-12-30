import { QueryClient, useMutation, useQuery } from '@tanstack/react-query'
import { useRef } from 'react'
import type { Bootstrap, Transaction } from '../../shared/types.ts'
import { formatMoney } from '../../shared/money.ts'
import { daysBetween, plain } from '../../shared/text.ts'
import { keepTab } from './layers.ts'

// The app is on this computer, so it works without the internet: never wait for a connection.
export const client = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 5_000, networkMode: 'always' }, mutations: { networkMode: 'always' } } })

/** Something could not be shown, as opposed to saved. Trying again is safe. */
export class LoadError extends Error {}

/** No answer came for a change, twice. It may have been saved all the same, so never say that it was not. */
export class NoAnswer extends Error {}
/** "“Tea” was not saved. The disk is full.", or, when nobody can know, "“Tea”: No answer came, …". `failed` is the first part: "was not saved". */
export const whyNot = (what: string, failed: string, e: unknown) => e instanceof NoAnswer ? `${what}: ${e.message}` : `${what} ${failed}. ${(e as Error).message}`

/** For a message about it: nobody can say "Not done". */
export const badly = (e: unknown) => (e instanceof NoAnswer ? 'unsure' : true)

/**
 * Every request goes through here. A change has an id of its own, and is sent once more with the same id when no answer comes: the
 * server runs it once and gives both the same answer. While a change is on its way, closing the tab asks first.
 */
export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const reading = method === 'GET'
  const init = reading ? {} : { method, headers: { 'content-type': 'application/json', 'x-request-id': crypto.randomUUID() }, body: JSON.stringify(body ?? {}) }
  const send = async () => {
    const r = await fetch(`/api${path}`, init), text = await r.text()
    return { ok: r.ok, status: r.status, text }
  }
  const saved = reading ? null : keepTab()
  let r: Awaited<ReturnType<typeof send>>
  try {
    r = await send().catch(async e => {
      if (reading) throw e
      await new Promise(done => setTimeout(done, 400))
      return send()
    })
  } catch {
    throw reading ? new LoadError('The app is not running, so this could not be loaded. Start it and try again.') : new NoAnswer('No answer came, so this may not have been saved. Check that the app is running, then look before trying again.')
  } finally { saved?.() }
  let data = null
  try { data = JSON.parse(r.text) } catch { /* not an answer of the app */ }
  // The server's own words fit, except when it does not know what went wrong: then it speaks of saving.
  if (!r.ok) throw reading ? new LoadError(r.status < 500 && data?.error || 'Something went wrong, so this could not be loaded.') : new Error(data?.error ?? 'Something went wrong. Nothing was saved.')
  return data as T
}

export const useData = <T,>(path: string | null) =>
  useQuery({ queryKey: [path], queryFn: () => api<T>(path!), enabled: path !== null, placeholderData: p => p })

/**
 * For a change to the records. However fast its button is pressed, it saves once: until the first press is done and shown, others do
 * nothing. After a failure it works again. Every change refreshes all screens, so figures can never disagree.
 * With `each`, only presses for the same thing wait for each other, such as one button on every row of a list.
 * Saves that may queue up, such as the answers in Review, call `api` themselves.
 */
export function useSaveOnce<V, T = unknown>(fn: (v: V) => Promise<T>, each: (v: V) => unknown = () => '') {
  const on = useRef(new Set<unknown>())
  const m = useMutation({ mutationFn: fn, onSuccess: () => client.invalidateQueries(), onError: e => { if (e instanceof NoAnswer) void client.invalidateQueries() }, onSettled: (_, __, v) => { on.current.delete(each(v)) } })
  const mutate: typeof m.mutate = (...a) => { const what = each(a[0] as V); if (!on.current.has(what)) { on.current.add(what); m.mutate(...a) } }
  return { ...m, mutate }
}

export function useApp() {
  const { data } = useQuery({ queryKey: ['/bootstrap'], queryFn: () => api<Bootstrap>('/bootstrap') })
  const app = data!
  return {
    ...app,
    person: (id: number) => app.people.find(p => p.id === id)?.name ?? '',
    account: (id: number) => app.accounts.find(a => a.id === id)?.name ?? '',
    collection: (id: number | null) => app.collections.find(c => c.id === id)?.name,
    category: (id: string | null) => app.categories.find(c => c.id === id),
    money: (paise: number, opts?: { sign?: boolean; exact?: boolean }) => formatMoney(paise, app.currency, opts)
  }
}

export const query = (o: Record<string, string | number | undefined | null | false>) => {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '' && v !== false) q.set(k, String(v))
  return q.size ? `?${q}` : ''
}
/* Months are written in two ways only: "Sep" on charts, in tables and in dates, and "September" in sentences, headings and choices. */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
type MonthStyle = 'long' | 'short'
/** "September" or "Sep", for a month or a date, without the year. */
export const monthWord = (iso: string, style: MonthStyle = 'long') => MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, style === 'short' ? 3 : undefined)
/** "September 2026" or "Sep 2026". */
export const showMonth = (m: string, style: MonthStyle = 'long') => `${monthWord(m, style)} ${m.slice(0, 4)}`
/** The same, without the year when it is this one. */
export const monthName = (m: string, style: MonthStyle = 'long') => (m.slice(0, 4) === today().slice(0, 4) ? monthWord(m, style) : showMonth(m, style))
/** "30 Dec". The year is added when it is not this year, or as asked for. */
export const showDate = (iso: string, opts?: { year?: boolean }) =>
  `${Number(iso.slice(8, 10))} ${opts?.year ?? iso.slice(0, 4) !== today().slice(0, 4) ? showMonth(iso, 'short') : monthWord(iso, 'short')}`
/** "9 to 12 Jul", "28 Nov to 3 Dec", or one date. */
export const dates = (a: string, b: string) => (a === b ? showDate(a) : a.slice(0, 7) === b.slice(0, 7) ? `${Number(a.slice(8))} to ${showDate(b)}` : `${showDate(a)} to ${showDate(b)}`)
/** "30 Dec 2026, 4:05 pm", for a moment. */
export const showTime = (at: string) => {
  const d = new Date(at)
  return `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getFullYear()}, ${d.toLocaleTimeString('en-IN', { timeStyle: 'short' })}`
}
/** For the headings of a list by day: "Today", "Yesterday", "Wed 30 Dec". */
export const showDay = (iso: string) => {
  const ago = daysBetween(iso, today())
  return ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : `${new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short' })} ${showDate(iso)}`
}
/**
 * The description, or nothing if it is the payee again, give or take capitals, spaces, punctuation and a final "(UPI)" or "(UPI Transfer)".
 * A different spelling stays: it can be the clue to a wrong payee. So does "(Transfer)".
 */
export const describe = (t: Pick<Transaction, 'payee' | 'description'>) => {
  const same = (s: string) => plain(s).replaceAll(' ', '')
  return same(t.description.replace(/\(\s*upi(\s+transfer)?\s*\)\s*$/i, '')) === same(t.payee) ? '' : t.description
}
export const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export const colorOf = (c?: { color: string }) => `var(--${c?.color ?? 'series-other'})`
/** People have colours of their own, so that they never look like a category. */
export const personColor = (id: number) => `var(--person-${id === 1 ? 1 : 2})`
