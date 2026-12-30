import { randomUUID } from 'node:crypto'
import { now, UserError, type DB } from './db.ts'
import { canHaveCategory, SUBKINDS_BY_KIND, type ToCheck, type Totals, type Transaction, type TransactionInput } from '../shared/types.ts'

export interface Filters {
  person?: number; kinds?: string[]; /** `none` stands for the ones without a detail. */ subkinds?: string[]; categories?: string[]; account?: number
  from?: string; to?: string; min?: number; max?: number; q?: string; review?: boolean; matched?: boolean; /** A matched transfer has two rows: only the sending one, as in the reports. */ once?: boolean; trash?: boolean; batch?: number; collection?: number | 'none'
}
const SORTS: Record<string, string> = {
  date: 't.date', amount: 't.amount_paise', payee: 't.payee COLLATE NOCASE',
  category: 'c.label COLLATE NOCASE', account: 'a.name COLLATE NOCASE', updated: 't.updated_at'
}

function where(f: Filters) {
  const parts = [f.trash ? 't.deleted_at IS NOT NULL' : 't.deleted_at IS NULL']
  const args: unknown[] = []
  const add = (sql: string, ...values: unknown[]) => { parts.push(sql); args.push(...values) }
  if (f.person) add('t.person_id = ?', f.person)
  if (f.kinds?.length) add(`t.kind IN (${f.kinds.map(() => '?')})`, ...f.kinds)
  if (f.subkinds?.length) {
    const named = f.subkinds.filter(s => s !== 'none')
    add(`(t.subkind IN (${named.map(() => '?')})${f.subkinds.includes('none') ? ' OR t.subkind IS NULL' : ''})`, ...named)
  }
  if (f.account) add('t.account_id = ?', f.account)
  if (f.collection === 'none') add('t.collection_id IS NULL')
  else if (f.collection) add('t.collection_id = ?', f.collection)
  if (f.from) add('t.date >= ?', f.from)
  if (f.to) add('t.date <= ?', f.to)
  if (f.min !== undefined) add('t.amount_paise >= ?', f.min)
  if (f.max !== undefined) add('t.amount_paise <= ?', f.max)
  if (f.review) add('t.review_reason IS NOT NULL')
  if (f.matched) add('(t.linked_transaction_id IS NOT NULL OR EXISTS (SELECT 1 FROM transactions l WHERE l.linked_transaction_id = t.id AND l.deleted_at IS NULL))')
  if (f.once) add("NOT (t.kind = 'transfer' AND t.linked_transaction_id IS NOT NULL)")
  if (f.batch) add('t.source = ?', `import:${f.batch}`)
  if (f.categories?.length) {
    const ids = f.categories.filter(c => c !== 'none')
    const any = ids.length ? [`t.category_id IN (${ids.map(() => '?')})`] : []
    if (f.categories.includes('none')) any.push("(t.category_id IS NULL AND t.kind IN ('expense','refund'))")
    add(`(${any.join(' OR ')})`, ...ids)
  }
  if (f.q?.trim()) {
    const like = `%${f.q.trim().replace(/[\\%_]/g, '\\$&')}%`
    add("(t.payee LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\')", like, like)
  }
  return { sql: parts.join(' AND '), args }
}

export function list(db: DB, f: Filters, page = 0, size = 100, sort = 'date', dir = 'desc') {
  const w = where(f)
  const order = SORTS[sort] ?? SORTS.date
  const d = dir === 'asc' ? 'ASC' : 'DESC'
  const rows = db.prepare(`SELECT t.*, (t.linked_transaction_id IS NOT NULL OR EXISTS (SELECT 1 FROM transactions l WHERE l.linked_transaction_id = t.id AND l.deleted_at IS NULL)) AS matched FROM transactions t JOIN accounts a ON a.id = t.account_id
    LEFT JOIN categories c ON c.id = t.category_id WHERE ${w.sql}
    ORDER BY ${order} ${d}, t.date DESC, t.created_at DESC, t.id LIMIT ? OFFSET ?`).all(...w.args, size, page * size) as (Transaction & { matched: number })[]
  const sums = db.prepare(`SELECT kind, count(*) AS n, sum(amount_paise) AS total FROM transactions t WHERE ${w.sql} GROUP BY kind`)
    .all(...w.args) as { kind: keyof Totals; n: number; total: number }[]
  const totals: Totals = { expense: 0, refund: 0, income: 0, transfer: 0, investment: 0, net: 0 }
  for (const s of sums) totals[s.kind] = s.total
  totals.net = totals.expense - totals.refund
  return { rows, count: sums.reduce((n, s) => n + s.n, 0), totals }
}

