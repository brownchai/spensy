// Usage: node docs/make-guide.ts <file.pdf>
import { chromium } from '@playwright/test'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage()
await page.goto(pathToFileURL(join(import.meta.dirname, 'guide.html')).href)
await page.pdf({ path: process.argv[2] ?? 'Spensy-Guide-Book.pdf', preferCSSPageSize: true, printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: '<div style="width:100%;text-align:center;font:8px sans-serif;color:#5b6562"><span class="pageNumber"></span></div>' })
await browser.close()
