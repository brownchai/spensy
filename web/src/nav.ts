import { createContext, useContext } from 'react'
import type { Transaction } from '../../shared/types.ts'
import type { IconName } from './icons.tsx'

export interface Tab { to: string; label: string; /** Other words people may search for. */ also?: string }
export interface Place extends Tab { icon: IconName; tabs?: Tab[] }

/** The pages of each section. Pass one to `<Page tabs={…}>`. */
export const REVIEW_TABS: Tab[] = [{ to: '/matches', label: 'Matches', also: 'transfers refunds pairs' }, { to: '/review', label: 'To check', also: 'duplicates unclear' }, { to: '/import', label: 'Imports', also: 'statement bank card file add' }]
export const PLAN_TABS: Tab[] = [{ to: '/goals', label: 'Goals', also: 'budget limits' }, { to: '/recurring', label: 'Bills & subscriptions', also: 'recurring payments fixed costs' }]
export const REPORT_TABS: Tab[] = [{ to: '/reports', label: 'Spending', also: 'categories months weeks trends' }, { to: '/flow', label: 'Money in and out', also: 'money flow income salary transfers' }]

export const MENU: Place[] = [
  { to: '/', label: 'Home', icon: 'home' },
  { to: '/transactions', label: 'Transactions', icon: 'transactions', also: 'payments' },
  { to: '/matches', label: 'Review', icon: 'review', tabs: REVIEW_TABS },
  { to: '/goals', label: 'Plan', icon: 'plan', tabs: PLAN_TABS },
  { to: '/reports', label: 'Reports', icon: 'reports', tabs: REPORT_TABS },
  { to: '/chapters', label: 'Chapters', icon: 'chapters', also: 'trips projects' },
  { to: '/investments', label: 'Investments', icon: 'investments', also: 'holdings funds stocks' }
]
export const SETTINGS: Place = { to: '/settings', label: 'Settings', icon: 'settings', also: 'people accounts categories rules backups export' }

const under = (path: string, to: string) => path === to || (to !== '/' && path.startsWith(`${to}/`))
/** True on the page itself, on the pages below it, and on the other tabs of its section. */
export const isAt = (place: Tab & { tabs?: Tab[] }, path: string) => (place.tabs ?? [place]).some(t => under(path, t.to))

/** What the frame around every page offers to the pages. */
export interface Frame { /** Opens the form for a new transaction. */ add: () => void; /** Opens an existing transaction. */ open: (t: Transaction) => void; search: () => void }
export const FrameContext = createContext<Frame>({ add: () => {}, open: () => {}, search: () => {} })
export const useFrame = () => useContext(FrameContext)
