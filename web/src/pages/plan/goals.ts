import { paiseToText, toPaise } from '../../../../shared/money.ts'
import type { Goal, GoalPlan } from '../../../../shared/types.ts'

export type PlanGoal = GoalPlan['goals'][number]
export type GoalKey = Pick<Goal, 'type' | 'category_id'>
export const keyOf = (g: GoalKey) => `${g.type}|${g.category_id ?? ''}`
export const isTotal = (g: GoalKey) => g.type === 'limit' && !g.category_id
export const sum = (list: { amount: number }[]) => list.reduce((n, x) => n + x.amount, 0)

/**
 * Where spending would be today at an even pace, by the rule the server uses for "Spending fast": fixed costs that are paid,
 * plus the share of the days gone on what is left after all fixed costs. Bills still due are held back, not spent yet.
 * Nothing if the month is over or has no records, or if fixed costs leave no room.
 */
export function pace(plan: Pick<GoalPlan, 'final' | 'asOf' | 'daysLeft' | 'fixed'>, g: GoalKey & { amount: number; actual: number }): number | undefined {
  if (plan.final || !plan.asOf || g.type === 'invest' || g.actual > g.amount) return undefined
  const mine = plan.fixed.filter(f => !g.category_id || f.category_id === g.category_id)
  const paid = sum(mine.filter(f => f.paid)), room = g.amount - sum(mine)
  const day = Number(plan.asOf.slice(8))
  return room > 0 ? paid + (room * day) / (day + plan.daysLeft) : undefined
}

export const textOf = (goals: Goal[]) => Object.fromEntries(goals.map(g => [keyOf(g), paiseToText(g.amount)]))
/** "2,62,500" while a box is not being edited. Anything that is not an amount stays as it was typed. */
export const grouped = (text = '') => {
  try { const paise = toPaise(text); return (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0 }) } catch { return text }
}
/** What is wrong with a box, or nothing. An empty box means no goal. */
export const problemOf = (text = '') => {
  if (!text.trim()) return ''
  try { return toPaise(text) ? '' : 'Amount must be more than 0' } catch (e) { return (e as Error).message }
}
export const parse = (text = '') => { try { return toPaise(text) } catch { return 0 } }
/** Whether two boxes mean the same goal, however they are written. */
export const sameAmount = (a = '', b = '') => a.trim() === b.trim() || (parse(a) > 0 && parse(a) === parse(b))
/** To start with: all spending, investments, and the three categories with the most room beyond fixed costs. */
export function suggested({ suggestions }: GoalPlan): Goal[] {
  const room = (s: GoalPlan['suggestions'][number]) => s.usual - s.fixed
  const top = suggestions.filter(s => s.category_id && room(s) > 0).sort((a, b) => room(b) - room(a)).slice(0, 3)
  return suggestions.filter(s => s.usual > 0 && (isTotal(s) || top.includes(s))).map(s => ({ ...s, amount: s.suggested }))
}
