import type { ReactNode } from 'react'
import type { Category, Kind } from '../../shared/types.ts'
import { colorOf } from './api.ts'

const line = (d: string) => <path d={d} />
/** One set: a 20px grid with 1.6px round lines. Always next to text, or on a control with an aria-label. */
const ICONS = {
  // Places
  home: line('M3.6 9 10 3.6 16.4 9v6.5a1 1 0 0 1-1 1h-3v-4.4H7.6v4.4h-3a1 1 0 0 1-1-1z'),
  transactions: line('M7.2 5.4h9.3M7.2 10h9.3M7.2 14.6h9.3M3.6 5.4h.2M3.6 10h.2M3.6 14.6h.2'),
  review: line('M3.2 11.4 5.1 4.8a1 1 0 0 1 1-.7h7.8a1 1 0 0 1 1 .7l1.9 6.6v3.5a1 1 0 0 1-1 1H4.2a1 1 0 0 1-1-1zM3.2 11.4h3.5l1.2 2h4.2l1.2-2h3.5'),
  plan: <><circle cx="10" cy="10" r="6.6" /><circle cx="10" cy="10" r="2.8" /></>,
  reports: line('M3.4 16.4h13.2M5.8 13.2v-3M10 13.2V4M14.2 13.2V7.4'),
  chapters: line('M10 5.5C8.6 4.4 6.5 4 3.4 4.1v10.8c3.1-.1 5.2.3 6.6 1.4 1.4-1.1 3.5-1.5 6.6-1.4V4.1C13.5 4 11.4 4.4 10 5.5zM10 5.5v10.8'),
  investments: line('M3.2 14.4 7.6 9.7l3 2.8 6-6.7M12.5 5.6h4.2v4.2'),
  settings: <><path d="M3.4 6.2h6.4M14 6.2h2.6M3.4 13.8H6M10.2 13.8h6.4" /><circle cx="11.9" cy="6.2" r="2.1" /><circle cx="8.1" cy="13.8" r="2.1" /></>,
  more: line('M4.6 10h.1M9.95 10h.1M15.3 10h.1'),
  // Actions
  plus: line('M10 4v12M4 10h12'),
  search: <><circle cx="9" cy="9" r="5.2" /><path d="m12.9 12.9 3.6 3.6" /></>,
  close: line('m5.2 5.2 9.6 9.6M14.8 5.2l-9.6 9.6'),
  check: line('m4.4 10.6 3.7 3.7 7.5-8.2'),
  left: line('M12 4.8 6.8 10l5.2 5.2'),
  right: line('M8 4.8 13.2 10 8 15.2'),
  down: line('m5 7.6 5 5 5-5'),
  up: line('m5 12.4 5-5 5 5'),
  edit: line('m3.9 16.1.7-3.2 8.5-8.5a1.4 1.4 0 0 1 2 0l.5.5a1.4 1.4 0 0 1 0 2l-8.5 8.5zM11.7 5.8l2.5 2.5'),
  trash: line('M3.8 5.9h12.4M7.9 5.9V4.2a.8.8 0 0 1 .8-.8h2.6a.8.8 0 0 1 .8.8v1.7M5.4 5.9l.6 9.8a1 1 0 0 0 1 .9h6a1 1 0 0 0 1-.9l.6-9.8M8.4 9.1v4.3M11.6 9.1v4.3'),
  undo: line('M6.9 4.3 3.6 7.6l3.3 3.3M3.9 7.6h7.8a4.2 4.2 0 0 1 0 8.4H7.6'),
  filter: line('M3.4 5.6h13.2M6 10h8M8.6 14.4h2.8'),
  calendar: line('M4.6 4.9h10.8a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1H4.6a1 1 0 0 1-1-1V5.9a1 1 0 0 1 1-1zM3.6 8.6h12.8M7 3.2v3M13 3.2v3'),
  upload: line('M10 12.8V3.9M6.4 7.4 10 3.8l3.6 3.6M3.8 12.6v2.8a1 1 0 0 0 1 1h10.4a1 1 0 0 0 1-1v-2.8'),
  download: line('M10 3.8v8.9M6.4 9.2l3.6 3.6 3.6-3.6M3.8 12.6v2.8a1 1 0 0 0 1 1h10.4a1 1 0 0 0 1-1v-2.8'),
  repeat: line('M4 8.4a6.3 6.3 0 0 1 11.2-1.9l1.3 1.6M16.6 4.4v3.8h-3.8M16 11.6a6.3 6.3 0 0 1-11.2 1.9l-1.3-1.6M3.4 15.6v-3.8h3.8'),
  // States and money
  info: <><circle cx="10" cy="10" r="6.7" /><path d="M10 9.4v3.9M10 6.7v.1" /></>,
  alert: line('M10.5 3.9 16.9 15a.7.7 0 0 1-.6 1.1H3.7a.7.7 0 0 1-.6-1.1L9.5 3.9a.6.6 0 0 1 1 0zM10 8v3.6M10 13.8v.1'),
  income: line('M10 3.6v8.9M6.4 8.9l3.6 3.6 3.6-3.6M4 16.4h12'),
  transfer: line('M3.6 7h12.2M12.8 4l3 3-3 3M16.4 13.4H4.2M7.2 10.4l-3 3 3 3'),
  person: <><circle cx="10" cy="6.8" r="3.1" /><path d="M4 16.5a6 6 0 0 1 12 0" /></>,
  account: line('M4 5h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM3 8.6h14M6 12h2.4'),
  tag: line('M3.8 9.7V4.8a1 1 0 0 1 1-1h4.9a1 1 0 0 1 .7.3l5.8 5.8a1 1 0 0 1 0 1.4l-4.9 4.9a1 1 0 0 1-1.4 0l-5.8-5.8a1 1 0 0 1-.3-.7zM7.1 7.1h.1'),
  // Categories
  house: line('M3.6 9 10 3.6 16.4 9v6.5a1 1 0 0 1-1 1H4.6a1 1 0 0 1-1-1zM8 16.4v-4.2h4v4.2'),
  dining_and_entertainment: line('M5.7 3.6v12.8M3.6 3.6v3.2a2.1 2.1 0 0 0 4.2 0V3.6M14.8 16.4V3.6c-2 1-3 3-3 5.7v2.1h3'),
  travel: line('M4.2 6.8h11.6a1 1 0 0 1 1 1v7.4a1 1 0 0 1-1 1H4.2a1 1 0 0 1-1-1V7.8a1 1 0 0 1 1-1zM7.4 6.8V4.7a1 1 0 0 1 1-1h3.2a1 1 0 0 1 1 1v2.1M7.4 6.8v9.4M12.6 6.8v9.4'),
  shopping: line('M4.8 7h10.4l.8 8.4a1 1 0 0 1-1 1.1H5a1 1 0 0 1-1-1.1zM7.2 9.2V6.3a2.8 2.8 0 0 1 5.6 0v2.9'),
  hobbies: <><circle cx="5.7" cy="14.4" r="2.1" /><circle cx="13.7" cy="12.9" r="2.1" /><path d="M7.8 14.4V5.2l8-1.5v9.2" /></>,
  miscellaneous: <><circle cx="6.3" cy="6.3" r="2.7" /><rect x="11.1" y="3.6" width="5.3" height="5.3" rx="1" /><rect x="3.6" y="11.1" width="5.3" height="5.3" rx="1" /><circle cx="13.7" cy="13.7" r="2.7" /></>
} satisfies Record<string, ReactNode>
export type IconName = keyof typeof ICONS

