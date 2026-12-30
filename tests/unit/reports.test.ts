import { expect, test } from 'vitest'
import { netBy, type ReportRow } from '../../shared/report.ts'
import type { Transaction } from '../../shared/types.ts'
import { scaleTicks } from '../../web/src/charts.tsx'
import { monthName, showDate, showMonth } from '../../web/src/api.ts'
import { average, fundName, isCategoryWord, isUnfinished, periodMonths, takeOut, tripOf, weekOf, withoutName } from '../../web/src/pages/reports/figures.ts'
import { jump, perUnit, priceAges, times } from '../../web/src/pages/reports/prices.ts'

const pay = (date: string, amount: number, o: Partial<Transaction> = {}) => ({ id: date + amount, date, amount_paise: amount, kind: 'expense', subkind: null, category_id: 'travel', person_id: 1, payee: 'x', ...o }) as Transaction

test('periods end at the latest month with records and never start before the first', () => {
  const of = (p: Parameters<typeof periodMonths>[0], from: string | null = null, to: string | null = null) => periodMonths(p, '2025-10', '2026-12', from, to)
  expect(of('latest')).toEqual({ from: '2026-12', to: '2026-12' })
  expect(of('6')).toEqual({ from: '2026-07', to: '2026-12' })
  expect(of('year')).toEqual({ from: '2026-01', to: '2026-12' })
  expect(of('all')).toEqual({ from: '2025-10', to: '2026-12' })
  expect(of('custom', '2026-05', '2026-02')).toEqual({ from: '2026-02', to: '2026-05' })
  expect(of('custom', 'nonsense', '2030-01')).toEqual({ from: '2025-10', to: '2026-12' })
  expect(periodMonths('6', '2026-11', '2026-12', null, null).from).toBe('2026-11')
})
test('an average leaves out a month that is not finished', () => {
  expect(isUnfinished('2026-12', '2026-12-30')).toBe(false)
  expect(isUnfinished('2026-12', '2026-12-10')).toBe(true)
  expect(isUnfinished('2026-11', '2026-12-10')).toBe(false)
  const value = (m: string) => ({ '2026-10': 10, '2026-11': 20, '2026-12': 1 })[m]!
  expect(average(['2026-10', '2026-11', '2026-12'], '2026-12-05', value)).toBe(15)
  expect(average(['2026-11', '2026-12'], '2026-12-05', value)).toBeNull()
})
test('taking payments out is exact, refunds included', () => {
  const rows: ReportRow[] = [{ period: '2026-01', kind: 'expense', subkind: null, category_id: 'travel', person_id: 1, total: 1000, count: 3 }, { period: '2026-01', kind: 'refund', subkind: null, category_id: 'travel', person_id: 1, total: 100, count: 1 }]
  const left = takeOut(rows, [pay('2026-01-05', 333), pay('2026-01-29', 100, { kind: 'refund' })], d => d.slice(0, 7))
  expect(netBy(left, r => r.period === '2026-01')).toBe(667)
  expect(['2026-01-07', '2026-01-08', '2026-01-28', '2026-01-31'].map(weekOf)).toEqual(['1', '2', '4', '4'])
})
test('a trip is the run of days away: bookings before and refunds after stay out of the cost per day', () => {
  const rows = [pay('2026-07-19', 9000), ...['2026-10-01', '2026-10-02', '2026-10-04'].flatMap(d => [pay(d, 100), pay(d, 50)]), pay('2026-11-09', 20, { kind: 'refund' })]
  expect(tripOf(rows)).toEqual({ from: '2026-10-01', to: '2026-10-04', days: 4, during: 450, before: 9000, after: -20 })
})
test('no cost per day for a house, a shopping list or payments spread over months', () => {
  expect(tripOf([])).toBeNull()
  expect(tripOf([pay('2026-12-14', 5), pay('2026-12-15', 5, { kind: 'investment', category_id: null })])).toBeNull()
  expect(tripOf([pay('2026-12-14', 5, { category_id: 'house' }), pay('2026-12-15', 5, { category_id: 'house' })])).toBeNull()
  expect(tripOf([pay('2026-01-14', 5), pay('2026-03-15', 5), pay('2026-05-15', 5)])).toBeNull()
})
test('fund names are easier to read, and short forms and symbols stay', () => {
  expect(fundName('HDFC BSE SENSEX INDEX FUND - DIRECT PLAN')).toBe('HDFC BSE Sensex Index Fund – Direct Plan')
  expect(fundName('MOTILAL OSWAL NASDAQ 100 FUND OF FUND')).toBe('Motilal Oswal NASDAQ 100 Fund of Fund')
  expect(fundName('NIFTYBEES')).toBe('NIFTYBEES')
  expect(fundName('My own Fund')).toBe('My own Fund')
})
test('a chart scale has round steps and always includes zero', () => {
  expect(scaleTicks(0, 1_104_694_00)).toEqual([0, 250_000_00, 500_000_00, 750_000_00, 1_000_000_00, 1_250_000_00])
  expect(scaleTicks(-82_781_00, 750_000_00)[0]).toBeLessThanOrEqual(-82_781_00)
  expect(scaleTicks(0, 0)[0]).toBe(0)
})

