import { rmSync } from 'node:fs'
import { dataDir } from '../../server/db.ts'

// One test file's own copy of the app: made-up records in a folder of their own. The test file starts it and is its only user.
// The folder goes when the app stops. The app stops when the tests do, even if they are killed.
if (!/^spensy-e2e-\d+-\d+$/.test(dataDir().split('/').at(-1)!)) throw new Error('Refusing to run outside a test folder')
process.on('exit', () => rmSync(dataDir(), { recursive: true, force: true }))
process.on('disconnect', () => process.exit())
if (!process.env.SPENSY_E2E_EMPTY) await import('./seed.ts')
await import('../../server/index.ts')
