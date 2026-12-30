import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { now, UserError, type DB } from './db.ts'
import { get, linkedTo, set } from './ledger.ts'
import { suggest } from './imports.ts'
import { effectOf } from '../shared/report.ts'
import { daysBetween, hasWords, plain } from '../shared/text.ts'
import type { Account, Effect, MatchChoice, Person, Suggestions, Transaction } from '../shared/types.ts'

export const matchChoice = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('transfer'), from: z.string(), to: z.string() }),
  z.strictObject({ type: z.literal('share'), from: z.string(), to: z.string() }),
  z.strictObject({ type: z.literal('refund'), refund: z.string(), purchase: z.string() }),
  z.strictObject({ type: z.literal('single'), id: z.string() })
])

type Target = Partial<Pick<Transaction, 'kind' | 'subkind' | 'category_id' | 'linked_transaction_id' | 'review_reason'>>

/** What each choice does to its rows. Previews and saving both use this, so they always agree. */
function plan(db: DB, m: MatchChoice): [Transaction, Target][] {
  if (m.type === 'single') return [[get(db, m.id), { kind: 'transfer', subkind: 'between_us', category_id: null, review_reason: null }]]
  if (m.type === 'refund') {
    const refund = get(db, m.refund), purchase = get(db, m.purchase)
    return [
      [purchase, { kind: 'expense', subkind: null }],
      [refund, { kind: 'refund', subkind: null, category_id: purchase.category_id ?? refund.category_id, linked_transaction_id: purchase.id, review_reason: null }]
    ]
  }
  const from = get(db, m.from), to = get(db, m.to)
  if (m.type === 'share') {
    const category_id = from.category_id ?? to.category_id ?? suggest(db, from.payee, from.description)?.category_id ?? null
    return [
      [from, { kind: 'expense', subkind: null, category_id, review_reason: null }],
      [to, { kind: 'refund', subkind: null, category_id, linked_transaction_id: from.id, review_reason: null }]
    ]
  }
  const card = [from, to].some(t => t.subkind === 'credit_card_repayment')
  const target: Target = { kind: 'transfer', subkind: card ? 'credit_card_repayment' : 'between_us', category_id: null, review_reason: null }
  return [[from, target], [to, { ...target, linked_transaction_id: from.id }]]
}

const effect = (rows: [Transaction, Target][]): Effect => effectOf(rows.map(([t, target]) => ({ from: t.kind, to: target.kind ?? t.kind, amount: t.amount_paise })))

function check(db: DB, m: MatchChoice) {
  const rows = plan(db, m).map(([t]) => t)
  if (rows.some(t => t.deleted_at)) throw new UserError('One of these is in the Trash. Restore it first.', 409)
  if (m.type === 'single') {
    if (linkedTo(db, rows[0]).length) throw new UserError('This is already matched.', 409)
    return
  }
  const [a, b] = rows
  if (a.id === b.id) throw new UserError('Choose two different transactions.')
  if (m.type === 'refund') {
    if (b.linked_transaction_id) throw new UserError('This refund is already matched.', 409)
    if (linkedTo(db, b).length || a.linked_transaction_id) throw new UserError('One of these is already matched to something else.', 409)
    if (a.kind !== 'expense') throw new UserError('A refund can only be matched to an expense.')
    return // the ledger checks that refunds do not exceed the purchase
  }
  if (a.amount_paise !== b.amount_paise) throw new UserError('Both sides must be the same amount.')
  if (a.account_id === b.account_id) throw new UserError('Both sides are in the same account.')
  if (m.type === 'share' && a.person_id === b.person_id) throw new UserError('A share is between two people.')
  if (rows.some(t => linkedTo(db, t).length)) throw new UserError('One of these is already matched.', 409)
}

