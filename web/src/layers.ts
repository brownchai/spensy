/**
 * Open sheets and the browser's Back button. While a sheet is open there is one extra entry in the history, for the same address.
 * Back leaves that entry, which closes the sheet and not the page. Closing it in any other way takes the entry out again.
 * The router does not know about these entries: it only hears of real moves between pages.
 */
export interface Layer { /** Closes it, or returns false when it stays open, to ask first. */ close: () => boolean; escape: () => void; /** Whether something would be lost now. */ lost: () => boolean }

const layers: Layer[] = []
const unsaved = new Set<object>() // changes on their way, or waiting for their turn
const watching = new Set<() => void>()
let leaving: Layer[] = [] // still drawn, while the page they led to is being prepared
let pos = 0 // where the current entry is in the history
let depth = 0 // how many entries above the page's own belong to sheets
let moved = false // the page went to another address while a sheet was open, so the sheet's entry became the new page's
let top: { state: object | null; url: string }
let landing: { at: number; then: () => boolean } | null = null // a move of our own to this place is under way; true lets the router hear of it
let late: (() => void)[] = []
let push: History['pushState'], replace: History['replaceState']

const keep = (state: object | null, url: string | URL | null | undefined) => {
  replace({ ...state, pos, layer: depth || undefined }, '', url)
  top = { state: history.state, url: location.href }
}
const jump = (from: number, at: number, then: () => boolean) => { landing = { at, then }; history.go(at - from) }
/** Makes the history agree with the number of open sheets. */
function settle() {
  if (landing) return
  if (layers.length > depth) {
    pos++; depth++
    push({ ...top.state, pos, layer: depth }, '', top.url)
    top = { state: history.state, url: location.href }
    return settle()
  }
  const page = moved && !layers.length ? 1 : 0, back = depth - layers.length - page
  if (back > 0) {
    const now = top
    return jump(pos, pos - back, () => { pos -= back; depth -= back; keep(now.state, now.url); return false })
  }
  if (page) { moved = false; if (depth) { depth = 0; keep(top.state, top.url) } }
}
const soon = () => queueMicrotask(settle)
/** The browser asks, in its own words, before the tab is closed or loaded again. */
const ask = (e: BeforeUnloadEvent) => { if (unsaved.size || layers.some(l => l.lost())) e.preventDefault() }
const changed = () => {
  if (unsaved.size || layers.length) addEventListener('beforeunload', ask); else removeEventListener('beforeunload', ask)
  watching.forEach(f => f())
}
/** Call for a change that is not saved yet: until the answer is called, closing the tab asks. `api` does this; only a queue has to, for what waits in it. */
export function keepTab() {
  const change = {}
  unsaved.add(change)
  changed()
  return () => { unsaved.delete(change); changed() }
}
/** For `useSyncExternalStore`: whether a sheet is open. Nothing behind it can be clicked. */
export const covered = { subscribe: (f: () => void) => { watching.add(f); return () => { watching.delete(f) } }, now: () => layers.length > 0 }

/** Call when a sheet opens. The answer is to be called when it has closed. */
export function openLayer(layer: Layer) {
  layers.push(layer)
  changed()
  soon()
  return () => { const at = layers.indexOf(layer); if (at >= 0) layers.splice(at, 1); leaving = leaving.filter(l => l !== layer); changed(); soon() }
}

function popped(e: PopStateEvent) {
  if (landing) {
    const { at, then } = landing, waiting = late, now: number = e.state?.pos ?? at
    // Back was pressed again meanwhile, so the page is somewhere else. Go on to where it should be.
    if (now !== at) { e.stopImmediatePropagation(); return jump(now, at, then) }
    landing = null; late = []
    if (!then()) e.stopImmediatePropagation()
    for (const go of waiting) go()
    return soon()
  }
  for (const l of leaving.splice(0)) l.close()
  const to: number = e.state?.pos ?? pos + 1, mark: number = e.state?.layer ?? 0, by = to - pos
  const same = to - mark === pos - depth
  // Ask the sheets that would close, the top one first.
  while (layers.length > (same ? mark : 0) && by < 0 && layers.at(-1)!.close()) layers.pop()
  if (by < 0 && layers.length > (same ? mark : 0)) { e.stopImmediatePropagation(); return jump(to, pos, () => false) }
  if (same) {
    e.stopImmediatePropagation()
    // Forward to the entry of a sheet that has closed: there is nothing to show, so go back again.
    if (by > 0) return jump(to, pos, () => false)
    pos = to; depth = mark; if (!mark) moved = false
    return keep(top.state, top.url)
  }
  if (mark) { e.stopImmediatePropagation(); return jump(to, to - mark, () => { pos = to - mark; depth = 0; top = { state: history.state, url: location.href }; return true }) }
  pos = to; depth = 0; moved = false
  keep(e.state, location.href)
}

/** Call once, before the router starts. */
export function startLayers() {
  push = history.pushState.bind(history); replace = history.replaceState.bind(history)
  pos = history.state?.pos ?? 0; depth = history.state?.layer ?? 0
  top = { state: history.state, url: location.href }
  history.pushState = (state, _, url) => {
    if (landing) return void late.push(() => history.pushState(state, '', url))
    if (depth) {
      const from = location.pathname
      moved = true
      keep(state, url)
      // Another page: its sheets are as good as closed, even if Back is pressed before the page is drawn.
      if (location.pathname !== from) { leaving.push(...layers.splice(0)); settle() }
      return
    }
    pos++
    push({ ...state, pos }, '', url)
    top = { state: history.state, url: location.href }
  }
  history.replaceState = (state, _, url) => { if (landing) late.push(() => history.replaceState(state, '', url)); else keep(state, url) }
  addEventListener('popstate', popped, true)
  // The browser may close a dialog without asking when Escape is pressed twice, so Escape is handled here.
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !layers.length || e.defaultPrevented || e.isComposing || document.querySelector('.popover:popover-open')) return
    e.preventDefault()
    if (!e.repeat) layers.at(-1)!.escape()
  })
  keep(top.state, top.url)
  settle() // After a reload with a sheet open, its entry is still there.
}
