# Spensy

Local web app: Hono + SQLite server (`server/`), React UI (`web/`), shared types and money rules (`shared/`). Node 24 runs the TypeScript directly, so use erasable syntax only and `.ts` import extensions.

- `IMPORT.md` is for AI assistants that turn a statement into an import file. The app shows it too (`/api/import-guide`).
- Run commands with `./spensy` (it finds Node 24): `./spensy test`, `./spensy test:e2e`, `./spensy typecheck`, `./spensy build`.
- The real database is in `~/Library/Application Support/Spensy`. Never use it for tests or experiments: set `SPENSY_DATA_DIR` to a temporary folder, and `SPENSY_PORT`.
- Amounts are whole paise. Convert only through `shared/money.ts`.
- Spending is expenses minus refunds, defined once in `spend()` in `shared/report.ts`.
- Change transactions only through `server/ledger.ts`, so every change has history and can be undone.
- Matches (`server/matches.ts`) use `linked_transaction_id`: the receiving side of a transfer points at the sending side, and a refund points at its purchase. A cost shared between people is a matched expense and refund. The ledger drops a match when either side changes type, amount or account, or goes to the Trash.
- Recurring payments (`server/recurring.ts`) are worked out from the ledger each time. The `recurring` table only holds the ones the user edited, stopped or ignored.
- Chapters (trips, projects, big moments) are `collections` in the code and database (`server/collections.ts`). "Group" in the code means one undoable step. A transaction is in at most one, through `collection_id`. A chapter's total is spending plus investments; income and transfers are not counted.
- Goals (`server/goals.ts`) are one set per month in the `goals` table; a limit without a category covers all spending. Progress, fixed costs and suggestions are worked out from the ledger each time, up to the latest record.
- Change the schema by adding a step to `STEPS` in `server/db.ts`, never by editing an existing one.
- Before changing a screen, read `DESIGN.md`. Use the shared pieces in `web/src/ui.tsx` and `web/src/icons.tsx`.
- `mac/Spensy.swift` is the Mac app around the server, and `mac/package.sh` builds the release. `docs/guide.html` is the guide book; `node docs/make-guide.ts <file.pdf>` prints it.
- `tests/support/records.ts` fills test databases with invented records. Never put real names, payees or statements in this project.
