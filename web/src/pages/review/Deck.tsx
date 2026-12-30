import { useEffect, useRef, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react'
import { client, NoAnswer, whyNot } from '../../api.ts'
import { keepTab } from '../../layers.ts'
import { Button, Progress } from '../../ui.tsx'

/** One answer given, with the way back once it is saved. */
interface Given { id: number; key: string; text: string; undo?: () => Promise<unknown>; undoing?: boolean }
interface State {
  given: Given[]; at: { key: string | null; index: number }; problem: { text: string; undo?: boolean } | null
  /** Answered, but the list may still hold them. `removed` are the ones among them that go to Trash. */ hidden: string[]; removed: string[]
  /** Answered, and gone from the list since. */ gone: string[]
  busy: boolean
}
const START: State = { given: [], at: { key: null, index: 0 }, problem: null, hidden: [], removed: [], gone: [], busy: false }
/** Kept outside the page, so your place and Undo are still there after a visit to another tab or page. */
const states = new Map<string, State>()
const listeners = new Set<() => void>()
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }
const read = (name: string) => states.get(name) ?? START
const write = (name: string, p: Partial<State>) => { states.set(name, { ...read(name), ...p }); listeners.forEach(f => f()) }
const END = 'end'

/** Saves one after the other, behind the cards, so you never wait for the one before. */
type Job = { given: Given; run?: () => Promise<() => Promise<unknown>>; /** Closing the tab need not ask about it any more. */ ended: () => void }
const waiting = new Map<string, Job[]>()
let count = 0
const quote = (g: Given) => `“${g.text}”`
async function work(name: string) {
  if (read(name).busy) return
  write(name, { busy: true })
  const jobs = waiting.get(name)!
  const update = (g: Given, p: Partial<Given>) => write(name, { given: read(name).given.map(x => (x.id === g.id ? { ...x, ...p } : x)) })
  while (jobs.length) {
    const saved: string[] = []
    let back: string | null = null
    while (jobs.length && back === null) {
      const { given, run, ended } = jobs.shift()!
      try {
        if (run) { update(given, { undo: await run() }); saved.push(given.key) } else {
          await read(name).given.find(g => g.id === given.id)!.undo!()
          write(name, { given: read(name).given.filter(g => g.id !== given.id) })
          back = given.key
        }
      } catch (e) {
        // Stop here: what was pressed after it is not saved either, and its questions come back.
        const rest = jobs.splice(0)
        rest.forEach(j => j.ended())
        const lost = [...(run ? [given] : []), ...rest.filter(j => j.run).map(j => j.given)], keys = lost.map(g => g.key), after = lost.length - (run ? 1 : 0), s = read(name)
        write(name, {
          given: s.given.filter(g => !lost.some(l => l.id === g.id)).map(g => ({ ...g, undoing: false })), hidden: s.hidden.filter(k => !keys.includes(k)), removed: s.removed.filter(k => !keys.includes(k)),
          at: keys.length ? { key: keys[0], index: s.at.index } : s.at,
          problem: { text: `${whyNot(quote(given), run ? 'was not saved' : 'could not be undone', e)}${after ? ` The ${after === 1 ? 'answer' : `${after} answers`} you gave after it ${after === 1 ? 'was' : 'were'} not saved${e instanceof NoAnswer ? '' : ' either'}.` : ''}`, undo: !run }
        })
      } finally { ended() }
    }
    await client.invalidateQueries()
    const s = read(name), seen = [...saved, ...(back === null ? [] : [back])]
    write(name, { hidden: s.hidden.filter(k => !seen.includes(k)), removed: s.removed.filter(k => !seen.includes(k)), ...(back && { at: { key: back, index: 0 }, gone: s.gone.filter(k => k !== back) }) })
  }
  write(name, { busy: false })
}

