import { useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { MatchChoice, Suggestions, Transaction } from '../../../shared/types.ts'
import { daysBetween } from '../../../shared/text.ts'
import { api, describe, showDate, useApp, useData } from '../api.ts'
import { CategoryIcon } from '../icons.tsx'
import { REVIEW_TABS } from '../nav.ts'
import { Button, Empty, ErrorNote, List, Page, Row, Section, Segmented, Skeleton } from '../ui.tsx'
import { LastAnswer, QuestionCard, Sides, useDeck, type Answer } from './review/Deck.tsx'
import { Payment, saveMatches, undoGroup, useEffectText } from './review/pieces.tsx'
import { SeveralSheet, Together, type Several } from './review/SeveralSheet.tsx'
import { ledgerLink } from './Transactions.tsx'

type Transfer = Suggestions['transfers'][number]
type Refund = Suggestions['refunds'][number]
type Single = Suggestions['singles'][number]
type Question = { key: string; clear: boolean } & ({ type: 'transfer'; x: Transfer } | { type: 'refund'; x: Refund } | { type: 'single'; x: Single })
const NONE = { spending: 0, income: 0 }
const isCard = (x: Transfer) => [x.from, x.to].some(t => t.subkind === 'credit_card_repayment')

export function Matches() {
  const app = useApp()
  const effectText = useEffectText()
  const [params, setParams] = useSearchParams()
  const { data, error } = useData<Suggestions>('/matches')
  const [sheet, setSheet] = useState<'clear' | 'singles' | null>(null)
  // The uncertain ones come first: the clear ones can be answered together.
  const questions: Question[] = data ? [
    ...data.transfers.map(x => ({ type: 'transfer' as const, key: x.key, clear: x.clear, x })),
    ...data.refunds.map(x => ({ type: 'refund' as const, key: x.key, clear: x.clear, x })),
    ...data.singles.map(x => ({ type: 'single' as const, key: x.key, clear: false, x }))
  ].sort((a, b) => Number(a.clear) - Number(b.clear)) : []
  const deck = useDeck('matches', questions)
  const list = params.get('view') === 'list'
  const show = (view: 'list' | '') => setParams(view ? { view } : {})

  const names = (x: Transfer) => ({ from: app.person(x.from.person_id), to: app.person(x.to.person_id) })
  const what = (x: Transfer, c: MatchChoice) => c.type === 'share' ? `${names(x).from} paid a share` : isCard(x) ? 'Card payment' : 'Same money, moved'
  // The accounts say what moved; for a shared cost, the payee does.
  const transferTitle = (x: Transfer) => x.choice.type === 'share' ? x.from.payee : x.from.person_id === x.to.person_id ? `${app.account(x.from.account_id)} → ${app.account(x.to.account_id)}` : `${names(x).from} → ${names(x).to}`
  const place = (t: Transaction) => `${app.account(t.account_id)} (${app.person(t.person_id)})`
  const several = (q: Question): Several => q.type === 'transfer'
    ? { key: q.key, title: transferTitle(q.x), amount: q.x.from.amount_paise, choice: q.x.choice, effect: q.x.effect, note: `${what(q.x, q.x.choice)} · ${[dates(q.x.from.date, q.x.to.date), q.x.from.person_id === q.x.to.person_id ? app.person(q.x.from.person_id) : `${app.account(q.x.from.account_id)} → ${app.account(q.x.to.account_id)}`, q.x.choice.type !== 'share' && q.x.from.payee, describe(q.x.from)].filter(Boolean).join(' · ')}` }
    : q.type === 'refund' ? { key: q.key, title: `${q.x.refund.payee}, for ${q.x.purchases[0].payee}`, amount: q.x.refund.amount_paise, choice: { type: 'refund', refund: q.x.refund.id, purchase: q.x.purchases[0].id }, effect: NONE, note: `Refund · ${[describe(q.x.refund), dates(q.x.purchases[0].date, q.x.refund.date), app.account(q.x.refund.account_id)].filter(Boolean).join(' · ')}` }
    : { key: q.key, title: q.x.transaction.payee, amount: q.x.transaction.amount_paise, choice: q.x.choice, effect: q.x.effect, note: [describe(q.x.transaction), showDate(q.x.transaction.date), place(q.x.transaction)].filter(Boolean).join(' · ') }
  const clear = deck.items.filter(q => q.clear).map(several), singles = deck.items.filter(q => q.type === 'single').map(several)

  if (!data) return <Page title="Review" tabs={REVIEW_TABS}>{error ? <ErrorNote error={error} /> : <Skeleton rows={3} />}</Page>
  const q = deck.current
  const open = (key: string) => { deck.goTo(key); show('') }
  const row = (q: Question) => {
    const s = several(q), t = q.type === 'transfer' ? q.x.from : q.type === 'refund' ? q.x.refund : q.x.transaction
    return <Row key={s.key} icon={<CategoryIcon kind={q.type === 'refund' ? 'refund' : 'transfer'} category={q.type === 'refund' ? app.category(q.x.purchases[0].category_id) : undefined} />} title={s.title} note={s.note} amount={app.money(t.amount_paise, { exact: true })} amountNote={q.clear ? 'Looks certain' : undefined} onClick={() => open(s.key)} />
  }
  const group = (type: Question['type'], title: string, note: string, action?: ReactNode) => {
    const some = deck.items.filter(q => q.type === type).sort((a, b) => Number(b.clear) - Number(a.clear))
    return some.length > 0 && <Section title={`${title} (${some.length})`} note={note} action={action}><List label={title}>{some.map(row)}</List></Section>
  }

  return (
    <Page title="Review" tabs={REVIEW_TABS} actions={<><Button look="quiet" className="max-md:order-1" to={ledgerLink({ matched: 1 })}>See matched</Button>
      {questions.length > 0 && <Segmented label="View" value={list ? 'list' : ''} onChange={show} options={[['', 'One at a time'], ['list', 'List']]} />}</>}>
      <div className={list ? 'space-y-6' : 'mx-auto max-w-[820px] space-y-3 md:space-y-4'}>
        {clear.length > 1 && <Together n={clear.length} text="look certain" why="Same amount, close dates and matching names" onClick={() => setSheet('clear')} />}
        {questions.length === 0 || (!deck.items.length && !deck.problem) ? <>
          <div className="panel"><Empty title={deck.done ? 'All done. Everything is matched or answered.' : 'Nothing to match'} action={app.reviewCount > 0 && <Button to="/review">{app.reviewCount} to check next</Button>}>New questions appear after you add or import transactions.</Empty></div><LastAnswer deck={deck} /></>
          : list ? <div>
            {(deck.last || deck.problem) && <div className="mb-4"><LastAnswer deck={deck} /></div>}
            {group('transfer', 'Transfers', 'Money that left one of your accounts and arrived in another. Moved money is neither spending nor income. A shared cost, such as rent, moves from one person’s spending to the other’s.')}
            {group('refund', 'Refunds', 'Matching a refund gives it the purchase’s category, so that category shows what you really spent. Total spending stays the same.')}
            {group('single', 'Transfers with one side', 'These describe a transfer, but no other side was recorded. Marking them as transfers takes them out of income and spending.', singles.length > 1 && <Button onClick={() => setSheet('singles')}>Mark several</Button>)}
          </div>
          : q ? <Ask key={q.key} q={q} deck={deck} /> : <><div className="panel"><Empty title="That was the last one" action={<Button look="main" onClick={deck.restart}>Go through the {deck.items.length} skipped</Button>}>{deck.done > 0 && `${deck.done} answered. `}The ones you skipped are still here, and will be next time too.</Empty></div><LastAnswer deck={deck} /></>}
      </div>
      {sheet === 'clear' && <SeveralSheet title={`${clear.length} that look certain`} about="Same amount, close dates and matching names. Untick any you are not sure about: they stay in the list." items={clear} verb={n => `Match ${n}`} onClose={() => setSheet(null)}
        onDone={(group, n, effect) => { setSheet(null); deck.record('', `${n} ${n === 1 ? 'match' : 'matches'} saved. ${effect}.`, undoGroup(group!)) }} />}
      {sheet === 'singles' && <SeveralSheet title={`${singles.length} transfers with one side`} about="These describe a transfer, but no other side was recorded. Untick any that are not transfers." items={singles} verb={n => `Mark ${n} as ${n === 1 ? 'a transfer' : 'transfers'}`} onClose={() => setSheet(null)}
        onDone={(group, n, effect) => { setSheet(null); deck.record('', `${n} marked as ${n === 1 ? 'a transfer' : 'transfers'}. ${effect}.`, undoGroup(group!)) }} />}
    </Page>
  )
}

/** One question, with its answers in plain words. */
function Ask({ q, deck }: { q: Question; deck: ReturnType<typeof useDeck<Question>> }) {
  const app = useApp()
  const effectText = useEffectText()
  const [picked, setPicked] = useState(0)
  const match = (choice: MatchChoice, text: string) => () => deck.answer(q.key, text, async () => undoGroup((await saveMatches([choice])).group))
  const no = (label: string, text: string): Answer => ({
    key: 3, label, effect: 'Nothing changes, and you won’t be asked again', run: () => deck.answer(q.key, text, async () => {
      const dismiss = (dismissed: boolean) => api('/matches/dismiss', 'POST', { key: q.key, dismissed })
      await dismiss(true)
      return () => dismiss(false)
    })
  })
  const skip: Answer = { key: 4, label: 'Skip for now', effect: 'It stays in the list', minor: true, run: () => deck.move(1) }

  if (q.type === 'transfer') {
    const { x } = q, from = app.person(x.from.person_id)
    const yes = ({ choice, effect }: { choice: MatchChoice; effect: typeof x.effect }): Answer => {
      const label = choice.type === 'share' ? `Yes, ${from} paid a share` : isCard(x) ? 'Yes, a card payment' : 'Yes, we moved it'
      return { key: choice.type === 'share' ? 2 : 1, main: choice === x.choice, label, effect: `${effectText(effect)}${choice.type === 'share' ? `. The cost is ${from}’s` : ''}`, run: match(choice, `${x.from.payee}: ${choice.type === 'share' ? `${from} paid a share` : isCard(x) ? 'card payment' : 'moved'}. ${effectText(effect)}.`) }
    }
    return <QuestionCard deck={deck} id={q.key} title="Is this the same money?" about={`The same amount, ${apart(daysBetween(x.from.date, x.to.date))}.`}
      answers={[...[yes(x), ...(x.other ? [yes(x.other)] : [])].sort((a, b) => a.key - b.key), no('No, separate payments', `${x.from.payee}: kept as separate payments.`), skip]}>
      <Sides><Payment t={x.from} label="Left" /><Payment t={x.to} label="Arrived" /></Sides></QuestionCard>
  }
  if (q.type === 'refund') {
    const { x } = q, chosen = x.purchases[picked] ?? x.purchases[0], many = x.purchases.length > 1
    const category = app.category(chosen.category_id)
    const size = chosen.amount_paise === x.refund.amount_paise ? 'the full amount' : `${app.money(x.refund.amount_paise, { exact: true })} of ${app.money(chosen.amount_paise, { exact: true })}`
    return <QuestionCard deck={deck} id={q.key} title={many ? 'Which purchase was refunded?' : 'Is this refund for this purchase?'} about={`It gave back ${size}, ${apart(daysBetween(chosen.date, x.refund.date))}.`}
      answers={[{ key: 1, label: `Yes, for ${chosen.payee}, ${showDate(chosen.date)}`, effect: `${category ? `Takes it off ${category.label}. ` : ''}Total spending stays the same`, run: match({ type: 'refund', refund: x.refund.id, purchase: chosen.id }, `${x.refund.payee}: matched to ${chosen.payee}, ${showDate(chosen.date)}.`) },
        no(many ? 'None of these' : 'No, something else', `${x.refund.payee}: left without a purchase.`), skip]}>
      <Sides><Payment t={x.refund} label="Refund" />
        {many ? <fieldset><legend className="mb-2 text-sm font-medium text-muted">Purchase</legend><div className="-mx-2 space-y-1">{x.purchases.map((p, i) => (
          <label key={p.id} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-2 py-2 hover:bg-sunken has-checked:bg-accent-soft has-focus-visible:outline-2 has-focus-visible:outline-accent">
            <input type="radio" name="purchase" className="mt-1 size-4 shrink-0 accent-accent outline-none" checked={p === chosen} onChange={() => setPicked(i)} />
            <span className="min-w-0 flex-1"><span className="block font-medium wrap-anywhere">{p.payee}</span><span className="block text-sm text-muted wrap-anywhere">{[describe(p), showDate(p.date), app.category(p.category_id)?.label ?? 'No category'].filter(Boolean).join(' · ')}</span></span>
            <span className="tabular-nums">{app.money(p.amount_paise, { exact: true })}</span></label>))}</div></fieldset>
          : <Payment t={chosen} label="Purchase" />}</Sides></QuestionCard>
  }
  const { x } = q
  return <QuestionCard deck={deck} id={q.key} title="Is this a transfer between your accounts?" about="Its words say so, but no other side was recorded."
    answers={[{ key: 1, label: 'Yes, it’s a transfer', effect: effectText(x.effect), run: match(x.choice, `${x.transaction.payee}: marked as a transfer. ${effectText(x.effect)}.`) }, no('No, leave it as it is', `${x.transaction.payee}: left as it was.`), skip]}>
    <Payment t={x.transaction} /></QuestionCard>
}
const dates = (a: string, b: string) => (a === b ? showDate(a) : `${showDate(a)} and ${showDate(b)}`)
const apart = (days: number) => (days === 0 ? 'on the same day' : `${Math.abs(days)} ${Math.abs(days) === 1 ? 'day' : 'days'} apart`)