/** Save one or many matches as a single step that can be undone. */
export function applyMatches(db: DB, choices: MatchChoice[]) {
  const group = randomUUID()
  db.transaction(() => {
    for (const m of choices) {
      check(db, m)
      for (const [t, target] of plan(db, m)) set(db, group, 'match', t.id, target)
    }
  })()
  return { group, changed: choices.length }
}

export function unmatch(db: DB, id: string) {
  const group = randomUUID()
  return db.transaction(() => {
    const t = get(db, id)
    const pointing = [t, ...linkedTo(db, t)].filter(x => x.linked_transaction_id && (x.id === id || x.linked_transaction_id === id))
    if (!pointing.length) throw new UserError('This is not matched to anything.', 409)
    for (const x of pointing) set(db, group, 'unmatch', x.id, { linked_transaction_id: null })
    return { group, changed: pointing.length }
  })()
}

const pairKey = (a: string, b: string) => `pair:${[a, b].sort().join('|')}`
export const dismissKey = z.string().regex(/^(pair|refund|single):.+/).max(300)
export function dismiss(db: DB, key: string, dismissed: boolean) {
  if (dismissed) db.prepare('INSERT INTO match_dismissals VALUES (?, ?) ON CONFLICT DO NOTHING').run(key, now())
  else db.prepare('DELETE FROM match_dismissals WHERE key = ?').run(key)
}

const GENERIC = new Set(('refund refunds refunded received paid payment transfer upi neft imps credit debit card bank misc unknown reversal return returned returns split adj adjustment ' +
  'gpay phonepe paytm cred and for the from via with online india private limited pvt ltd bill bills fee fees service services shopping dining food delivery travel cab groceries wallet ' +
  'kumar singh sharma gupta agarwal srivastava booking cafe tix expense use double office trip').split(' '))

