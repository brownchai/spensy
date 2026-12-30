import { z } from 'zod'
import { now, UserError, type DB } from './db.ts'
import { change, create } from './ledger.ts'
import { amount, canHaveCategory, isoDate, KINDS, SUBKINDS, SUBKINDS_BY_KIND, type ImportBatch, type ImportPayload, type ImportRow, type Kind, type Person, type Rule, type Subkind, type Transaction } from '../shared/types.ts'

const fileRow = z.strictObject({
  date: isoDate, amount,
  payee: z.string().trim().min(1).max(200),
  description: z.string().trim().max(1000).default(''),
  kind: z.enum(KINDS),
  subkind: z.enum(SUBKINDS).nullish(),
  category: z.string().nullish(),
  person: z.string().optional(),
  account: z.string().trim().min(1).max(100).optional()
})
const importFile = z.strictObject({
  name: z.string().trim().min(1).max(200).optional(),
  person: z.string().optional(),
  account: z.string().trim().min(1).max(100).optional(),
  transactions: z.array(fileRow).min(1, 'The file has no transactions').max(5000)
})

/** What is wrong with a file, for someone who has never seen inside one. */
function explain(i: z.core.$ZodIssue, data: unknown): string {
  const at = i.path[0] === 'transactions' && typeof i.path[1] === 'number' ? `Row ${i.path[1] + 1}` : 'The file'
  const part = at === 'The file' ? i.path[0] : i.path[2], name = part === 'kind' ? 'type' : String(part ?? '')
  const value = i.path.reduce<unknown>((v, k) => (v as Record<PropertyKey, unknown> | null | undefined)?.[k], data)
  if (i.code === 'unrecognized_keys') return `${at} has something this app does not know: ${i.keys.join(', ')}`
  if (part === 'transactions') return 'It has no transactions'
  if (!part) return `${at} is not a transaction`
  if (value === undefined || value === null || value === '') return `${at} has no ${name}`
  if (part === 'kind') return `${at} has the type "${String(value)}", which is not one of ${KINDS.join(', ')}`
  if (i.code === 'custom') return `${at}, ${name}: ${i.message}`
  return i.code === 'too_big' ? `${at} has a ${name} that is too long` : `${at} has a ${name} that this app cannot read`
}

const normal = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

/** Suggest a category: your rules first, then what this payee was given before. */
export function suggest(db: DB, payee: string, description: string): { category_id: string; from: 'rule' | 'history' } | null {
  const text = `${normal(payee)} ${normal(description)}`
  const rules = db.prepare('SELECT * FROM category_rules ORDER BY length(pattern) DESC, id').all() as Rule[]
  const rule = rules.find(r => text.includes(normal(r.pattern)))
  if (rule) return { category_id: rule.category_id, from: 'rule' }
  const past = (column: string, value: string) => value
    ? db.prepare(`SELECT category_id, count(*) AS n FROM transactions WHERE deleted_at IS NULL AND kind = 'expense' AND category_id IS NOT NULL
        AND lower(trim(${column})) = ? GROUP BY 1 ORDER BY n DESC`).all(normal(value)) as { category_id: string; n: number }[]
    : []
  for (const rows of [past('description', description), past('payee', payee)]) {
    const total = rows.reduce((s, r) => s + r.n, 0)
    if (total && rows[0].n / total >= 0.6) return { category_id: rows[0].category_id, from: 'history' }
  }
  return null
}