/** A pile of questions, one at a time. The list itself always comes from the server: an answer takes its question out of it, Undo brings it back. */
export function useDeck<T extends { key: string }>(name: string, all: T[]) {
  const s = useSyncExternalStore(subscribe, () => read(name))
  const set = (p: Partial<State>) => write(name, p)
  const start = (job: Omit<Job, 'ended'>) => { waiting.set(name, waiting.get(name) ?? []); waiting.get(name)!.push({ ...job, ended: keepTab() }); void work(name) }

  const items = all.filter(x => !s.hidden.includes(x.key))
  const found = items.findIndex(x => x.key === s.at.key)
  const at = s.at.key === END ? items.length : found >= 0 ? found : Math.min(s.at.index, items.length)
  const place = (i: number) => ({ key: items[i]?.key ?? END, index: i })

  const present = new Set(items.map(x => x.key))
  const answered = new Set([...s.hidden, ...s.given.map(g => g.key).filter(k => k && !present.has(k))])
  const back = s.gone.filter(k => present.has(k))
  const fresh = [...answered].filter(k => !s.hidden.includes(k) && !s.gone.includes(k))
  useEffect(() => {
    // Undone, here or anywhere else: go back to that question.
    if (back.length) set({ gone: s.gone.filter(k => !back.includes(k)), at: { key: back[0], index: 0 } })
    else if (fresh.length) set({ gone: [...s.gone, ...fresh] })
    else if (found >= 0 && found !== s.at.index) set({ at: { key: s.at.key, index: found } })
  }, [back.join(), fresh.join(), found])

  const last = s.given.findLast(g => !g.undoing)
  return {
    items, at, current: items[at] as T | undefined, busy: s.busy, done: answered.size, total: answered.size + items.length, last, problem: s.problem, removed: s.removed,
    record: (key: string, text: string, undo: () => Promise<unknown>) => set({ given: [...read(name).given, { id: ++count, key, text, undo }], problem: null }),
    /** Counts for this question only, at once. `removes` says that it takes the payment away. */
    answer: (key: string, text: string, run: () => Promise<() => Promise<unknown>>, removes = false) => {
      const now = read(name)
      if (now.hidden.includes(key)) return
      const given = { id: ++count, key, text }, next = place(at + 1)
      set({ given: [...now.given, given], hidden: [...now.hidden, key], removed: removes ? [...now.removed, key] : now.removed, at: { key: next.key, index: at }, problem: null })
      start({ given, run })
    },
    undo: () => {
      const target = read(name).given.findLast(g => !g.undoing)
      if (!target) return
      set({ given: read(name).given.map(g => (g.id === target.id ? { ...g, undoing: true } : g)), problem: null })
      start({ given: target })
    },
    move: (d: number) => set({ at: place(Math.max(0, Math.min(items.length, at + d))), problem: null }),
    goTo: (key: string) => set({ at: { key, index: 0 }, problem: null }), restart: () => set({ at: place(0), problem: null }),
    /** Stop offering the last Undo, after it failed. */ forget: () => set({ given: read(name).given.slice(0, -1), problem: null })
  }
}
export type Deck = Pick<ReturnType<typeof useDeck>, 'at' | 'busy' | 'done' | 'total' | 'last' | 'problem' | 'undo' | 'move' | 'forget' | 'restart' | 'items'>

/** True when a key can only be meant for the questions: nothing is open, nobody is typing, and it is not held down. */
const free = (e: KeyboardEvent) => {
  if (e.defaultPrevented || e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || document.querySelector('dialog[open], .popover:popover-open')) return false
  const el = e.target instanceof HTMLElement ? e.target : null
  return !el || el.matches('input[type="radio"]') || !(el.isContentEditable || el.matches('input, select, textarea'))
}
function useKeys(press: (e: KeyboardEvent) => void) {
  const now = useRef(press)
  now.current = press
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (free(e)) now.current(e) }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
}
/** The second half of a double-click lands on the next card, and is not an answer to it. */
let clicked = { at: 0, x: 0, y: 0 }
const again = (e: MouseEvent) => {
  const before = clicked
  clicked = { at: e.timeStamp, x: e.clientX, y: e.clientY }
  return e.detail > 0 && e.timeStamp - before.at < 200 && Math.hypot(e.clientX - before.x, e.clientY - before.y) < 6
}

/** What just happened, with its Undo. It stays until the next answer, and comes back when you do. */
export function LastAnswer({ deck }: { deck: Deck }) {
  const { last, problem } = deck
  useKeys(e => { if (e.key.toLowerCase() === 'u' && last) { e.preventDefault(); deck.undo() } })
  return (
    <div role="status" className="min-h-11">
      {problem && <div className="flex flex-wrap items-center gap-x-1 gap-y-1 rounded-lg bg-warn-soft px-3.5 py-2 text-warn-ink"><span className="min-w-0 flex-[1_1_14rem]">{problem.text}</span>
        {problem.undo && <><Button look="quiet" className="!text-warn-ink" onClick={deck.undo}>Try again</Button><Button look="quiet" className="!text-warn-ink" onClick={deck.forget}>Leave it as it is</Button></>}</div>}
      {last && !problem?.undo && <div className="flex items-center gap-1 text-muted"><span className="min-w-0 py-1 wrap-anywhere">{last.text}</span><Button look="quiet" icon="undo" className="!text-accent" aria-keyshortcuts="U" onClick={deck.undo}>Undo</Button></div>}
    </div>
  )
}

