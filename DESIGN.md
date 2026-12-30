# Design

Two people use this app to answer four questions, in this order of frequency:

1. How are we doing this month?
2. What was that payment, and is it filed correctly?
3. What needs my attention?
4. What do we plan to spend, and where has the money been going?

Every screen answers one of these first, in its largest type, and puts everything else below it.

## Principles

1. **Answer first.** One main figure per screen, with a plain sentence that explains it. Controls come after the answer or stay out of the way.
2. **One main action.** At most one filled button is visible per screen. Repeated rows never carry a filled button each. The sidebar's Add transaction is tinted, not filled, so the filled button is free for the page's own main action. On a phone, Add is the filled circle of the bottom bar: keep a page's own filled button near the top, away from the bar.
3. **Never lose your place.** Details open in a sheet over the page. Filters, months and tabs live in the address. Back works. Nothing typed is lost.
4. **Do it, then allow undo.** Prefer an Undo message to a confirmation, except where a change cannot be undone.
5. **Show less, keep everything.** Hide what is empty, repeated or rarely used, one step away. Nothing the app could do before is lost.
6. **Say how sure we are.** Figures say how recent the records are. Missing records are never presented as good news.
7. **Calm.** No red for ordinary spending. Colour marks identity or a state, never decoration, and never on its own.
8. **Phone is not a smaller desktop.** Amounts are always visible, with no sideways scrolling. Tables become lists.

## Structure

| Menu | Pages (the addresses stay as they were) |
|---|---|
| Home | `/`, one month at a glance, `?month=` |
| Transactions | `/transactions` |
| Review | `/matches`, `/review`, `/import` as tabs: Matches, To check, Imports |
| Plan | `/goals`, `/recurring` as tabs: Goals, Bills & subscriptions |
| Reports | `/reports`, `/flow` as tabs: Spending, Money in and out |
| Chapters | `/chapters` |
| Investments | `/investments` |
| Settings | `/settings`, set apart at the bottom |

- **Desktop:** a sidebar with icons and names. "Add transaction" sits at its top, so it works from every page, with search below it. Review shows a small dot, not a number, when something is waiting: a standing backlog should not nag, and the two lists overlap.
- **Pages with tabs:** the title is the name of the section (Review, Plan, Reports) at the same size on every tab, with the tabs under it, so nothing jumps. The main figure or heading below must make the page clear, such as "Goals for December". The browser tab shows the name of the page. On a phone, actions come below the tabs.
- **Pages that belong to a list**, such as one chapter or one import, have a link back to it instead of tabs.
- **Phone:** a fixed bar at the bottom with Home, Transactions, Add, Plan and More. More opens a sheet with the rest.
- **Keyboard:** N adds a transaction, and Cmd/Ctrl+K or / searches. Single keys never fire while typing or while a sheet is open.
- **Search** finds pages, chapters and transactions from anywhere. An amount finds payments of that amount. Enter opens the result.

## Look

- **Type:** the system font. Body 15/22. Small 13/18. Section heading 15 semibold. Page title 24 semibold. Main figure 44 semibold (36 on a phone), tight letter spacing. Figures in columns are tabular. No other sizes without a reason.
- **Space:** multiples of 4. 32 between sections, 20 inside a panel, 12 between related items. Content is at most 1080 wide; reading text at most 65 characters.
- **Surfaces:** a quiet page and white panels with a hairline border and 12px corners. No shadow except on things that float. Never a panel inside a panel. Use a panel to hold a list or a figure, not every group.
- **Colour:** the green accent is for the main action, the current place, links on hover and progress. Bars that compare amounts all use one calm grey-green (`bar`), because the accent means progress. Past a limit, a progress bar turns amber, not red. Category colours appear only in the category's small icon and in charts with several series.
- **Category icon:** a simple line icon on a soft tint of its colour. Categories the user adds show their first letter.
- **Icons:** one hand-drawn set in `web/src/icons.tsx`, 20px, 1.6px lines, always beside text or with a label.
- **Movement:** sheets slide 160 ms; nothing else moves. None with reduced motion.
- **Touch:** targets are at least 44px on a phone, 32px on desktop.
- **Contrast:** at least 4.5:1 for text and 3:1 for controls and focus, in light and dark. Fields have their own darker border (`control`); hairlines (`line`) are only for panels and dividers.

## Words

