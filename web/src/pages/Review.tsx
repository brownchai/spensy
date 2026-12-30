import { useState } from 'react'
import type { ToCheck, Transaction } from '../../../shared/types.ts'
import { api, describe, showDate, useApp, useData } from '../api.ts'
import { REVIEW_TABS } from '../nav.ts'
import { TransactionForm } from '../TransactionForm.tsx'
import { Button, Empty, ErrorNote, Page, Skeleton } from '../ui.tsx'
import { LastAnswer, QuestionCard, Sides, useDeck, type Answer } from './review/Deck.tsx'
import { Payment, saveMatches, undoGroup, useEffectText, without } from './review/pieces.tsx'
import { SeveralSheet, Together, type Several } from './review/SeveralSheet.tsx'
import { doubt } from './transactions/words.ts'

type Question = { key: string; t: ToCheck }
const NONE = { spending: 0, income: 0 }

export function Review() {
  const app = useApp()
  const { data, error } = useData<ToCheck[]>('/review')
  const deck = useDeck<Question>('check', data?.map(t => ({ key: t.id, t })) ?? [])
  const [together, setTogether] = useState(false)
  const [fixing, setFixing] = useState<Transaction | null>(null)
  if (!data) return <Page title="Review" tabs={REVIEW_TABS}>{error ? <ErrorNote error={error} /> : <Skeleton rows={3} />}</Page>
  const now = deck.current
  // Marked as possible duplicates, but whatever they looked like was changed or removed since.
  const alone = deck.items.filter(({ t }) => doubt(t.review_reason!) === 'duplicate' && !alikeOf(t, deck.removed).length).map(({ t }): Several => ({
    key: t.id, title: t.payee, amount: t.amount_paise, effect: NONE, note: [describe(t), showDate(t.date), `${app.account(t.account_id)} (${app.person(t.person_id)})`].filter(Boolean).join(' · ') }))
  return (
    <Page title="Review" tabs={REVIEW_TABS} actions={data.length > 0 && <Button look="quiet" className="max-md:-ml-3.5" to="/transactions?review=1">See them in Transactions</Button>}>
      <div className="mx-auto max-w-[820px] space-y-3 md:space-y-4">
        {alone.length > 1 && <Together n={alone.length} text="no longer have a look-alike" why="Marked as possible duplicates" onClick={() => setTogether(true)} />}
        {data.length === 0 || (!deck.items.length && !deck.problem) ? <div className="panel"><Empty title={deck.done ? 'All done. Every payment is checked.' : 'Nothing to check'} action={app.matchCount > 0 && <Button to="/matches">{app.matchCount} matches to answer</Button>}>Possible duplicates and unclear types appear here.</Empty></div>
          : now ? <Check key={now.key} t={now.t} deck={deck} onFix={() => setFixing(now.t)} />
          : <div className="panel"><Empty title="That was the last one" action={<Button look="main" onClick={deck.restart}>Go through the {deck.items.length} skipped</Button>}>{deck.done > 0 && `${deck.done} answered. `}The ones you skipped still count in your totals.</Empty></div>}
        {!now && <LastAnswer deck={deck} />}
      </div>
      {together && <SeveralSheet title={`${alone.length} without a look-alike`} about="They were marked as possible duplicates, but nothing else of the same type and amount is left within 3 days on that person’s accounts. Untick any you want to look at yourself: they stay in the list." items={alone}
        verb={n => `Mark ${n} as fine`} save={some => api<{ group: string | null }>('/transactions', 'PATCH', { ids: some.map(x => x.key), patch: { reviewed: true } })} onClose={() => setTogether(false)}
        onDone={(group, n) => { setTogether(false); if (group) deck.record('', `${n} marked as fine. Household totals stay the same.`, undoGroup(group)) }} />}
      {fixing && <TransactionForm transaction={fixing} onClose={() => setFixing(null)} onSaved={(r, text) => { if (r.group) deck.record(fixing.id, `${fixing.payee}: ${text.charAt(0).toLowerCase()}${text.slice(1)}.`, undoGroup(r.group)) }} />}
    </Page>
  )
}

/** The copies must still be there, as shown, when this one goes. */
const seen = ({ id, date, amount_paise, kind, person_id, account_id, payee, description, deleted_at }: Transaction) => ({ id, date, amount_paise, kind, person_id, account_id, payee, description, deleted_at })

