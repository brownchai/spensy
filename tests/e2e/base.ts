import { expect, test, type Page } from '@playwright/test'
import { fork, type ChildProcess } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export { expect, test }

// Each file has its own app, port and records, so the files run at the same time and each also runs alone.
// The ports are 1000 apart, so that copies with neighbouring SPENSY_E2E_PORTs do not meet.
const FILES = ['home', 'records', 'plan', 'reports', 'welcome'] as const
const first = Number(process.env.SPENSY_E2E_PORT ?? 4821)
const ports = FILES.map((_, i) => first + i * 1000)
if (!Number.isInteger(first) || first < 1024 || ports.at(-1)! > 65535) throw new Error('SPENSY_E2E_PORT must be a port number between 1024 and 61535')
if (ports.includes(4830)) throw new Error('SPENSY_E2E_PORT would use port 4830, where your real records are')

let problems: string[] = []
/** Drops browser errors that a test caused on purpose: all of them, or those with this text. */
export const forget = (text = '') => { problems = problems.filter(p => !p.includes(text)) }

/** Call once at the top of a test file. Its tests run in order and share the records. */
export function startApp(file: (typeof FILES)[number]) {
  const port = ports[FILES.indexOf(file)]
  let server: ChildProcess | undefined
  test.describe.configure({ mode: 'serial' })
  test.use({ baseURL: `http://127.0.0.1:${port}` })

  test.beforeAll(async () => {
    const env = { ...process.env, SPENSY_PORT: String(port), SPENSY_E2E_EMPTY: file === 'welcome' ? '1' : '', SPENSY_DATA_DIR: join(tmpdir(), `spensy-e2e-${port}-${process.pid}`) }
    const child = server = fork(join(import.meta.dirname, 'server.ts'), { env, execArgv: [], stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
    let said = ''
    await new Promise<void>((ready, fail) => {
      // Its own words, not an answer on the port: that could come from another app.
      child.stdout!.on('data', d => { said += d; if (said.includes('is running at')) ready() })
      child.stderr!.on('data', d => { said += d; process.stderr.write(d) })
      child.on('error', fail)
      child.on('exit', () => fail(new Error(`The app for ${file} did not start on port ${port}.\n${said}`)))
    })
  })
  test.afterAll(async () => {
    if (!server || server.exitCode !== null || server.signalCode !== null) return
    const stopped = new Promise(done => server!.once('exit', done))
    server.disconnect()
    await stopped
  })

  test.beforeEach(async ({ page }) => {
    await page.clock.install({ time: TODAY })
    // A sheet that closes takes its entry out of the history, which ends a few milliseconds later and would cancel a new page load.
    // No person is that fast, and the app itself never loads a whole page.
    const goto = page.goto.bind(page)
    page.goto = async (...to) => { if (page.url().startsWith('http')) await page.evaluate(settled); return goto(...to) }
    problems = []
    page.on('pageerror', e => problems.push(e.message))
    page.on('console', m => { if (m.type() === 'error') problems.push(m.text()) })
  })
  test.afterEach(() => expect(problems).toEqual([]))
}
async function settled() {
  const frame = () => new Promise(done => requestAnimationFrame(done))
  await frame(); await frame()
  for (let i = 0; i < 60 && history.state?.layer && !document.querySelector('dialog[open]'); i++) await frame()
}
// The same day every time, so that dates look the same whenever the tests run. Dates in 2026 are shown without the year.
const TODAY = new Date('2026-03-10T10:00:00')

export const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text })
/** A row of a named list. */
export const inList = (page: Page, list: string, text: string) => page.getByRole('list', { name: list, exact: true }).getByRole('listitem').filter({ hasText: text })
/** A payment in a list. */
export const item = (page: Page, text: string) => page.getByRole('main').getByRole('listitem').filter({ hasText: text })

/** Changes records without the screen, to prepare a test. */
export async function send<T = unknown>(page: Page, method: 'POST' | 'PUT' | 'PATCH', path: string, data: object = {}): Promise<T> {
  const answer = await page.request.fetch(`/api${path}`, { method, data })
  expect(answer.ok(), `${method} ${path}`).toBe(true)
  return answer.json()
}
/** The next change sent to this path is saved, but its answer never arrives. The list fills with the request ids that were sent. */
export async function loseAnswer(page: Page, path: string | RegExp) {
  const sent: string[] = []
  await page.route(path, async r => {
    if (r.request().method() === 'GET') return r.fallback()
    sent.push(r.request().headers()['x-request-id'] ?? 'none')
    if (sent.length > 1) return r.fallback()
    await r.fetch()
    await r.abort()
    forget('ERR_FAILED')
  })
  /** It was sent twice, as one request. */
  return async () => { expect(sent).toHaveLength(2); expect(sent[1]).toBe(sent[0]); forget('ERR_FAILED'); await page.unroute(path) }
}
/** Accepts the two suggestions the records start with: money moved to Ravi, and the Croma refund. */
export async function matchAll(page: Page) {
  const { transfers, refunds } = await (await page.request.get('/api/matches')).json()
  const choices = [...transfers.map((t: { choice: object }) => t.choice), ...refunds.map((r: { refund: { id: string }; purchases: { id: string }[] }) => ({ type: 'refund', refund: r.refund.id, purchase: r.purchases[0].id }))]
  expect(choices).toHaveLength(2)
  await send(page, 'POST', '/matches', { choices })
}