/** Check a file and hold its rows for review. Nothing reaches the ledger here. */
export function stage(db: DB, data: unknown, fallbackName: string): number {
  const parsed = importFile.safeParse(data)
  if (!parsed.success) {
    const list = (data as { transactions?: unknown } | null)?.transactions
    if (!Array.isArray(list)) throw new UserError('This is not an import file: it has no list of transactions. Ask your AI assistant to prepare one from your statement, as described on this page. Nothing was added.')
    const issues = parsed.error.issues, more = issues.length - 5
    throw new UserError(`This file could not be opened, so nothing was added. ${issues.slice(0, 5).map(i => explain(i, data)).join('. ')}${more > 0 ? `. And ${more} more like these` : ''}.`)
  }
  const file = parsed.data
  const people = db.prepare('SELECT * FROM people').all() as Person[]
  const categories = db.prepare('SELECT id, label FROM categories').all() as { id: string; label: string }[]
  const rows = file.transactions.map((r, i) => {
    const fail = (message: string): never => { throw new UserError(`Row ${i + 1}: ${message}`) }
    const personName = r.person ?? file.person ?? fail('no person given')
    const person = people.find(p => normal(p.name) === normal(personName)) ?? fail(`"${personName}" is not a person in this app`)
    const account = r.account ?? file.account ?? fail('no account given')
    let category_id: string | null = null
    let from: ImportRow['suggested_from'] = null
    if (canHaveCategory(r.kind)) {
      if (r.category) {
        category_id = (categories.find(c => c.id === r.category || normal(c.label) === normal(r.category!)) ?? fail(`"${r.category}" is not a category`)).id
        from = 'file'
      } else if (r.kind === 'expense') {
        const s = suggest(db, r.payee, r.description)
        if (s) { category_id = s.category_id; from = s.from }
      }
    } else if (r.category) fail(`${r.kind} rows cannot have a category`)
    if (r.subkind && !SUBKINDS_BY_KIND[r.kind].includes(r.subkind)) fail(`"${r.subkind}" does not go with ${r.kind}`)
    const payload: ImportPayload = { date: r.date, amount_paise: r.amount, kind: r.kind, subkind: r.subkind ?? null, category_id, payee: r.payee, description: r.description, person_id: person.id, account }
    return { payload, from }
  })
  return db.transaction(() => {
    const batch = Number(db.prepare('INSERT INTO import_batches (name, created_at) VALUES (?, ?)').run(file.name ?? fallbackName, now()).lastInsertRowid)
    const add = db.prepare('INSERT INTO import_rows (batch_id, payload, suggested_from) VALUES (?, ?, ?)')
    for (const r of rows) add.run(batch, JSON.stringify(r.payload), r.from)
    return batch
  })()
}

export const batches = (db: DB) => db.prepare(`SELECT b.*, count(r.id) AS rows, coalesce(sum(r.status = 'accepted'), 0) AS accepted
  FROM import_batches b LEFT JOIN import_rows r ON r.batch_id = b.id GROUP BY b.id ORDER BY b.id DESC`).all() as ImportBatch[]

function batchOf(db: DB, id: number, status?: ImportBatch['status']): ImportBatch {
  const b = batches(db).find(x => x.id === id)
  if (!b) throw new UserError('That import no longer exists.', 404)
  if (status && b.status !== status) throw new UserError(`This import is already ${b.status}.`, 409)
  return b
}

export function review(db: DB, id: number): { batch: ImportBatch; rows: ImportRow[] } {
  const batch = batchOf(db, id)
  const raw = db.prepare('SELECT * FROM import_rows WHERE batch_id = ? ORDER BY id').all(id) as (Omit<ImportRow, 'payload'> & { payload: string })[]
  const near = db.prepare(`SELECT t.*, a.name AS account_name FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE t.deleted_at IS NULL AND t.person_id = ? AND t.amount_paise = ? AND t.source <> ?
      AND abs(julianday(t.date) - julianday(?)) <= 3 ORDER BY abs(julianday(t.date) - julianday(?))`)
  const hasAccount = db.prepare('SELECT 1 FROM accounts WHERE person_id = ? AND name = ?')
  const seen = new Set<string>()
  return {
    batch,
    rows: raw.map(r => {
      const p = JSON.parse(r.payload) as ImportPayload
      const matches = near.all(p.person_id, p.amount_paise, `import:${id}`, p.date, p.date) as (Transaction & { account_name: string })[]
      const exact = matches.find(m => m.date === p.date && normal(m.account_name) === normal(p.account))
      const key = [p.date, p.amount_paise, p.person_id, normal(p.account), normal(p.payee), normal(p.description)].join('|')
      const repeated = seen.has(key)
      seen.add(key)
      return {
        ...r, payload: p, duplicate: exact ? 'likely' : matches.length || repeated ? 'possible' : null,
        duplicate_of: exact ?? matches[0] ?? null, new_account: !hasAccount.get(p.person_id, p.account)
      }
    })
  }
}