/** Without the ones just answered as duplicates: those are on their way to Trash, whatever the list still says. */
const alikeOf = (t: ToCheck, removed: string[]) => t.alike.filter(x => !removed.includes(x.id))

function Check({ t, deck, onFix }: { t: ToCheck; deck: ReturnType<typeof useDeck<Question>>; onFix: () => void }) {
  const app = useApp()
  const effectText = useEffectText()
  const kind = doubt(t.review_reason!)
  const alike = alikeOf(t, deck.removed)
  const patch = (p: object, text: string, removes = false, was?: object[]) => () => deck.answer(t.id, `${t.payee}: ${text}`, async () => {
    const { group } = await api<{ group: string | null }>('/transactions', 'PATCH', { ids: [t.id], patch: p, was })
    return group ? undoGroup(group) : async () => {}
  }, removes)
  const which = (x: Transaction) => `${x.payee}, ${showDate(x.date)}, ${app.account(x.account_id)}`
  const effect = effectText(without(t))

  // Each key means the same on every card, so 3 is the only one that can move something to Trash.
  const fine = (label: string, stays = 'Stays as it is, and leaves this list'): Answer => ({ key: 1, label, effect: stays, run: patch({ reviewed: true }, 'marked as checked.') })
  const fix: Answer = { key: 4, label: 'Fix it', effect: 'Opens it, to change anything', minor: true, run: onFix }
  const skip: Answer = { key: 5, label: 'Skip for now', effect: 'It stays in the list', minor: true, run: () => deck.move(1) }
  // The server refuses this for a payment that already has a match.
  const transfer: Answer | false = !t.matched && (t.kind === 'expense' || t.kind === 'income') && {
    key: 2, label: 'It’s a transfer between us', effect,
    run: () => deck.answer(t.id, `${t.payee}: marked as a transfer. ${effect}.`, async () => undoGroup((await saveMatches([{ type: 'single', id: t.id }])).group))
  }
  const copy: Answer | false = alike.length > 0 && {
    key: 3, label: 'Yes, it’s a duplicate', effect: `This one (${which(t)}) goes to Trash. ${alike.length === 1 ? `The other (${which(alike[0])}) stays` : `The other ${alike.length} stay`}. ${effect}${t.matched ? '. Its match is removed' : ''}`,
    run: patch({ deleted: true }, `moved to Trash. ${effect}.`, true, [t, ...alike].map(seen))
  }
  const list = (...a: (Answer | false)[]) => a.filter(x => !!x)

  if (kind === 'duplicate') {
    const about = /draft/i.test(t.review_reason!) ? 'Its description says it was a duplicate when it was imported.' : 'When it was imported, others had the same date, amount and account.'
    return <QuestionCard deck={deck} id={t.id} title="Is this a duplicate?" about={about} answers={list(fine(alike.length > 1 ? 'No, all are real' : alike.length ? 'No, both are real' : 'It’s fine'), copy, fix, skip)}>
      <Sides><Payment t={t} label="This one" />
        {alike.length ? <div className="space-y-4"><p className="mb-2 text-sm font-medium text-muted">{alike.length === 1 ? 'Looks like' : `Looks like these ${alike.length}`}</p>{alike.slice(0, 5).map(x => <Payment key={x.id} t={x} />)}{alike.length > 5 && <p className="text-sm text-muted">And {alike.length - 5} more.</p>}</div>
          : <p className="text-muted">No other payment like it is left: nothing of this type and amount within 3 days on {app.person(t.person_id)}’s accounts.</p>}</Sides></QuestionCard>
  }
  if (kind === 'income' && t.kind === 'income') return <QuestionCard deck={deck} id={t.id} title="Is this income, or your own money moving?" about="The old app called it “Other income”, which could be either."
    answers={list(fine('It’s income', 'Stays as income, and leaves this list'), transfer, fix, skip)}><Payment t={t} /></QuestionCard>
  if (kind === 'transfer' && t.kind === 'expense') return <QuestionCard deck={deck} id={t.id} title="Did you spend this, or move it?" about="It looks like a transfer between you, but it counts as spending."
    answers={list(fine('It’s spending', 'Stays as spending, and leaves this list'), transfer, fix, skip)}><Payment t={t} /></QuestionCard>
  return <QuestionCard deck={deck} id={t.id} title="Is this right?" about={t.review_reason} answers={list(fine('It’s fine'), fix, skip)}><Payment t={t} /></QuestionCard>
}
