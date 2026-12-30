import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { explain, period } from '../../web/src/pages/home/compare.ts'
import { when } from '../../web/src/pages/plan/bills.ts'
import { grouped, pace, problemOf, sameAmount } from '../../web/src/pages/plan/goals.ts'

beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-30T10:00:00') }) })
afterEach(() => { vi.useRealTimers() })
const changes = (o: Record<string, number>) => Object.entries(o).map(([id, change]) => ({ id: id === 'none' ? null : id, change }))

test('a change is explained by one category, by two, or not at all', () => {
  expect(explain(changes({ dining: 80, house: 20 }))).toEqual(['dining'])
  expect(explain(changes({ dining: -80, house: -20, travel: 10 }))).toEqual(['dining'])
  expect(explain(changes({ dining: 40, house: 35, travel: 25 }))).toEqual(['dining', 'house'])
  expect(explain(changes({ dining: 30, house: 25, travel: 25, hobbies: 20 }))).toEqual([])
  expect(explain(changes({ dining: 0, house: 0 }))).toEqual([])
  expect(explain([])).toEqual([])
})
test('nothing is named when moves both ways nearly cancel, or when the cause has no category', () => {
  expect(explain(changes({ dining: 100, travel: -90 }))).toEqual([])
  expect(explain(changes({ dining: 100, travel: -50 }))).toEqual(['dining'])
  expect(explain(changes({ none: 80, dining: 20 }))).toEqual([])
  expect(explain(changes({ dining: 45, none: 40, travel: 15 }))).toEqual([])
})
test('a month that is not over is compared with the same days', () => {
  expect(period('2026-12', '2026-12-30')).toMatchObject({ partial: true, to: '2026-12-30', prevFrom: '2026-11-01', prevTo: '2026-11-30' })
  expect(period('2026-03', '2026-03-31')).toMatchObject({ partial: false, prevTo: '2026-02-28' })
  expect(period('2026-03', '2026-03-30')).toMatchObject({ partial: true, prevTo: '2026-02-28' })
  expect(period('2026-02', '2026-12-30')).toMatchObject({ partial: false, to: '2026-02-28', prevTo: '2026-01-31' })
})

test('the even pace sets fixed costs apart, as the server does', () => {
  const cost = (amount: number, paid: string | null, category_id = 'house') => ({ name: 'x', person_id: 1, category_id, amount, paid, varies: false, late: false })
  const plan = { final: false, asOf: '2026-12-10', daysLeft: 21, fixed: [cost(400, '2026-12-03'), cost(290, null), cost(100, null, 'travel')] }
  const goal = { type: 'limit' as const, category_id: 'house', amount: 1000, actual: 500 }
  expect(pace(plan, goal)).toBeCloseTo(400 + 310 * (10 / 31))
  expect(pace(plan, { ...goal, category_id: null })).toBeCloseTo(400 + 210 * (10 / 31))
  expect(pace(plan, { ...goal, amount: 600 })).toBeUndefined()
  expect(pace(plan, { ...goal, actual: 1001 })).toBeUndefined()
  expect(pace(plan, { ...goal, type: 'invest', category_id: null })).toBeUndefined()
  expect(pace({ ...plan, final: true }, goal)).toBeUndefined()
  expect(pace({ ...plan, asOf: null }, goal)).toBeUndefined()
})

test('two ways to write an amount are the same goal, and no goal is not', () => {
  for (const [a, b] of [['262500', '2,62,500'], ['1250.5', '1,250.50'], ['', ' '], ['12x', '12x']]) expect(sameAmount(a, b)).toBe(true)
  for (const [a, b] of [['262500', '262501'], ['', '1'], ['12x', '12y'], ['0', ''], ['12x', '']]) expect(sameAmount(a, b)).toBe(false)
})
test('amounts are grouped when not being edited, and what cannot be read stays as typed', () => {
  for (const [typed, shown] of [['262500', '2,62,500'], ['2,62,500', '2,62,500'], ['1250.5', '1,250.50'], ['', ''], ['12x', '12x'], ['0', '0']]) expect(grouped(typed)).toBe(shown)
  expect(['', ' ', '262500', '2,62,500'].map(problemOf)).toEqual(['', '', '', ''])
  expect(problemOf('0')).toMatch(/more than 0/)
  expect(problemOf('12x')).toMatch(/not a valid amount/)
})

test('the date of a bill in words, never calling it missed', () => {
  expect(when({ next: '2027-01-03', seen: '2026-12-30' })).toBe('3 Jan, in 4 days')
  expect(when({ next: '2026-12-30', seen: '2026-12-30' })).toBe('Today, 30 Dec')
  expect(when({ next: '2026-12-31', seen: '2026-12-30' })).toBe('Tomorrow, 31 Dec')
  expect(when({ next: '2027-01-28', seen: '2026-12-30' })).toBe('28 Jan')
  expect(when({ next: '2027-12-01', seen: '2026-12-30' })).toBe('1 Dec 2027')
  expect(when({ next: '2026-12-21', seen: '2026-12-19' })).toBe('Due 21 Dec, records for this account stop on 19 Dec')
  expect(when({ next: '2026-12-27', seen: '2026-12-28' })).toBe('Due 27 Dec, not seen yet')
})
