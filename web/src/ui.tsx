import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentProps, type KeyboardEvent, type MouseEvent, type MouseEventHandler, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { addMonths } from '../../shared/report.ts'
import { api, badly, client, LoadError, monthWord, showMonth, today } from './api.ts'
import { Icon, type IconName } from './icons.tsx'
import { covered, openLayer } from './layers.ts'
import { isAt, type Tab } from './nav.ts'

/* ---------- Controls ---------- */

const LOOKS = {
  main: 'bg-accent text-on-accent border-transparent hover:bg-accent-strong',
  soft: 'bg-accent-soft text-accent border-transparent hover:bg-accent-soft-strong',
  plain: 'bg-surface border-line-strong hover:bg-sunken active:bg-selected',
  quiet: 'border-transparent text-muted hover:text-ink hover:bg-sunken active:bg-selected',
  danger: 'bg-surface border-line-strong text-bad hover:bg-sunken active:bg-selected'
}
type ButtonProps = Omit<ComponentProps<'button'>, 'children'> & { look?: keyof typeof LOOKS; icon?: IconName; /** Makes it a link that looks like a button. */ to?: string; children?: ReactNode }
/** At most one `look="main"` on a screen. With an icon and no text, give it an aria-label. */
export function Button({ look = 'plain', className = '', icon, to, children, ...p }: ButtonProps) {
  const only = icon && !children
  const style = `control inline-flex items-center justify-center gap-1.5 rounded-lg border font-medium whitespace-nowrap disabled:opacity-50 ${only ? 'min-w-11 md:min-w-9' : icon ? 'pr-3.5 pl-2.5' : 'px-3.5'} ${LOOKS[look]} ${className}`
  const body = <>{icon && <Icon name={icon} size={only ? 20 : 18} />}{children}</>
  if (to) return <Link to={to} className={style} aria-label={p['aria-label']} onClick={p.onClick as MouseEventHandler | undefined}>{body}</Link>
  return <button type="button" {...p} className={style}>{body}</button>
}

export const Field = ({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) => (
  <label className="block"><span className="mb-1 block text-sm font-medium text-muted">{label}</span>{children}
    {hint && <span className="mt-1 block text-sm text-muted">{hint}</span>}</label>
)

/** What went wrong. When something could not be loaded, it offers to try again; give `again` if that is not a matter of asking for the page's figures. */
export function ErrorNote({ error, again }: { error: Error | null; again?: () => unknown }) {
  const [trying, setTrying] = useState(false)
  if (!error) return null
  const retry = async () => { setTrying(true); try { await (again ?? (() => client.refetchQueries({ predicate: q => q.state.status === 'error' })))() } finally { setTrying(false) } }
  return <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 text-bad"><p className="flex items-start gap-2"><Icon name="alert" className="mt-px" />{error.message}</p>
    {error instanceof LoadError && <Button className="text-ink" disabled={trying} onClick={retry}>{trying ? 'Trying…' : 'Try again'}</Button>}</div>
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-lg bg-selected p-0.5">
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}
          className={`min-h-11 rounded-md border px-3 whitespace-nowrap focus-visible:outline-offset-[-2px] md:min-h-8 ${v === value ? 'border-line-strong bg-surface font-medium' : 'border-transparent text-muted hover:text-ink'}`}>{text}</button>
      ))}
    </div>
  )
}

/** A filter that is on. The whole chip removes it. */
export const Chip = ({ children, onRemove }: { children: ReactNode; onRemove: () => void }) => (
  <button type="button" onClick={onRemove} className="inline-flex min-h-11 max-w-full items-center gap-1 rounded-full bg-accent-soft pr-2 pl-3 hover:bg-accent-soft-strong md:min-h-8">
    <span className="sr-only">Remove filter: </span><span className="truncate">{children}</span><Icon name="close" size={16} className="text-muted" />
  </button>
)

/* ---------- Things that float ---------- */

/** When what had the focus is gone, go on near the content and not at the top of the page. */
const toContent = () => { if (document.activeElement === document.body) document.getElementById('content')?.focus({ preventScroll: true }) }

/**
 * Leaving a form with something typed asks first, in place, whether by Cancel, ×, Escape or Back, and so does closing the tab. Every
 * Sheet and Dialog has this. `leave(then)` remembers where the person was going. While `saving`, it closes when that is done, and
 * stays if something failed.
 */
