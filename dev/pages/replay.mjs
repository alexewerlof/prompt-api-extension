/**
 * Replay a captured page through the real extractor and the real pipeline.
 *
 * This is the point of `dev/pages/`: the same `extractPageInPageContext` the extension runs
 * in a tab, against a page that will not change under us — no network, no extension, no
 * login. What it deliberately does not do is talk to a model: a capture answers "what text
 * would the model be given", which is where extraction bugs live.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { chromiumExecutablePath } from '../e2e/browser.mjs'
import { extractFunctionSource } from '../../scripts/extract-source.js'
import { CAPTURE_VERSION } from './capture-format.mjs'

const ROOT = dirname(fileURLToPath(import.meta.url))

/** One browser for a whole run: launching costs more than every replay put together. */
let browserPromise

function launch() {
	browserPromise ??= chromium.launch({ executablePath: chromiumExecutablePath(), args: ['--no-sandbox'] })
	return browserPromise
}

export async function closeReplayBrowser() {
	if (!browserPromise) return
	const browser = await browserPromise
	browserPromise = undefined
	await browser.close()
}

export function capturePath(name, file = 'page.html') {
	return join(ROOT, name, file)
}

/**
 * Every capture directory, sorted, from `dev/pages/` and from `dev/pages/local/`.
 *
 * `local/` is git-ignored: it is where a capture of a page we may look at but not ship goes,
 * so a personal fixture still protects the extractor on this machine without putting someone
 * else's page in the repository.
 */
export function captureNames() {
	const names = []
	for (const [directory, prefix] of [
		[ROOT, ''],
		[join(ROOT, 'local'), 'local/'],
	]) {
		let entries
		try {
			entries = readdirSync(directory, { withFileTypes: true })
		} catch {
			continue
		}
		for (const entry of entries) {
			if (!entry.isDirectory()) continue
			if (existsSync(join(directory, entry.name, 'page.json'))) names.push(`${prefix}${entry.name}`)
		}
	}
	return names.sort()
}

/** Read a capture directory into one object. */
export function loadCapture(name) {
	const meta = JSON.parse(readFileSync(capturePath(name, 'page.json'), 'utf8'))
	if (meta.version !== CAPTURE_VERSION) {
		throw new Error(`Capture "${name}" has version ${meta.version}, expected ${CAPTURE_VERSION}.`)
	}
	const html = readFileSync(capturePath(name), 'utf8')
	return { name, meta, html }
}

/**
 * Render a capture and run the extractor on it, returning its raw `InjectResult`.
 *
 * External requests are aborted on purpose: a replay must not fetch the live page, and the
 * only network a capture needs is none. Visibility is restored from the capture instead —
 * `checkVisibility` is stubbed with the browser's recorded verdicts, and the recorded
 * `display`/`visibility` are put back as inline styles so `getComputedStyle` agrees with
 * the verdict for the elements that matter (`none`, `contents`, `hidden`).
 */
export async function replay(capture, options = {}) {
	const { meta, html } = capture
	const browser = await launch()
	const page = await browser.newPage()
	try {
		await page.route('**/*', (route) => route.abort())
		await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 120_000 })

		const recorded = meta.hidden.length
		// Restore the styles the verdicts came from, then stub the API itself. Elements are
		// named by their path in the captured tree, not by document order, so a `script`
		// removed between capture and replay cannot shift the record onto its neighbours.
		await page.evaluate(
			({ entries, url }) => {
				// `setContent` leaves the document at about:blank, so a relative link would be
				// resolved against it and every `href` in the markdown would say `about:blank`.
				// A `<base>` puts the captured address back, which is what the extractor resolves
				// against in a real tab.
				if (url) document.head.insertAdjacentHTML('afterbegin', `<base href=${JSON.stringify(url)}>`)
				const resolve = (path) => {
					let node = document.documentElement
					for (const step of path.split('.')) {
						node = node?.children[Number(step)]
						if (!node) return null
					}
					return node
				}
				const byNode = new Map()
				for (const entry of entries) {
					const node = resolve(entry.path)
					if (!node) continue
					byNode.set(node, entry)
					if (node instanceof HTMLElement) {
						node.style.setProperty('display', entry.display)
						node.style.setProperty('visibility', entry.visibility)
					}
				}
				Object.defineProperty(Element.prototype, 'checkVisibility', {
					configurable: true,
					value(options) {
						if (!options?.checkVisibilityCSS) return true
						return !byNode.has(this)
					},
				})
				return byNode.size
			},
			{ entries: meta.hidden, url: meta.url },
		)

		// Serialized exactly as `chrome.scripting.executeScript({ func })` does it: the build
		// assembles the modules into this one function, and it is that text Chrome receives.
		const source = await extractFunctionSource()
		const request = { mode: 'page', ...(options.debug ? { debug: true } : {}) }
		const injection = await page.evaluate(`(${source})(${JSON.stringify(request)})`)
		// A hand-written fixture has no recorded text to measure against, so the replay page's own
		// is used instead. With no stylesheets loaded that is the markup's text, which is exactly
		// what a fixture's inline styles describe; for a real capture `meta.visibleText` wins.
		const replayedText = await page.evaluate(() => document.body.innerText ?? '')
		return { injection, recorded, replayedText }
	} finally {
		await page.close()
	}
}

/** Write a capture directory: `page.html` plus `page.json`. */
export function writeCapture(name, description, expect = {}) {
	const directory = capturePath(name, '.')
	mkdirSync(directory, { recursive: true })
	const { html, ...meta } = description
	writeFileSync(capturePath(name), html)
	writeFileSync(
		capturePath(name, 'page.json'),
		JSON.stringify({ version: CAPTURE_VERSION, ...meta, expect }, null, '\t'),
	)
	return capturePath(name, 'page.json')
}
