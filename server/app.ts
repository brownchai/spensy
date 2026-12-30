import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { getSetting, setSetting, UserError, type DB } from './db.ts'
import * as ledger from './ledger.ts'
import * as reports from './reports.ts'
import * as imports from './imports.ts'
import { changeHolding, listHoldings, restoreHoldings, saveHolding, savePrices, setHoldingDeleted, valueHistory } from './holdings.ts'
import { backup, eventBackup, listBackups, localDate } from './backup.ts'
import * as matches from './matches.ts'
import { collection, collectionInput, createCollection, listCollections, removeCollection, renameCollection } from './collections.ts'
import { goalMonths, goalPlan, goalsInput, saveGoals } from './goals.ts'
import { answerOnce } from './repeats.ts'
import { deleteRecurring, recurring, recurringInput, saveRecurring } from './recurring.ts'
import { addMonths } from '../shared/report.ts'
import { paiseToText, toPaise } from '../shared/money.ts'
import { holdingChange, holdingInput, holdingRow, isoDate, newPrices, priceDate, SUBKINDS, transactionInput, type Bootstrap } from '../shared/types.ts'

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose a month')
const name = z.string().trim().min(1, 'Name is required').max(100)
const ids = z.array(z.string()).min(1).max(5000)

export function createApp(db: DB, port: number) {
  const app = new Hono()
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`])

  // Only pages served by this app, on this computer, may use it.
  app.use('*', async (c, next) => {
    if (!hosts.has(c.req.header('host') ?? '')) return c.json({ error: 'Not allowed' }, 403)
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      const origin = c.req.header('origin')
      const crossSite = c.req.header('sec-fetch-site')
      if (origin && !hosts.has(origin.replace(/^http:\/\//, ''))) return c.json({ error: 'Not allowed' }, 403)
      if (crossSite && !['same-origin', 'none'].includes(crossSite)) return c.json({ error: 'Not allowed' }, 403)
      if (!c.req.header('content-type')?.startsWith('application/json')) return c.json({ error: 'Send JSON' }, 415)
    }
    await next()
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
    c.header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
    if (c.req.path.startsWith('/api')) c.header('Cache-Control', 'no-store')
  })

  app.use('/api/*', answerOnce())

  app.onError((e, c) => {
    if (e instanceof UserError) return c.json({ error: e.message }, e.status)
    if (e instanceof z.ZodError) return c.json({ error: [...new Set(e.issues.map(i => i.message))].join('. ') }, 400)
    if (e instanceof SyntaxError) return c.json({ error: 'That is not valid JSON.' }, 400)
    if (/UNIQUE constraint/.test(e.message)) return c.json({ error: 'That name is already in use.' }, 409)
    console.error(e)
    return c.json({ error: 'Something went wrong. Nothing was saved.' }, 500)
  })

  const body = async <T>(c: Context, schema: z.ZodType<T>) => schema.parse(await c.req.json())
  const rowId = (c: Context) => z.coerce.number().int().parse(c.req.param('id'))

  app.get('/api/health', c => c.json({ app: 'spensy' }))
  app.get('/api/bootstrap', c => {
    const all = (sql: string) => db.prepare(sql).all() as never[]
    const data: Bootstrap = {
      people: all('SELECT * FROM people ORDER BY id'), accounts: all('SELECT * FROM accounts ORDER BY person_id, name'),
      categories: all('SELECT * FROM categories ORDER BY sort, label'), rules: all('SELECT * FROM category_rules ORDER BY pattern'),
      collections: listCollections(db),
      currency: getSetting(db, 'currency') ?? '₹', months: reports.months(db), lastDate: reports.lastDate(db),
      reviewCount: db.prepare('SELECT count(*) FROM transactions WHERE review_reason IS NOT NULL AND deleted_at IS NULL').pluck().get() as number,
      pendingImports: db.prepare("SELECT count(*) FROM import_batches WHERE status = 'staged'").pluck().get() as number,
      matchCount: matches.suggestionCount(db), goalMonths: goalMonths(db)
    }
    return c.json(data)
  })

  // Transactions
  app.get('/api/transactions', c => {
    const q = c.req.query()
    const many = (k: string) => (q[k] ? q[k].split(',') : undefined)
    const int = (k: string) => (q[k] ? z.coerce.number().int().parse(q[k]) : undefined)
    const money = (k: string) => {
      if (!q[k]) return undefined
      try { return toPaise(q[k]) } catch (e) { throw new UserError((e as Error).message) }
    }
    return c.json(ledger.list(db, {
      person: int('person'), kinds: many('kind'), subkinds: z.array(z.enum([...SUBKINDS, 'none'])).optional().parse(many('subkind')), categories: many('category'), account: int('account'),
      from: q.from, to: q.to, min: money('min'), max: money('max'), q: q.q, review: q.review === '1', matched: q.matched === '1', once: q.once === '1', trash: q.trash === '1', batch: int('batch'), collection: q.chapter === 'none' ? 'none' : int('chapter')
    }, Math.max(0, int('page') ?? 0), 100, q.sort, q.dir))
  })
  app.get('/api/review', c => c.json(ledger.toCheck(db)))
  app.post('/api/transactions', async c => c.json(ledger.create(db, await body(c, transactionInput.extend({ id: z.uuid().toLowerCase().optional() }))), 201))
  app.patch('/api/transactions', async c => {
    // No defaults here: a field that was not sent must stay as it is.
    const patch = z.strictObject({
      ...transactionInput.shape,
      subkind: transactionInput.shape.subkind.removeDefault(), category_id: transactionInput.shape.category_id.removeDefault(),
      collection_id: transactionInput.shape.collection_id.removeDefault(),
      description: transactionInput.shape.description.removeDefault(), reviewed: z.boolean(), deleted: z.boolean()
    }).partial()
    const was = z.array(z.object({ id: z.string() }).catchall(z.union([z.string(), z.number(), z.null()]))).optional()
    const input = await body(c, z.object({ ids, patch, was }))
    return c.json(ledger.change(db, input.ids, input.patch, input.was as ledger.Was[] | undefined))
  })
  app.get('/api/transactions/:id/history', c => c.json(ledger.history(db, c.req.param('id'))))
  app.post('/api/undo', async c => c.json(ledger.undo(db, (await body(c, z.object({ group: z.string() }))).group)))
  app.get('/api/suggest', c => c.json(imports.suggest(db, c.req.query('payee') ?? '', c.req.query('description') ?? '')))
  app.get('/api/payees', c => c.json(ledger.payees(db)))
  app.get('/api/payees/variants', c => c.json(ledger.payeeVariants(db)))
  app.post('/api/payees/merge', async c => {
    const m = await body(c, z.object({ from: z.array(z.string()).min(1), to: name }))
    return c.json(ledger.mergePayees(db, m.from, m.to))
  })

  // Chapters
  app.get('/api/chapters', c => c.json(listCollections(db)))
  app.get('/api/chapters/:id', c => c.json(collection(db, rowId(c))))
  app.post('/api/chapters', async c => c.json(createCollection(db, (await body(c, collectionInput)).name), 201))
  app.put('/api/chapters/:id', async c => { renameCollection(db, rowId(c), (await body(c, collectionInput)).name); return c.json({ ok: true }) })
  app.delete('/api/chapters/:id', c => c.json(removeCollection(db, rowId(c))))

  // Goals
  app.get('/api/goals/:month', c => c.json(goalPlan(db, month.parse(c.req.param('month')))))
  app.put('/api/goals/:month', async c => {
    const { goals, expect } = await body(c, goalsInput)
    return c.json({ previous: saveGoals(db, month.parse(c.req.param('month')), goals, expect) })
  })

  // Matches
  app.get('/api/matches', c => c.json(matches.suggestions(db)))
  app.post('/api/matches', async c => c.json(matches.applyMatches(db, (await body(c, z.object({ choices: z.array(matches.matchChoice).min(1).max(1000) }))).choices)))
  app.post('/api/matches/dismiss', async c => {
    const d = await body(c, z.object({ key: matches.dismissKey, dismissed: z.boolean() }))
    matches.dismiss(db, d.key, d.dismissed)
    return c.json({ ok: true })
  })
  app.get('/api/transactions/:id/links', c => c.json(matches.linksOf(db, c.req.param('id'), c.req.query('q') ?? '')))
  app.post('/api/transactions/:id/unmatch', c => c.json(matches.unmatch(db, c.req.param('id'))))

  // Recurring payments
  app.get('/api/recurring', c => c.json(recurring(db)))
  app.post('/api/recurring', async c => c.json(saveRecurring(db, await body(c, recurringInput)), 201))
  app.put('/api/recurring/:id', async c => c.json(saveRecurring(db, await body(c, recurringInput), rowId(c))))
  app.delete('/api/recurring/:id', c => { deleteRecurring(db, rowId(c)); return c.json({ ok: true }) })

  // Reports
  app.get('/api/reports/months', c => c.json(reports.byMonth(db, isoDate.parse(c.req.query('from')), isoDate.parse(c.req.query('to')))))
  app.get('/api/reports/weeks', c => {
    const m = month.parse(c.req.query('month'))
    return c.json({ current: reports.byWeek(db, m), previous: reports.byWeek(db, addMonths(m, -1)), rough: [addMonths(m, -1), m].filter(x => reports.daysAreRough(db, x)) })
  })

  // Investments
  app.get('/api/holdings', c => c.json({ holdings: listHoldings(db), history: valueHistory(db) }))
  app.post('/api/holdings', async c => c.json(saveHolding(db, await body(c, holdingInput.extend({ as_of: priceDate }))), 201))
  app.put('/api/holdings/:id', async c => {
    const change = changeHolding(db, c.req.param('id'), await body(c, holdingInput))
    return c.json({ ...change.after, change })
  })
  app.post('/api/holdings/prices', async c => {
    const p = await body(c, newPrices)
    return c.json({ changes: savePrices(db, p.as_of, p.prices) })
  })
  app.post('/api/holdings/restore', async c => {
    restoreHoldings(db, (await body(c, z.strictObject({ changes: z.array(holdingChange).min(1).max(500) }))).changes)
    return c.json({ ok: true })
  })
  app.post('/api/holdings/:id/deleted', async c => {
    const { deleted, was } = await body(c, z.object({ deleted: z.boolean(), was: holdingRow.optional() }))
    setHoldingDeleted(db, c.req.param('id'), deleted, was)
    return c.json({ ok: true })
  })

  // Imports
  app.get('/api/imports', c => c.json(imports.batches(db)))
  app.post('/api/imports', async c => {
    const f = await body(c, z.object({ name: z.string(), data: z.unknown() }))
    return c.json({ id: imports.stage(db, f.data, f.name) }, 201)
  })
  app.get('/api/imports/:id', c => c.json(imports.review(db, rowId(c))))
  app.patch('/api/import-rows/:id', async c => { imports.editRow(db, rowId(c), await body(c, imports.rowPatch)); return c.json({ ok: true }) })
  app.post('/api/imports/:id/commit', async c => {
    const { rows } = await body(c, z.object({ rows: z.array(z.number().int()) }))
    await eventBackup(db, 'import')
    return c.json(imports.commit(db, rowId(c), rows))
  })
  app.post('/api/imports/:id/discard', c => { imports.discard(db, rowId(c)); return c.json({ ok: true }) })
  app.post('/api/imports/:id/undo', async c => { await eventBackup(db, 'import-undo'); return c.json(imports.undoImport(db, rowId(c), c.req.query('unchanged') === '1')) })

  /** What to paste into an AI chat with a statement: the format, and the names to use. */
  app.get('/api/import-guide', c => {
    const list = (sql: string) => db.prepare(sql).pluck().all() as string[]
    const people = db.prepare('SELECT id, name FROM people ORDER BY id').all() as { id: number; name: string }[]
    const root = join(import.meta.dirname, '..')
    return c.json({ text: [readFileSync(join(root, 'IMPORT.md'), 'utf8').trim(), '', '## Names in this copy of Spensy', '',
      ...people.map(p => `- ${p.name}: ${(db.prepare('SELECT name FROM accounts WHERE person_id = ? AND active = 1 ORDER BY name').pluck().all(p.id) as string[]).join(', ') || 'no accounts yet'}`),
      `- Categories: ${list('SELECT id FROM categories WHERE active = 1 ORDER BY sort').map(x => `\`${x}\``).join(', ')}`,
      `- The import command on this computer: \`"${join(root, process.platform === 'win32' ? 'spensy.cmd' : 'spensy')}" import <file.json>\``].join('\n') })
  })

  // Settings
  const person = z.object({ name, account: name })
  const addPerson = (p: z.infer<typeof person>) => {
    if ((db.prepare('SELECT count(*) FROM people').pluck().get() as number) >= 2) throw new UserError('Spensy is for one or two people.', 409)
    const { lastInsertRowid: id } = db.prepare('INSERT INTO people (name) VALUES (?)').run(p.name)
    db.prepare("INSERT INTO accounts (person_id, name, kind) VALUES (?, ?, 'bank')").run(id, p.account)
  }
  /** A new copy starts here: everyone at once, or nobody. */
  app.post('/api/setup', async c => {
    const { people } = await body(c, z.object({ people: z.array(person).min(1).max(2) }))
    db.transaction(() => {
      if (db.prepare('SELECT 1 FROM people').get()) throw new UserError('Spensy is already set up.', 409)
      people.forEach(addPerson)
    })()
    return c.json({ ok: true }, 201)
  })
  app.post('/api/people', async c => { const p = await body(c, person); db.transaction(() => addPerson(p))(); return c.json({ ok: true }, 201) })
  app.put('/api/people/:id', async c => { db.prepare('UPDATE people SET name = ? WHERE id = ?').run((await body(c, z.object({ name }))).name, rowId(c)); return c.json({ ok: true }) })
  const account = z.object({ name, kind: z.enum(['bank', 'card']), active: z.boolean() })
  app.post('/api/accounts', async c => {
    const a = await body(c, account.extend({ person_id: z.number().int() }))
    return c.json({ id: Number(db.prepare('INSERT INTO accounts (person_id, name, kind) VALUES (?, ?, ?)').run(a.person_id, a.name, a.kind).lastInsertRowid) }, 201)
  })
  app.put('/api/accounts/:id', async c => {
    const a = await body(c, account)
    db.prepare('UPDATE accounts SET name = ?, kind = ?, active = ? WHERE id = ?').run(a.name, a.kind, a.active ? 1 : 0, rowId(c))
    return c.json({ ok: true })
  })
  app.post('/api/categories', async c => {
    const { label } = await body(c, z.object({ label: name }))
    const slug = label.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
    const id = slug && slug !== 'none' ? slug : `category_${Date.now()}`
    const used = db.prepare('SELECT color FROM categories').pluck().all() as string[]
    const free = [1, 2, 3, 4, 5, 6, 7, 8].map(n => `series-${n}`).find(s => !used.includes(s)) ?? 'series-other'
    db.prepare('INSERT INTO categories (id, label, color, sort) VALUES (?, ?, ?, (SELECT coalesce(max(sort), 0) + 1 FROM categories))').run(id, label, free)
    return c.json({ id }, 201)
  })
  app.put('/api/categories/:id', async c => {
    const p = await body(c, z.object({ label: name, active: z.boolean() }))
    db.prepare('UPDATE categories SET label = ?, active = ? WHERE id = ?').run(p.label, p.active ? 1 : 0, c.req.param('id'))
    return c.json({ ok: true })
  })
  app.post('/api/rules', async c => {
    const r = await body(c, z.object({ pattern: z.string().trim().min(2, 'Use at least 2 characters').max(100), category_id: z.string() }))
    return c.json({ id: Number(db.prepare('INSERT INTO category_rules (pattern, category_id) VALUES (?, ?)').run(r.pattern, r.category_id).lastInsertRowid) }, 201)
  })
  app.delete('/api/rules/:id', c => { db.prepare('DELETE FROM category_rules WHERE id = ?').run(rowId(c)); return c.json({ ok: true }) })
  app.put('/api/settings', async c => { setSetting(db, 'currency', (await body(c, z.object({ currency: z.string().trim().min(1).max(5) }))).currency); return c.json({ ok: true }) })

  // Backups and export
  app.get('/api/backups', c => c.json(listBackups()))
  app.post('/api/backups', async c => { await body(c, z.object({})); await backup(db, `ledger-${localDate()}.db`); return c.json({ ok: true }) })
  app.get('/api/export/json', c => {
    const tables = ['people', 'accounts', 'categories', 'transactions', 'transaction_history', 'legacy_records', 'import_batches', 'import_rows', 'category_rules', 'holdings', 'holding_prices', 'settings', 'match_dismissals', 'recurring', 'collections', 'goals']
    c.header('Content-Disposition', `attachment; filename="spensy-${localDate()}.json"`)
    return c.json({ exported_at: new Date().toISOString(), ...Object.fromEntries(tables.map(t => [t, db.prepare(`SELECT * FROM ${t}`).all()])) })
  })
  app.get('/api/export/csv', c => {
    const rows = db.prepare(`SELECT t.date, t.amount_paise, t.kind, t.subkind, c.label AS category, t.payee, t.description, p.name AS person, a.name AS account, g.name AS chapter, t.id
      FROM transactions t JOIN people p ON p.id = t.person_id JOIN accounts a ON a.id = t.account_id LEFT JOIN categories c ON c.id = t.category_id LEFT JOIN collections g ON g.id = t.collection_id
      WHERE t.deleted_at IS NULL ORDER BY t.date, t.id`).all() as Record<string, string | number | null>[]
    const cell = (v: unknown) => {
      let s = String(v ?? '')
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}` // stop spreadsheets running text as a formula
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const head = ['date', 'amount', 'type', 'detail', 'category', 'payee', 'description', 'person', 'account', 'chapter', 'id']
    const text = [head.join(','), ...rows.map(r => [r.date, paiseToText(r.amount_paise as number), r.kind, r.subkind, r.category, r.payee, r.description, r.person, r.account, r.chapter, r.id].map(cell).join(','))].join('\r\n')
    c.header('Content-Type', 'text/csv; charset=utf-8')
    c.header('Content-Disposition', `attachment; filename="transactions-${localDate()}.csv"`)
    return c.body(`\uFEFF${text}\r\n`)
  })
  app.all('/api/*', c => c.json({ error: 'Not found' }, 404))
  return app
}
