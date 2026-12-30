import { createHash } from 'node:crypto'
import { z } from 'zod'
import { getSetting, now, setSetting, type DB } from '../../server/db.ts'
import { saveHolding } from '../../server/holdings.ts'
import { toPaise } from '../../shared/money.ts'
import { isoDate, type Kind, type Subkind, type Transaction } from '../../shared/types.ts'

const legacyTransaction = z.strictObject({
  id: z.string().min(1), date: isoDate, amount: z.number().positive(),
  payee: z.string().min(1), description: z.string(),
  type: z.enum(['expense', 'refund', 'non_expense']),
  category: z.string().nullable(),
  non_expense_sub_category: z.enum(['salary', 'credit_card_repayment', 'investment', 'other_income']).nullable(),
  person: z.string(), account: z.string().min(1), edited: z.boolean(), last_updated: z.string()
})
export type LegacyTransaction = z.infer<typeof legacyTransaction>
/** Older edits could leave calculated values in a holding; they are kept in the raw copy only. */
const legacyHolding = z.object({
  id: z.string().min(1), symbol: z.string().min(1), type: z.enum(['stock', 'mf']), person: z.string(),
  qty: z.number().nonnegative(), buy_avg: z.number().nonnegative(), ltp: z.number().nonnegative(),
  as_of: isoDate, last_updated: z.string()
})
const meta = z.looseObject({ person_1_name: z.string(), person_2_name: z.string(), currency_symbol: z.string() })
const ledgerFile = z.object({ meta, transactions: z.array(legacyTransaction) })
const holdingsFile = z.object({ meta, holdings: z.array(legacyHolding) })

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

export function readLegacy(ledgerText: string, holdingsText: string) {
  const parse = <T>(schema: z.ZodType<T>, text: string, name: string): T => {
    const r = schema.safeParse(JSON.parse(text))
    if (!r.success) throw new Error(`${name} has invalid records:\n${z.prettifyError(r.error)}`)
    return r.data
  }
  const ledger = parse(ledgerFile, ledgerText, 'transactions.json')
  const holdings = parse(holdingsFile, holdingsText, 'holdings.json')
  for (const [name, list] of [['transactions', ledger.transactions], ['holdings', holdings.holdings]] as const) {
    if (new Set(list.map(x => x.id)).size !== list.length) throw new Error(`Duplicate IDs in ${name}`)
  }
  return { ledger, holdings, ledgerText, holdingsText }
}
export type Legacy = ReturnType<typeof readLegacy>

const SUB_TO_KIND: Record<string, { kind: Kind; subkind: Subkind }> = {
  salary: { kind: 'income', subkind: 'salary' },
  other_income: { kind: 'income', subkind: 'other_income' },
  credit_card_repayment: { kind: 'transfer', subkind: 'credit_card_repayment' },
  investment: { kind: 'investment', subkind: 'investment' }
}

function reviewReasons(all: LegacyTransaction[], people: string[]): Map<string, string> {
  const reasons = new Map<string, string>()
  const groups = Map.groupBy(all, t => [t.date, t.amount, t.person, t.account.toLowerCase()].join('|'))
  for (const g of groups.values()) if (g.length > 1) for (const t of g) reasons.set(t.id, `Possible duplicate: ${g.length} rows share this date, amount and account`)
  for (const t of all) {
    const other = people.find(p => p !== t.person)!
    if (t.non_expense_sub_category === 'other_income') reasons.set(t.id, 'Was "Other Income": is this income, or a transfer between your accounts?')
    if (t.type === 'expense' && /transfer/i.test(t.description) && t.description.toLowerCase().includes(other.toLowerCase()))
      reasons.set(t.id, 'Looks like a transfer between you, but counts as spending')
    if (/draft duplicate/i.test(t.description)) reasons.set(t.id, 'Marked "DRAFT DUPLICATE" when it was imported')
  }
  return reasons
}

export interface MigrationResult {
  added: number; updated: number; unchanged: number
  conflicts: { id: string; reason: string }[]
  holdings: { added: number; updated: number; unchanged: number }
}

