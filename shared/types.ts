import { z } from 'zod'
import { toPaise } from './money.ts'

// The browser's security policy forbids generated code, so tell Zod not to try.
z.config({ jitless: true })

export const KINDS = ['expense', 'refund', 'income', 'transfer', 'investment'] as const
export type Kind = (typeof KINDS)[number]
export const KIND_LABELS: Record<Kind, string> = {
  expense: 'Spending', refund: 'Refund', income: 'Income', transfer: 'Transfer', investment: 'Investment'
}

/** Finer detail for money that is not spending. Kept from the old app's sub-categories. */
export const SUBKINDS = ['salary', 'other_income', 'credit_card_repayment', 'investment', 'between_us'] as const
export type Subkind = (typeof SUBKINDS)[number]
export const SUBKIND_LABELS: Record<Subkind, string> = {
  salary: 'Salary', other_income: 'Other income', credit_card_repayment: 'Card repayment',
  investment: 'Investment', between_us: 'Between our accounts'
}
export const SUBKINDS_BY_KIND: Record<Kind, readonly Subkind[]> = {
  expense: [], refund: [], income: ['salary', 'other_income'],
  transfer: ['credit_card_repayment', 'between_us'], investment: ['investment']
}
export const canHaveCategory = (kind: Kind) => kind === 'expense' || kind === 'refund'

export const isoDate = z.string().refine(v => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}, 'Enter a real date (YYYY-MM-DD)')

export const amount = z.union([z.string(), z.number()]).transform((v, ctx) => {
  try {
    const paise = toPaise(v)
    if (paise > 0) return paise
    ctx.addIssue({ code: 'custom', message: 'Amount must be more than 0' })
  } catch (e) {
    ctx.addIssue({ code: 'custom', message: (e as Error).message })
  }
  return z.NEVER
})

export const transactionInput = z.object({
  date: isoDate,
  amount,
  kind: z.enum(KINDS),
  subkind: z.enum(SUBKINDS).nullable().default(null),
  category_id: z.string().nullable().default(null),
  payee: z.string().trim().min(1, 'Payee is required').max(200),
  description: z.string().trim().max(1000).default(''),
  person_id: z.number().int(),
  account_id: z.number().int(),
  collection_id: z.number().int().nullable().default(null)
})
export type TransactionInput = z.output<typeof transactionInput>

export interface Transaction {
  id: string; date: string; amount_paise: number; kind: Kind; subkind: Subkind | null
  category_id: string | null; payee: string; description: string
  person_id: number; account_id: number; collection_id: number | null; linked_transaction_id: string | null; review_reason: string | null
  source: string; edited: number; created_at: string; updated_at: string; deleted_at: string | null
}
/** A payment with something unclear, and the payments that could be copies of it. */
export interface ToCheck extends Transaction { matched: number; alike: Transaction[] }
export interface Person { id: number; name: string }
export interface Account { id: number; person_id: number; name: string; kind: 'bank' | 'card'; active: number }
export interface Category { id: string; label: string; color: string; sort: number; active: number }
/** A trip, project or anything else worth a total of its own, across categories and kinds. Shown as a "chapter". */
export interface Collection {
  id: number; name: string; count: number; first: string | null; last: string | null
  spending: number; invested: number; /** Income and transfers, which are not costs. */ uncounted: number
}
export interface Rule { id: number; pattern: string; category_id: string }
export interface Totals { expense: number; refund: number; income: number; transfer: number; investment: number; net: number }
export interface Bootstrap {
  people: Person[]; accounts: Account[]; categories: Category[]; rules: Rule[]; collections: Collection[]
  currency: string; months: string[]; lastDate: string | null; reviewCount: number; pendingImports: number; matchCount: number; goalMonths: string[]
}
export interface Holding {
  id: string; symbol: string; type: 'stock' | 'mf'; person_id: number
  qty: number; buy_avg: number; ltp: number; as_of: string; updated_at: string; deleted_at: string | null
}
export const holdingInput = z.object({
  symbol: z.string().trim().min(1, 'Name is required').max(200),
  type: z.enum(['stock', 'mf']),
  person_id: z.number().int(),
  qty: z.coerce.number().positive('Quantity must be more than 0').finite(),
  buy_avg: z.coerce.number().nonnegative().finite(),
  ltp: z.coerce.number().nonnegative().finite(),
  as_of: isoDate
})
export type HoldingInput = z.output<typeof holdingInput>