function useGuard(onClose: () => void, changed: () => boolean, saving?: Saving) {
  const [asking, setAsking] = useState(false), [waiting, setWaiting] = useState(false)
  const from = useRef<Element | null>(null), next = useRef<(() => void) | undefined>(undefined)
  const discard = () => {
    setAsking(false)
    if (saving?.on) { saving.clear(); setWaiting(true); return false }
    onClose(); next.current?.()
    return true
  }
  /** False when it stays open, to ask or to wait. */
  const leave = (then?: () => void) => {
    next.current = then
    if (!changed()) return discard()
    if (!asking) from.current = document.activeElement
    setAsking(true)
    return false
  }
  const stay = () => { next.current = undefined; setAsking(false); if (from.current instanceof HTMLElement) from.current.focus() }
  useEffect(() => { if (waiting && !saving?.on) { setWaiting(false); if (!changed()) discard() } }, [waiting, saving?.on])
  const lost = () => Boolean(saving?.on) || changed()
  const now = useRef({ leave, stay, asking, lost })
  now.current = { leave, stay, asking, lost }
  useLayoutEffect(() => openLayer({ close: () => now.current.leave(), escape: () => { if (now.current.asking) now.current.stay(); else now.current.leave() }, lost: () => now.current.lost() }), [])
  return { asking, waiting, leave, stay, discard, /** The person went on with the form. */ resume: () => { setAsking(false); setWaiting(false) } }
}
/** For a form that saves behind itself: whether it still does, and how to empty it when the person leaves meanwhile. */
interface Saving { on: boolean; clear: () => void }
/** The question itself. Put the button that saves after it. */
function Unsaved({ guard, question = 'You have unsaved changes' }: { guard: Pick<ReturnType<typeof useGuard>, 'discard' | 'stay'>; question?: string }) {
  const id = useId()
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => first.current?.focus(), [])
  return <>
    <p id={id} className="-order-1 w-full font-medium">{question}</p>
    <Button data-ask look="danger" className="order-1 mr-auto" onClick={guard.discard}>Discard</Button>
    <Button data-ask ref={first} className="order-1" aria-describedby={id} onClick={guard.stay}>Keep editing</Button>
  </>
}

const LeaveContext = createContext<(then?: () => void) => void>(() => {})
/** Closes the Sheet or Dialog it is in, asking first if something was typed. `leave(then)` goes on somewhere after closing. */
export const useLeave = () => useContext(LeaveContext)
/** The Cancel button of a Sheet or Dialog. */
export function Cancel({ children = 'Cancel', look, className }: Pick<ButtonProps, 'children' | 'look' | 'className'>) {
  const leave = useLeave()
  return <Button look={look} className={className} onClick={() => leave()}>{children}</Button>
}

/** What a control holds. A search is not work to lose, and what is switched off cannot be changed. */
const holds = (e: Element) => e instanceof HTMLInputElement ? (/^(checkbox|radio)$/.test(e.type) ? String(e.checked) : e.value + (e.validity.badInput ? '…' : '')) : e instanceof HTMLSelectElement || e instanceof HTMLTextAreaElement ? e.value : e.getAttribute('aria-pressed')
const CONTROLS = ':is(input:not([type="search"]), select, textarea, [aria-pressed]):not(:disabled)'

/**
 * Native dialog: focus stays inside and goes back to what opened it. Put `data-autofocus` on the field to start in.
 * It compares its fields with what they held at first to know whether something would be lost. `dirty` says so instead.
 */