/** All or nothing. Safe to run again: rows are matched by their original ID. */
export function migrate(db: DB, legacy: Legacy): MigrationResult {
  const run = db.transaction((): MigrationResult => {
    const at = now()
    const { ledger, holdings } = legacy
    const names = [ledger.meta.person_1_name, ledger.meta.person_2_name]
    const personIds = new Map<string, number>()
    names.forEach((name, i) => {
      db.prepare('INSERT INTO people (id, name) VALUES (?, ?) ON CONFLICT DO NOTHING').run(i + 1, name)
      personIds.set(name, i + 1)
    })
    if (!getSetting(db, 'currency')) setSetting(db, 'currency', ledger.meta.currency_symbol)
    const personId = (name: string) => {
      const id = personIds.get(name)
      if (!id) throw new Error(`Unknown person "${name}"`)
      return id
    }

    // Use the most common spelling where the same account was typed in different cases.
    const spellings = new Map<string, Map<string, number>>()
    for (const t of ledger.transactions) {
      const key = `${t.person}|${t.account.toLowerCase()}`
      const m = spellings.get(key) ?? new Map<string, number>()
      spellings.set(key, m.set(t.account, (m.get(t.account) ?? 0) + 1))
    }
    const accountId = (t: LegacyTransaction): number => {
      const find = () => db.prepare('SELECT id FROM accounts WHERE person_id = ? AND (legacy_name = ? OR name = ?) ORDER BY legacy_name IS NULL').get(personId(t.person), t.account, t.account) as { id: number } | undefined
      const found = find()
      if (found) return found.id
      const name = [...spellings.get(`${t.person}|${t.account.toLowerCase()}`)!].sort((a, b) => b[1] - a[1])[0][0]
      db.prepare('INSERT INTO accounts (person_id, name, legacy_name, kind) VALUES (?, ?, ?, ?)').run(personId(t.person), name, name, /card/i.test(name) ? 'card' : 'bank')
      return find()!.id
    }

    const result: MigrationResult = { added: 0, updated: 0, unchanged: 0, conflicts: [], holdings: { added: 0, updated: 0, unchanged: 0 } }
    const reasons = reviewReasons(ledger.transactions, names)
    const saved = db.prepare('SELECT raw_json FROM legacy_records WHERE record_type = ? AND legacy_id = ?').pluck()
    const saveRaw = db.prepare(`INSERT INTO legacy_records VALUES (@id, @type, @raw, @sha, @at)
      ON CONFLICT DO UPDATE SET raw_json = excluded.raw_json, source_sha256 = excluded.source_sha256, migrated_at = excluded.migrated_at`)
    const touched = db.prepare('SELECT 1 FROM transaction_history WHERE transaction_id = ? LIMIT 1')
    const upsert = db.prepare(`INSERT INTO transactions
      (id, date, amount_paise, kind, subkind, category_id, payee, description, person_id, account_id, review_reason, source, edited, created_at, updated_at)
      VALUES (@id, @date, @amount_paise, @kind, @subkind, @category_id, @payee, @description, @person_id, @account_id, @review_reason, 'migration', @edited, @last_updated, @last_updated)
      ON CONFLICT(id) DO UPDATE SET date=excluded.date, amount_paise=excluded.amount_paise, kind=excluded.kind, subkind=excluded.subkind,
        category_id=excluded.category_id, payee=excluded.payee, description=excluded.description, person_id=excluded.person_id,
        account_id=excluded.account_id, edited=excluded.edited, updated_at=excluded.updated_at`)
    const ledgerSha = sha256(legacy.ledgerText)

    for (const t of ledger.transactions) {
      const raw = JSON.stringify(t)
      const before = saved.get('transaction', t.id) as string | undefined
      if (before === raw) { result.unchanged++; continue }
      if (before && touched.get(t.id)) {
        result.conflicts.push({ id: t.id, reason: 'Changed in both apps; the new app\'s version was kept' })
        continue
      }
      if (t.type === 'non_expense' && !t.non_expense_sub_category) throw new Error(`${t.id}: non-expense without a sub-category`)
      const target: { kind: Kind; subkind: Subkind | null } =
        t.type === 'non_expense' ? SUB_TO_KIND[t.non_expense_sub_category!] : { kind: t.type, subkind: null }
      upsert.run({
        id: t.id, date: t.date, amount_paise: toPaise(t.amount), ...target, category_id: t.category,
        payee: t.payee, description: t.description, person_id: personId(t.person), account_id: accountId(t),
        review_reason: reasons.get(t.id) ?? null, edited: t.edited ? 1 : 0, last_updated: t.last_updated
      })
      saveRaw.run({ id: t.id, type: 'transaction', raw, sha: ledgerSha, at })
      before ? result.updated++ : result.added++
    }
    const present = new Set(ledger.transactions.map(t => t.id))
    for (const id of db.prepare("SELECT legacy_id FROM legacy_records WHERE record_type = 'transaction'").pluck().all() as string[]) {
      if (!present.has(id)) result.conflicts.push({ id, reason: 'Deleted in the old app; still kept here' })
    }

    // Migrated prices have different dates, so value history starts once every holding has one.
    if (!getSetting(db, 'holdings_history_from') && holdings.holdings.length)
      setSetting(db, 'holdings_history_from', holdings.holdings.map(h => h.as_of).sort().at(-1)!)

    const rawHoldings = new Map((JSON.parse(legacy.holdingsText).holdings as { id: string }[]).map(h => [h.id, h]))
    const holdingsSha = sha256(legacy.holdingsText)
    for (const h of holdings.holdings) {
      const raw = JSON.stringify(rawHoldings.get(h.id))
      const before = saved.get('holding', h.id) as string | undefined
      if (before === raw) { result.holdings.unchanged++; continue }
      if (before) {
        const current = db.prepare('SELECT updated_at FROM holdings WHERE id = ?').pluck().get(h.id)
        if (current !== JSON.parse(before).last_updated) {
          result.conflicts.push({ id: h.id, reason: `${h.symbol}: changed in both apps; the new app's version was kept` })
          continue
        }
      }
      saveHolding(db, { symbol: h.symbol, type: h.type, person_id: personId(h.person), qty: h.qty, buy_avg: h.buy_avg, ltp: h.ltp, as_of: h.as_of }, h.id, h.last_updated)
      saveRaw.run({ id: h.id, type: 'holding', raw, sha: holdingsSha, at })
      before ? result.holdings.updated++ : result.holdings.added++
    }
    return result
  })
  return run.immediate()
}