/** Everything with something unclear, newest first. Possible copies are live, of the same person, type and amount, and at most 3 days apart. */
export function toCheck(db: DB): ToCheck[] {
  const near = db.prepare(`SELECT * FROM transactions WHERE deleted_at IS NULL AND id <> @id AND person_id = @person_id AND kind = @kind AND amount_paise = @amount_paise
    AND abs(julianday(date) - julianday(@date)) <= 3 ORDER BY date DESC, created_at DESC, id`)
  const rows: ToCheck[] = []
  for (let page = 0; ; page++) {
    const some = list(db, { review: true }, page, 500).rows
    rows.push(...some.map(t => ({ ...t, alike: /duplicate/i.test(t.review_reason!) ? near.all({ id: t.id, person_id: t.person_id, kind: t.kind, amount_paise: t.amount_paise, date: t.date }) as Transaction[] : [] })))
    if (some.length < 500) return rows
  }
}

const read = (db: DB, id: string) => db.prepare('SELECT * FROM transactions WHERE id = ?').get(id) as Transaction | undefined
export function get(db: DB, id: string): Transaction {
  const t = read(db, id)
  if (!t) throw new UserError('That transaction no longer exists.', 404)
  return t
}
const COLUMNS = ['date', 'amount_paise', 'kind', 'subkind', 'category_id', 'payee', 'description', 'person_id', 'account_id', 'collection_id', 'linked_transaction_id', 'review_reason', 'edited', 'deleted_at'] as const
const same = (a: Transaction, b: Transaction) => COLUMNS.every(c => (a[c] ?? null) === (b[c] ?? null))

