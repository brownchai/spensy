import { defineConfig } from '@playwright/test'
import { cpus } from 'node:os'

// Uses made-up data in temporary folders, on its own ports. Your real records are never opened.
// tests/e2e/base.ts starts one app for each test file. Set SPENSY_E2E_PORT to run several copies at the same time.
export default defineConfig({
  testDir: 'tests/e2e',
  // One file for each worker, and never more than half of the Mac.
  workers: Math.max(1, Math.min(4, Math.floor(cpus().length / 2))),
  timeout: 15_000,
  expect: { timeout: 4_000 },
  reporter: 'line',
  use: { channel: 'chrome', viewport: { width: 1280, height: 900 } }
})
