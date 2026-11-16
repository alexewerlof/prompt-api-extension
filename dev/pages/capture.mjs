/**
 * Capture a page for the extraction fixtures: `dev/pages/<name>/{page.html,page.json}`.
 *
 * Two ways in, because the pages worth protecting are usually the ones a bot cannot load:
 *
 *   # attach to a Chrome you started with --remote-debugging-port=9222, on the page you have
 *   node dev/pages/capture.mjs --cdp http://localhost:9222 --name amazon-product
 *
 *   # let Playwright open the page itself (public pages only; a shop or a search engine will
 *   # answer a bot check instead)
 *   node dev/pages/capture.mjs https://example.com/article --name example-article
 *
 * `--local` writes under `dev/pages/local/`, which is git-ignored: for a page we may read but
 * must not commit. Nothing here fetches anything but the page you name.
 */
import { chromium } from 'playwright-core'
import { chromiumExecutablePath } from '../e2e/browser.mjs'
import { describePageForCapture } from './capture-in-page.mjs'
import { capturePath, writeCapture } from './replay.mjs'

function parseArgs(argv) {
	const args = { url: undefined, name: undefined, cdp: undefined, local: false, wait: 2500 }
	for (let index = 0; index < argv.length; index += 1) {
		const value = argv[index]
		if (value === '--name' || value === '-n') args.name = argv[++index]
		else if (value === '--cdp') args.cdp = argv[++index]
		else if (value === '--wait') args.wait = Number(argv[++index])
		else if (value === '--local') args.local = true
		else if (!value.startsWith('-')) args.url = value
	}
	if (!args.name)
		args.name = (args.url ?? 'page')
			.replace(/^https?:\/\//, '')
			.replace(/[^a-z0-9]+/gi, '-')
			.slice(0, 60)
	return args
}

async function captureFromPage(page) {
	// Let the page settle: lazy content and late layout are the reason a capture is worth
	// taking from a real browser in the first place.
	await page.waitForLoadState('domcontentloaded')
	await page.waitForTimeout(args.wait)
	return page.evaluate(describePageForCapture, {})
}

const args = parseArgs(process.argv.slice(2))
if (!args.cdp && !args.url) {
	console.error('Give a URL, or --cdp <url> to capture the page open in your own browser.')
	process.exit(1)
}

const name = args.local ? `local/${args.name}` : args.name
let browser
let page
let attached = false

if (args.cdp) {
	browser = await chromium.connectOverCDP(args.cdp)
	const context = browser.contexts()[0]
	if (!context) throw new Error('No browser context on that endpoint.')
	const pages = context.pages()
	page =
		(args.url && pages.find((candidate) => candidate.url().includes(args.url))) ??
		pages.find((candidate) => candidate.url().startsWith('http')) ??
		(await context.newPage())
	if (args.url && !page.url().includes(args.url)) await page.goto(args.url, { waitUntil: 'domcontentloaded' })
	attached = true
} else {
	browser = await chromium.launch({ executablePath: chromiumExecutablePath(), args: ['--no-sandbox'] })
	page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
	await page.goto(args.url, { waitUntil: 'domcontentloaded', timeout: 60_000 })
}

const description = await captureFromPage(page)
if (!args.cdp) await browser.close()
else if (attached) await browser.close()

const target = writeCapture(name, description, {})
console.log(`captured ${name}`)
console.log(`  ${capturePath(name)}`)
console.log(`  ${description.visibleText.length.toLocaleString('en-US')} chars of visible text`)
console.log(`  ${target}`)