export interface Check { name: string; ok: boolean; detail: string }

/**
 * Compare the new database with the old files, using the old app's own rules on the old side.
 * Rows since changed in the new app are expected to differ, so they are counted and left out.
 */
export function verify(db: DB, legacy: Legacy): Check[] {
  const checks: Check[] = []
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail })
  const touched = new Set(db.prepare('SELECT DISTINCT transaction_id FROM transaction_history').pluck().all() as string[])
  const migrated = db.prepare(`SELECT t.*, p.name AS person, coalesce(a.legacy_name, a.name) AS account FROM transactions t
    JOIN people p ON p.id = t.person_id JOIN accounts a ON a.id = t.account_id WHERE t.source = 'migration'`).all() as (Transaction & { person: string; account: string })[]
  const byId = new Map(migrated.map(t => [t.id, t]))
  const personName = new Map([[1, legacy.ledger.meta.person_1_name], [2, legacy.ledger.meta.person_2_name]])

  const missing = legacy.ledger.transactions.filter(t => !byId.has(t.id))
  add('Every transaction is present', missing.length === 0, `${legacy.ledger.transactions.length - missing.length} of ${legacy.ledger.transactions.length}`)

  const old = legacy.ledger.transactions.filter(t => byId.has(t.id) && !touched.has(t.id))
  const rebuilt = old.map(o => toLegacy(byId.get(o.id)!, personName))
  const different = old.filter((o, i) => {
    const r = rebuilt[i]
    return (Object.keys(o) as (keyof LegacyTransaction)[]).some(k =>
      k === 'account' ? o.account.toLowerCase() !== r.account.toLowerCase() : o[k] !== r[k])
  })
  const respelled = old.filter((o, i) => o.account !== rebuilt[i].account).length
  add('Every field matches when rebuilt from the new database', different.length === 0,
    different.length ? different.slice(0, 5).map(d => d.id).join(', ') : `${old.length} rows × 12 fields; ${respelled} account spelling merged; ${touched.size} changed since in the new app`)

  const rawById = new Map((JSON.parse(legacy.ledgerText).transactions as { id: string }[]).map(t => [t.id, t]))
  const savedRaw = db.prepare("SELECT legacy_id, raw_json FROM legacy_records WHERE record_type = 'transaction'").all() as { legacy_id: string; raw_json: string }[]
  const rawMap = new Map(savedRaw.map(r => [r.legacy_id, JSON.parse(r.raw_json)]))
  const rawBad = old.filter(o => {
    const a = rawById.get(o.id) as Record<string, unknown>, b = rawMap.get(o.id)
    return !b || Object.keys(a).length !== Object.keys(b).length || Object.keys(a).some(k => a[k] !== b[k])
  })
  add('Original records are kept unchanged', rawBad.length === 0, `${old.length - rawBad.length} of ${old.length}`)

  const groupings: [string, (t: LegacyTransaction) => string][] = [
    ['overall', () => 'all'], ['month', t => t.date.slice(0, 7)], ['person', t => t.person],
    ['account', t => `${t.person}|${t.account.toLowerCase()}`], ['type', t => t.type],
    ['category', t => `${t.type}|${t.category}|${t.non_expense_sub_category}`],
    ['month, person and category', t => `${t.date.slice(0, 7)}|${t.person}|${t.type}|${t.category}|${t.non_expense_sub_category}`]
  ]
  for (const [name, key] of groupings) {
    const tally = (list: LegacyTransaction[]) => {
      const m = new Map<string, string>()
      for (const [k, g] of Map.groupBy(list, key)) m.set(k, `${g.length}:${g.reduce((s, t) => s + toPaise(t.amount), 0)}`)
      return m
    }
    const a = tally(old), b = tally(rebuilt)
    const bad = [...new Set([...a.keys(), ...b.keys()])].filter(k => a.get(k) !== b.get(k))
    add(`Counts and sums match by ${name}`, bad.length === 0, bad.length ? bad.join(', ') : `${a.size} group${a.size === 1 ? '' : 's'}`)
  }

  // Monthly Summary: the old app's arithmetic on the old file, against SQL on the new database.
  const ids = JSON.stringify(old.map(o => o.id))
  const monthly = db.prepare(`SELECT substr(date,1,7) AS month, person_id, coalesce(category_id,'') AS category, kind, sum(amount_paise) AS total
    FROM transactions WHERE kind IN ('expense','refund') AND id IN (SELECT value FROM json_each(?)) GROUP BY 1,2,3,4`).all(ids) as { month: string; person_id: number; category: string; kind: string; total: number }[]
  const sqlFigures = new Map(monthly.map(r => [`${r.month}|${personName.get(r.person_id)}|${r.category}|${r.kind}`, r.total]))
  const oldFigures = new Map<string, number>()
  for (const t of old) {
    if (t.type === 'non_expense') continue
    const k = `${t.date.slice(0, 7)}|${t.person}|${t.category ?? ''}|${t.type}`
    oldFigures.set(k, (oldFigures.get(k) ?? 0) + Math.round(t.amount * 100))
  }
  const badMonths = [...new Set([...sqlFigures.keys(), ...oldFigures.keys()])].filter(k => sqlFigures.get(k) !== oldFigures.get(k))
  add('Monthly Summary matches the old app', badMonths.length === 0,
    badMonths.length ? badMonths.join('; ') : `${new Set(monthly.map(m => m.month)).size} months, ${sqlFigures.size} figures`)

  const kept = db.prepare('SELECT * FROM holdings').all() as { id: string; symbol: string; type: string; person_id: number; qty: number; buy_avg: number; ltp: number; as_of: string; updated_at: string }[]
  const heldById = new Map(kept.map(h => [h.id, h]))
  let compared = 0
  const badHoldings = legacy.holdings.holdings.filter(o => {
    const n = heldById.get(o.id)
    if (!n) return true
    if (n.updated_at !== o.last_updated) return false
    compared++
    const figures = (x: { qty: number; buy_avg: number; ltp: number }) => [x.qty * x.buy_avg, x.qty * x.ltp, x.qty * x.ltp - x.qty * x.buy_avg].join()
    return figures(o) !== figures(n) || o.symbol !== n.symbol || o.type !== n.type || o.as_of !== n.as_of || o.person !== personName.get(n.person_id)
  })
  add('Every holding matches (buy value, present value, P&L)', badHoldings.length === 0,
    badHoldings.length ? badHoldings.map(h => h.symbol).join(', ') : `${compared} of ${legacy.holdings.holdings.length} compared`)
  add('Database integrity', db.pragma('integrity_check', { simple: true }) === 'ok' && (db.pragma('foreign_key_check') as unknown[]).length === 0, 'SQLite integrity and links')
  return checks
}

function toLegacy(t: Transaction & { person: string; account: string }, names: Map<number, string>): LegacyTransaction {
  const spending = t.kind === 'expense' || t.kind === 'refund'
  return {
    id: t.id, date: t.date, amount: t.amount_paise / 100, payee: t.payee, description: t.description,
    type: spending ? (t.kind as 'expense' | 'refund') : 'non_expense', category: t.category_id,
    non_expense_sub_category: spending ? null : (t.subkind as LegacyTransaction['non_expense_sub_category']),
    person: names.get(t.person_id)!, account: t.account, edited: t.edited === 1, last_updated: t.updated_at
  }
}
