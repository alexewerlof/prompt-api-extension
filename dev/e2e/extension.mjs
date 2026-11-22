import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { chromiumExecutablePath } from './browser.mjs'
import { startMockMcpServer } from './mock-mcp-server.mjs'

/**
 * Loads the real unpacked extension into Chromium and checks the pieces the plain-page
 * harness cannot reach: the service worker, the typed RPC transport, the Settings page,
 * extension-only asset URLs, the page extractor, and the side panel toolbar behavior.
 *
 * Branded Google Chrome refuses `--load-extension`, so this must run on Playwright's
 * bundled Chromium.
 */
const DIST = resolve('dist')
const EXPECTED_ERRORS = [/The selected options are not supported/]

const FIXTURE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Fixture Pricing</title>
<meta name="description" content="Fixture description">
<meta name="author" content="Ada Lovelace">
<meta property="article:published_time" content="2026-01-02">
<link rel="canonical" href="/canonical">
<link rel="icon" href="/favicon.ico">
<script>console.log('tracking script')</script>
<style>.x{color:red}</style>
</head>
<body>
<nav><a href="/nav">Navigation</a></nav>
<!-- A real page wraps its main column like this, and checkVisibility() reports an
     element with display: contents as invisible because it generates no box. The
     article inside must survive that. -->
<div role="main" style="display: contents">
<article>
  <h1>Pricing</h1>
  <p>Starter costs <strong>10 EUR</strong> per month.</p>
  <h2>Teams</h2>
  <p>Teams costs 25 EUR. <a href="/next?utm_source=news">Read more</a></p>
  <pre><code class="language-js">const price = 10</code></pre>
  <table><thead><tr><th>Plan</th><th>Price</th></tr></thead><tbody><tr><td>Starter</td><td>10</td></tr></tbody></table>
  <img src="/chart.png" alt="Chart">
  <div hidden>hidden-text-marker</div>
</article>
</div>
<my-widget></my-widget>
<iframe srcdoc="<p>iframe-content-text</p>"></iframe>
<script>
  class MyWidget extends HTMLElement {
    constructor() {
      super()
      this.attachShadow({ mode: 'open' }).innerHTML = '<p>shadow-content-text</p>'
    }
  }
  customElements.define('my-widget', MyWidget)
</script>
</body>
</html>`

/**
 * The fixture, on one loopback address, for tests that need the *same* document twice.
 *
 * `port` is exposed so a test can reach it by another name: Chrome resolves the whole of
 * `.localhost` to loopback, and `http://alias.localhost:PORT` is a different **origin**, so the
 * staged `http://127.0.0.1/*` grant does not cover it — exactly the state of a site the user
 * never allowed.
 */
function startFixtureServer() {
	const server = createServer((_request, response) => {
		response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
		response.end(FIXTURE_HTML)
	})
	return new Promise((resolveListen) => {
		server.listen(0, '127.0.0.1', () => {
			const address = server.address()
			resolveListen({
				port: address.port,
				url: `http://127.0.0.1:${address.port}/fixture`,
				close: () =>
					new Promise((done) => {
						// Chrome keeps the socket alive; without this the close hangs forever.
						server.closeAllConnections()
						server.close(() => done())
					}),
			})
		})
	})
}

const openContexts = []

/** The directory the browser loads. `stageExtension` replaces it with the patched copy. */
let extensionDir = DIST

/**
 * Copy `dist/` and give the copy one loopback host grant.
 *
 * The shipped manifest carries no `host_permissions` at all, so a fresh profile holds no site — and
 * Chrome's host-permission dialog is native UI that Playwright cannot dismiss. Extracting the
 * localhost fixture is exactly what a grant exists for, so the copy stands in for the one prompt a
 * user answers, while the manifest that ships stays free of any site. The same temporary path is
 * used for every launch so the unpacked extension id (a hash of that path) stays stable across
 * the profile reused by the later checks.
 */
async function stageExtension() {
	const staging = await mkdtemp(join(tmpdir(), 'lbai-ext-dist-'))
	const dir = join(staging, 'extension')
	await cp(DIST, dir, { recursive: true })
	const manifestPath = join(dir, 'manifest.json')
	const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
	manifest.host_permissions = ['http://127.0.0.1/*']
	await writeFile(manifestPath, `${JSON.stringify(manifest, null, '\t')}\n`)
	return { dir, cleanup: () => rm(staging, { recursive: true, force: true }) }
}

