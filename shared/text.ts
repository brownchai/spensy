/** Lower-case words only, so spelling and punctuation differences do not matter. */
export const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
/** Whole-word search: "rent" does not match "current". */
export const hasWords = (text: string, words: string) => Boolean(words) && ` ${text} `.includes(` ${words} `)

export const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000
export const daysBetween = (a: string, b: string) => dayNumber(b) - dayNumber(a)
export const addDays = (iso: string, n: number) => new Date((dayNumber(iso) + n) * 86_400_000).toISOString().slice(0, 10)
