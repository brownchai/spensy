/** Money is held as whole paise everywhere. These are the only conversions. */

/** Parse rupees ("1,234.50", 1234.5) to paise without floating-point error. */
export function toPaise(input: string | number): number {
  const text = String(input).replace(/[,\s₹]/g, '')
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text)
  if (!match) throw new Error(`"${input}" is not a valid amount (use a positive number with up to 2 decimals)`)
  const paise = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  if (!Number.isSafeInteger(paise)) throw new Error(`"${input}" is too large`)
  return paise
}

export const toRupees = (paise: number): number => paise / 100

/** Plain "1234.50" for inputs and CSV. */
export const paiseToText = (paise: number): string => (paise / 100).toFixed(paise % 100 === 0 ? 0 : 2)

export function formatMoney(paise: number, symbol = '₹', opts: { sign?: boolean; exact?: boolean } = {}): string {
  const digits = opts.exact && paise % 100 !== 0 ? 2 : 0
  const body = Math.abs(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  const isZero = !/[1-9]/.test(body)
  const sign = isZero ? '' : paise < 0 ? '−' : opts.sign ? '+' : ''
  return `${sign}${symbol}${body}`
}
