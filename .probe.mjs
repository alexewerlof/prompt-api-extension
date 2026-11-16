/**
 * Temporary probe: replay a captured page DOM through the real in-page extractor, so the
 * pipeline can be run on the result under jsdom (see `src/zz-probe.test.ts`).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { chromiumExecutablePath } from './dev/e2e/browser.mjs'
import { extractPageInPageContext } from './src/browser/extract/inject.ts'

const file = process.argv[2] ?? '/tmp/amazon-dom.html'
const out = process.argv[3] ?? '/tmp/amazon-inject.json'
const html = readFileSync(file, 'utf8')

const browser = await chromium.launch({ executablePath: chromiumExecutablePath(), args: ['--no-sandbox'] })
const page = await browser.newPage()
// No network: external stylesheets and images cannot load, so computed visibility here is
// only what the inline styles say. Honest, but it is the capture's limitation.
await page.route('**/*', (route) => route.abort())
await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 120000 })

const visible = await page.evaluate(() => ({
	title: document.title,
	innerText: document.body.innerText ?? '',
}))

const source = extractPageInPageContext.toString()
const run = (fnSource) => page.evaluate(`(${fnSource})({ mode: 'page' })`)

const shipped = await run(source)
const withoutGuard = await run(source.replace("return displayOf(element) !== 'contents'", 'return true'))

writeFileSync(out, JSON.stringify({ url: file, visible, shipped, withoutGuard }))
console.log(
	JSON.stringify({
		title: visible.title.slice(0, 70),
		visibleChars: visible.innerText.length,
		visibleWords: (visible.innerText.match(/\S+/g) ?? []).length,
		shipped: { html: shipped.html.length, aria: shipped.aria.length, text: shipped.text.length },
		withoutGuard: { html: withoutGuard.html.length, aria: withoutGuard.aria.length },
	}),
)

await browser.close()
