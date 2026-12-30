import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../server/app.ts'
import { create, undo } from '../../server/ledger.ts'
import { input, setup } from './helpers.ts'

let dir: string
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'spensy-test-')); process.env.SPENSY_DATA_DIR = dir })
afterAll(() => rmSync(dir, { recursive: true }))

function start() {
  const db = setup()
  const app = createApp(db, 4830)
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await app.request(`/api${path}`, { method, headers: { host: '127.0.0.1:4830', 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) })
    const text = await r.text()
    return { status: r.status, text, json: /^[[{]/.test(text) ? JSON.parse(text) : null }
  }
  const add = (o = {}) => create(db, input(o)).transaction.id
  const put = async (ids: string[], collection_id: number | null) => (await call('PATCH', '/transactions', { ids, patch: { collection_id } })).json.group as string
  return { db, call, add, put }
}

describe('chapters', () => {
  it('totals spending and investments across categories, and leaves out income and transfers', async () => {
    const { call, add, put } = start()
    const { id } = (await call('POST', '/chapters', { name: ' Goa trip ' })).json
    const ids = [
      add({ amount: 50000, date: '2026-02-01' }), add({ amount: 20000, category_id: 'house', date: '2026-02-04' }), add({ amount: 5000, kind: 'refund' }),
      add({ amount: 900000, kind: 'investment', category_id: null }), add({ amount: 777, kind: 'income', category_id: null })
    ]
    await put(ids, id)
    expect((await call('GET', '/chapters')).json).toEqual([{ id, name: 'Goa trip', count: 5, first: '2026-02-01', last: '2026-02-04', spending: 65000, invested: 900000, uncounted: 1 }])
    expect((await call('GET', `/chapters/${id}`)).json.rows).toHaveLength(5)
    expect((await call('GET', `/transactions?chapter=${id}`)).json.count).toBe(5)
    expect((await call('GET', '/transactions?chapter=none')).json.count).toBe(2)
    expect((await call('GET', '/export/csv')).text).toContain('Goa trip')
    await call('PATCH', '/transactions', { ids: [ids[0]], patch: { deleted: true } })
    expect((await call('GET', '/chapters')).json[0]).toMatchObject({ count: 4, spending: 15000 })
  })
  it('keeps the group when other fields change, and undoes a change of group', async () => {
    const { call, add, put } = start()
    const { id } = (await call('POST', '/chapters', { name: 'Goa' })).json
    const t = add()
    const step = await put([t], id)
    const edit = (await call('PATCH', '/transactions', { ids: [t], patch: { description: 'Cab' } })).json.group
    expect((await call('GET', `/transactions?chapter=${id}`)).json.rows[0]).toMatchObject({ collection_id: id, category_id: 'travel', description: 'Cab' })
    await call('POST', '/undo', { group: edit })
    await call('POST', '/undo', { group: step })
    expect((await call('GET', `/chapters/${id}`)).json.count).toBe(0)
  })
  it('undoes a change recorded before groups existed', () => {
    const { db, add } = start()
    const t = add({ payee: 'New' })
    const before = db.prepare('SELECT * FROM transactions WHERE id = ?').get(t) as Record<string, unknown>
    delete before.collection_id
    db.prepare('DELETE FROM transaction_history').run()
    db.prepare("INSERT INTO transaction_history (group_id, transaction_id, action, before_json, after_json, at) VALUES ('g', ?, 'edit', ?, ?, 'x')").run(t, JSON.stringify({ ...before, payee: 'Old' }), JSON.stringify(before))
    undo(db, 'g')
    expect(db.prepare('SELECT payee, collection_id FROM transactions WHERE id = ?').get(t)).toEqual({ payee: 'Old', collection_id: null })
  })
  it('removes a group without losing payments, and undo brings both back', async () => {
    const { call, add, put } = start()
    const { id } = (await call('POST', '/chapters', { name: 'Goa' })).json
    await put([add(), add()], id)
    const { json } = await call('DELETE', `/chapters/${id}`)
    expect(json.changed).toBe(2)
    expect((await call('GET', '/chapters')).json).toEqual([])
    expect((await call('GET', '/transactions')).json.count).toBe(4)
    await call('POST', '/undo', { group: json.group })
    expect((await call('GET', '/chapters')).json[0]).toMatchObject({ id, count: 2 })
  })
  it('undo of a removal leaves the table of groups exactly as it was', async () => {
    const { db, call, add, put } = start()
    const table = () => db.prepare('SELECT * FROM collections ORDER BY id').all()
    const { id } = (await call('POST', '/chapters', { name: 'Goa' })).json
    await call('POST', '/chapters', { name: 'Other' })
    const t = add()
    await put([t, add()], id)
    const before = table()
    const { group } = (await call('DELETE', `/chapters/${id}`)).json
    expect(table()).not.toEqual(before)
    expect((await call('POST', '/undo', { group })).status).toBe(200)
    expect(table()).toEqual(before)
    await put([t], null)
    expect((await call('GET', '/chapters')).json.map((c: { name: string }) => c.name)).toEqual(expect.arrayContaining(['Goa', 'Other']))
  })
  it('checks names and groups', async () => {
    const { call, add } = start()
    const { id } = (await call('POST', '/chapters', { name: 'Goa' })).json
    expect((await call('POST', '/chapters', { name: 'goa' })).status).toBe(409)
    expect((await call('POST', '/chapters', { name: ' ' })).status).toBe(400)
    await call('DELETE', `/chapters/${id}`)
    expect((await call('POST', '/chapters', { name: 'Goa' })).json.id).toBe(id)
    expect((await call('GET', '/chapters/99')).status).toBe(404)
    expect((await call('PATCH', '/transactions', { ids: [add()], patch: { collection_id: 99 } })).json.error).toMatch(/chapter from the list/)
  })
})