export function useModal(onClose: () => void, dirty?: boolean, saving?: Saving) {
  const ref = useRef<HTMLDialogElement>(null)
  const gone = useRef(false), typed = useRef(false), pressed = useRef(false)
  const first = useRef(new WeakMap<Element, string | null>())
  const guard = useGuard(onClose, () => dirty ?? [...ref.current!.querySelectorAll(CONTROLS)].some(e => first.current.has(e) && first.current.get(e) !== holds(e)), saving)
  // A layout effect closes it while it is still on the page, so the browser can return focus to the opener.
  useLayoutEffect(() => {
    const d = ref.current!
    gone.current = false
    for (const e of d.querySelectorAll(CONTROLS)) first.current.set(e, holds(e))
    if (!d.open) d.showModal()
    ;(d.querySelector<HTMLElement>('[data-autofocus]') ?? d.querySelector<HTMLElement>('[data-title]'))?.focus()
    return () => {
      gone.current = true
      d.close()
      // The opener may be gone, such as the row that was just moved, or it was a key and not a button. Stay near the content, not at the top of the page.
      toContent()
      // The page it was opened from may be leaving in the same moment, with the opener.
      queueMicrotask(toContent)
    }
  }, [])
  const outside = (e: MouseEvent) => {
    if (e.target !== ref.current) return false
    const r = ref.current.getBoundingClientRect()
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
  }
  return {
    guard,
    dialog: {
      ref,
      onCancel: (e: { target: unknown; preventDefault: () => void }) => { if (e.target === ref.current) { e.preventDefault(); guard.leave() } },
      // The browser may close it without asking, such as with Back on Android.
      onClose: (e: { target: unknown }) => { if (e.target === ref.current && !gone.current && !guard.leave()) ref.current?.showModal() },
      onInput: () => { typed.current = true; guard.resume() },
      onFocus: (e: { target: Element }) => { if (e.target.matches(CONTROLS) && !first.current.has(e.target)) first.current.set(e.target, holds(e.target)) },
      onSubmit: guard.resume,
      onMouseDown: (e: MouseEvent) => { pressed.current = outside(e) },
      // Clicking beside it closes it only when nothing can be lost.
      onClick: (e: MouseEvent) => { if (pressed.current && outside(e) && !typed.current && !ref.current!.querySelector('form:not([hidden])')) guard.leave() }
    }
  }
}
const Title = ({ children }: { children: ReactNode }) => <h2 data-title tabIndex={-1} className="min-w-0 flex-1 truncate outline-none">{children}</h2>

interface OverProps {
  title: string; onClose: () => void; onSubmit?: () => void; footer?: ReactNode
  /** Whether closing it would lose something. Without this, its fields are compared with what they held when it opened. */ dirty?: boolean
  saving?: Saving; /** What it asks before that is lost, if it was not typed. */ question?: string
  children: ReactNode
}
/** While it asks about unsaved changes, only the button that saves stays beside the question. While it waits to close, no button is left. */
const Footer = ({ guard, question, className, children }: { guard: ReturnType<typeof useGuard>; question?: string; className: string; children?: ReactNode }) => (guard.asking || children) &&
  <footer className={`flex shrink-0 flex-wrap items-center justify-end gap-2 ${guard.waiting ? '[&_button]:hidden' : ''} ${guard.asking ? '[&_button:not([type=submit],[data-ask])]:hidden [&_[type=submit]]:order-2' : ''} ${className}`}>{guard.waiting && <p role="status" className="flex min-h-11 w-full items-center font-medium md:min-h-9">Closing when everything is saved</p>}{guard.asking && <Unsaved guard={guard} question={question} />}{children}</footer>
const Body = ({ onSubmit, className, children }: { onSubmit?: () => void; className?: string; children: ReactNode }) =>
  onSubmit ? <form className={className} onSubmit={e => { e.preventDefault(); onSubmit() }}>{children}</form> : <div className={className}>{children}</div>

/** A short question or a small form in the middle of the screen. For details and longer forms, use Sheet. */
export function Dialog({ title, onClose, onSubmit, footer, dirty, saving, question, children, wide }: OverProps & { wide?: boolean }) {
  const { dialog, guard } = useModal(onClose, dirty, saving)
  return (
    <dialog {...dialog} aria-label={title} className={`m-auto max-h-[90dvh] w-[calc(100%-2rem)] overflow-auto rounded-2xl border border-line bg-surface p-0 text-ink shadow-float ${wide ? 'max-w-2xl' : 'max-w-lg'}`}>
      <LeaveContext value={guard.leave}>
        <div className="flex items-center justify-between gap-3 px-5 pt-3"><Title>{title}</Title><Button look="quiet" icon="close" onClick={() => guard.leave()} aria-label="Close" className="-mr-2" /></div>
        <Body onSubmit={onSubmit}><div className="px-5 pt-3 pb-5">{children}</div><Footer guard={guard} question={question} className="px-5 pb-5">{footer}</Footer></Body>
      </LeaveContext>
    </dialog>
  )
}

/**
 * Details over the page: from the right on a desktop, from the bottom on a phone.
 * With `onSubmit` the whole sheet is one form, so a `type="submit"` button in `footer` works. `fit` keeps a short one low on a phone.
 */