/** Everything worth asking about, clearest first. Nothing changes until the user agrees. */
export function suggestions(db: DB): Suggestions {
  const people = db.prepare('SELECT * FROM people').all() as Person[]
  const accounts = new Map((db.prepare('SELECT * FROM accounts').all() as Account[]).map(a => [a.id, a]))
  const all = db.prepare('SELECT * FROM transactions WHERE deleted_at IS NULL ORDER BY date, id').all() as Transaction[]
  const dismissed = new Set(db.prepare('SELECT key FROM match_dismissals').pluck().all() as string[])
  const targets = new Map<string, number>()
  for (const t of all) if (t.linked_transaction_id) targets.set(t.linked_transaction_id, (targets.get(t.linked_transaction_id) ?? 0) + t.amount_paise)

  const firstName = new Map(people.map(p => [p.id, plain(p.name).split(' ')[0]]))
  const bankWord = new Map([...accounts.values()].map(a => [a.id, plain(a.name).split(' ')[0]]))
  const skip = new Set([...GENERIC, ...firstName.values(), ...bankWord.values()])
  const text = new Map(all.map(t => [t.id, plain(`${t.payee} ${t.description}`)]))
  const words = (t: Transaction) => new Set(text.get(t.id)!.split(' ').filter(w => w.length > 2 && !/\d/.test(w) && !skip.has(w)))
  const isSelf = (t: Transaction) => /\bself (bank )?transfer\b/.test(text.get(t.id)!)
  const namesOther = (t: Transaction) => people.some(p => p.id !== t.person_id && hasWords(text.get(t.id)!, firstName.get(p.id)!))
  const isCardPayment = (t: Transaction) => t.subkind === 'credit_card_repayment'
  const open = all.filter(t => !t.linked_transaction_id && !targets.has(t.id) && t.subkind !== 'salary' && t.kind !== 'investment')

  // Money that moved: same amount, two accounts, at most three days apart, and words that say so.
  type Pair = { from: Transaction; to: Transaction; score: number; gap: number; share: boolean }
  const pairs: Pair[] = []
  for (const g of Map.groupBy(open, t => t.amount_paise).values()) {
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
      const a = g[i], b = g[j], gap = daysBetween(a.date, b.date)
      if (gap > 3) break
      if (a.account_id === b.account_id || (a.kind === b.kind && (a.kind === 'expense' || a.kind === 'refund'))) continue
      if (dismissed.has(pairKey(a.id, b.id))) continue
      const cross = a.person_id !== b.person_id
      let score = 0, sharedWord = false
      if (isCardPayment(a) !== isCardPayment(b)) continue
      if (isCardPayment(a)) {
        if (accounts.get(a.account_id)!.kind === accounts.get(b.account_id)!.kind) continue
        score = 5
      } else if (cross) {
        if (isSelf(a) || isSelf(b)) continue
        score = (namesOther(a) ? 2 : 0) + (namesOther(b) ? 2 : 0)
        // Two banks only: the same shop on both people's cards is two purchases, not a share.
        sharedWord = [a, b].every(t => canSpend(t) && accounts.get(t.account_id)!.kind === 'bank') && [...words(a)].some(w => words(b).has(w))
        if (sharedWord) score = Math.max(score, 3)
      } else {
        if (namesOther(a) || namesOther(b)) continue
        const says = (t: Transaction, o: Transaction) => isSelf(t) || (/\btransfer\b/.test(text.get(t.id)!) && hasWords(text.get(t.id)!, bankWord.get(o.account_id)!))
        score = (says(a, b) ? 2 : 0) + (says(b, a) ? 2 : 0)
      }
      if (!score) continue
      if (score === 4) score = 5 // both sides name each other, so a day or two between them does not matter
      if (gap === 0) score++
      if (a.kind !== b.kind) score++
      const [from, to] = outgoing(a) >= outgoing(b) ? [a, b] : [b, a]
      const share = cross && ((from.kind === 'expense' && to.kind === 'refund') || [from, to].some(t => hasWords(text.get(t.id)!, 'rent')))
      pairs.push({ from, to, score, gap, share })
    }
  }
  function outgoing(t: Transaction) {
    const s = text.get(t.id)!
    return (t.kind === 'expense' ? 4 : t.kind === 'refund' ? -4 : 0) + (isCardPayment(t) ? (accounts.get(t.account_id)!.kind === 'bank' ? 4 : -4) : 0)
      + (/\btransfer to\b/.test(s) ? 1 : 0) - (/\bfrom\b|\breceived\b|\bcredit\b/.test(s) ? 1 : 0)
  }
  const used = new Set<string>()
  const transfers: Suggestions['transfers'] = []
  for (const p of pairs.sort((x, y) => y.score - x.score || x.gap - y.gap)) {
    if (used.has(p.from.id) || used.has(p.to.id)) continue
    used.add(p.from.id).add(p.to.id)
    const ids = { from: p.from.id, to: p.to.id }
    const choice: MatchChoice = { type: p.share ? 'share' : 'transfer', ...ids }
    const option = (c: MatchChoice) => ({ choice: c, effect: effect(plan(db, c)) })
    transfers.push({
      key: pairKey(ids.from, ids.to), clear: p.score >= 5, from: p.from, to: p.to, ...option(choice),
      other: p.from.person_id === p.to.person_id ? null : option({ type: p.share ? 'transfer' : 'share', ...ids })
    })
  }

  // Refunds: a purchase in the 90 days before, with the same merchant or the same unusual amount.
  const purchases = all.filter(t => t.kind === 'expense' && !t.linked_transaction_id && !used.has(t.id))
  const purchaseWords = new Map(purchases.map(p => [p.id, words(p)]))
  const refunds: Suggestions['refunds'] = []
  const claimed = new Set<string>()
  for (const r of open) {
    if (r.kind !== 'refund' || used.has(r.id) || dismissed.has(`refund:${r.id}`) || /cash ?back|reward/.test(text.get(r.id)!)) continue
    const mine = words(r)
    const found = purchases.flatMap(p => {
      const gap = daysBetween(p.date, r.date)
      if (gap < 0 || gap > 90 || p.amount_paise - (targets.get(p.id) ?? 0) < r.amount_paise) return []
      const exact = p.amount_paise === r.amount_paise, account = p.account_id === r.account_id
      const merchant = [...mine].some(w => purchaseWords.get(p.id)!.has(w))
      // Without a shared merchant, only an amount that is unlikely to repeat is convincing.
      if (!merchant && !(exact && account && gap <= 10 && r.amount_paise % 10_000 !== 0 && r.amount_paise > 10_000)) return []
      if (merchant && !exact && gap > 45) return []
      return [{ p, gap, clear: exact && merchant, score: (exact ? 4 : 0) + (merchant ? 3 : 0) + (account ? 1 : 0) - gap / 100 }]
    }).sort((a, b) => b.score - a.score).slice(0, 5)
    if (!found.length) continue
    const clear = found[0].clear && !found[1]?.clear && !claimed.has(found[0].p.id)
    if (clear) claimed.add(found[0].p.id)
    refunds.push({ key: `refund:${r.id}`, clear, refund: r, purchases: found.map(f => f.p) })
  }

  // Only one side was recorded, but its own words say it is a transfer.
  const singles = open.filter(t => (t.kind === 'income' || t.kind === 'expense') && !used.has(t.id) && !dismissed.has(`single:${t.id}`) && (
    isSelf(t) || /\bupi lite\b/.test(text.get(t.id)!) || (/\btransfer\b/.test(text.get(t.id)!) && namesOther(t))
  )).map(t => { const choice: MatchChoice = { type: 'single', id: t.id }; return { key: `single:${t.id}`, transaction: t, choice, effect: effect(plan(db, choice)) } })

  const newest = <T,>(date: (x: T) => string, list: (T & { clear?: boolean })[]) =>
    list.sort((a, b) => Number(b.clear ?? 0) - Number(a.clear ?? 0) || date(b).localeCompare(date(a)))
  return { transfers: newest(x => x.from.date, transfers), refunds: newest(x => x.refund.date, refunds), singles: newest(x => x.transaction.date, singles) }
}
const canSpend = (t: Transaction) => t.kind === 'expense' || t.kind === 'refund'