export const rowPatch = z.object({
  date: isoDate, amount, kind: z.enum(KINDS), subkind: z.enum(SUBKINDS).nullable(), category_id: z.string().nullable(),
  payee: z.string().trim().min(1).max(200), description: z.string().trim().max(1000), account: z.string().trim().min(1).max(100)
}).partial()

export function editRow(db: DB, id: number, patch: z.output<typeof rowPatch>) {
  const row = db.prepare('SELECT * FROM import_rows WHERE id = ?').get(id) as { batch_id: number; payload: string } | undefined
  if (!row) throw new UserError('That row no longer exists.', 404)
  batchOf(db, row.batch_id, 'staged')
  const { amount: paise, ...rest } = patch
  const p: ImportPayload = { ...JSON.parse(row.payload), ...rest, ...(paise === undefined ? {} : { amount_paise: paise }) }
  if (!canHaveCategory(p.kind as Kind)) p.category_id = null
  if (p.subkind && !SUBKINDS_BY_KIND[p.kind].includes(p.subkind as Subkind)) p.subkind = null
  db.prepare("UPDATE import_rows SET payload = ?, suggested_from = CASE WHEN ? THEN 'file' ELSE suggested_from END WHERE id = ?")
    .run(JSON.stringify(p), patch.category_id !== undefined ? 1 : 0, id)
}

/** Add the chosen rows to the ledger as one unit; the rest are rejected. */
export function commit(db: DB, id: number, rowIds: number[]) {
  return db.transaction(() => {
    batchOf(db, id, 'staged')
    const rows = db.prepare('SELECT id, payload FROM import_rows WHERE batch_id = ? ORDER BY id').all(id) as { id: number; payload: string }[]
    const chosen = new Set(rowIds)
    if (!chosen.size) throw new UserError('Choose at least one row, or discard the import.')
    if ([...chosen].some(c => !rows.some(r => r.id === c))) throw new UserError('Some chosen rows are not part of this import.')
    for (const r of rows) {
      if (!chosen.has(r.id)) { db.prepare("UPDATE import_rows SET status = 'rejected' WHERE id = ?").run(r.id); continue }
      const { account, amount_paise, ...p } = JSON.parse(r.payload) as ImportPayload
      db.prepare('INSERT INTO accounts (person_id, name, kind) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(p.person_id, account, /card/i.test(account) ? 'card' : 'bank')
      const account_id = db.prepare('SELECT id FROM accounts WHERE person_id = ? AND name = ?').pluck().get(p.person_id, account) as number
      const { transaction } = create(db, { ...p, amount: amount_paise, account_id, collection_id: null }, `import:${id}`, `import-${id}`)
      db.prepare("UPDATE import_rows SET status = 'accepted', transaction_id = ? WHERE id = ?").run(transaction.id, r.id)
    }
    db.prepare("UPDATE import_batches SET status = 'committed', committed_at = ? WHERE id = ?").run(now(), id)
    return { added: chosen.size }
  }).immediate()
}

export function discard(db: DB, id: number) {
  batchOf(db, id, 'staged')
  db.prepare("UPDATE import_batches SET status = 'discarded' WHERE id = ?").run(id)
}

/** Move everything the import added to the Trash, including rows edited since. With `unchanged`, it refuses if there are any of those. */
export function undoImport(db: DB, id: number, unchanged = false) {
  return db.transaction(() => {
    batchOf(db, id, 'committed')
    const ids = db.prepare('SELECT id FROM transactions WHERE source = ? AND deleted_at IS NULL').pluck().all(`import:${id}`) as string[]
    const edited = unchanged ? db.prepare("SELECT count(DISTINCT t.id) FROM transactions t JOIN transaction_history h ON h.transaction_id = t.id WHERE t.source = ? AND h.group_id <> ? AND h.undone = 0 AND h.action <> 'undo'").pluck().get(`import:${id}`, `import-${id}`) as number : 0
    if (edited) throw new UserError(`You have changed ${edited} of these since. To move them all to Trash anyway, open the import and choose Undo import.`, 409)
    const { changed } = change(db, ids, { deleted: true })
    db.prepare("UPDATE import_batches SET status = 'undone' WHERE id = ?").run(id)
    return { removed: changed }
  })()
}