function write(db: DB, t: Transaction) {
  db.prepare(`UPDATE transactions SET ${COLUMNS.map(c => `${c} = @${c}`)}, updated_at = @updated_at WHERE id = @id`)
    .run({ ...t, collection_id: t.collection_id ?? null }) // history from before groups existed has no such field
}
function record(db: DB, group: string, action: string, before: Transaction | null, after: Transaction) {
  db.prepare('INSERT INTO transaction_history (group_id, transaction_id, action, before_json, after_json, at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(group, after.id, action, before && JSON.stringify(before), JSON.stringify(after), now())
}

/** Keep category and subkind consistent with the kind, and the account with the person. */
function tidy(db: DB, t: Transaction): Transaction {
  if (!canHaveCategory(t.kind)) t.category_id = null
  const allowed = SUBKINDS_BY_KIND[t.kind]
  if (t.subkind && !allowed.includes(t.subkind)) t.subkind = null
  if (!t.subkind && allowed.length === 1) t.subkind = allowed[0]
  if (t.category_id && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(t.category_id)) throw new UserError('Choose a category from the list.')
  if (!db.prepare('SELECT 1 FROM accounts WHERE id = ? AND person_id = ?').get(t.account_id, t.person_id)) throw new UserError('Choose an account that belongs to this person.')
  if (t.collection_id && !db.prepare('SELECT 1 FROM collections WHERE id = ?').get(t.collection_id)) throw new UserError('Choose a chapter from the list.')
  return t
}

/** Adds a payment. The form names its `id`, so the same payment sent twice, after a lost answer, is added once. */
export function create(db: DB, { id, ...input }: TransactionInput & { id?: string }, source = 'app', group: string = randomUUID()) {
  return db.transaction(() => {
    const { amount, ...rest } = input
    const at = now()
    const t = tidy(db, { ...rest, id: id ?? randomUUID(), amount_paise: amount, linked_transaction_id: null, review_reason: null, source, edited: 0, created_at: at, updated_at: at, deleted_at: null })
    const saved = read(db, t.id)
    if (saved) {
      if (saved.source !== source) throw new UserError(`“${saved.payee}” is in your records already, from an import or the old app, so it was not added again.`, 409)
      if (saved.deleted_at) throw new UserError(`“${saved.payee}” was already saved and is in Trash now. Restore it there, or close this form and add it again.`, 409)
      if (!same(saved, t)) throw new UserError(`“${saved.payee}” was already saved before the answer was lost. Close this form and change it in Transactions.`, 409)
      return { group: db.prepare("SELECT group_id FROM transaction_history WHERE transaction_id = ? AND action = 'add'").pluck().get(t.id) as string, transaction: saved }
    }
    db.prepare(`INSERT INTO transactions (id, date, amount_paise, kind, subkind, category_id, payee, description, person_id, account_id, collection_id, source, created_at, updated_at)
      VALUES (@id, @date, @amount_paise, @kind, @subkind, @category_id, @payee, @description, @person_id, @account_id, @collection_id, @source, @created_at, @updated_at)`).run(t)
    record(db, group, 'add', null, t)
    return { group, transaction: t }
  })()
}

const pointingAt = (db: DB, id: string) =>
  db.prepare('SELECT * FROM transactions WHERE linked_transaction_id = ? AND deleted_at IS NULL ORDER BY date, id').all(id) as Transaction[]
/** Everything matched to this row, whichever side holds the link. */
export function linkedTo(db: DB, t: Transaction): Transaction[] {
  const target = t.linked_transaction_id ? read(db, t.linked_transaction_id) : undefined
  return [...(target ? [target] : []), ...pointingAt(db, t.id)]
}
/** A transfer has two equal sides; refunds never exceed their purchase. */
function checkLink(db: DB, t: Transaction) {
  if (!t.linked_transaction_id || t.deleted_at) return
  const target = get(db, t.linked_transaction_id)
  const others = pointingAt(db, target.id)
  const ok = !target.deleted_at && !target.linked_transaction_id && (t.kind === 'transfer'
    ? target.kind === 'transfer' && target.amount_paise === t.amount_paise && target.account_id !== t.account_id && others.length === 1
    : t.kind === 'refund' && target.kind === 'expense')
  if (!ok) throw new UserError('The other side of this match has changed.', 409)
  if (t.kind === 'refund' && others.reduce((n, o) => n + o.amount_paise, 0) > target.amount_paise) throw new UserError('The refunds would add up to more than the purchase.')
}

/** Set fields on one row as part of a larger step. Used for matches, which touch two rows at once. */
export function set(db: DB, group: string, action: string, id: string, fields: Partial<Transaction>) {
  const before = get(db, id)
  const after = tidy(db, { ...before, ...fields })
  if (same(before, after)) return
  if (COLUMNS.some(c => ['kind', 'subkind', 'category_id'].includes(c) && before[c] !== after[c])) after.edited = 1
  after.updated_at = now()
  write(db, after)
  checkLink(db, after)
  record(db, group, action, before, after)
}

export type Patch = Partial<TransactionInput> & { reviewed?: boolean; deleted?: boolean }

/** What the person was looking at. */
export type Was = { id: string } & Record<string, string | number | null>
/** Change one or many rows as a single undoable step. With `was`, only if those payments are still as given. */
export function change(db: DB, ids: string[], patch: Patch, was: Was[] = []) {
  const group = randomUUID()
  const changed = db.transaction(() => {
    for (const w of was) {
      const t = read(db, w.id)
      if (!t || COLUMNS.some(c => c in w && (t[c] ?? null) !== w[c])) throw new UserError(`${t ? `“${t.payee}”` : 'A payment'} was changed or moved to Trash somewhere else since, so nothing was saved.`, 409)
    }
    let n = 0
    for (const id of new Set(ids)) {
      const before = get(db, id)
      const { amount, reviewed, deleted, ...fields } = patch
      const after: Transaction = { ...before, ...fields }
      if (amount !== undefined) after.amount_paise = amount
      if (deleted !== undefined) after.deleted_at = deleted ? (before.deleted_at ?? now()) : null
      if (reviewed) after.review_reason = null
      tidy(db, after)
      // A match only holds while both sides keep their type and amount and stay out of the Trash.
      if (after.kind !== before.kind || after.amount_paise !== before.amount_paise || after.deleted_at || after.account_id !== before.account_id) {
        after.linked_transaction_id = null
        for (const other of pointingAt(db, id)) set(db, group, 'unmatch', other.id, { linked_transaction_id: null })
      }
      if (same(before, after)) continue
      const contentChanged = COLUMNS.some(c => !['review_reason', 'deleted_at', 'edited', 'linked_transaction_id'].includes(c) && before[c] !== after[c])
      if (contentChanged) after.edited = 1
      after.updated_at = now()
      write(db, after)
      record(db, group, deleted === undefined ? (contentChanged ? 'edit' : 'review') : deleted ? 'delete' : 'restore', before, after)
      n++
    }
    return n
  })()
  return { group: changed ? group : null, changed }
}

/** Reverse one step, unless any of its rows have been changed again since. */
export function undo(db: DB, group: string) {
  return db.transaction(() => {
    const steps = db.prepare('SELECT * FROM transaction_history WHERE group_id = ? AND undone = 0 ORDER BY id DESC').all(group) as { id: number; transaction_id: string; before_json: string | null; after_json: string }[]
    if (!steps.length) throw new UserError('There is nothing left to undo.', 409)
    const redo = randomUUID()
    const restored: string[] = []
    for (const s of steps) {
      const current = get(db, s.transaction_id)
      const after = JSON.parse(s.after_json) as Transaction
      if (!same(current, after)) throw new UserError('This was changed again later, so it can no longer be undone.', 409)
      const target = s.before_json ? (JSON.parse(s.before_json) as Transaction) : { ...current, deleted_at: now() }
      if (!s.before_json) target.updated_at = now()
      write(db, target)
      // A chapter that gets its payments back is no longer removed.
      if (target.collection_id && target.collection_id !== current.collection_id && !target.deleted_at) db.prepare('UPDATE collections SET active = 1 WHERE id = ?').run(target.collection_id)
      restored.push(target.id)
      record(db, redo, 'undo', current, target)
      db.prepare('UPDATE transaction_history SET undone = 1 WHERE id = ?').run(s.id)
    }
    for (const id of restored) for (const t of [get(db, id), ...pointingAt(db, id)]) checkLink(db, t)
    return { undone: steps.length }
  })()
}

export const history = (db: DB, id: string) =>
  (db.prepare('SELECT id, group_id, action, before_json, after_json, at, undone FROM transaction_history WHERE transaction_id = ? ORDER BY id DESC').all(id) as { before_json: string | null; after_json: string }[])
    .map(({ before_json, after_json, ...h }) => ({ ...h, before: before_json && JSON.parse(before_json), after: JSON.parse(after_json) }))

/** Every payee, with how many payments it has. */
export const payees = (db: DB) => db.prepare('SELECT payee, count(*) AS n FROM transactions WHERE deleted_at IS NULL GROUP BY payee').all() as { payee: string; n: number }[]
/** Payees whose spelling differs only by capitals or spacing. */
export function payeeVariants(db: DB) {
  return [...Map.groupBy(payees(db), r => r.payee.trim().replace(/\s+/g, ' ').toLowerCase()).values()]
    .filter(g => g.length > 1).map(g => g.sort((a, b) => b.n - a.n)).sort((a, b) => b.length - a.length || a[0].payee.localeCompare(b[0].payee))
}
export function mergePayees(db: DB, from: string[], to: string) {
  const ids = db.prepare('SELECT id FROM transactions WHERE deleted_at IS NULL AND payee IN (SELECT value FROM json_each(?))').pluck().all(JSON.stringify(from.filter(f => f !== to))) as string[]
  return change(db, ids, { payee: to })
}
