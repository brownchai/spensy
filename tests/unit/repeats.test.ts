import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createApp } from '../../server/app.ts'
import type { DB } from '../../server/db.ts'
import { setup } from './helpers.ts'

let dir: string, db: DB, app: ReturnType<typeof createApp>
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'spensy-test-')); process.env.SPENSY_DATA_DIR = dir })
afterAll(() => rmSync(dir, { recursive: true }))
beforeEach(() => { db = setup(); app = createApp(db, 4830) })
const ID = '0b8f3f0e-3a51-4c0e-9a51-1f1f0c3c8a11'
const BILL = { name: 'Gym', words: 'gym fees', person_id: 1, kind: 'expense', every: 'month', status: 'active' }
const call = async (method: string, path: string, body: unknown = {}, headers: Record<string, string> = { 'x-request-id': ID }) => {
  const r = await app.request(path, { method, headers: { host: '127.0.0.1:4830', 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  return { status: r.status, json: await r.json(), headers: r.headers }
}
const bills = () => db.prepare('SELECT count(*) FROM recurring').pluck().get()

it('a repeat gets the same answer and does nothing', async () => {
  const first = await call('POST', '/api/recurring', BILL), again = await call('POST', '/api/recurring', BILL, { 'x-request-id': ID.toUpperCase() })
  expect(first.status).toBe(201)
  expect([again.status, again.json]).toEqual([201, first.json])
  expect(again.headers.get('content-type')).toBe(first.headers.get('content-type'))
  expect(again.headers.get('content-security-policy')).toBe(first.headers.get('content-security-policy'))
  expect(bills()).toBe(1)
  // Another press has another id, and scripts have none.
  await call('POST', '/api/recurring', BILL, { 'x-request-id': crypto.randomUUID() })
  await call('POST', '/api/recurring', BILL, {})
  await call('POST', '/api/recurring', BILL, {})
  expect(bills()).toBe(4)
})
it('two at the same instant run once, also when the work takes time', async () => {
  const both = await Promise.all([call('POST', '/api/recurring', BILL), call('POST', '/api/recurring', BILL)])
  expect(both[1].json).toEqual(both[0].json)
  expect(bills()).toBe(1)
  // Adding an import makes a backup first, so the repeat comes while it still runs.
  const { json: { id } } = await call('POST', '/api/imports', { name: 'x', data: { person: 'Asha', account: 'Axis Bank', transactions: [{ date: '2026-02-09', amount: 80, payee: 'Coffee', kind: 'expense' }] } }, {})
  const rows = db.prepare('SELECT id FROM import_rows WHERE batch_id = ?').pluck().all(id), run = { 'x-request-id': crypto.randomUUID() }
  const added = await Promise.all([1, 2, 3].map(() => call('POST', `/api/imports/${id}/commit`, { rows }, run)))
  expect(added.map(a => [a.status, a.json])).toEqual(added.map(() => [200, { added: 1 }]))
})
it('a refusal is repeated too', async () => {
  const first = await call('POST', '/api/recurring', { ...BILL, words: '' })
  expect(first.status).toBe(400)
  expect(await call('POST', '/api/recurring', { ...BILL, words: '' })).toMatchObject({ status: 400, json: first.json })
})
it('the same id for anything else is refused, and so is an id that is none', async () => {
  await call('POST', '/api/recurring', BILL)
  for (const [method, path, body] of [['POST', '/api/recurring', { ...BILL, name: 'Pool' }], ['POST', '/api/recurring?x=1', BILL], ['POST', '/api/chapters', BILL], ['PUT', '/api/recurring', BILL]] as const)
    expect((await call(method, path, body)).status, `${method} ${path}`).toBe(409)
  expect((await call('POST', '/api/recurring', BILL, { 'x-request-id': 'x' })).status).toBe(400)
  expect(bills()).toBe(1)
})
it('repeats are checked like everything else', async () => {
  await call('POST', '/api/recurring', BILL)
  expect((await call('POST', '/api/recurring', BILL, { 'x-request-id': ID, origin: 'https://evil.example' })).status).toBe(403)
  expect((await call('POST', '/api/recurring', BILL, { 'x-request-id': ID, host: 'evil.example' })).status).toBe(403)
  expect((await call('POST', '/api/recurring', BILL, { 'x-request-id': ID, 'content-type': 'text/plain' })).status).toBe(415)
})
it('remembers for ten minutes however many there are, and the last 500 for longer', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const many = (n: number) => Promise.all(Array.from({ length: n }, () => call('PUT', '/api/people/1', { name: 'Asha' }, { 'x-request-id': crypto.randomUUID() })))
    await call('POST', '/api/recurring', BILL)
    vi.setSystemTime(Date.now() + 60 * 60_000)
    await call('POST', '/api/recurring', BILL)
    expect(bills()).toBe(1)
    await many(600)
    const next = { 'x-request-id': crypto.randomUUID() }
    await call('POST', '/api/recurring', BILL, next)
    await many(600)
    await call('POST', '/api/recurring', BILL, next)
    expect(bills()).toBe(2)
    await call('POST', '/api/recurring', BILL) // the first one, long forgotten
    expect(bills()).toBe(3)
  } finally { vi.useRealTimers() }
})
