import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigationType } from 'react-router-dom'
import type { Transaction } from '../../shared/types.ts'
import { useApp } from './api.ts'
import { Icon, type IconName } from './icons.tsx'
import { FrameContext, isAt, MENU, SETTINGS, type Frame, type Place } from './nav.ts'
import { Search } from './Search.tsx'
import { TransactionForm } from './TransactionForm.tsx'
import { Button, Sheet } from './ui.tsx'

const isMac = /mac|iphone|ipad/i.test(navigator.platform)
const typing = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || el.matches('textarea, select, input:not([type="checkbox"], [type="radio"], [type="button"], [type="file"])'))
const PHONE = MENU.filter(p => ['/', '/transactions', '/goals'].includes(p.to))
const REST = MENU.filter(p => !PHONE.includes(p))

/** The frame around every page: the menu, adding a transaction, and search. */
export function Shell({ children }: { children: ReactNode }) {
  const app = useApp()
  const { pathname } = useLocation()
  const how = useNavigationType()
  const [open, setOpen] = useState<'add' | 'search' | 'more' | Transaction | null>(null)
  const close = () => setOpen(null)
  const frame = useMemo<Frame>(() => ({ add: () => setOpen('add'), open: setOpen, search: () => setOpen('search') }), [])
  const waiting = app.matchCount + app.reviewCount + app.pendingImports > 0
  const dot = (p: Place) => p.label === 'Review' && waiting

  // A new page starts at its top. Back returns to where you were, which the browser does.
  useEffect(() => { if (how !== 'POP') scrollTo(0, 0) }, [pathname])
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || document.querySelector('dialog[open], .popover:popover-open')) return
      const key = e.key.toLowerCase()
      const command = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && key === 'k'
      const single = !e.metaKey && !e.ctrlKey && !e.altKey && !typing(e.target)
      if (command || (single && key === '/')) { e.preventDefault(); setOpen('search') }
      else if (single && key === 'n') { e.preventDefault(); setOpen('add') }
    }
    addEventListener('keydown', press)
    return () => removeEventListener('keydown', press)
  }, [])

  return (
    <FrameContext value={frame}>
      <a href="#content" className="sr-only rounded-lg bg-ink px-4 py-2 text-page focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50">Skip to content</a>
      <div className="min-h-dvh md:grid md:grid-cols-[236px_minmax(0,1fr)]">
        <nav aria-label="Main" className="hidden border-r border-line bg-surface md:sticky md:top-0 md:flex md:h-dvh md:flex-col md:overflow-y-auto md:px-3 md:pt-5 md:pb-3">
          <div className="mb-5 flex items-center gap-2.5 px-2 font-semibold"><img src="/icon.svg" alt="" width="28" height="28" />Spensy</div>
          <Button look="soft" className="!justify-start !px-2.5" aria-keyshortcuts="N" onClick={frame.add}><Icon name="plus" /><span className="ml-1 flex-1 text-left">Add transaction</span><Key>N</Key></Button>
          <Button look="quiet" className="mt-1 mb-4 !justify-start !px-2.5" aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'} onClick={frame.search}><Icon name="search" /><span className="ml-1 flex-1 text-left font-normal">Search</span><Key>{isMac ? '⌘K' : 'Ctrl K'}</Key></Button>
          <div className="space-y-0.5">{MENU.map(p => <SideLink key={p.to} place={p} here={isAt(p, pathname)} dot={dot(p)} />)}</div>
          <div className="mt-auto pt-4"><SideLink place={SETTINGS} here={isAt(SETTINGS, pathname)} /></div>
        </nav>
        <main id="content" tabIndex={-1} className="min-w-0 pb-[calc(60px+env(safe-area-inset-bottom))] outline-none md:pb-0">{children}</main>
        <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
          {PHONE.slice(0, 2).map(p => <BarLink key={p.to} place={p} here={isAt(p, pathname)} />)}
          <button type="button" aria-label="Add transaction" onClick={frame.add} className="flex items-center justify-center focus-visible:outline-offset-[-3px]"><span className="flex size-11 items-center justify-center rounded-full bg-accent text-on-accent"><Icon name="plus" size={24} /></span></button>
          {PHONE.slice(2).map(p => <BarLink key={p.to} place={p} here={isAt(p, pathname)} />)}
          <button type="button" aria-haspopup="dialog" onClick={() => setOpen('more')} className={barItem([...REST, SETTINGS].some(p => isAt(p, pathname)))}><BarBody icon="more" label="More" dot={waiting} /></button>
        </nav>
      </div>
      {open === 'more' && (
        <Sheet title="More" fit onClose={close}>
          <div className="-mx-3 -mt-2 space-y-0.5">
            <button type="button" className={moreItem(false)} onClick={frame.search}><Icon name="search" className="text-muted" />Search</button>
            {[...REST, SETTINGS].map(p => <Link key={p.to} to={p.to} onClick={close} aria-current={isAt(p, pathname) ? 'page' : undefined} className={moreItem(isAt(p, pathname))}><Icon name={p.icon} className={isAt(p, pathname) ? 'text-accent' : 'text-muted'} /><span className="flex-1">{p.label}</span>{dot(p) && <Waiting />}</Link>)}
          </div>
        </Sheet>)}
      {open === 'search' && <Search onClose={close} onOpen={frame.open} onAdd={frame.add} />}
      {open === 'add' && <TransactionForm onClose={close} />}
      {open && typeof open === 'object' && <TransactionForm key={open.id} transaction={open} onClose={close} />}
    </FrameContext>
  )
}

const Key = ({ children }: { children: string }) => <kbd aria-hidden className="font-sans text-sm font-normal text-muted">{children}</kbd>
const Waiting = () => <><span aria-hidden className="size-2 shrink-0 rounded-full bg-accent" /><span className="sr-only">, something is waiting</span></>

const SideLink = ({ place: p, here, dot }: { place: Place; here: boolean; dot?: boolean }) => (
  <Link to={p.to} aria-current={here ? 'page' : undefined} className={`flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 ${here ? 'bg-selected font-medium' : 'text-muted hover:bg-sunken hover:text-ink'}`}>
    <Icon name={p.icon} className={here ? 'text-accent' : ''} /><span className="flex-1">{p.label}</span>{dot && <Waiting />}</Link>
)
const moreItem = (here: boolean) => `flex min-h-12 w-full items-center gap-3.5 rounded-lg px-3 text-left active:bg-selected ${here ? 'bg-selected font-medium' : 'hover:bg-sunken'}`
// 11px is the usual size for a phone's bottom bar: five names must fit side by side.
const barItem = (here: boolean) => `flex min-h-[60px] flex-col items-center justify-center gap-1 text-[11px] leading-[13px] focus-visible:outline-offset-[-3px] ${here ? 'font-semibold text-accent' : 'font-medium text-muted'}`
const BarBody = ({ icon, label, dot }: { icon: IconName; label: string; dot?: boolean }) => <>
  <span className="relative"><Icon name={icon} size={24} />{dot && <span aria-hidden className="absolute top-0 -right-1 size-2 rounded-full bg-accent ring-2 ring-surface" />}</span>
  <span>{label}{dot && <span className="sr-only">, something is waiting in Review</span>}</span></>
const BarLink = ({ place: p, here }: { place: Place; here: boolean }) => <Link to={p.to} aria-current={here ? 'page' : undefined} className={barItem(here)}><BarBody icon={p.icon} label={p.label} /></Link>