export const suggestionCount = (db: DB) => { const s = suggestions(db); return s.transfers.length + s.refunds.length + s.singles.length }

/** What one transaction is matched to, and what it could be matched to by hand. */
export function linksOf(db: DB, id: string, q: string) {
  const t = get(db, id)
  const links = linkedTo(db, t)
  if (links.length || t.deleted_at || q === '') return { links, options: [] as Transaction[] }
  const like = `%${q.trim().replace(/[\\%_]/g, '\\$&')}%`
  const match = "(payee LIKE @like ESCAPE '\\' OR description LIKE @like ESCAPE '\\')"
  const args = { id, like, amount: t.amount_paise, date: t.date, account: t.account_id }
  const free = `deleted_at IS NULL AND id <> @id AND linked_transaction_id IS NULL AND ${match}`
  const options = t.kind === 'refund'
    ? db.prepare(`SELECT * FROM transactions x WHERE ${free} AND kind = 'expense' AND date BETWEEN date(@date, '-1 year') AND date(@date, '+7 days')
        AND amount_paise - (SELECT coalesce(sum(amount_paise), 0) FROM transactions r WHERE r.linked_transaction_id = x.id) >= @amount
        ORDER BY amount_paise = @amount DESC, abs(julianday(date) - julianday(@date)) LIMIT 20`).all(args)
    : db.prepare(`SELECT * FROM transactions x WHERE ${free} AND amount_paise = @amount AND account_id <> @account AND kind <> 'investment'
        AND abs(julianday(date) - julianday(@date)) <= 31 AND NOT EXISTS (SELECT 1 FROM transactions r WHERE r.linked_transaction_id = x.id)
        ORDER BY abs(julianday(date) - julianday(@date)) LIMIT 20`).all(args)
  return { links, options: options as Transaction[] }
}
