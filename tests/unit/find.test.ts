import { expect, test } from 'vitest'
import { nearPayees, parseSearch } from '../../web/src/find.ts'

const months = ['2025-10', '2025-12', '2026-01', '2026-02']
const parse = (text: string) => parseSearch(text, months, '2026-03')
const payees = ['Coffee World', 'Zomato', 'Starbucks', 'Starbucks Airport', 'BigBasket', 'Rent', 'Uber', 'Amazon Pay', 'Book My Show', 'Cent Store', 'Metro Card 12'].map((payee, i) => ({ payee, n: 20 - i }))
const near = (text: string) => nearPayees(text, payees)

test('a month, with or without its year', () => {
  expect(parse('october')).toMatchObject({ month: '2025-10', sure: true, rest: '' })
  expect(parse('Oct 2026')).toMatchObject({ month: '2026-10', monthText: 'Oct 2026', rest: '' })
  expect(parse('2025 dec')).toMatchObject({ month: '2025-12', sure: true, rest: '' })
  expect(parse('feb')).toMatchObject({ month: '2026-02', sure: false })
  // Not in the records: the last one there was, never one to come.
  expect(parse('march').month).toBe('2026-03')
  expect(parse('sept').month).toBe('2025-09')
})
test('a month with a payee or an amount', () => {
  expect(parse('october zomato')).toMatchObject({ month: '2025-10', rest: 'zomato', words: 'zomato', amount: undefined })
  expect(parse('zomato in oct 2025')).toMatchObject({ month: '2025-10', rest: 'zomato' })
  expect(parse('1570 dec')).toMatchObject({ month: '2025-12', rest: '1570', amount: 157000, words: '' })
  expect(parse('₹1,570.50 dec 2025 zomato')).toMatchObject({ month: '2025-12', amount: 157050, words: 'zomato' })
})
test('no month and no amount where there is none', () => {
  expect(parse('mayur')).toEqual({ month: undefined, sure: false, monthText: '', rest: 'mayur', amount: undefined, words: 'mayur' })
  expect(parse('decathlon').month).toBeUndefined()
  expect(parse('').rest).toBe('')
  expect(parse('10 20').amount).toBeUndefined()
})
test('misspelt payees', () => {
  expect(near('cofee wrld')).toEqual(['Coffee World'])
  expect(near('zomoto')).toEqual(['Zomato'])
  expect(near('starbuks')).toEqual(['Starbucks'])
  expect(near('strabucks airprot')).toEqual(['Starbucks Airport'])
  expect(near('big basket')).toEqual(['BigBasket'])
  expect(near('bookmyshwo')).toEqual(['Book My Show'])
  expect(near('amzon')).toEqual(['Amazon'])
})
test('no false hits', () => {
  // Short words must be exact, the first letter must fit, and every word must be found.
  for (const text of ['', 'ube', 'ubr', 'bent', 'pay', 'zomoto wrld', 'tomato', 'rental car', 'metro card 13', 'october', 'qqqq']) expect(near(text), text).toEqual([])
})
