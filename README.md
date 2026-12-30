# Spensy

A private money app for one or two people. It runs on your own Mac: no account, no cloud, no bank passwords.

![Spensy's Home page, with invented figures](docs/images/home.png)

## Download

1. Get the zip for your Mac from the [latest release](https://github.com/brownchai/spensy/releases/latest): **Apple-silicon** (M1 or later) or **Intel**. You need macOS 13.5 or later, and nothing else.
2. Open the zip and drag **Spensy** into Applications.
3. Open it. macOS stops it the first time, because the app is not registered with Apple. Go to **System Settings > Privacy & Security** and click **Open Anyway**. (On macOS 13 or 14: Control-click the app and choose **Open**.)
4. Spensy opens in your browser. Type your name and start.

The **[guide book](https://github.com/brownchai/spensy/releases/latest/download/Spensy-Guide-Book.pdf)** shows every step with pictures.

## What it does

- **Add statements with your AI chat.** Spensy gives you instructions to paste into Claude, ChatGPT or another assistant with your statement. You check every row before it counts.
- **See where the money goes**, by month, category and person.
- **Set goals** for the month, with known bills set aside first.
- **Find bills and subscriptions**, price changes, duplicates, refunds and transfers.
- **Chapters** add up what a trip or a big purchase cost in all.
- **Undo** almost anything.

## Your data

Everything is in `~/Library/Application Support/Spensy` on your Mac, with daily backups in `backups/`. Spensy sends nothing over the internet. The AI chat you choose does see the statement you give it. Records are not separately encrypted, so use FileVault, and keep a copy of your backups elsewhere.

### Restore a backup

Quit Spensy, then run this in Terminal to list the backups. Add a name from the list to restore that one.

```bash
/Applications/Spensy.app/Contents/Resources/app/spensy restore
```

## Run it from the code

You need Node 24 or later.

```bash
npm ci
./spensy open
```

| Command | What it does |
|---|---|
| `./spensy open`, `start`, `stop` | Start in the background, start here, stop |
| `./spensy import <file.json>` | Hold statement rows for review (see [IMPORT.md](IMPORT.md)) |
| `./spensy backup`, `restore` | Back up now, or list and restore backups |
| `./spensy test`, `test:e2e`, `typecheck` | Checks. The browser tests need Google Chrome |
| `mac/package.sh` | Build `Spensy.app` |

It is built for macOS. Linux and Windows are not tested.

## Using it

Spensy is free to download and use. It comes without a warranty: check the figures against your own statements. It includes Node.js and other open source packages under their own licences.