export function Sheet({ title, onClose, onSubmit, footer, fit, dirty, saving, question, children }: OverProps & { fit?: boolean }) {
  const { dialog, guard } = useModal(onClose, dirty, saving)
  return (
    <dialog {...dialog} aria-label={title} className={`sheet flex-col overflow-hidden border-line bg-surface p-0 text-ink shadow-float open:flex max-md:border-t md:border-l ${fit ? 'sheet-fit' : ''}`}>
      <LeaveContext value={guard.leave}><Body onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col">
        <header className="flex shrink-0 items-center gap-3 border-b border-line py-2.5 pr-3 pl-5"><Title>{title}</Title><Button look="quiet" icon="close" onClick={() => guard.leave()} aria-label="Close" /></header>
        <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-5 ${footer ? 'pb-5' : 'pb-[max(20px,env(safe-area-inset-bottom))]'}`}>{children}</div>
        <Footer guard={guard} question={question} className="border-t border-line px-5 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">{footer}</Footer>
      </Body></LeaveContext>
    </dialog>
  )
}

/** A native popover next to its button, always inside the screen. */
function usePopover(align: 'start' | 'end') {
  const id = useId()
  const button = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const close = useCallback(() => { if (panel.current?.matches(':popover-open')) panel.current.hidePopover() }, [])
  const place = () => {
    if (!button.current || !panel.current) return
    const r = button.current.getBoundingClientRect(), { offsetWidth: w, offsetHeight: h, style: s } = panel.current, width = document.documentElement.clientWidth
    const inside = (at: number, size: number, room: number) => `${Math.max(8, Math.min(at, room - size - 8))}px`
    const up = r.bottom + 6 + h > innerHeight - 8 && r.top > innerHeight - r.bottom
    s.left = inside(align === 'start' ? r.left : r.right - w, w, width); s.top = inside(up ? r.top - 6 - h : r.bottom + 6, h, innerHeight)
  }
  useEffect(() => {
    if (!open) return
    const moved = (e: Event) => { if (!(e.target instanceof Node && panel.current?.contains(e.target))) close() }
    addEventListener('scroll', moved, true); addEventListener('resize', close)
    return () => { removeEventListener('scroll', moved, true); removeEventListener('resize', close) }
  }, [open, close])
  return {
    open, close, panelRef: panel,
    button: { ref: button, popoverTarget: id, 'aria-expanded': open },
    panel: {
      ref: panel, id, popover: 'auto' as const,
      onBeforeToggle: (e: { newState: string }) => { if (e.newState === 'open') requestAnimationFrame(place) /* its size is known once it is open, before it is drawn */ },
      onToggle: (e: { newState: string }) => setOpen(e.newState === 'open')
    }
  }
}
/** Arrow keys, Home and End move between the buttons of a popover. */
const moveFocus = (e: KeyboardEvent, columns = 1) => {
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-item]:not(:disabled)')], at = items.indexOf(document.activeElement as HTMLElement)
  const step: Record<string, number> = { ArrowDown: columns, ArrowUp: -columns, ...(columns > 1 && { ArrowRight: 1, ArrowLeft: -1 }) }
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key in step ? (columns > 1 ? Math.min(items.length - 1, Math.max(0, at + step[e.key])) : (at + step[e.key] + items.length) % items.length) : -1
  if (next < 0 || !items.length) return
  e.preventDefault()
  items[next].focus()
}

export interface MenuItem { label: string; icon?: IconName; onSelect?: () => void; to?: string; danger?: boolean; disabled?: boolean }
/** Actions that are rarely needed. `label` names the button; pass `text` to show words instead of three dots. */
export function Menu({ label, text, items, align = 'end' }: { label: string; text?: string; items: (MenuItem | false | null | undefined)[]; align?: 'start' | 'end' }) {
  const list = items.filter(i => !!i)
  const { open, close, panelRef, button, panel } = usePopover(align)
  useEffect(() => { if (open) panelRef.current?.querySelector<HTMLElement>('[data-item]:not(:disabled)')?.focus() }, [open, panelRef])
  if (!list.length) return null
  return <>
    <Button {...button} look={text ? 'plain' : 'quiet'} icon={text ? undefined : 'more'} aria-haspopup="menu" aria-label={text ? undefined : label}>{text && <>{text}<Icon name="down" size={16} className="-mr-1 text-muted" /></>}</Button>
    <div {...panel} role="menu" aria-label={label} className="popover min-w-52" onKeyDown={e => { if (e.key === 'Tab') close(); else moveFocus(e) }}>
      {list.map(i => {
        const body = <>{i.icon && <Icon name={i.icon} size={18} className={i.danger ? '' : 'text-muted'} />}{i.label}</>
        const shared = { role: 'menuitem', 'data-item': true, tabIndex: -1, className: `menu-item disabled:opacity-50 ${i.danger ? 'text-bad' : ''}` }
        // Closing first puts focus back on the button, so a sheet opened from here returns to it.
        return i.to ? <Link key={i.label} {...shared} to={i.to} onClick={close}>{body}</Link>
          : <button key={i.label} type="button" {...shared} disabled={i.disabled} onClick={() => { close(); i.onSelect?.() }}>{body}</button>
      })}
    </div>
  </>
}

/** Previous month, the month itself (opens a picker) and next month. Months are "2026-12". */
export function MonthSwitcher({ value, onChange, min, max }: { value: string; onChange: (month: string) => void; min?: string; max?: string }) {
  const { open, close, panelRef, button, panel } = usePopover('start')
  const [year, setYear] = useState(Number(value.slice(0, 4)))
  useEffect(() => {
    if (open) panelRef.current?.querySelector<HTMLElement>('[aria-current="date"]')?.focus()
    else setYear(Number(value.slice(0, 4)))
  }, [open, value, panelRef])
  const allowed = (m: string) => (!min || m >= min) && (!max || m <= max)
  const pick = (m: string) => { close(); if (m !== value) onChange(m) }
  const before = addMonths(value, -1), after = addMonths(value, 1), now = today().slice(0, 7)
  return (
    <div role="group" aria-label="Month" className="-ml-2 inline-flex items-center gap-0.5">
      <Button look="quiet" icon="left" aria-label={`Previous month, ${showMonth(before)}`} disabled={!allowed(before)} onClick={() => onChange(before)} />
      <Button {...button} look="quiet" aria-haspopup="dialog" className="min-w-44 !text-ink"><span aria-live="polite">{showMonth(value)}</span><Icon name="down" size={16} className="-mr-1 text-muted" /></Button>
      <Button look="quiet" icon="right" aria-label={`Next month, ${showMonth(after)}`} disabled={!allowed(after)} onClick={() => onChange(after)} />
      <div {...panel} role="dialog" aria-label="Choose a month" className="popover w-72">
        <div className="mb-1 flex items-center justify-between">
          <Button look="quiet" icon="left" aria-label={`Show ${year - 1}`} disabled={!allowed(`${year - 1}-12`)} onClick={() => setYear(year - 1)} />
          <span className="font-semibold tabular-nums" aria-live="polite">{year}</span>
          <Button look="quiet" icon="right" aria-label={`Show ${year + 1}`} disabled={!allowed(`${year + 1}-01`)} onClick={() => setYear(year + 1)} />
        </div>
        <div className="grid grid-cols-3 gap-1" onKeyDown={e => moveFocus(e, 3)}>
          {Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).map(m => (
            <button key={m} type="button" data-item disabled={!allowed(m)} aria-label={showMonth(m)} aria-current={m === value ? 'date' : undefined} onClick={() => pick(m)}
              className={`min-h-11 rounded-lg disabled:opacity-40 ${m === value ? 'bg-accent font-medium text-on-accent' : `hover:not-disabled:bg-sunken ${m === now ? 'font-semibold text-accent' : ''}`}`}>
              {monthWord(m, 'short')}</button>
          ))}
        </div>
        {value !== now && allowed(now) && <button type="button" className="menu-item mt-1 justify-center text-accent" onClick={() => pick(now)}>Go to this month</button>}
      </div>
    </div>
  )
}

/* ---------- The page ---------- */

/** Links between the pages of one section. */
export function Tabs({ items, label }: { items: Tab[]; label: string }) {
  const { pathname } = useLocation()
  return (
    <nav aria-label={label} className="-mx-4 flex gap-6 overflow-x-auto border-b border-line-strong px-4 md:mx-0 md:px-0">
      {items.map(t => <Link key={t.to} to={t.to} aria-current={isAt(t, pathname) ? 'page' : undefined}
        className="flex min-h-11 items-center border-b-2 border-transparent whitespace-nowrap text-muted hover:text-ink focus-visible:outline-offset-[-3px] aria-[current=page]:border-accent aria-[current=page]:font-medium aria-[current=page]:text-ink">{t.label}</Link>)}
    </nav>
  )
}

/**
 * The frame of one page. With `tabs`, `title` is the name of the section ("Plan"), and the browser tab shows the open page ("Goals").
 * Use `back` on a page that belongs to a list, such as one chapter.
 */
export function Page({ title, actions, tabs, back, children }: { title: string; actions?: ReactNode; tabs?: Tab[]; back?: { to: string; label: string }; children: ReactNode }) {
  const { pathname } = useLocation()
  const name = tabs?.find(t => isAt(t, pathname))?.label ?? title
  useEffect(() => { document.title = name === 'Home' ? 'Spensy' : `${name} · Spensy` }, [name])
  return (
    <div className="mx-auto max-w-[1144px] px-4 pt-3 pb-10 md:px-8 md:pt-8 md:pb-16">
      {back && <Link to={back.to} className="-mt-1 mb-1 -ml-1 inline-flex min-h-11 items-center gap-0.5 pr-2 text-muted hover:text-accent md:min-h-8"><Icon name="left" size={18} />{back.label}</Link>}
      {/* With tabs, a phone shows the actions below them, so the title and the tabs never move from one page to the next. */}
      <header className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <h1 className="flex min-h-11 min-w-0 items-center md:min-h-9">{title}</h1>
        {tabs && <div className="order-1 -mt-3 w-full max-md:mb-2"><Tabs items={tabs} label={title} /></div>}
        {actions && <div className={`flex max-w-full flex-wrap items-center gap-2 ${tabs ? 'order-1 md:order-none' : ''}`}>{actions}</div>}
      </header>
      {children}
    </div>
  )
}

/** A titled part of a page, 32px below the one before it. */
export const Section = ({ title, note, action, children }: { title: string; note?: ReactNode; action?: ReactNode; children: ReactNode }) => (
  <section className="mt-8 first:mt-0">
    <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-1"><div className="max-w-[65ch]"><h2>{title}</h2>{note && <p className="text-muted">{note}</p>}</div>{action}</div>
    {children}
  </section>
)

/** The answer of a page: what it is, the figure, and a plain sentence. `small` is for figures beside the main one. */
export const Figure = ({ label, value, small, children }: { label: string; value: ReactNode; small?: boolean; children?: ReactNode }) => (
  <div className="min-w-0"><h2 className={small ? 'text-sm font-medium text-muted' : 'font-medium text-muted'}>{label}</h2>
    <div className={small ? 'figure-small' : 'figure'}>{value}</div>{children && <div className={`max-w-[65ch] ${small ? 'text-sm text-muted' : 'mt-1'}`}>{children}</div>}</div>
)

const share = (n: number, of: number) => (of > 0 ? Math.min(100, Math.max(0, (n / of) * 100)) : 0)
/**
 * How far along something with an end is. `expected` marks where it would be at an even pace.
 * Past the end, the part beyond the limit turns amber and the limit is marked. The text beside it must say so in words.
 */
export function Progress({ value, max, label, text, expected, goal }: { value: number; max: number; label: string; /** Read out instead of a percentage, such as "₹98,829 of ₹95,500". */ text: string; expected?: number; /** Passing the end is good, as with investments. */ goal?: boolean }) {
  const over = value > max && !goal
  const scale = over ? value : max
  const mark = over ? max : expected
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share(value, max))} aria-valuetext={text} className="relative py-1">
      <div className="flex h-2 overflow-hidden rounded-full bg-track">
        <div className="bg-accent" style={{ width: `${share(Math.min(value, max), scale)}%` }} />
        {over && <div className="flex-1 bg-warn" />}
      </div>
      {mark !== undefined && mark > 0 && <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-full bg-ink ring-2 ring-surface" style={{ left: `clamp(1px, ${share(mark, scale)}%, calc(100% - 1px))` }} />}
    </div>
  )
}
/** Compares amounts in a list. One colour for all; the amount itself must be beside it as text. */
export const Bar = ({ value, max }: { value: number; max: number }) => <div aria-hidden className="h-2 w-full"><div className="h-full rounded-full bg-bar" style={{ width: `${share(value, max)}%`, minWidth: value > 0 ? 4 : 0 }} /></div>

/* ---------- Lists ---------- */

/** A list of Rows in its own panel. `bare` leaves the panel out, for a list inside one. */
export const List = ({ label, bare, children }: { label: string; bare?: boolean; children: ReactNode }) => (
  <ul aria-label={label} className={`divide-y divide-line ${bare ? '' : 'panel'}`}>{children}</ul>
)
/** Splits a List, for example by day. `aside` is a total or a note on the right. */
export const ListHeading = ({ children, aside }: { children: ReactNode; aside?: ReactNode }) => (
  <li className="flex items-baseline justify-between gap-4 bg-sunken px-4 py-1.5 text-sm text-muted md:px-5"><h3 className="font-medium">{children}</h3>{aside && <span className="tabular-nums">{aside}</span>}</li>
)
export interface RowProps {
  icon?: ReactNode; title: ReactNode; /** The quiet second line. Text only: no links or buttons. */ note?: ReactNode
  amount?: ReactNode; amountNote?: ReactNode
  to?: string; onClick?: () => void
  /** With `onCheck`, a checkbox comes first. */ checked?: boolean; onCheck?: () => void; checkLabel?: string
  /** A quiet button or a Menu, outside the part that opens the row. */ action?: ReactNode
}
/** The one list row of the app. The whole row is a link (`to`) or a button (`onClick`). */
export function Row({ icon, title, note, amount, amountNote, to, onClick, checked, onCheck, checkLabel, action }: RowProps) {
  const body = <>
    {icon}
    <span className="min-w-0 flex-1"><span className="line-clamp-2 font-medium wrap-anywhere">{title}</span>{note && <span className="line-clamp-2 text-sm text-muted wrap-anywhere">{note}</span>}</span>
    {(amount !== undefined || amountNote) && <span className="shrink-0 text-right whitespace-nowrap tabular-nums"><span className="block">{amount}</span>{amountNote && <span className="block text-sm text-muted">{amountNote}</span>}</span>}
  </>
  const style = `row-main flex min-h-15 min-w-0 flex-1 items-center gap-3 py-2 text-left ${onCheck ? 'pl-0' : 'pl-4 md:pl-5'} ${action ? 'pr-1' : 'pr-4 md:pr-5'}`
  return (
    <li className={`row flex items-center ${checked ? 'bg-accent-soft' : ''}`}>
      {onCheck && <label className="flex min-w-11 cursor-pointer items-center self-stretch pr-3 pl-4 md:pl-5"><input type="checkbox" aria-label={checkLabel} checked={checked ?? false} onChange={onCheck} /></label>}
      {to ? <Link to={to} className={style}>{body}</Link> : onClick ? <button type="button" onClick={onClick} className={style}>{body}</button> : <div className={style}>{body}</div>}
      {action && <div className="flex shrink-0 items-center gap-1 pr-2 md:pr-3">{action}</div>}
    </li>
  )
}

/* ---------- Messages and states ---------- */

/** A quiet message in the page. `warn` is for something that makes the figures less certain. */
export const Notice = ({ tone = 'info', action, children }: { tone?: 'info' | 'warn'; action?: ReactNode; children: ReactNode }) => (
  <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg px-3.5 py-2.5 ${tone === 'warn' ? 'bg-warn-soft text-warn-ink' : 'bg-selected'}`}>
    <div className="flex min-w-0 flex-[1_1_16rem] gap-2.5"><Icon name={tone === 'warn' ? 'alert' : 'info'} className={`mt-px ${tone === 'warn' ? '' : 'text-muted'}`} /><div className="min-w-0">{children}</div></div>{action}
  </div>
)

