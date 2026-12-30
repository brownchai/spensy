import { openDb } from '../../server/db.ts'
import { migrate, readLegacy, type LegacyTransaction } from '../support/records.ts'

export const META = { person_1_name: 'Asha', person_2_name: 'Ravi', currency_symbol: '₹' }
let n = 0
export const old = (o: Partial<LegacyTransaction> = {}): LegacyTransaction => ({
  id: `old-${++n}`, date: '2026-01-15', amount: 100, payee: 'Shop', description: '', type: 'expense', category: 'house',
  non_expense_sub_category: null, person: 'Asha', account: 'Axis Bank', edited: false, last_updated: '2026-01-15T00:00:00.000Z', ...o
})
export const HOLDING = { id: 'h1', symbol: 'NIFTYBEES', type: 'stock', person: 'Asha', qty: 10.5, buy_avg: 250.25, ltp: 262.1, as_of: '2026-01-15', last_updated: '2026-01-15T00:00:00.000Z' }
export const legacyOf = (transactions: unknown[], holdings: unknown[] = [HOLDING]) =>
  readLegacy(JSON.stringify({ meta: META, transactions }), JSON.stringify({ meta: META, holdings }))
export function setup(transactions = [old(), old({ person: 'Ravi', account: 'HDFC Credit Card' })]) {
  const db = openDb(':memory:')
  migrate(db, legacyOf(transactions))
  return db
}
export const input = (o = {}) => ({
  date: '2026-02-01', amount: 12345, kind: 'expense' as const, subkind: null, category_id: 'travel', payee: 'Uber', description: '', person_id: 1, account_id: 1, collection_id: null, ...o
})