export interface Answer { /** The number key, the same for the same meaning on every card. */ key: number; /** The likely one. The first, if none says so. */ main?: boolean; label: string; effect: string; run: () => void; /** On a phone the label is enough. */ minor?: boolean }

/** The question at the top of the pile. Number keys answer and arrow keys move, but only when nothing else can want the key. */
export function QuestionCard({ deck, id, title, about, answers, children }: { deck: Deck; id: string; title: string; about: ReactNode; answers: Answer[]; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const shown = useRef(id)
  useEffect(() => {
    if (shown.current === id) return
    shown.current = id
    if (!document.querySelector('dialog[open]')) heading.current?.focus({ preventScroll: true })
    if (heading.current && heading.current.getBoundingClientRect().top < 0) heading.current.scrollIntoView({ block: 'center' })
  }, [id])
  useKeys(e => {
    const radio = e.target instanceof HTMLElement && e.target.matches('input[type="radio"]')
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { if (!radio) { e.preventDefault(); deck.move(e.key === 'ArrowLeft' ? -1 : 1) } return }
    const answer = answers.find(a => String(a.key) === e.key)
    if (answer) { e.preventDefault(); answer.run() }
  })
  const main = answers.find(a => a.main) ?? answers[0]
  const place = `${(deck.done + deck.at + 1).toLocaleString('en-IN')} of ${deck.total.toLocaleString('en-IN')}`
  return <>
    <section aria-label="Question" aria-busy={deck.busy} className="panel">
      <div className="flex items-center gap-3 border-b border-line pr-2 pl-5 md:py-1.5">
        <span className="tabular-nums text-muted">{place}</span>
        <div className="max-w-40 flex-1"><Progress goal label="Answered" text={`${deck.done} of ${deck.total} answered`} value={deck.done} max={deck.total} /></div>
        <div className="ml-auto flex"><Button look="quiet" icon="left" aria-label="Previous question" aria-keyshortcuts="ArrowLeft" disabled={deck.at === 0} onClick={() => deck.move(-1)} /><Button look="quiet" icon="right" aria-label="Next question" aria-keyshortcuts="ArrowRight" onClick={() => deck.move(1)} /></div>
      </div>
      <div className="px-5 py-3 md:py-5">
        <h2 ref={heading} tabIndex={-1} className="!text-[20px] !leading-7 tracking-tight outline-none">{title}</h2>
        <p className="mt-0.5 max-w-[65ch] text-muted">{about}</p>
        <div className="mt-2 md:mt-5">{children}</div>
      </div>
      <div className={`grid content-start gap-2 border-t border-line px-3 py-2.5 md:grid-cols-2 md:p-4`}>
        {answers.map((a, i) => (
          <button key={a.label} type="button" onClick={e => { if (!again(e)) a.run() }} aria-keyshortcuts={String(a.key)}
            className={`flex min-h-11 items-center md:min-h-15 gap-3 rounded-lg border px-4 py-2 text-left ${i === 0 && answers.length % 2 ? 'md:col-span-2' : ''} ${a === main ? 'border-accent bg-accent-soft hover:bg-accent-soft-strong' : 'border-line-strong hover:bg-sunken active:bg-selected'}`}>
            <span className="min-w-0 flex-1"><span className="block font-medium">{a.label}</span><span className={`block text-sm text-muted ${a.minor ? 'max-md:hidden' : ''}`}>{a.effect}</span></span>
            <kbd aria-hidden className="hidden size-6 shrink-0 items-center justify-center rounded border border-line-strong font-sans text-sm text-muted md:pointer-fine:flex">{a.key}</kbd>
          </button>))}
      </div>
    </section>
    <div className="flex items-start justify-between gap-6"><div className="min-w-0 flex-1"><LastAnswer deck={deck} /></div>
      <p className="hidden min-h-9 shrink-0 items-center text-sm text-muted md:pointer-fine:flex">Keys: numbers to answer, U to undo, ← → to move</p></div>
  </>
}

/** Two sides of a question: beside each other, or stacked on a phone. */
export const Sides = ({ children }: { children: [ReactNode, ReactNode] }) => (
  <div className="grid gap-2.5 md:grid-cols-2 md:gap-0"><div className="md:pr-6">{children[0]}</div><div className="border-line max-md:border-t max-md:pt-2.5 md:border-l md:pl-6">{children[1]}</div></div>
)
