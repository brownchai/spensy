import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../server/app.ts'
import { create } from '../../server/ledger.ts'
import { old, setup } from './helpers.ts'

let dir: string
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'spensy-test-')); process.env.SPENSY_DATA_DIR = dir })
afterAll(() => rmSync(dir, { recursive: true }))

const client = (db = setup()) => {
  const app = createApp(db, 4830)
  return async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await app.request(path, {
      method, headers: { host: '127.0.0.1:4830', ...(body !== undefined || method !== 'GET' ? { 'content-type': 'application/json' } : {}), ...headers },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {})
    })
    const text = await r.text()
    return { status: r.status, text, json: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : null }
  }
}
const txn = { date: '2026-02-01', amount: '1,250.50', kind: 'expense', category_id: 'travel', payee: 'Uber', person_id: 1, account_id: 1 }

describe('API', () => {
  it('adds a payment once, however often it is sent', async () => {
    const call = client(), id = '0b8f3f0e-3a51-4c0e-9a51-1f1f0c3c8a11'
    const count = async () => (await call('GET', '/api/transactions')).json.count, before = await count()
    const first = await call('POST', '/api/transactions', { ...txn, id }), again = await call('POST', '/api/transactions', { ...txn, id })
    expect(again.json).toEqual(first.json)
    expect(await count()).toBe(before + 1)
    const other = await call('POST', '/api/transactions', { ...txn, id, amount: '9' })
    expect(other.status).toBe(409)
    expect(other.json.error).toMatch(/“Uber” was already saved/)
    expect((await call('GET', `/api/transactions/${id}/history`)).json).toHaveLength(1)
    await call('POST', '/api/undo', { group: again.json.group })
    expect(await count()).toBe(before)
    expect((await call('POST', '/api/transactions', { ...txn, id: 'x' })).status).toBe(400)
  })
  it('the id of a payment is the same in capitals, and never one from an import or in Trash', async () => {
    const db = setup(), call = client(db), id = '0b8f3f0e-3a51-4c0e-9a51-1f1f0c3c8a12'
    const count = async () => (await call('GET', '/api/transactions')).json.count, before = await count()
    const first = await call('POST', '/api/transactions', { ...txn, id: id.toUpperCase() })
    expect((await call('POST', '/api/transactions', { ...txn, id })).json).toEqual(first.json)
    expect((await call('POST', '/api/transactions', { ...txn, id: id.toUpperCase() })).json).toEqual(first.json)
    expect(await count()).toBe(before + 1)
    await call('PATCH', '/api/transactions', { ids: [first.json.transaction.id], patch: { deleted: true } })
    const gone = await call('POST', '/api/transactions', { ...txn, id })
    expect(gone.status).toBe(409)
    expect(gone.json.error).toMatch(/“Uber”.*in Trash/)
    // An import of the same payment has a group of its own, and Undo with it would take back the whole import.
    const other = '0b8f3f0e-3a51-4c0e-9a51-1f1f0c3c8a13'
    create(db, { ...txn, kind: 'expense', id: other, amount: 125050, subkind: null, description: '', collection_id: null }, 'import:1', 'import-1')
    const refused = await call('POST', '/api/transactions', { ...txn, id: other })
    expect(refused.status).toBe(409)
    expect(refused.json.error).toMatch(/“Uber”.*import/)
    expect(refused.json.group).toBeUndefined()
  })
  it('blocks other sites and hosts', async () => {
    const call = client()
    expect((await call('GET', '/api/bootstrap', undefined, { host: 'evil.example' })).status).toBe(403)
    expect((await call('POST', '/api/transactions', txn, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await call('POST', '/api/transactions', txn, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await call('POST', '/api/transactions', txn, { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await call('GET', '/api/transactions?q=uber')).json.count).toBe(0)
  })
  it('adds, edits and undoes', async () => {
    const call = client()
    const { json } = await call('POST', '/api/transactions', txn)
    expect(json.transaction.amount_paise).toBe(125050)
    const id = json.transaction.id
    const e = await call('PATCH', '/api/transactions', { ids: [id], patch: { description: 'Airport' } })
    expect((await call('GET', '/api/transactions?q=airport')).json.rows[0]).toMatchObject({ category_id: 'travel', payee: 'Uber' })
    await call('POST', '/api/undo', { group: e.json.group })
    expect((await call('GET', '/api/transactions?q=airport')).json.count).toBe(0)
    expect((await call('GET', `/api/transactions/${id}/history`)).json).toHaveLength(3)
  })
  it('changes only what is still as the person saw it, all or nothing', async () => {
    const call = client()
    const add = async () => (await call('POST', '/api/transactions', txn)).json.transaction
    const one = await add(), two = await add()
    const seen = { id: two.id, payee: 'Uber', deleted_at: null }
    await call('PATCH', '/api/transactions', { ids: [two.id], patch: { deleted: true } })
    const trash = { ids: [one.id], patch: { deleted: true } }
    const r = await call('PATCH', '/api/transactions', { ...trash, was: [{ id: one.id, deleted_at: null }, seen] })
    expect(r.status).toBe(409)
    expect(r.json.error).toMatch(/“Uber” was changed or moved to Trash/)
    expect((await call('GET', '/api/transactions?q=uber')).json.rows.map((t: { id: string }) => t.id)).toEqual([one.id])
    await call('PATCH', '/api/transactions', { ids: [two.id], patch: { deleted: false, description: 'Not looked at' } })
    expect((await call('PATCH', '/api/transactions', { ...trash, was: [seen] })).json.changed).toBe(1)
  })
  it('explains invalid input', async () => {
    const call = client()
    for (const [bad, message] of [[{ amount: '0' }, /more than 0/], [{ amount: '1.234' }, /valid amount/], [{ payee: ' ' }, /Payee/], [{ date: '2026-02-31' }, /real date/], [{ account_id: 2 }, /belongs/]] as const) {
      const r = await call('POST', '/api/transactions', { ...txn, ...bad })
      expect(r.status).toBe(400)
      expect(r.json.error).toMatch(message)
    }
  })
  it('filters by several details, by none, and counts a matched transfer once', async () => {
    const db = setup(), call = client(db)
    const add = async (payee: string, amount: string, kind: string, subkind: string | null) => (await call('POST', '/api/transactions', { ...txn, payee, amount, kind, subkind, category_id: null })).json.transaction.id
    await add('Card', '100', 'transfer', 'credit_card_repayment')
    const sent = await add('Sent', '20', 'transfer', 'between_us'), got = await add('Got', '20', 'transfer', 'between_us')
    db.prepare('UPDATE transactions SET linked_transaction_id = ? WHERE id = ?').run(sent, got)
    // An old record can lack a detail.
    db.prepare('UPDATE transactions SET subkind = NULL WHERE id = ?').run(await add('Old', '3', 'transfer', 'between_us'))
    const total = async (filter: string) => (await call('GET', `/api/transactions?kind=transfer${filter}`)).json.totals.transfer
    expect(await total('')).toBe(14300)
    expect(await total('&subkind=credit_card_repayment')).toBe(10000)
    expect(await total('&subkind=none')).toBe(300)
    expect(await total('&subkind=between_us,none')).toBe(4300)
    expect(await total('&subkind=between_us,none&once=1')).toBe(2300)
    expect((await call('GET', '/api/transactions?subkind=between_us,nonsense')).status).toBe(400)
  })
  it('renames a person without losing their rows', async () => {
    const call = client()
    await call('PUT', '/api/people/1', { name: 'New Name' })
    expect((await call('GET', '/api/transactions?person=1')).json.count).toBe(1)
    expect((await call('PUT', '/api/people/2', { name: 'new name' })).status).toBe(409)
  })
  it('exports safely', async () => {
    const call = client(setup([old({ payee: '=HYPERLINK("x")', amount: 5.5 })]))
    expect((await call('GET', '/api/export/csv')).text).toContain(`5.50,expense,,House,"'=HYPERLINK(""x"")"`)
    expect((await call('GET', '/api/export/json')).json.legacy_records).toHaveLength(2)
  })
})

describe('imports', () => {
  const file = (transactions: object[]) => ({ name: 'Statement', data: { person: 'asha', account: 'Axis Bank', transactions } })
  const row = { date: '2026-01-15', amount: 100, payee: 'Shop', kind: 'expense' }
  it('holds rows for review, flags duplicates, commits, then undoes', async () => {
    const call = client()
    await call('POST', '/api/rules', { pattern: 'zomato', category_id: 'dining_and_entertainment' })
    const { json } = await call('POST', '/api/imports', file([
      row, { ...row, date: '2026-01-17' }, { ...row, payee: 'Zomato', amount: 640 },
      { ...row, payee: 'Shop', amount: 77, account: 'New Card' }, { ...row, amount: 5000, kind: 'income', subkind: 'salary' }
    ]))
    expect((await call('GET', '/api/transactions')).json.count).toBe(2)
    const { rows } = (await call('GET', `/api/imports/${json.id}`)).json
    expect(rows.map((r: { duplicate: string }) => r.duplicate)).toEqual(['likely', 'possible', null, null, null])
    expect(rows[2]).toMatchObject({ suggested_from: 'rule', payload: { category_id: 'dining_and_entertainment' } })
    expect(rows[3]).toMatchObject({ suggested_from: 'history', new_account: true, payload: { category_id: 'house' } })
    await call('PATCH', `/api/import-rows/${rows[2].id}`, { payee: 'Zomato order' })
    const done = await call('POST', `/api/imports/${json.id}/commit`, { rows: rows.slice(2).map((r: { id: number }) => r.id) })
    expect(done.json).toEqual({ added: 3 })
    expect((await call('GET', `/api/transactions?batch=${json.id}&q=zomato`)).json.rows[0].payee).toBe('Zomato order')
    expect((await call('POST', `/api/imports/${json.id}/commit`, { rows: [rows[0].id] })).status).toBe(409)
    expect((await call('POST', `/api/imports/${json.id}/undo`)).json).toEqual({ removed: 3 })
    expect((await call('GET', '/api/transactions')).json.count).toBe(2)
    expect((await call('GET', '/api/transactions?trash=1')).json.count).toBe(3)
  })
  it('rejects a bad file whole, naming the row', async () => {
    const call = client()
    for (const [bad, message] of [[{ ...row, amount: -5 }, /Row 2, amount/], [{ ...row, person: 'Nobody' }, /Row 2: "Nobody"/], [{ ...row, category: 'cars' }, /Row 2: "cars"/], [{ ...row, typo: 1 }, /Row 2/]] as const) {
      const r = await call('POST', '/api/imports', file([row, bad]))
      expect(r.status).toBe(400)
      expect(r.json.error).toMatch(message)
    }
    expect((await call('GET', '/api/imports')).json).toEqual([])
  })
})
