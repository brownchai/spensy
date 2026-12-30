import { paiseToText, toPaise } from '../../shared/money.ts'
import { plain } from '../../shared/text.ts'

// What a search means: months, amounts, and near spellings of payees. Used by the global search; the search of Transactions can use it too.

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const monthNumber = (word: string) => { const w = word.toLowerCase(); return MONTHS.findIndex(m => w === m || w === m.slice(0, 3) || (w === 'sept' && m === 'september')) + 1 }
const YEAR = /^(19|20)\d\d$/

export interface Search {
  /** "2026-10" */ month?: string
  /** The month was written in full or with its year, so it can hardly be part of a name. */ sure: boolean
  /** The month as it was typed: "oct 2026" */ monthText: string
  /** Everything but the month: "zomato", "1570" */ rest: string
  /** In paise, if just one of the words of `rest` is an amount. */ amount?: number
  /** `rest` without that amount. */ words: string
}
/**
 * "october zomato", "oct 2026", "1570 dec". Without a year, a month is the latest one in the records, or else the last one there was.
 * `months` are the months with records and `now` is this month, both as "2026-10".
 */
export function parseSearch(text: string, months: string[], now: string): Search {
  const parts = text.trim().split(/\s+/).filter(Boolean)
  const at = parts.findIndex(p => monthNumber(p) > 0)
  let month: string | undefined, monthText = '', sure = false
  if (at >= 0) {
    const mm = String(monthNumber(parts[at])).padStart(2, '0')
    let from = at, to = at + 1
    const year = YEAR.test(parts[at + 1] ?? '') ? parts[to++] : YEAR.test(parts[at - 1] ?? '') ? parts[--from] : undefined
    month = `${year ?? months.filter(m => m.endsWith(`-${mm}`) && m <= now).sort().at(-1)?.slice(0, 4) ?? Number(now.slice(0, 4)) - Number(mm > now.slice(5))}-${mm}`
    monthText = parts.slice(from, to).join(' ')
    sure = Boolean(year) || parts[at].length > 3
    if (from > 0 && /^(in|of|from|during)$/i.test(parts[from - 1])) from--
    parts.splice(from, to - from)
  }
  const amounts = parts.map(p => { try { return /\d/.test(p) ? toPaise(p.replace(/^₹/, '')) : 0 } catch { return 0 } })
  const only = amounts.filter(Boolean).length === 1 ? amounts.findIndex(Boolean) : -1
  return { month, sure, monthText, rest: parts.join(' '), amount: only >= 0 ? amounts[only] : undefined, words: parts.filter((_, i) => i !== only).join(' ') }
}

/** From and to, in rupees, for payments of an amount. "1250" also means ₹1,250.40. */
export const amountRange = (paise: number) => ({ min: paiseToText(paise), max: paiseToText(paise % 100 ? paise : paise + 99) })

/** What `text` can mean when no payment has its words: an amount or a month apart from the words, the most exact reading first. */
export function readings(text: string, months: string[], now: string): { q: string; amount?: number; month?: string }[] {
  const { month, rest, amount, words } = parseSearch(text, months, now)
  return [...(amount ? [{ q: words, amount, month }] : []), ...(month ? [{ q: rest, month }] : [])]
}

/** Letters to add, leave out, change or swap to get from one word to the other. */
function edits(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + Number(a[i - 1] !== b[j - 1]))
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
  }
  return d[a.length][b.length]
}
/** How far two words are apart, or nothing if one is not the other misspelt. Up to three letters must be exact, and so must the first letter. */
function apart(typed: string, word: string) {
  if (typed === word) return 0
  if (typed.length < 4 || word.length < 4 || typed[0] !== word[0] || /\d/.test(typed)) return undefined
  const n = edits(typed, word)
  return n <= (Math.min(typed.length, word.length) < 8 ? 1 : 2) ? n : undefined
}

/** "Did you mean …?" The parts of payees that are spelt almost like `text`, the nearest first. Searching for one finds its payments. */
export function nearPayees(text: string, payees: { payee: string; n: number }[], most = 3): string[] {
  const typed = plain(text).split(' ').filter(Boolean)
  if (!typed.some(w => w.length >= 4)) return []
  const found = new Map<string, { text: string; far: number; n: number }>()
  for (const { payee, n } of payees) {
    const words = [...payee.matchAll(/[\p{L}\p{N}]+/gu)].map(m => ({ word: m[0].toLowerCase(), from: m.index, to: m.index + m[0].length }))
    if (!words.length) continue
    const near: { text: string; far: number }[] = []
    // Word by word, in the same order: "cofee wrld" is "Coffee World".
    for (let i = 0; i + typed.length <= words.length; i++) {
      const far = typed.map((w, k) => apart(w, words[i + k].word))
      if (far.every(x => x !== undefined)) near.push({ text: payee.slice(words[i].from, words[i + typed.length - 1].to), far: far.reduce((a, b) => a + b, 0) })
    }
    // Written as one word, or as several: "big basket" is "BigBasket".
    const whole = apart(typed.join(''), words.map(w => w.word).join(''))
    if (whole !== undefined) near.push({ text: payee.slice(words[0].from, words.at(-1)!.to), far: whole })
    const best = near.sort((a, b) => a.far - b.far)[0]
    if (!best || plain(best.text) === typed.join(' ')) continue
    const key = plain(best.text), same = found.get(key)
    found.set(key, same ? { text: same.text, far: Math.min(same.far, best.far), n: same.n + n } : { ...best, n })
  }
  return [...found.values()].sort((a, b) => a.far - b.far || b.n - a.n).slice(0, most).map(x => x.text)
}
