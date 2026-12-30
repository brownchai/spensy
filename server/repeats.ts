import { createHash } from 'node:crypto'
import type { MiddlewareHandler } from 'hono'
import { z } from 'zod'

const KEEP = 500, FOR = 10 * 60_000
interface Answer { status: number; type: string; text: string }
interface Request { what: string; answer: Promise<Answer>; /** When it was answered. */ at?: number }

/**
 * Runs each change once. The app gives a change an `x-request-id` and sends it again if no answer came. The second one gets the answer
 * of the first, a refusal too, and waits for it if the first is still running. Answers are kept in memory: the last 500, and all of
 * the last ten minutes. Without an id, as from a script, every request runs.
 */
export function answerOnce(): MiddlewareHandler {
  const requests = new Map<string, Request>()
  return async (c, next) => {
    const given = c.req.header('x-request-id')
    if (given === undefined || c.req.method === 'GET' || c.req.method === 'HEAD') return next()
    if (!z.uuid().safeParse(given).success) return c.json({ error: 'The request id is not valid.' }, 400)
    const id = given.toLowerCase(), url = new URL(c.req.url)
    const what = createHash('sha256').update(JSON.stringify([c.req.method, url.pathname, url.search, await c.req.text()])).digest('hex')
    const before = requests.get(id)
    if (before) {
      if (before.what !== what) return c.json({ error: 'This request id was already used for another change. Nothing was saved.' }, 409)
      const a = await before.answer
      return c.body(a.text, a.status as 200, { 'content-type': a.type })
    }
    const { promise, resolve } = Promise.withResolvers<Answer>()
    const request: Request = { what, answer: promise }
    requests.set(id, request)
    let answer: Answer = { status: 500, type: 'application/json', text: JSON.stringify({ error: 'Something went wrong. Nothing was saved.' }) }
    try {
      await next()
      answer = { status: c.res.status, type: c.res.headers.get('content-type') ?? 'application/json', text: await c.res.clone().text() }
    } finally {
      request.at = Date.now()
      resolve(answer)
      // The oldest come first.
      for (const [old, r] of requests) { if (requests.size <= KEEP || r.at === undefined || r.at > Date.now() - FOR) break; requests.delete(old) }
    }
  }
}