async function launch(profile) {
	const context = await chromium.launchPersistentContext(profile, {
		executablePath: chromiumExecutablePath(),
		headless: false,
		args: [
			'--headless=new',
			`--disable-extensions-except=${extensionDir}`,
			`--load-extension=${extensionDir}`,
			'--no-sandbox',
		],
		// Playwright disables extensions by default; this switch must be dropped.
		ignoreDefaultArgs: ['--disable-extensions'],
	})
	openContexts.push(context)
	const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 20000 }))
	const extensionId = new URL(worker.url()).host
	return { context, extensionId, worker }
}

/** Chromium may still be flushing its profile when we delete it. */
async function removeProfile(profile) {
	for (let attempt = 0; attempt < 5; attempt += 1) {
		try {
			await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
			return
		} catch {
			await new Promise((done) => setTimeout(done, 300))
		}
	}
}

async function main() {
	const profile = await mkdtemp(join(tmpdir(), 'lbai-ext-'))
	const staged = await stageExtension()
	extensionDir = staged.dir
	const fixture = await startFixtureServer()
	// The same pages, reachable by another loopback name: a different origin with no grant.
	const ungrantedUrl = `http://ungranted.localhost:${fixture.port}/fixture`
	const failures = []
	const pageErrors = []
	/** Every console line the first panel logged, so a boot fact can be asserted rather than guessed. */
	const logs = []

	try {
		let { context, extensionId, worker } = await launch(profile)
		console.log(`shows up as chrome-extension://${extensionId}`)

		const page = await context.newPage()
		page.on('pageerror', (error) => pageErrors.push(error.message))
		page.on('console', (message) => {
			logs.push(message.text())
			if (message.type() === 'error' && !EXPECTED_ERRORS.some((pattern) => pattern.test(message.text()))) {
				failures.push(`console: ${message.text()}`)
			}
		})
		page.on('response', (response) => {
			if (response.status() >= 400) failures.push(`HTTP ${response.status()} ${response.url()}`)
		})

		await page.setViewportSize({ width: 520, height: 1100 })
		await page.goto(`chrome-extension://${extensionId}/side-panel.html`)
		await page.waitForSelector('.app', { timeout: 20000 })

		assert.equal(await page.locator('.composer__input').isVisible(), true)
		assert.equal(await page.locator('.header__name').count(), 0)
		assert.equal(await page.locator('.header__logo').count(), 0)

		// 1. The toolbar button adds the page on screen, so Chrome's own "toggle the panel"
		//    behavior has to be off and the click has to reach the worker's own listener.
		const behavior = await page.evaluate(() => chrome.sidePanel.getPanelBehavior())
		assert.equal(behavior.openPanelOnActionClick, false, 'the worker should own the toolbar click')
		assert.equal(await worker.evaluate(() => chrome.action.onClicked.hasListeners()), true)

		// 2. Static assets resolve from the extension root.
		const iconOk = await page.evaluate(async () => (await fetch('./images/icon-32.png')).ok)
		assert.equal(iconOk, true, 'extension image asset did not resolve')

		// 3. The background answers the typed RPC protocol.
		const pending = await page.evaluate(() =>
			chrome.runtime.sendMessage({ __lbai_rpc__: true, request: { type: 'page.pending' } }),
		)
		assert.equal(pending.ok, true)
		assert.ok(Array.isArray(pending.value.pages))

		// 3b. The run host is a real offscreen document, and it booted. This is the one thing the
		//     web harness cannot prove: `chrome.offscreen` exists only in a real extension, and an
		//     offscreen document has no window to look at — so the worker's own probe is the test.
		//     `harness.ensure` is idempotent, which is why asking here cannot create a second one.
		const harness = await page.evaluate(() =>
			chrome.runtime.sendMessage({ __lbai_rpc__: true, request: { type: 'harness.ensure' } }),
		)
		assert.equal(harness.ok, true, 'harness.ensure should answer')
		// The document is created before its script runs, so a fresh profile may need a moment.
		let host = harness.value
		for (let attempt = 0; attempt < 50 && !host.running; attempt += 1) {
			await new Promise((done) => setTimeout(done, 100))
			host = (
				await page.evaluate(() =>
					chrome.runtime.sendMessage({ __lbai_rpc__: true, request: { type: 'harness.ensure' } }),
				)
			).value
		}
		assert.equal(host.running, true, `the harness document did not boot: ${JSON.stringify(host)}`)
		assert.match(host.report.href, /harness\.html$/)
		assert.equal(host.report.ready, true)
		// It booted *with* a real session area. An offscreen document has only `chrome.runtime`, so
		// `injected` is the proof that `/tmp`'s transport went through the worker's RPC rather than
		// silently falling back to the in-memory map — which would make scratch look durable.
		assert.equal(host.report.session, 'injected', `session area was ${host.report.session}`)
		assert.equal(host.report.failure, undefined, `boot failed: ${host.report.failure}`)
		// One document per profile: the second ensure must not have created another.
		const contexts = await worker.evaluate(() =>
			chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }),
		)
		assert.equal(contexts.length, 1, 'exactly one offscreen document should exist')
		// And it owns the run, which is the fact the whole migration turns on: this panel is a
		// view, not the writer.
		assert.equal(host.report.ownsLog, true, 'the harness document should claim the run')
		assert.ok(
			logs.some((line) => /run host: ready at .*owns the run/.test(line)),
			`the panel did not attach to the host: ${JSON.stringify(logs.filter((line) => line.includes('run host')))}`,
		)

		// 3b2. The panel and the offscreen document share one `BroadcastChannel`, which is the
		//      transport the migration chose *because* it works between two extension documents.
		//      No worker, no `runtime.sendMessage` — the panel asks and the host answers.
		const asked = await page.evaluate(
			() =>
				new Promise((resolve) => {
					const channel = new BroadcastChannel('local-browser-ai:run')
					const timer = setTimeout(() => {
						channel.close()
						resolve({ answered: false })
					}, 5000)
					channel.onmessage = (event) => {
						const reply = event.data
						if (!reply || reply.id !== 'ext-1') return
						clearTimeout(timer)
						channel.close()
						resolve({ answered: true, value: reply.value })
					}
					channel.postMessage({ id: 'ext-1', command: { type: 'hello' } })
				}),
		)
		assert.equal(asked.answered, true, 'the offscreen document did not answer the panel on the channel')
		assert.ok(
			asked.value && typeof asked.value.conversation?.id === 'string',
			`the host should answer with a snapshot: ${JSON.stringify(asked.value)?.slice(0, 300)}`,
		)

		// 3c. The scratch area is shared, not per-document: a key written through the worker's RPC
		//     (the path the harness takes) is visible to the panel's own `chrome.storage.session`,
		//     and removed again. That is the whole contract `/tmp` rests on.
		const scratch = await page.evaluate(async () => {
			const written = await chrome.runtime.sendMessage({
				__lbai_rpc__: true,
				request: { type: 'storage.session.set', key: 'e2e:scratch', value: { text: 'hi' } },
			})
			const seen = (await chrome.storage.session.get('e2e:scratch'))['e2e:scratch']
			const read = await chrome.runtime.sendMessage({
				__lbai_rpc__: true,
				request: { type: 'storage.session.get', key: 'e2e:scratch', fallback: null },
			})
			const listed = await chrome.runtime.sendMessage({
				__lbai_rpc__: true,
				request: { type: 'storage.session.entries', prefix: 'e2e:' },
			})
			await chrome.runtime.sendMessage({
				__lbai_rpc__: true,
				request: { type: 'storage.session.remove', key: 'e2e:scratch' },
			})
			const gone = (await chrome.storage.session.get('e2e:scratch'))['e2e:scratch']
			return { written, seen, read, listed, gone }
		})
		assert.equal(scratch.written.ok, true)
		assert.deepEqual(scratch.seen, { text: 'hi' }, 'the panel should see what the RPC wrote')
		// The envelope wraps the typed result, which itself wraps the value: `get` answers
		// `{ value }` so a caller's fallback survives the round trip.
		assert.deepEqual(scratch.read.value, { value: { text: 'hi' } })
		assert.equal(scratch.listed.value.entries.length, 1)
		assert.equal(scratch.gone, undefined)

		// 3d. The watchdog exists, and it is the thing that brings the host back. An alarm is the
		//     only scheduler that survives a killed worker, so a document that vanished while
		//     nobody was watching is repaired by it rather than staying gone for the session.
		const alarm = await page.evaluate(async () => chrome.alarms.get('harness-watchdog'))
		assert.ok(alarm, 'the harness watchdog alarm should be registered')
		assert.ok(alarm.periodInMinutes > 0, 'the watchdog should be a periodic alarm')

		// Destroy the document the way a crash would, and ask the path the alarm takes to rebuild
		// it. `harness.ensure` is that path (`runHarnessWatchdog` calls the same `ensureHarness`),
		// so this proves the recovery rather than merely the probe.
		await page.evaluate(() => chrome.offscreen.closeDocument())
		await page.waitForFunction(
			async () => (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length === 0,
			undefined,
			{ timeout: 5000 },
		)
		const revived = await page.evaluate(() =>
			chrome.runtime.sendMessage({ __lbai_rpc__: true, request: { type: 'harness.ensure' } }),
		)
		assert.equal(revived.ok, true)
		let back = revived.value
		for (let attempt = 0; attempt < 60 && !back.running; attempt += 1) {
			await new Promise((done) => setTimeout(done, 100))
			back = (
				await page.evaluate(() =>
					chrome.runtime.sendMessage({ __lbai_rpc__: true, request: { type: 'harness.ensure' } }),
				)
			).value
		}
		assert.equal(back.running, true, `the host was not recreated: ${JSON.stringify(back)}`)
		assert.equal(back.report.session, 'injected')

		const invalid = await page.evaluate(() =>
			chrome.runtime.sendMessage({ __lbai_rpc__: true, request: { type: 'nope' } }),
		)
		assert.equal(invalid.ok, false)
		assert.equal(invalid.error.kind, 'invalid-request')

		// 4. Real extraction. The shipped manifest grants no site, so the copy this run loads
		//    re-adds `http://127.0.0.1/*` and the injected function runs against a real page with
		//    the same authority a user's first prompt gives it.
		const fixtureTab = await context.newPage()
		await fixtureTab.goto(fixture.url)
		const fixtureTabId = await page.evaluate(async (url) => {
			const tabs = await chrome.tabs.query({})
			return tabs.find((tab) => tab.url === url)?.id ?? null
		}, fixture.url)
		assert.ok(fixtureTabId, 'the fixture tab should be scriptable through the copied loopback grant')
		const extracted = await page.evaluate(async (url) => {
			const tabs = await chrome.tabs.query({})
			const target = tabs.find((tab) => tab.url === url)
			if (!target?.id) return { error: 'fixture tab not found' }
			return chrome.runtime.sendMessage({
				__lbai_rpc__: true,
				request: { type: 'tab.extract', tabId: target.id },
			})
		}, fixture.url)

		assert.equal(extracted.ok, true, `extraction failed: ${JSON.stringify(extracted)}`)
		const result = extracted.value
		assert.equal(result.title, 'Fixture Pricing')
		assert.equal(result.description, 'Fixture description')
		assert.equal(result.byline, 'Ada Lovelace')
		assert.equal(result.publishedTime, '2026-01-02')
		assert.match(result.canonicalUrl, /^http:\/\/127\.0\.0\.1:\d+\/canonical$/)
		assert.match(result.faviconUrl, /^http:\/\/127\.0\.0\.1:\d+\/favicon\.ico$/)

		// Content is kept; chrome, scripts and hidden nodes are dropped. The article sits
		// inside a `display: contents` main column, which real Chromium reports to
		// `checkVisibility()` as invisible — the regression that emptied the capture.
		assert.match(result.html, /Starter costs/)
		assert.match(result.html, /Teams costs 25 EUR/)
		assert.doesNotMatch(result.html, /tracking script/)
		assert.doesNotMatch(result.html, /<nav/i)
		assert.doesNotMatch(result.html, /hidden-text-marker/)

		// Relative URLs are made absolute.
		assert.match(result.html, /href="http:\/\/127\.0\.0\.1:\d+\/next\?utm_source=news"/)
		assert.match(result.html, /src="http:\/\/127\.0\.0\.1:\d+\/chart\.png"/)

		// Open shadow roots and same-origin frames are flattened into the page content.
		assert.match(result.html, /shadow-content-text/)
		assert.match(result.html, /iframe-content-text/)

		// 3a. The live bridge, in the real worker against the real page. Installing it is what a
		//     capture does; reading through it is what `/live/<handle>.md` does, and it needs no
		//     permission of its own — messaging a script we put in the document asks for nothing.
		const installed = await page.evaluate(async (tabId) => {
			return chrome.runtime.sendMessage({
				__lbai_rpc__: true,
				request: { type: 'tab.live.install', tabId },
			})
		}, fixtureTabId)
		assert.equal(installed.ok, true, `installing the bridge failed: ${JSON.stringify(installed)}`)
		assert.equal(installed.value.live, true, 'the page should accept the bridge')

		const live = await page.evaluate(async (url) => {
			return chrome.runtime.sendMessage({
				__lbai_rpc__: true,
				request: { type: 'tab.live.read', url },
			})
		}, fixture.url)
		assert.equal(live.ok, true)
		assert.equal(live.value.live, true, 'the tab should answer its own bridge')
		assert.match(live.value.result.text, /Starter costs/)

		// The badge states two facts in two channels, and this test owns the **colour**: it is the
		// script, and it is the half that went stale in the report. The symbol is the panel's fact —
		// this chat holds no page, so a plus is the right symbol, and the panel asserts the other
		// case through its own surface (scenario 66).
		const readBadge = (tabId) =>
			page.evaluate(async (id) => {
				const [text, rgb] = await Promise.all([
					chrome.action.getBadgeText({ tabId: id }),
					chrome.action.getBadgeBackgroundColor({ tabId: id }),
				])
				return { text, color: Array.isArray(rgb) ? rgb.slice(0, 3).join(',') : String(rgb) }
			}, tabId)
		const GREEN = '30,142,62'
		const ORANGE = '232,113,10'

		const bridged = await readBadge(fixtureTabId)
		assert.equal(bridged.color, GREEN, `a page that answers is green: ${JSON.stringify(bridged)}`)
		assert.equal(bridged.text, '+', 'this chat holds no page, so the symbol is a plus')

		// 3b. A navigation replaces the document, and the bridge dies with it. The tab then holds no
		//     script and the extension has no grant for the new origin, so the colour has to go
		//     orange. A green badge there is exactly the lie the report described.
		await fixtureTab.goto(ungrantedUrl)
		const settled = await page.evaluate(
			async ([tabId, deadlineAt]) => {
				const seen = []
				while (Date.now() < deadlineAt) {
					const [text, rgb] = await Promise.all([
						chrome.action.getBadgeText({ tabId }),
						chrome.action.getBadgeBackgroundColor({ tabId }),
					])
					const color = Array.isArray(rgb) ? rgb.slice(0, 3).join(',') : String(rgb)
					seen.push(`${text} ${color}`)
					// Orange is the part that cannot be right until the script is gone.
					if (color === '232,113,10') return { text, color, seen }
					await new Promise((done) => setTimeout(done, 100))
				}
				return { seen, text: '', color: '' }
			},
			[fixtureTabId, Date.now() + 5000],
		)
		assert.equal(settled.color, ORANGE, `the badge stayed green: ${JSON.stringify(settled.seen)}`)
		assert.equal(settled.text, '+', 'a page with no script is a plus')

		// And the page really is unreadable now: the file the chat reads says so instead of
		// handing back the old text as if it were this page.
		const stale = await page.evaluate(async (url) => {
			return chrome.runtime.sendMessage({
				__lbai_rpc__: true,
				request: { type: 'tab.live.read', url },
			})
		}, fixture.url)
		assert.equal(stale.ok, true)
		assert.equal(stale.value.live, false, 'a document that navigated away must not answer for the old address')

		// 3c. The same tab, back on the granted origin: the grant is still there and asks nothing
		//     new, so the page is connected again without a click — which is the one case where
		//     green may survive a navigation. This also restores the page the next step reads.
		await fixtureTab.goto(fixture.url)
		let reconnected = { text: '', color: '' }
		for (let attempt = 0; attempt < 50; attempt += 1) {
			reconnected = await readBadge(fixtureTabId)
			if (reconnected.color === GREEN) break
			await new Promise((done) => setTimeout(done, 100))
		}
		assert.equal(reconnected.color, GREEN, 'a granted origin should be connected again after a navigation')

		// 3d. A page nothing may read at all: the extension's own Settings page. The badge is a grey
		//     dash and the button stays **live**, because on these pages a click is the dependable
		//     way into the panel. Disabling the action was tried and reverted for exactly that.
		const ownPage = await context.newPage()
		await ownPage.goto(`chrome-extension://${extensionId}/settings.html`)
		await ownPage.waitForSelector('.settings', { timeout: 20000 })
		const ownTabId = await page.evaluate(async (url) => {
			const tabs = await chrome.tabs.query({})
			return tabs.find((tab) => tab.url === url)?.id ?? null
		}, `chrome-extension://${extensionId}/settings.html`)
		assert.ok(ownTabId, 'the extension page should be a tab')
		let unreadable = { enabled: true, text: 'x', title: '' }
		for (let attempt = 0; attempt < 50; attempt += 1) {
			unreadable = await page.evaluate(async (id) => {
				return {
					enabled: await chrome.action.isEnabled(id),
					text: await chrome.action.getBadgeText({ tabId: id }),
					title: await chrome.action.getTitle({ tabId: id }),
				}
			}, ownTabId)
			if (unreadable.text === '–') break
			await new Promise((done) => setTimeout(done, 100))
		}
		assert.equal(unreadable.text, '–', `an unreadable page needs a grey dash: ${JSON.stringify(unreadable)}`)
		assert.equal(unreadable.enabled, true, 'and the button stays live: it is how the panel opens there')
		assert.match(unreadable.title, /cannot read this page/i, 'and still says why')
		await ownPage.close()

		// 3e. The tab it can read is still live and unmarked by any of this.
		const readable = await page.evaluate((id) => chrome.action.isEnabled(id), fixtureTabId)
		assert.equal(readable, true, 'a readable page leaves the action enabled')

		// 4a. The Markdown view is an extension page of its own, and it runs the whole chain:
		//     the worker reads the tab, the page turns it into markdown. Text that only the
		//     real extractor keeps proves the conversion is the real one.
		const markdownView = await context.newPage()
		markdownView.on('pageerror', (error) => pageErrors.push(error.message))
		await markdownView.goto(`chrome-extension://${extensionId}/markdown-view.html?tab=${fixtureTabId}`)
		await markdownView.waitForSelector('.markdown', { timeout: 20000 })
		assert.match(await markdownView.locator('.markdown-view__title').textContent(), /Fixture Pricing/)
		assert.match(await markdownView.locator('.markdown').innerText(), /Starter costs 10 EUR/)
		assert.match(await markdownView.locator('.markdown-view__summary').textContent(), /words/)
		// Raw is the document the model would be given: markdown syntax, not rendered text.
		await markdownView.getByRole('button', { name: 'Raw' }).click()
		const raw = await markdownView.locator('.code-block code').textContent()
		assert.match(raw, /Teams/)
		assert.match(raw, /\*\*10 EUR\*\*/)
		// The tracking parameter was cleaned while the page became markdown.
		assert.doesNotMatch(raw, /utm_source/)
		await markdownView.close()
		await fixtureTab.close()

		// 5. The Settings page loads from the same manifest.
		const settingsPage = await context.newPage()
		settingsPage.on('pageerror', (error) => pageErrors.push(error.message))
		await settingsPage.goto(`chrome-extension://${extensionId}/settings.html`)
		await settingsPage.waitForSelector('.settings', { timeout: 20000 })
		assert.equal(await settingsPage.locator('.settings__nav-item').count(), 9)
		// The brand is the extension icon plus its manifest name, and General leads the rail.
		assert.equal(await settingsPage.locator('.settings__nav-item').first().textContent(), 'General')
		assert.equal(
			await settingsPage.locator('.settings__brand-icon').getAttribute('src'),
			`chrome-extension://${extensionId}/images/icon-32.png`,
		)
		assert.match(await settingsPage.locator('.settings__brand-label').textContent(), /Local Browser AI/)

		// 5a. Site access lists what Chrome reports as granted. This profile holds the staged
		//     manifest's required host and nothing else, and Chrome refuses to remove a required
		//     origin, so an empty list is the contract either way: nothing unremovable is offered,
		//     and the two declared `optional_host_permissions` patterns — declared, never asked for
		//     — are not reported as grants. The message records what `getAll()` actually said.
		await settingsPage.locator('.settings__nav-item:has-text("Site access")').click()
		await settingsPage.waitForSelector('section.group:has-text("Granted sites") .empty-text')
		const granted = await settingsPage.evaluate(async () => (await chrome.permissions.getAll()).origins ?? [])
		assert.equal(
			await settingsPage.locator('section.group:has-text("Granted sites") .row-item').count(),
			0,
			`chrome.permissions.getAll() reported ${JSON.stringify(granted)}`,
		)

		// 4a. The rail links really open Chrome's own pages. A `chrome://` URL is only reachable from
		//     `tabs.create`, so this is the one place the real browser can prove it.
		const platformAction = settingsPage.locator('.settings__nav-action', { hasText: 'Platform Settings' })
		assert.equal(await platformAction.textContent(), 'Platform Settings…')
		assert.equal(await platformAction.isDisabled(), false)
		await platformAction.click()
		await settingsPage.waitForFunction(
			async () => (await chrome.tabs.query({})).some((tab) => tab.url?.startsWith('chrome://extensions/?id=')),
			undefined,
			{ timeout: 10000 },
		)
		const extensionSettingsUrl = `chrome://extensions/?id=${extensionId}`
		assert.equal(
			await settingsPage.evaluate(async () => {
				const tabs = await chrome.tabs.query({})
				return tabs.find((tab) => tab.url?.startsWith('chrome://extensions/?id='))?.url ?? null
			}),
			extensionSettingsUrl,
		)
		// Close what this probe opened, so the reused profile does not accumulate tabs.
		await settingsPage.evaluate(async () => {
			const tabs = await chrome.tabs.query({})
			const opened = tabs.find((tab) => tab.url?.startsWith('chrome://extensions/?id='))
			if (opened?.id !== undefined) await chrome.tabs.remove(opened.id)
		})
		await settingsPage.close()

		// 5a. Settings stays a single tab. The header gear finds the tab that is already open
		//     and activates it; the `tabs` permission is what makes its URL visible.
		const panel = await context.newPage()
		panel.on('pageerror', (error) => pageErrors.push(error.message))
		await panel.goto(`chrome-extension://${extensionId}/side-panel.html`)
		await panel.waitForSelector('.app', { timeout: 20000 })

		const settingsTabs = () =>
			panel.evaluate(async () => {
				const tabs = await chrome.tabs.query({})
				return tabs
					.filter((tab) => tab.url?.includes('/settings.html'))
					.map((tab) => ({ id: tab.id, active: tab.active, url: tab.url }))
			})
		const until = async (predicate, label) => {
			const deadline = Date.now() + 10000
			while (Date.now() < deadline) {
				if (await predicate()) return
				await new Promise((done) => setTimeout(done, 100))
			}
			throw new Error(`timed out waiting for ${label}`)
		}

		await panel.locator('button[aria-label="Settings"]').click()
		await until(async () => (await settingsTabs()).length === 1, 'the first Settings tab')
		// Bring the panel back, then ask again: it must reuse the tab, not stack a second one.
		await panel.bringToFront()
		await panel.locator('button[aria-label="Settings"]').click()
		await until(async () => {
			const tabs = await settingsTabs()
			return tabs.length === 1 && tabs[0].active === true
		}, 'the open Settings tab to be activated')
		const [settingsTab] = await settingsTabs()
		assert.match(settingsTab.url, new RegExp(`^chrome-extension://${extensionId}/settings\\.html`))
		await panel.close()

		// 5b. An MCP server that rejects browser origins still works, but only when the
		//     manifest grants `declarativeNetRequestWithHostAccess`, the one MV3 mechanism
		//     that can drop a forbidden header. Skipped rather than failed when it is absent.
		const failuresBeforeMcp = failures.length
		const mcp = await startMockMcpServer({ rejectOrigins: true })
		try {
			const mcpPage = await context.newPage()
			mcpPage.on('pageerror', (error) => pageErrors.push(error.message))
			await mcpPage.goto(`chrome-extension://${extensionId}/side-panel.html`)
			await mcpPage.waitForSelector('.app', { timeout: 20000 })

			const canModifyHeaders = await mcpPage.evaluate(
				() => typeof chrome.declarativeNetRequest?.updateSessionRules === 'function',
			)

			const post = (url) =>
				mcpPage.evaluate(
					(u) =>
						fetch(u, {
							method: 'POST',
							headers: {
								'Content-Type': 'application/json',
								Accept: 'application/json, text/event-stream',
							},
							body: JSON.stringify({
								jsonrpc: '2.0',
								id: 1,
								method: 'initialize',
								params: {
									protocolVersion: '2025-06-18',
									capabilities: {},
									clientInfo: { name: 'harness', version: '1' },
								},
							}),
						}).then((response) => response.status),
					url,
				)

			// Without the rule the server refuses the request, so the check is not vacuous.
			assert.equal(await post(mcp.url), 403)
			assert.equal(mcp.seenOrigins.length, 1)
			assert.match(mcp.seenOrigins[0], /^chrome-extension:\/\//)

			if (!canModifyHeaders) {
				console.log('skipping the Origin rule check: the manifest does not grant declarativeNetRequest')
				await mcpPage.close()
			} else {
				// Turning the option on is just a setting; loading it rebuilds the browser rules.
				// It is written into the one database, the way the app writes it — the extension
				// page has IndexedDB, and this is the same row `updateSettings` puts there.
				await mcpPage.evaluate(async (url) => {
					const db = await new Promise((resolve, reject) => {
						const request = indexedDB.open('local-browser-ai')
						request.onsuccess = () => resolve(request.result)
						request.onerror = () => reject(request.error)
					})
					const stored = await new Promise((resolve, reject) => {
						const request = db.transaction('settings', 'readonly').objectStore('settings').get('app')
						request.onsuccess = () => resolve(request.result)
						request.onerror = () => reject(request.error)
					})
					const tools = { ...(stored.tools ?? {}), enabled: [], autoApprove: [], mcp: [] }
					tools.mcp = [
						{
							id: 'mcp_origin_test',
							label: 'Origin-checking server',
							url,
							headers: {},
							enabled: true,
							autoApprove: false,
							disabledTools: [],
							stripOrigin: true,
						},
					]
					await new Promise((resolve, reject) => {
						const tx = db.transaction('settings', 'readwrite')
						tx.objectStore('settings').put({ ...stored, tools }, 'app')
						tx.oncomplete = () => resolve()
						tx.onerror = () => reject(tx.error)
					})
					db.close()
				}, mcp.url)

				await mcpPage.reload()
				await mcpPage.waitForSelector('.app', { timeout: 20000 })
				// The header is gone, so the server answers instead of refusing.
				assert.equal(await post(mcp.url), 200)
				assert.equal(mcp.seenOrigins.length, 1, 'the second request must not send an Origin')
				await mcpPage.close()
			}
		} finally {
			await mcp.close()
		}

		// The 403 above is the point of the check, so drop it from the failure list.
		const allowed = failures.splice(failuresBeforeMcp).filter((entry) => !/403/.test(entry))
		failures.push(...allowed)
		assert.deepEqual(pageErrors, [])
		assert.deepEqual(failures, [])
		await context.close()

		// 6. The toolbar click belongs to the worker: Chrome persists `openPanelOnActionClick`
		//    per profile, and while it is on `action.onClicked` never fires. Whatever set it, the
		//    worker resets it on every start, so a panel that only toggled is brought back.
		console.log('a profile with the panel-toggle flag on…')
		;({ context, extensionId } = await launch(profile))
		const toggling = await context.newPage()
		await toggling.goto(`chrome-extension://${extensionId}/side-panel.html`)
		await toggling.waitForSelector('.app', { timeout: 20000 })
		await toggling.evaluate(() => chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }))
		await context.close()
		;({ context, extensionId } = await launch(profile))
		const repaired = await context.newPage()
		await repaired.goto(`chrome-extension://${extensionId}/settings.html`)
		await repaired.waitForSelector('.settings', { timeout: 20000 })
		const deadline = Date.now() + 8000
		let current = await repaired.evaluate(() => chrome.sidePanel.getPanelBehavior())
		while (current.openPanelOnActionClick && Date.now() < deadline) {
			await new Promise((done) => setTimeout(done, 200))
			current = await repaired.evaluate(() => chrome.sidePanel.getPanelBehavior())
		}
		assert.equal(current.openPanelOnActionClick, false, 'the worker should take over the toolbar click')
		await context.close()

		console.log('✔ extension: service worker, RPC, panel, Settings, extraction, toolbar behavior')
	} catch (error) {
		console.error(`✖ extension smoke test failed\n${error.stack ?? error}`)
		process.exitCode = 1
	} finally {
		await fixture.close()
		for (const context of openContexts) {
			await context.close().catch(() => {})
		}
		await removeProfile(profile)
		await staged.cleanup()
	}
}

main()