export const Icon = ({ name, size = 20, className = '' }: { name: IconName; size?: number; className?: string }) => (
  <svg aria-hidden viewBox="0 0 20 20" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 2.4 : 1.6} strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`}>{ICONS[name]}</svg>
)

const KIND_ICONS: Partial<Record<Kind, IconName>> = { income: 'income', transfer: 'transfer', investment: 'investments' }

/**
 * The square at the start of a row. A category shows its own icon, or its first letter if the user added it.
 * Money that is not spending shows its type, in grey. Decorative: the row's text must say the same.
 */
export function CategoryIcon({ category, kind, size = 36 }: { category?: Pick<Category, 'id' | 'label' | 'color'>; kind?: Kind; size?: number }) {
  const other = kind && KIND_ICONS[kind]
  const color = colorOf(category)
  const colored = !other && category
  return (
    <span aria-hidden className={`inline-flex shrink-0 items-center justify-center font-semibold ${colored ? '' : 'bg-sunken text-muted'}`}
      style={{ width: size, height: size, borderRadius: size * 0.28, fontSize: size * 0.42, ...(colored && { background: `color-mix(in oklab, ${color} 14%, var(--surface))`, color: `color-mix(in oklab, ${color} 56%, var(--ink))` }) }}>
      {other ? <Icon name={other} size={size * 0.56} /> : !category ? <Icon name="tag" size={size * 0.56} /> : category.id in ICONS ? <Icon name={category.id as IconName} size={size * 0.56} /> : category.label.trim().charAt(0).toUpperCase()}
    </span>
  )
}
