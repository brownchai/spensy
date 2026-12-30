import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { describe as describePayment, showDate, showDay } from '../../web/src/api.ts'

const shown = (payee: string, description: string) => describePayment({ payee, description })
beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-30T10:00:00') }) })
afterEach(() => { vi.useRealTimers() })

test('a description that is the payee again is hidden', () => {
  for (const [payee, description] of [['Coffee World', 'Coffee World'], ['Coffee World', ' coffee-world. '], ['BookMyShow', 'Book My Show'], ['Lakshmi', 'Lakshmi (UPI Transfer)'], ['Lakshmi', 'LAKSHMI (UPI)'], ['Zomato', ''], ['कॉफ़ी', 'कॉफ़ी']]) expect(shown(payee, description)).toBe('')
})
test('anything that adds something stays, word for word', () => {
  for (const [payee, description] of [['District Movies', 'District Movie'], ['Meera', 'Meera (Transfer)'], ['Lakshmi', 'Lakshmi (UPI Transfer) (Goa trip)'], ['Texas Instruments', 'Texas Instruments – Salary (Dec 2026)'], ['Rent', 'UPI'], ['Zomato', 'Birthday dinner'], ['Zepto', 'Zepto UPI Transfer']]) expect(shown(payee, description)).toBe(description)
})
test('dates drop the year only when it is this year', () => {
  expect(showDate('2026-12-30')).toBe('30 Dec')
  expect(showDate('2025-12-30')).toBe('30 Dec 2025')
  expect(showDate('2027-01-03')).toBe('3 Jan 2027')
  expect(showDate('2026-12-30', { year: true })).toBe('30 Dec 2026')
})
test('days in a list', () => {
  expect(showDay('2026-12-30')).toBe('Today')
  expect(showDay('2026-12-29')).toBe('Yesterday')
  expect(showDay('2026-12-23')).toBe('Wed 23 Dec')
  expect(showDay('2026-12-31')).toBe('Thu 31 Dec')
  expect(showDay('2025-12-30')).toBe('Tue 30 Dec 2025')
})
