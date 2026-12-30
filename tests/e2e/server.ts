import { rmSync } from 'node:fs'
import { basename } from 'node:path'
import { dataDir } from '../../server/db.ts'

// One test file's own copy of the app: made-up records in a folder of their own. The test file starts it and is its only user.
// The folder goes when the app stops. The app stops when the tests do, even if they are killed.
if (!/^spensy-e2e-\d+-\d+$/.test(basename(dataDir()))) throw new Error('Refusing to run outside a test folder')
// Windows does not delete a database that is still open; then the folder stays in the temporary files.
process.on('exit', () => { try { rmSync(dataDir(), { recursive: true, force: true }) } catch (e) { if (process.platform !== 'win32') throw e } })
process.on('disconnect', () => process.exit())
if (!process.env.SPENSY_E2E_EMPTY) await import('./seed.ts')
await import('../../server/index.ts')
