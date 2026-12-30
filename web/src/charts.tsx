import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useApp } from './api.ts'
import { Dot } from './ui.tsx'

/*
 * Small charts drawn from the app's own colours. One scale each: two things of very different size get two charts.
 * Every chart needs its figures as text nearby (a table or a list), because a drawing is not the record.
 */

export interface Series { key: string; label: string; color: string }
type Row = { label: string } & Record<string, string | number>
/** `label` is under the column, `sub` below it, and `title` is the full name for the tooltip and screen readers. */
export interface Column { key: string; label: string; sub?: string; title: string; values: Record<string, number> }

/** Values are paise. Compact labels use lakh and thousand, as in India. */
export const compact = (paise: number, symbol: string) => {
  const v = Math.abs(paise / 100), sign = paise < 0 ? '−' : ''
  const short = (n: number, unit: string) => `${sign}${symbol}${n.toLocaleString('en-IN', { maximumFractionDigits: 1 })}${unit}`
  return v >= 1e7 ? short(v / 1e7, 'Cr') : v >= 1e5 ? short(v / 1e5, 'L') : v >= 1e3 ? short(v / 1e3, 'k') : short(Math.round(v), '')
}

/** Round steps from below the lowest value to above the highest, always through zero. */
export function scaleTicks(low: number, high: number, about = 4) {
  const span = Math.max(high, 0) - Math.min(low, 0) || 100
  const unit = 10 ** Math.floor(Math.log10(span / about))
  const step = [1, 2, 2.5, 5, 10].map(n => n * unit).find(s => span / s <= about + 0.5) ?? unit * 10
  const out: number[] = []
  for (let i = Math.floor(Math.min(low, 0) / step + 1e-9); i <= Math.ceil(Math.max(high, 0) / step - 1e-9); i++) out.push(i * step)
  return out.length > 1 ? out : [0, step]
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const read = () => setWidth(ref.current?.clientWidth ?? 0)
    const watch = new ResizeObserver(read)
    watch.observe(ref.current!)
    read()
    return () => watch.disconnect()
  }, [])
  return [ref, width] as const
}

export const Legend = ({ series }: { series: Series[] }) => (
  <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">{series.map(s => <li key={s.key} className="whitespace-nowrap"><Dot color={s.color} />{s.label}</li>)}</ul>
)

function Tip({ title, values, series, total, x, width }: { title: string; values: Record<string, number>; series: Series[]; total?: boolean; x: number; width: number }) {
  const app = useApp()
  const line = (name: ReactNode, v: number) => <><span className="text-muted">{name}</span><span className="tabular-nums">{app.money(v)}</span></>
  // Beside the column, on the side with room, so it never covers what it describes.
  const side = x > width / 2 ? { right: width - x + 14 } : { left: x + 14 }
  return (
    <div className="pointer-events-none absolute top-0 z-10 min-w-36 rounded-lg border border-line bg-surface px-3 py-2 text-sm shadow-float" style={side}>
      <div className="font-medium">{title}</div>
      {series.map(s => <div key={s.key} className="mt-0.5 flex justify-between gap-4">{line(<>{series.length > 1 && <Dot color={s.color} />}{s.label}</>, values[s.key] ?? 0)}</div>)}
      {total && <div className="mt-1 flex justify-between gap-4 border-t border-line pt-1 font-medium">{line('Total', series.reduce((n, s) => n + (values[s.key] ?? 0), 0))}</div>}
    </div>
  )
}

/** Arrow keys, Home and End. Returns the next position, or null for any other key. */
const step = (e: KeyboardEvent, at: number, count: number) => {
  const to = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? count - 1 : null
  if (to === null || to < 0 || to >= count) return null
  e.preventDefault()
  return to
}

/**
 * Columns over time. One series shows its amounts above the columns when they fit, and a scale at the side when not.
 * If the columns are buttons too, they get the room of the scale instead, and only the highest and the chosen one show an amount.
 * With `onSelect` every column is a button. Without it, the arrow keys read the columns one by one.
 */