Plain, short and in sentence case. Buttons say what will happen. Say "you both" things in ordinary words: "Same money, moved" and not "Transfer match". Dates drop the year when it is this year. A description is hidden in lists only when it is the payee again, ignoring capitals, spaces, punctuation and a final "(UPI)" or "(UPI Transfer)". A different spelling stays, as it can be the clue to a wrong payee, and so does "(Transfer)". The edit sheet always shows the full text. Rounded amounts in summaries, exact ones in lists.

## Shared pieces

Use these before writing anything new. If one is not enough, extend it rather than copy it. `phone` means narrower than 768px (`md:` is a desktop). All are in `web/src/ui.tsx` unless named.

**Page and structure**

| Piece | When | Example |
|---|---|---|
| `Page` | Around every page. Sets the title, width and browser tab. | `<Page title="Plan" tabs={PLAN_TABS} actions={…}>`, `<Page title={c.name} back={{ to: '/chapters', label: 'Chapters' }}>` |
| `REVIEW_TABS`, `PLAN_TABS`, `REPORT_TABS` | The tabs of a section, from `nav.ts`. Only `Page` needs `Tabs`. | `tabs={REVIEW_TABS}` |
| `Section` | A titled part of a page, 32px apart. Put a panel or list in it. | `<Section title="Fixed costs" note="Included above." action={<Link className="link" to="…">See all</Link>}>` |
| `Figure` | The answer. One main one per page; `small` for the ones beside it. | `<Figure label="Left to spend" value="₹15,748">₹2,005 of bills still due.</Figure>` |
| `MonthSwitcher` | Choosing one month. Keep the month in the address. | `<MonthSwitcher value={month} onChange={m => setParams({ month: m })} max={latest} />` |
| `useFrame()` | From `nav.ts`: open the form for a new payment, or any payment, from a page. | `const { add, open } = useFrame()`, `onClick={() => open(t)}` |

**Lists**

| Piece | When | Example |
|---|---|---|
| `List`, `Row` | Every list of payments, bills, goals or imports, at every width. The row is one link (`to`) or one button (`onClick`). | `<List label="Payments"><Row icon={…} title={t.payee} note="HDFC · Asha" amount="₹1,570" onClick={() => open(t)} /></List>` |
| `Row` extras | `amountNote`; `checked`, `onCheck`, `checkLabel` for selecting; `action` for one quiet button or a Menu. Never put a button in `title` or `note`. | `<Row … checked={on} onCheck={flip} checkLabel="Select Zomato, 30 Dec" />` |
| `ListHeading` | Splitting a list, usually by day. | `<ListHeading aside="₹3,016">{showDay(date)}</ListHeading>` |
| `CategoryIcon` | From `icons.tsx`: the start of a row. `kind` shows income, transfers and investments. | `<CategoryIcon category={app.category(t.category_id)} kind={t.kind} />` |
| `Bar` | Comparing amounts in a list, with the amount as text beside it. | `<Bar value={c.now} max={top} />` |
| `Progress` | Something with an end. Say the state in words beside it. `expected` marks an even pace; `goal` when passing the end is good. | `<Progress label="House" text="₹98,829 of ₹95,500" value={98829} max={95500} />` |

**Controls**

| Piece | When | Example |
|---|---|---|
| `Button` | `main` (one per screen), `plain`, `quiet`, `soft`, `danger`. `to` makes it a link; `icon` alone needs an `aria-label`. | `<Button look="main" icon="plus" onClick={…}>New chapter</Button>` |
| `Menu` | Actions that are rarely needed. Empty entries are left out. | `<Menu label="More actions" items={[{ label: 'Rename', icon: 'edit', onSelect: rename }]} />` |
| `Field`, class `field` | A labelled input or select. | `<Field label="Payee"><input className="field" /></Field>` |
| `Segmented` | Two to four views of the same thing. Not for moving between pages. | `<Segmented label="Person" value={p} onChange={setP} options={…} />` |
| `Chip` | A filter that is on. | `<Chip onRemove={() => set({ category: '' })}>Travel</Chip>` |
| `Icon` | From `icons.tsx`, 20px, beside text. | `<Icon name="calendar" />` |

**Over the page**