/** The shape of what is coming. It shows only if the answer takes longer than a moment. */
export function Skeleton({ rows = 5, figure }: { rows?: number; /** Starts with a large figure. */ figure?: boolean }) {
  const block = (style: string) => <div className={`rounded bg-selected ${style}`} />
  return (
    <div role="status" className="wait"><span className="sr-only">Loading</span>
      {figure && <div className="mb-8 space-y-3">{block('h-4 w-40')}{block('h-11 w-56')}{block('h-4 w-72 max-w-full')}</div>}
      {rows > 0 && <div className="panel divide-y divide-line">{Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex min-h-15 items-center gap-3 px-4 md:px-5"><div className="size-9 rounded-[10px] bg-selected" /><div className="flex-1 space-y-2">{block(['h-3 w-40', 'h-3 w-28', 'h-3 w-52'][i % 3])}{block('h-2.5 w-24')}</div>{block('h-3 w-16')}</div>))}</div>}
    </div>
  )
}

/** Says what will appear here and offers the way to start. */
export const Empty = ({ title, action, children }: { title?: string; action?: ReactNode; children?: ReactNode }) => (
  <div className="mx-auto max-w-md px-5 py-12 text-center">{title && <p className="font-medium">{title}</p>}{children && <div className="text-pretty text-muted">{children}</div>}{action && <div className="mt-4">{action}</div>}</div>
)
/** The key of a chart with several series. In lists, use CategoryIcon. */
export const Dot = ({ color }: { color: string }) => <span aria-hidden className="mr-2 inline-block size-2.5 shrink-0 rounded-[3px] align-baseline" style={{ background: color }} />

type Toast = { text: string; group?: string | null; /** For changes without a `group`: takes the change back, or fails with the reason. */ undo?: () => Promise<unknown>; bad?: boolean | 'unsure' }
const ToastContext = createContext<(t: Toast) => void>(() => {})
/** `toast({ text, group })`: with the `group` of a change, or an `undo` of its own, it offers Undo. */
export const useToast = () => useContext(ToastContext)

export function Toasts({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null)
  const show = useCallback((t: Toast) => setToast({ ...t }), [])
  const box = useRef<HTMLDivElement>(null), focusInside = useRef(false)
  // A popover is drawn above an open sheet. Showing it again puts it on top of one that opened later.
  useLayoutEffect(() => {
    const b = box.current
    if (b?.matches(':popover-open')) b.hidePopover()
    b?.showPopover()
    // The button that was pressed went away with the message.
    if (focusInside.current && !b?.contains(document.activeElement)) { focusInside.current = false; setFocused(false); toContent() }
  }, [toast])
  const back = toast && (toast.undo ?? (toast.group ? () => api('/undo', 'POST', { group: toast.group }) : null))
  const [undoing, setUndoing] = useState<Toast | null>(null)
  // The time stops while the mouse or the focus is on it, while it is being undone, and while an open sheet keeps you from its Undo.
  const [over, setOver] = useState(false), [focused, setFocused] = useState(false)
  const behind = useSyncExternalStore(covered.subscribe, covered.now)
  const held = over || focused || (behind && back !== null) || (toast !== null && undoing === toast)
  const left = useRef(0)
  useEffect(() => { left.current = back ? 12_000 : 6_000; if (!toast) { setOver(false); setFocused(false) } }, [toast])
  useEffect(() => {
    if (!toast || held) return
    const since = Date.now(), id = setTimeout(() => setToast(null), left.current)
    return () => { clearTimeout(id); left.current = Math.max(1_000, left.current - (Date.now() - since)) }
  }, [toast, held])
  const focus = (on: boolean) => { focusInside.current = on; setFocused(on) }
  const running = useRef(false)
  const undo = async () => {
    if (running.current) return
    running.current = true
    setUndoing(toast)
    // Another message may have come meanwhile. Only a failure is worth replacing it.
    const say = (t: Toast) => setToast(now => (now === toast || t.bad ? t : now))
    try {
      await back!()
      await client.invalidateQueries()
      say({ text: 'Undone' })
    } catch (e) { say({ text: (e as Error).message, bad: badly(e) }) } finally { running.current = false; setUndoing(null) }
  }
  const quiet = 'flex min-h-11 items-center justify-center rounded-lg hover:bg-page/15 focus-visible:outline-page focus-visible:outline-offset-[-2px] md:min-h-8'
  return (
    <ToastContext value={show}>
      {children}
      <div role="status">
        {toast && (
          <div ref={box} popover="manual" onPointerEnter={e => setOver(e.pointerType === 'mouse')} onPointerLeave={() => setOver(false)} onFocus={() => focus(true)} onBlur={e => { if (e.relatedTarget) focus(e.currentTarget.contains(e.relatedTarget)); else setFocused(false) }} className="fixed inset-x-0 top-auto bottom-[calc(76px+env(safe-area-inset-bottom))] mx-auto w-fit max-w-[calc(100vw-32px)] rounded-xl bg-ink text-page shadow-float md:bottom-6">
            <div className="flex items-center gap-1 py-1 pr-1 pl-4">
              <span className="py-1.5 pr-2">{toast.bad === true && 'Not done: '}{toast.text}</span>
              {back && <button type="button" aria-disabled={undoing === toast} onClick={undo} className={`${quiet} px-3 font-semibold aria-disabled:opacity-60`}>Undo</button>}
              <button type="button" aria-label="Dismiss" onClick={() => setToast(null)} className={`${quiet} min-w-11 md:min-w-8`}><Icon name="close" size={16} /></button>
            </div>
          </div>
        )}
      </div>
    </ToastContext>
  )
}