const price = z.number().nonnegative().finite()
export const holdingRow = z.strictObject({
  id: z.string().min(1), symbol: z.string().min(1), type: z.enum(['stock', 'mf']), person_id: z.number().int(),
  qty: price, buy_avg: price, ltp: price, as_of: isoDate, updated_at: z.iso.datetime(), deleted_at: z.null()
})
const priceRow = z.strictObject({ qty: price, buy_avg: price, ltp: price })
/** Today where the app runs. A price cannot be known before its day. */
export const priceDate = isoDate.refine(d => d <= new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10), 'The price date is in the future')
/** What one save changed: the holding and its price row of that date, before and after. Undo sends it back. */
export const holdingChange = z.strictObject({ date: isoDate, before: holdingRow, beforePrice: priceRow.nullable(), after: holdingRow, afterPrice: priceRow })
  .refine(c => c.before.id === c.after.id && (c.after.as_of === c.date || (c.date < c.after.as_of && JSON.stringify(c.before) === JSON.stringify(c.after))), 'This does not describe one change')
export type HoldingChange = z.output<typeof holdingChange>
export const newPrices = z.strictObject({ as_of: priceDate, prices: z.array(z.strictObject({ id: z.string().min(1), ltp: price })).min(1).max(500) })
  .refine(p => new Set(p.prices.map(x => x.id)).size === p.prices.length, 'The same holding is there twice')

export interface ImportPayload {
  date: string; amount_paise: number; kind: Kind; subkind: Subkind | null; category_id: string | null
  payee: string; description: string; person_id: number; account: string
}
export interface ImportRow {
  id: number; batch_id: number; payload: ImportPayload; status: 'pending' | 'accepted' | 'rejected'
  duplicate: 'likely' | 'possible' | null; duplicate_of: Transaction | null
  suggested_from: 'file' | 'rule' | 'history' | null; new_account: boolean; transaction_id: string | null
}
export interface ImportBatch {
  id: number; name: string; status: 'staged' | 'committed' | 'undone' | 'discarded'
  created_at: string; committed_at: string | null; rows: number; accepted: number
}

/** share: one person paid the other back, so the cost moves between them. single: a transfer with one side recorded. */
export type MatchChoice =
  | { type: 'transfer' | 'share'; from: string; to: string }
  | { type: 'refund'; refund: string; purchase: string }
  | { type: 'single'; id: string }
/** How much a choice changes the household's totals. */
export interface Effect { spending: number; income: number }
export interface MatchOption { choice: MatchChoice; effect: Effect }
export interface Suggestions {
  transfers: ({ key: string; clear: boolean; from: Transaction; to: Transaction; other: MatchOption | null } & MatchOption)[]
  refunds: { key: string; clear: boolean; refund: Transaction; purchases: Transaction[] }[]
  singles: ({ key: string; transaction: Transaction } & MatchOption)[]
}

export const EVERY = ['month', 'quarter', 'year'] as const
export type Every = (typeof EVERY)[number]
export const MONTHS: Record<Every, number> = { month: 1, quarter: 3, year: 12 }
export interface RecurringItem {
  id: number | null; name: string; words: string; person_id: number; /** Of the latest payment. */ category_id: string | null; kind: 'expense' | 'investment'; every: Every
  /** missing: later records exist for that account, but not this payment. none: nothing matches the words. */
  state: 'expected' | 'missing' | 'stopped' | 'none'
  amount: number; monthly: number; varies: boolean; was: { amount: number; since: string } | null
  last: string | null; next: string | null; seen: string | null; yearTotal: number; payments: { id: string; date: string; amount: number }[]
}
export interface Recurring { items: RecurringItem[]; ignored: { id: number; name: string; person_id: number }[] }

export interface Goal { type: 'limit' | 'invest'; /** null on a limit means all spending. */ category_id: string | null; amount: number }
/** fast: on course to pass the limit. open: an investment goal not reached yet. waiting: no records for the month. */
export type GoalStatus = 'met' | 'missed' | 'over' | 'fast' | 'ontrack' | 'open' | 'waiting'
export interface FixedCost { name: string; person_id: number; category_id: string | null; amount: number; paid: string | null; varies: boolean; /** Due, but not seen when expected. */ late: boolean }
export interface GoalPlan {
  month: string; /** The latest record this month, or null if there are none yet. */ asOf: string | null; final: boolean; daysLeft: number
  goals: (Goal & { actual: number; due: number; status: GoalStatus; top: Transaction[] })[]
  fixed: FixedCost[]; quiet: { account_id: number; last: string }[]
  suggestions: { type: Goal['type']; category_id: string | null; usual: number; last: number; fixed: number; /** The usual amount, but never less than the fixed costs. */ suggested: number }[]
  usualMonths: number; previous: { month: string; goals: Goal[] } | null
}