export function Columns({ label, data, series, stacked, height = 180, selected, onSelect }: {
  label: string; data: Column[]; series: Series[]; stacked?: boolean; height?: number; selected?: string; onSelect?: (key: string) => void
}) {
  const app = useApp()
  const [ref, width] = useWidth()
  const [active, setActive] = useState<number | null>(null)
  const note = useId()
  const each = data.flatMap(d => stacked
    ? [series.reduce((n, s) => n + Math.max(0, d.values[s.key] ?? 0), 0), series.reduce((n, s) => n + Math.min(0, d.values[s.key] ?? 0), 0)]
    : series.map(s => d.values[s.key] ?? 0))
  const high = Math.max(0, ...each), low = Math.min(0, ...each)
  const fits = width / data.length >= 46, direct = series.length === 1 && (fits || Boolean(onSelect))
  const ticks = direct ? [low, high || 1] : scaleTicks(low, high)
  const top = ticks.at(-1)!, bottom = ticks[0], gutter = direct ? 0 : 52
  const room = direct ? 22 : 8, under = direct && low < 0 ? 20 : 0
  const y = (v: number) => room + ((top - v) / (top - bottom)) * (height - room - under)
  const slot = Math.max(0, (width - gutter) / Math.max(1, data.length))
  const group = stacked ? 1 : series.length
  const bar = Math.max(2, Math.min(group === 1 ? 40 : 22, (slot * 0.66 - (group - 1) * 2) / group))
  const every = Math.max(1, Math.ceil(34 / Math.max(1, slot)))
  const words = (d: Column) => `${d.title}: ${series.length === 1 ? app.money(d.values[series[0].key] ?? 0) : series.map(s => `${s.label} ${app.money(d.values[s.key] ?? 0)}`).join(', ')}`
  const chosen = data.findIndex(d => d.key === selected), peak = each.indexOf(high)
  const amountOn = (i: number) => fits || i === chosen || (i === peak && (chosen < 0 || Math.abs(i - chosen) * slot >= 46))
  const focusable = Math.max(0, selected ? data.findIndex(d => d.key === selected) : data.length - 1)

  const piece = (key: string, from: number, to: number, x: number, color: string, round: boolean) => {
    const h = Math.abs(y(from) - y(to))
    if (from === to) return null
    return <span key={key} aria-hidden data-mark className="absolute" style={{ left: x, width: bar, top: Math.min(y(from), y(to)), height: Math.max(h, 1.5), background: color, borderRadius: !round ? 0 : to >= from ? '4px 4px 0 0' : '0 0 4px 4px', ...(stacked && h > 4 && { borderBottom: '1.5px solid var(--surface)' }) }} />
  }
  const marks = (d: Column) => {
    const middle = slot / 2
    if (!stacked) return series.map((s, i) => piece(s.key, 0, d.values[s.key] ?? 0, middle - (group * bar + (group - 1) * 2) / 2 + i * (bar + 2), selected && d.key !== selected ? 'var(--bar)' : s.color, true))
    let up = 0, down = 0
    const last = (sign: number) => series.findLast(s => (d.values[s.key] ?? 0) * sign > 0)?.key
    return series.map(s => {
      const v = d.values[s.key] ?? 0, from = v < 0 ? down : up
      if (v < 0) down += v; else up += v
      return piece(s.key, from, from + v, middle - bar / 2, s.color, s.key === last(Math.sign(v)))
    })
  }
  return (
    <div ref={ref} className="relative rounded-lg" style={{ height: height + (data.some(d => d.sub) ? 38 : 24) }} role="group" aria-label={label} onPointerLeave={e => { if (onSelect || e.pointerType === 'mouse') setActive(null) }}
      {...(!onSelect && { tabIndex: 0, 'aria-describedby': note, onKeyDown: (e: KeyboardEvent) => { const to = step(e, active ?? data.length, data.length); if (to !== null) setActive(to) }, onBlur: () => setActive(null) })}>
      {width > 0 && <>
        {!direct && ticks.map(t => <div key={t} aria-hidden className="absolute right-0 left-0 flex items-center" style={{ top: y(t), height: 0 }}>
          <span className="w-11 shrink-0 text-right text-xs text-muted tabular-nums">{compact(t, app.currency)}</span><span className="ml-2 h-px flex-1 bg-line" /></div>)}
        <div aria-hidden className="absolute right-0 h-px bg-control" style={{ left: gutter, top: y(0) }} />
        {data.map((d, i) => {
          const on = d.key === selected, value = d.values[series[0].key] ?? 0
          const inside = <>
            {marks(d)}
            {direct && amountOn(i) && <span aria-hidden className={`absolute left-1/2 -translate-x-1/2 text-center text-xs whitespace-nowrap tabular-nums ${on ? 'font-semibold text-ink' : 'text-muted'}`} style={{ top: value < 0 ? y(value) + 3 : y(value) - 19 }}>{value ? compact(value, app.currency) : '–'}</span>}
            {(data.length - 1 - i) % every === 0 && <span aria-hidden className={`absolute left-1/2 -translate-x-1/2 text-center text-xs leading-[14px] whitespace-nowrap ${on ? 'font-semibold text-ink' : 'text-muted'}`} style={{ top: height + 6 }}>{d.label}{d.sub && <span className="block font-normal text-muted">{d.sub}</span>}</span>}
          </>
          const box = { className: `absolute top-0 bottom-0 rounded-lg ${active === i ? 'bg-sunken/70' : ''}`, style: { left: gutter + i * slot, width: slot }, onPointerEnter: () => setActive(i) }
          return onSelect
            ? <button key={d.key} type="button" {...box} className={`${box.className} focus-visible:outline-offset-[-2px]`} aria-label={words(d)} aria-pressed={on} tabIndex={i === focusable ? 0 : -1} onClick={() => onSelect(d.key)}
              onFocus={e => { if (e.currentTarget.matches(':focus-visible')) setActive(i) }} onBlur={() => setActive(null)}
              onKeyDown={e => { const to = step(e, i, data.length); if (to !== null) e.currentTarget.parentElement!.querySelectorAll('button')[to].focus() }}>{inside}</button>
            : <div key={d.key} {...box}>{inside}</div>
        })}
        {active !== null && data[active] && <Tip title={data[active].title} values={data[active].values} series={series} total={stacked && series.length > 1} width={width} x={gutter + active * slot + slot / 2} />}
      </>}
      {!onSelect && <span id={note} className="sr-only" aria-live="polite">{active !== null && data[active] ? words(data[active]) : 'Use the left and right arrow keys to read each column. The figures are also listed on the page.'}</span>}
    </div>
  )
}

