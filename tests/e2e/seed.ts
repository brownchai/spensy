import { rmSync } from 'node:fs'
import { basename } from 'node:path'
import { dataDir, openDb } from '../../server/db.ts'
import { migrate, readLegacy } from '../support/records.ts'

if (!/^spensy-e2e-\d+-\d+$/.test(basename(dataDir()))) throw new Error('Refusing to seed outside the test folder')
rmSync(dataDir(), { recursive: true, force: true })
const meta = { person_1_name: 'Asha', person_2_name: 'Ravi', currency_symbol: '₹' }
const at = '2026-01-01T00:00:00.000Z'
let n = 0
const t = (date: string, amount: number, payee: string, o = {}) => ({ id: `t${++n}`, date, amount, payee, description: '', type: 'expense', category: 'house', non_expense_sub_category: null, person: 'Asha', account: 'Axis Bank', edited: false, last_updated: at, ...o })
const transactions = [
  t('2025-10-05', 1000, 'Rent'), t('2025-12-05', 1000, 'Rent'), t('2026-01-05', 1000, 'Rent'),
  t('2026-01-20', 400, 'Uber', { category: 'travel', person: 'Ravi', account: 'HDFC Credit Card' }),
  t('2026-02-05', 1000, 'Rent'), t('2026-02-06', 250.5, 'Zomato', { category: 'dining_and_entertainment' }),
  t('2026-02-07', 100, 'Refund', { type: 'refund', category: null }),
  t('2026-02-01', 50000, 'Salary', { type: 'non_expense', category: null, non_expense_sub_category: 'salary' }),
  t('2026-02-02', 700, 'From Ravi', { type: 'non_expense', category: null, non_expense_sub_category: 'other_income' }),
  t('2025-11-10', 5000, 'Moved', { description: 'Transfer to Ravi', type: 'expense', category: 'miscellaneous' }),
  t('2025-11-10', 5000, 'Received', { description: 'Asha (Transfer)', type: 'non_expense', category: null, non_expense_sub_category: 'other_income', person: 'Ravi', account: 'SBI Bank' }),
  t('2025-11-12', 640, 'Croma', { category: 'shopping' }), t('2025-11-15', 640, 'Refund', { description: 'Croma refund', type: 'refund', category: null }),
  t('2025-11-20', 900, 'Dinner', { category: 'dining_and_entertainment' }), t('2025-11-22', 300, 'Meera', { type: 'refund', category: null }),
  ...['2025-10-08', '2025-11-08', '2025-12-08'].map(d => t(d, 199, 'Subscription', { description: 'Spotify', category: 'dining_and_entertainment' }))
]
const holdings = [
  { id: 'h1', symbol: 'GAINER', type: 'stock', person: 'Asha', qty: 10, buy_avg: 100, ltp: 150, as_of: '2026-02-01', last_updated: at },
  { id: 'h2', symbol: 'LOSER FUND', type: 'mf', person: 'Ravi', qty: 1, buy_avg: 1000, ltp: 800, as_of: '2026-02-02', last_updated: at }
]
const db = openDb()
migrate(db, readLegacy(JSON.stringify({ meta, transactions }), JSON.stringify({ meta, holdings })))
db.close()