| Piece | When | Example |
|---|---|---|
| `Sheet` | Details and forms. With `onSubmit` it is one form, and `footer` holds the buttons. If the form is only a part of it, give the button `form="id"`. | `<Sheet title="Rent" onClose={close} onSubmit={save} footer={<><Cancel /><Button look="main" type="submit">Save</Button></>}>` |
| `Dialog` | A short question that cannot be undone, or one field. Takes `onSubmit` and `footer` as Sheet does. | `<Dialog title="Remove Goa trip?" onClose={close}>` |
| `Cancel`, `useLeave` | The Cancel button, or a link that closes the sheet and goes on. Never call `onClose` for these: it would lose what was typed. | `<Cancel />`, `leave(() => go('/chapters/1'))` |
| `useToast` | After every change. With `group`, or an `undo` of your own, it offers Undo for 12 seconds, and waits while the mouse or the focus is on it, or while a sheet covers it. An `undo` must put back exactly what was there, or fail with the reason if it was changed since. | `toast({ text: 'Moved to Trash', group: r.group })`, `toast({ text: '2 prices saved', undo: () => putBack(old) })` |

Put `data-autofocus` on the field to start in; React's `autoFocus` does not work in a sheet. Render a sheet only while it is open. Clicking beside it closes it only if it has no form and nothing was typed.

**Leaving a form.** Every Sheet and Dialog compares its fields with what they held when it opened. If they differ, Escape, ×, Cancel and Back ask in place: Discard, Keep editing, or the form's own save button. A form gets this without doing anything. Pass `dirty` when the fields do not tell the whole story: `dirty={picked.size > 0}` for ticks in a changing list, `dirty={false}` when every choice applies at once. The save button must be `type="submit"`, or it is hidden while asking. `question` changes the words when nothing was typed, such as ticks. A form that saves behind itself passes `saving`, and then closes only when that is done. Closing or reloading the tab asks too.

**Back.** Each open sheet has one entry in the browser's history (`layers.ts`), so Back closes the sheet and not the page. Nothing to do in a page: render the sheet while it is open, and navigate as usual, before or after closing it.

**Saving once.** Every change goes through `useSaveOnce`, in a form or not: `const save = useSaveOnce(() => api(…))`, then `save.mutate(…)`. A second press while the first is being saved does nothing, and after a failure it works again. When every row of a list has the button, say what is the same press: `useSaveOnce(remove, id => id)`. Saves that must queue up, as in Review and in "Save and add another", call `api` themselves, one after the other.

**When no answer comes.** `api` gives every change an id and sends it once more with the same id. The server (`repeats.ts`) runs it once and gives both the same answer, so nothing is added twice and Undo is still offered. If the second try gets no answer either, nobody knows whether it was saved: never write "not saved" then. Use `whyNot("“Tea”", 'was not saved', error)` for a sentence that names the thing. While a change is on its way, closing the tab asks. A queue calls `keepTab()` (`layers.ts`) for each thing that waits in it, and the answer of that when it is done.

**Messages**

| Piece | When | Example |
|---|---|---|
| `Notice` | Something the reader should know about the figures. `warn` only if they may be wrong. | `<Notice action={<Button to="/import">Import</Button>}>2 cards have no records after 13 Dec.</Notice>` |
| `Skeleton` | While waiting. `figure` if the page starts with one. | `if (!data) return <Page title="Home"><Skeleton figure /></Page>` |
| `Empty` | Nothing to show, in a panel. Say what will appear, and how to start. | `<div className="panel"><Empty title="No chapters yet" action={…}>Make one for a trip.</Empty></div>` |
| `ErrorNote` | A failed request or save. When something could not be loaded, it offers "Try again" by itself. | `<ErrorNote error={error ?? save.error} />` |

**Searching**, in `find.ts`: `parseSearch(text, app.months, today)` finds the month and the amount in "oct 2026 zomato" or "1570 dec", and `nearPayees(text, payees)` finds misspelt payees, with the payees from `/payees`. `readings` gives what a search may mean when its words are found nowhere, and `amountRange` the limits for an amount.

**Text helpers**, in `api.ts`: `showDate` (30 Dec), `showDay` (Today), `showMonth`, `describe(t)` for the second line, `useApp().money`.

**Classes:** `panel`, `field`, `link`, `num`, `table` (desktop only: on a phone use a List), `figure`, `text-sm`, `text-title`. **Colours:** `page`, `surface`, `sunken` (hover), `selected`, `line`, `line-strong`, `ink`, `muted`, `accent`, `good`, `bad`, `warn-soft` with `warn-ink`, `bar`.