/** A chart in its own panel, with a title and a key when there are several series. */
export function ChartPanel({ title, note, series = [], children }: { title: string; note?: ReactNode; series?: Series[]; children: ReactNode }) {
  return (
    <figure className="panel p-4 md:p-5">
      <figcaption className="mb-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1"><div><h2>{title}</h2>{note && <p className="text-sm text-muted">{note}</p>}</div>{series.length > 1 && <Legend series={series} />}</figcaption>{children}
    </figure>
  )
}
const plainRow = (r: Row, series: Series[], i: number): Column => ({ key: String(i), label: r.label, title: r.label, values: Object.fromEntries(series.map(s => [s.key, Number(r[s.key]) || 0])) })

export const Bars = ({ title, data, series, stacked, height = 240 }: { title: string; data: Row[]; series: Series[]; stacked?: boolean; height?: number }) => (
  <ChartPanel title={title} series={series}><Columns label={title} data={data.map((r, i) => plainRow(r, series, i))} series={series} stacked={stacked} height={height} /></ChartPanel>
)

/** Lines over time. Give each row `at` (any number that grows with time) to space the points truly; otherwise they are evenly spaced. */
export function Lines({ title, note, data, series, height = 220 }: { title: string; note?: ReactNode; data: Row[]; series: Series[]; height?: number }) {
  const app = useApp()
  const [ref, width] = useWidth()
  const [active, setActive] = useState<number | null>(null)
  const id = useId()
  const points = data.map((r, i) => plainRow(r, series, i))
  const all = points.flatMap(p => series.map(s => p.values[s.key]))
  const ticks = scaleTicks(Math.min(0, ...all), Math.max(0, ...all))
  const at = data.map((r, i) => (typeof r.at === 'number' ? r.at : i)), span = at.at(-1)! - at[0] || 1
  const left = 60, right = 16
  const x = (i: number) => left + ((at[i] - at[0]) / span) * (width - left - right)
  const y = (v: number) => 8 + ((ticks.at(-1)! - v) / (ticks.at(-1)! - ticks[0])) * (height - 16)
  // Only the dates with room are written, and the last one always is.
  const labels: number[] = []
  for (let i = points.length - 1; i >= 0; i--) if (!labels.length || x(labels.at(-1)!) - x(i) > 72) labels.push(i)
  const near = (px: number) => at.reduce((best, _, i) => (Math.abs(x(i) - px) < Math.abs(x(best) - px) ? i : best), 0)
  return (
    <ChartPanel title={title} note={note} series={series}>
      <div ref={ref} className="relative rounded-lg" style={{ height: height + 24 }} role="group" aria-label={title} aria-describedby={id} tabIndex={0} onBlur={() => setActive(null)}
        onKeyDown={e => { const to = step(e, active ?? points.length, points.length); if (to !== null) setActive(to) }}
        onPointerDown={e => setActive(near(e.clientX - e.currentTarget.getBoundingClientRect().left))}
        onPointerMove={e => setActive(near(e.clientX - e.currentTarget.getBoundingClientRect().left))} onPointerLeave={e => { if (e.pointerType === 'mouse') setActive(null) }}>
        {width > 0 && <svg aria-hidden width={width} height={height + 24} className="block">
          {ticks.map(t => <g key={t}><line x1={left} x2={width} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--control)' : 'var(--line)'} /><text x={left - 8} y={y(t) + 4} textAnchor="end" fontSize={12} fill="var(--muted)">{compact(t, app.currency)}</text></g>)}
          {labels.map(i => <text key={i} x={x(i)} y={height + 18} textAnchor={x(i) > width - 40 ? 'end' : 'middle'} fontSize={12} fill="var(--muted)">{points[i].label}</text>)}
          {active !== null && points[active] && <line x1={x(active)} x2={x(active)} y1={8} y2={height - 8} stroke="var(--control)" />}
          {series.map(s => <g key={s.key}><path className="chart-line" d={points.map((p, i) => `${i ? 'L' : 'M'}${x(i)} ${y(p.values[s.key])}`).join('')} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" />
            {points.map((p, i) => (points.length <= 24 || i === active) && <circle key={i} cx={x(i)} cy={y(p.values[s.key])} r={i === active ? 5 : 4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />)}</g>)}
        </svg>}
        {active !== null && points[active] && <Tip title={points[active].title} values={points[active].values} series={series} width={width} x={x(active)} />}
        <span id={id} className="sr-only" aria-live="polite">{active !== null && points[active] ? `${points[active].title}: ${series.map(s => `${s.label} ${app.money(points[active].values[s.key])}`).join(', ')}` : 'Use the left and right arrow keys to read each date.'}</span>
      </div>
    </ChartPanel>
  )
}
