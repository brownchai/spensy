import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { createApp } from '../../server/app.ts'
import { openDb } from '../../server/db.ts'

const start = () => {
  const app = createApp(openDb(':memory:'), 4830)
  return async (method: string, path: string, body?: unknown) => {
    const r = await app.request(path, { method, headers: { host: '127.0.0.1:4830', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, json: await r.json() }
  }
}
it('a new copy starts empty and is set up once', async () => {
  const call = start()
  expect((await call('GET', '/api/bootstrap')).json.people).toEqual([])
  expect((await call('POST', '/api/setup', { people: [{ name: 'Asha', account: 'HDFC Bank' }, { name: 'asha', account: 'SBI' }] })).status).toBe(409)
  expect((await call('GET', '/api/bootstrap')).json.people).toEqual([])
  expect((await call('POST', '/api/setup', { people: [{ name: ' Asha ', account: 'HDFC Bank' }] })).status).toBe(201)
  expect((await call('POST', '/api/setup', { people: [{ name: 'Else', account: 'X' }] })).status).toBe(409)
  expect((await call('POST', '/api/people', { name: 'Ravi', account: 'SBI' })).status).toBe(201)
  expect((await call('POST', '/api/people', { name: 'Third', account: 'X' })).status).toBe(409)
  const { people, accounts } = (await call('GET', '/api/bootstrap')).json
  expect(people.map((p: { name: string }) => p.name)).toEqual(['Asha', 'Ravi'])
  expect(accounts).toHaveLength(2)
})
it('the instructions for an AI name the people and accounts, and their example can be imported', async () => {
  const call = start()
  await call('POST', '/api/setup', { people: [{ name: 'Asha', account: 'Axis Bank' }] })
  const { text } = (await call('GET', '/api/import-guide')).json
  expect(text).toContain('- Asha: Axis Bank')
  const example = JSON.parse(/```json\n([\s\S]*?)```/.exec(text)![1])
  expect((await call('POST', '/api/imports', { name: 'x', data: example })).status).toBeLessThan(300)
})
it('programs that open a new database at the same moment all succeed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'spensy-test-'))
  const open = `const { openDb } = await import(${JSON.stringify(pathToFileURL(join(import.meta.dirname, '../../server/db.ts')).href)}); openDb().close()`
  try {
    await Promise.all(Array.from({ length: 6 }, () => promisify(execFile)(process.execPath, ['--input-type=module', '-e', open], { env: { ...process.env, SPENSY_DATA_DIR: dir } })))
  } finally { rmSync(dir, { recursive: true }) }
})
