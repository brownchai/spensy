import { expect, test } from 'vitest'
import { effectOf } from '../../shared/report.ts'

test('one payment that becomes a transfer leaves spending or income', () => {
  expect(effectOf([{ from: 'expense', to: 'transfer', amount: 5000 }])).toEqual({ spending: -5000, income: 0 })
  expect(effectOf([{ from: 'income', to: 'transfer', amount: 70000 }])).toEqual({ spending: 0, income: -70000 })
  // A refund was taking 300 off spending, so without it spending is 300 higher.
  expect(effectOf([{ from: 'refund', to: 'transfer', amount: 300 }])).toEqual({ spending: 300, income: 0 })
})
test('both sides of a match add up', () => {
  // Moved: 5000 was counted as spent on one side and as income on the other.
  expect(effectOf([{ from: 'expense', to: 'transfer', amount: 5000 }, { from: 'income', to: 'transfer', amount: 5000 }])).toEqual({ spending: -5000, income: -5000 })
  // A share: the income becomes a refund, so household spending drops by it too.
  expect(effectOf([{ from: 'expense', to: 'expense', amount: 5000 }, { from: 'income', to: 'refund', amount: 5000 }])).toEqual({ spending: -5000, income: -5000 })
  expect(effectOf([{ from: 'expense', to: 'transfer', amount: 900 }, { from: 'refund', to: 'transfer', amount: 900 }])).toEqual({ spending: 0, income: 0 })
})
test('what stays the same, or is not counted, changes nothing', () => {
  expect(effectOf([])).toEqual({ spending: 0, income: 0 })
  expect(effectOf([{ from: 'expense', to: 'expense', amount: 1 }, { from: 'transfer', to: 'investment', amount: 2 }])).toEqual({ spending: 0, income: 0 })
})