test('prices are called current only when every one is recent', () => {
  const at = (as_of: string, value = 100, n = 1) => Array.from({ length: n }, () => ({ as_of, value }))
  const say = (...l: ReturnType<typeof at>[]) => priceAges(l.flat(), '2026-12-30')
  expect(say(at('2026-12-30', 100, 3))).toMatchObject({ text: 'Prices are from today, so they are current.', current: true, outdated: false })
  expect(say(at('2026-12-30'), at('2026-12-26')).text).toBe('Prices are from 26 to 30 Dec, so they are current.')
  expect(say(at('2026-07-09'), at('2026-07-12'))).toMatchObject({ text: 'Prices are from 9 to 12 Jul, over 5 months old.', current: false, outdated: true, since: '2026-07-12' })
  expect(say(at('2026-12-30', 20, 2), at('2026-07-09', 60, 14), at('2026-07-12', 120)))
    .toMatchObject({ text: '2 of 17 prices are from today. The other 15 are over 5 months old, and are 96% of the value.', current: false, outdated: true, since: '2026-07-12' })
  expect(say(at('2026-12-28'), at('2026-12-18')).text).toBe('1 of 2 prices is from the last 7 days. The other one is 12 days old, and is 50% of the value.')
  // One tiny old holding: still not all current, but the figure as a whole is not old.
  expect(say(at('2026-12-30', 1000, 3), at('2026-07-09', 1))).toMatchObject({ current: false, outdated: false, since: '2026-12-30' })
  expect(say(at('2026-12-30'), at('2026-12-18'), at('2026-07-09')).text).toContain('The other 2 are 12 days to 5 months old')
})
test('a total typed as a price stands out, and gives the price it stands for', () => {
  expect(jump(100, 250)).toBeNull()
  expect(jump(100, 301)).toBeCloseTo(3.01)
  expect(jump(100, 30)).toBeCloseTo(0.3)
  expect(jump(100, 0)).toBe(0)
  expect(jump(0, 50)).toBeNull()
  expect([times(6784.8), times(4.52), times(0.3), times(0)]).toEqual(['6,785 times', '4.5 times', 'only 30% of', 'less than 1% of'])
  expect(perUnit(1600, 10, 150)).toBe(160)
  expect(perUnit(1600, 1, 150)).toBeNull()
  expect(perUnit(99999, 10, 150)).toBeNull()
})
test('months have one short and one long form', () => {
  expect([showMonth('2025-09'), showMonth('2025-09', 'short'), showDate('2025-09-05'), monthName('2025-09', 'short')]).toEqual(['September 2025', 'Sep 2025', '5 Sep 2025', 'Sep 2025'])
})
test('a chapter does not repeat its name, and a category word is not a payee', () => {
  expect(withoutName('Hotel (Goa) (Goa trip)', 'Goa trip')).toBe('Hotel (Goa)')
  expect(withoutName('Flat (A+B)', 'A+B')).toBe('Flat')
  expect(withoutName('Hotel (Goa trip)')).toBe('Hotel (Goa trip)')
  const labels = ['Dining & Entertainment', 'Travel']
  expect(['travel', 'Dining', 'Dining & Entertainment'].every(p => isCategoryWord(p, labels))).toBe(true)
  expect(['Travel Hub', 'Uber', ''].some(p => isCategoryWord(p, labels))).toBe(false)
})
