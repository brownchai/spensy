# Turn a statement into a Spensy import file

Instructions for an AI assistant, such as Claude or ChatGPT. The person gives you a bank or card statement (PDF, image or CSV) and says whose it is.

1. Read every page and extract every posted transaction. Skip balances, totals due, reward points and offers. Never invent a row; if part of the statement is unreadable, say which part.
2. Write **only the statement's rows** to a `.json` file in the format below, named after the account and month.
3. Check it against the statement: the number of rows, and the total debits and credits if they are printed.
4. Give the person the file to download. In Spensy they choose Review > Imports > **Open an import file**. If you can run commands on their computer, run Spensy's `import` command with the file instead.
5. Tell the person how many rows there are and anything you were unsure about.

Importing only holds the rows for review. Do not edit Spensy's database directly, and do not leave out rows because they look like duplicates. The app flags duplicates and the person decides.

## Format

```json
{
  "name": "Axis Bank, September 2026",
  "person": "Asha",
  "account": "Axis Bank",
  "transactions": [
    { "date": "2026-09-14", "amount": 640.50, "payee": "Zomato", "description": "Dinner", "kind": "expense", "category": "dining_and_entertainment" },
    { "date": "2026-09-30", "amount": 1000, "payee": "Salary", "description": "September pay", "kind": "income", "subkind": "salary" }
  ]
}
```

| Field | Rule |
|---|---|
| `date` | `YYYY-MM-DD`, the transaction date |
| `amount` | Always positive, up to 2 decimals |
| `payee` | Short, readable name, spelled the same way each time |
| `description` | Useful detail: merchant, purpose, UPI note |
| `kind` | `expense`, `refund`, `income`, `transfer` or `investment` |
| `subkind` | Income: `salary`, `other_income`. Transfer: `credit_card_repayment`, `between_us`. Leave out otherwise. |
| `category` | Expenses, and refunds of a known category. Leave out if unsure, and the app will suggest one. |
| `person`, `account` | Set once at the top, or on a row to override |

Use the names of people, accounts and categories shown in Spensy's Settings. A new account name creates an account. Add no other fields.

## Choosing the kind

- Paying a card bill: `transfer` + `credit_card_repayment`. The purchases themselves are the expenses.
- Money between the two people, or between one person's own accounts: `transfer` + `between_us`.
- Mutual funds, stocks, brokers: `investment`.
- Money back for a purchase, or a friend's share of a bill: `refund`.
- Salary, interest, other earnings: `income`.

## Usual categories

- `house`: rent, groceries, help, utilities, laundry, household items, gym
- `dining_and_entertainment`: restaurants, delivery, films, streaming, events
- `travel`: flights, hotels, trains, cabs
- `shopping`: clothes, electronics, gifts
- `hobbies`: hobby costs and subscriptions for them
- `miscellaneous`: fees, and anything that fits nowhere else
