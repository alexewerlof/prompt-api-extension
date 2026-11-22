import { spawn } from 'node:child_process'
import { mkdir, rm } from 'node:fs/promises'
import { readdir } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { chromiumExecutablePath } from './browser.mjs'
import { chromeShim } from './chrome-shim.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..')
const SCENARIO_DIR = join(HERE, 'scenarios')
const ARTIFACTS = join(HERE, 'artifacts')
const PROFILE = join(HERE, '.profile')
/**
 * The harness port. Unset means "any free one": the suite starts its own server, so a fixed port
 * only exists to collide with a `npm run serve` left running — `PORT=4288` still pins it when a
 * proxy or a debugger needs a known address.
 */
const REQUESTED_PORT = process.env.PORT ? Number(process.env.PORT) : 0
/** Set by `startServer` from the server's own banner: `PORT=0` means only it knows the port. */
let BASE_URL = ''
const SCENARIO_TIMEOUT_MS = Number(process.env.E2E_TIMEOUT_MS ?? 30000)

/**
 * How many browsers to run at once. Each scenario is a page in its own browser with its own
 * profile, so the suite is limited by the slowest one instead of by their sum; `E2E_WORKERS`
 * pins the number and `E2E_WORKERS=1` reproduces the old serial run.
 */
function workerCount(scenarioCount) {
	const requested = Number(process.env.E2E_WORKERS ?? Math.min(4, availableParallelism()))
	if (!Number.isFinite(requested) || requested < 1) return 1
	return Math.min(Math.floor(requested), Math.max(1, scenarioCount))
}

/** The worker indexes to run, and so the profiles to prepare. */
function profiles(count) {
	return Array.from({ length: count }, (_, index) => index)
}

/**
 * A worker's browser profile. One worker keeps the historical `.profile`, so a single-worker
 * run still shares its state across runs the way it always did.
 */
function profilePath(index, count) {
	return count === 1 ? PROFILE : `${PROFILE}-${index}`
}

function withTimeout(promise, ms, name) {
	let timer
	const timeout = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error(`Scenario "${name}" timed out after ${ms} ms`)), ms)
	})
	return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/**
 * Start the harness server and learn where it listens.
 *
 * The port is asked for as `0` unless the caller pinned one, so the OS picks a free port: two
 * suites, or a suite beside a hand-run `npm run serve`, then never fight over one address. The
 * address comes back on the server's own banner, which is the only place that knows it.
 */
function startServer() {
	const server = spawn(process.execPath, [join(ROOT, 'scripts', 'serve.js')], {
		cwd: ROOT,
		env: { ...process.env, PORT: String(REQUESTED_PORT) },
		stdio: ['ignore', 'pipe', 'inherit'],
	})
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error('Harness server did not start')), 10000)
		server.stdout.on('data', (chunk) => {
			const match = /Harness server: (http:\/\/localhost:\d+)\//.exec(chunk.toString())
			if (!match) return
			clearTimeout(timer)
			BASE_URL = match[1]
			resolve(server)
		})
		server.on('exit', (code) => reject(new Error(`Harness server exited with ${code}`)))
	})
}

async function loadScenarios(filter) {
	const files = (await readdir(SCENARIO_DIR)).filter((name) => name.endsWith('.mjs')).sort()
	const scenarios = []
	for (const file of files) {
		const module = await import(join(SCENARIO_DIR, file))
		if (!filter || file.includes(filter)) {
			scenarios.push({ file, ...module })
		}
	}
	return scenarios
}

function createContext(page, name) {
	const errors = []
	const consoleErrors = []
	/**
	 * Warnings, separately from errors.
	 *
	 * `chrome://extensions` → Errors lists warnings **as well as** errors, so a `console.warn` in an
	 * extension context reads as a defect of the whole build. A scenario about an expected
	 * condition — a provider that is down, a tab that closed — asserts this list is empty, which is
	 * the only way to keep a "normal" line out of that page.
	 */
	const consoleWarnings = []
	const expectedConsoleErrors = []
	/** Warnings a scenario has declared expected, with a pattern and (in the scenario) a reason. */
	const expectedConsoleWarnings = []
	const failedRequests = []
	/**
	 * Everything a page logged, for the few assertions that need a fact with no DOM: a boot line
	 * saying which document owns the loop is not visible anywhere on screen, and inventing a
	 * debug global to expose it would be app code written for a test.
	 */
	const logs = []
	/** The run host, when a scenario asked for one (`config.harness`). */
	let harness = null
	page.on('pageerror', (error) => errors.push(error.message))
	page.on('console', (message) => {
		logs.push(message.text())
		if (message.type() === 'error') consoleErrors.push(message.text())
		if (message.type() === 'warning') consoleWarnings.push(message.text())
	})
	page.on('response', (response) => {
		if (response.status() >= 400) {
			failedRequests.push(`${response.status()} ${response.url()}`)
		}
	})
	page.on('requestfailed', (request) => {
		failedRequests.push(`FAILED ${request.url()} (${request.failure()?.errorText})`)
	})

	/**
	 * Open the panel with a harness config:
	 * `{ settings, tab, extraction, selection, storage }`.
	 *
	 * Each scenario gets its own database (`dbName`), because the profile — and therefore
	 * IndexedDB — is shared with every scenario that ran in the same browser. A stable name per
	 * scenario means a reload keeps that scenario's chats while a different scenario starts
	 * clean, which is what the old per-scenario `chrome.storage` seed gave for free.
	 */
	async function openPath(config, path) {
		const dbName = config?.dbName ?? `lbai-${name.replace(/[^a-z0-9]+/gi, '-')}`
		await page.addInitScript(chromeShim, { ...(config ?? {}), dbName })
		await page.goto(`${BASE_URL}${path}`)
	}

	/**
	 * Open the run host beside the panel, as a second page in the same browser context.
	 *
	 * This is what lets the cheap suite cover the run-host migration at all: a real extension gets
	 * the harness from `chrome.offscreen`, and `chrome.offscreen` does not exist outside one — but
	 * the *document* is an ordinary page, and two pages in one context share `BroadcastChannel` and
	 * IndexedDB exactly as the panel and the offscreen document do. So `config.harness` opens it with
	 * the same shim (and therefore the same database name), and a scenario can then assert on a
	 * genuinely separate document rather than on a mock of one.
	 *
	 * It is opened **before** the panel, because the panel's boot is allowed to notice a host that is
	 * already up; the reverse order would make every scenario race the host's first paint.
	 */
	async function openHarness(config) {
		const dbName = config?.dbName ?? `lbai-${name.replace(/[^a-z0-9]+/gi, '-')}`
		harness = await page.context().newPage()
		harness.on('pageerror', (error) => errors.push(`harness: ${error.message}`))
		harness.on('console', (message) => {
			logs.push(`harness: ${message.text()}`)
			if (message.type() === 'error') consoleErrors.push(`harness: ${message.text()}`)
			if (message.type() === 'warning') consoleWarnings.push(`harness: ${message.text()}`)
		})
		await harness.addInitScript(chromeShim, { ...(config ?? {}), dbName })
		await harness.goto(`${BASE_URL}/harness.html`)
		// Readiness is announced on the run channel, so the wait is the same fact a panel would
		// have: not "the page loaded" but "the document can answer".
		await harness.waitForFunction(
			() =>
				new Promise((resolve) => {
					const channel = new BroadcastChannel('local-browser-ai:run')
					const id = 'e2e-boot'
					const timer = setTimeout(() => {
						channel.close()
						resolve(false)
					}, 500)
					channel.onmessage = (event) => {
						const reply = event.data
						if (!reply || reply.id !== id) return
						clearTimeout(timer)
						channel.close()
						resolve(reply.ok === true && reply.value?.ready === true)
					}
					channel.postMessage({ id, command: { type: 'ping' } })
				}),
			undefined,
			{ timeout: 15000 },
		)
	}

	async function openWith(config) {
		if (config?.harness) await openHarness(config)
		await openPath(config, '/side-panel.html')
		await page.waitForSelector('.app, .boot', { timeout: 15000 })
	}

	return {
		page,
		/** The run-host page, or `null` when the scenario did not ask for one. */
		get harness() {
			return harness
		},
		/** Every console line the panel logged, in order. */
		logs,
		/** Console warnings from the panel: a non-empty list is an entry on Chrome's error page. */
		consoleWarnings,
		errors,
		consoleErrors,
		openWith,
		/** Marks a console error as expected for this scenario. */
		expectConsoleError(pattern) {
			expectedConsoleErrors.push(pattern)
		},
		/**
		 * Marks a console warning as expected for this scenario.
		 *
		 * Rare on purpose. `chrome://extensions` → Errors collects warnings, so an expected condition
		 * (a provider that is down, a tab that closed) must be logged at `debug` instead of being
		 * whitelisted here — the whitelist is for a line the *browser* emits, which we cannot change.
		 */
		expectConsoleWarning(pattern) {
			expectedConsoleWarnings.push(pattern)
		},
		async open(scenario) {
			await openWith(scenario)
		},
		/**
		 * Open any extension page with the same shim — the Markdown view, for instance.
		 * The path is resolved against the harness root, e.g. `'/markdown-view.html?tab=42'`.
		 */
		async openPage(config, path) {
			await openPath(config, path)
		},
		/**
		 * Open the settings page with the same shim, optionally at a section:
		 * `hash` is the fragment to load, e.g. `'#templates'`.
		 */
		async openSettings(config, hash = '') {
			await openPath(config, `/settings.html${hash}`)
			await page.waitForSelector('.settings', { timeout: 15000 })
		},
		/**
		 * Open a **second** page in the same browser context.
		 *
		 * Same origin, same profile, therefore the same IndexedDB — which is what lets a
		 * scenario hold two surfaces open at once and watch one write while the other reads.
		 * The shim is installed with the same config, so the page is seeded identically.
		 */
		async openExtra(config, path) {
			const extra = await page.context().newPage()
			extra.on('pageerror', (error) => errors.push(error.message))
			extra.on('console', (message) => {
				if (message.type() === 'error') consoleErrors.push(message.text())
			})
			const dbName = config?.dbName ?? `lbai-${name.replace(/[^a-z0-9]+/gi, '-')}`
			await extra.addInitScript(chromeShim, { ...(config ?? {}), dbName })
			await extra.goto(`${BASE_URL}${path}`)
			return extra
		},
		waitFor(fn, arg, options) {
			return page.waitForFunction(fn, arg, { timeout: 15000, ...options })
		},
		/**
		 * Leave a screenshot in `dev/e2e/artifacts`, for a visual pass.
		 *
		 * The viewport is the default: every surface owns its own scrolling (`body` hides its
		 * overflow and the page inside it is one viewport tall), so a "full page" capture is the
		 * same box with the content below the fold left blank. `selector` photographs one region
		 * and `element` a region already in hand.
		 *
		 * **Keep the region under one viewport.** Chromium cannot stitch beyond the window, so a
		 * capture of anything taller comes back with the tail blank — the image looks complete and
		 * is not, which is worse than a small one.
		 */
		async shot(label, { selector, element } = {}) {
			const path = join(ARTIFACTS, `${name.replace(/[^a-z0-9]+/gi, '-')}-${label}.png`)
			if (element) await element.screenshot({ path })
			else if (selector) await page.locator(selector).screenshot({ path })
			else await page.screenshot({ path })
			return path
		},
		async clean() {
			if (errors.length) {
				throw new Error(`Page errors:\n  ${errors.join('\n  ')}`)
			}
			const unexpected = consoleErrors.filter(
				(text) => !expectedConsoleErrors.some((pattern) => pattern.test(text)),
			)
			if (unexpected.length) {
				throw new Error(
					`Console errors:\n  ${unexpected.join('\n  ')}` +
						(failedRequests.length ? `\nFailed requests:\n  ${failedRequests.join('\n  ')}` : ''),
				)
			}
			// The same rule for warnings, because Chrome's error page lists them as defects of the
			// extension. An expected condition belongs at `debug` (`slm-harness`), not here.
			const unexpectedWarnings = consoleWarnings.filter(
				(text) => !expectedConsoleWarnings.some((pattern) => pattern.test(text)),
			)
			if (unexpectedWarnings.length) {
				throw new Error(
					`Console warnings (log expected conditions at \`debug\` instead):\n  ${unexpectedWarnings.join('\n  ')}`,
				)
			}
		},
	}
}

async function main() {
	const filter = process.argv[2]
	await rm(ARTIFACTS, { recursive: true, force: true })
	await mkdir(ARTIFACTS, { recursive: true })

	const scenarios = await loadScenarios(filter)
	const workers = workerCount(scenarios.length)

	if (process.env.E2E_FRESH_PROFILE) {
		await rm(PROFILE, { recursive: true, force: true })
		for (const index of profiles(workers)) await rm(profilePath(index, workers), { recursive: true, force: true })
	}

	const server = await startServer()
	// The port is chosen by the OS, so this line is the only way to know where the pages are.
	console.log(`Harness: ${BASE_URL}`)
	const failures = []

	/**
	 * One browser per worker, each on its own profile: a scenario's settings and chats live in
	 * chrome.storage and IndexedDB, which are per-profile, so this is what makes running them
	 * at the same time safe. Scenarios are handed out one at a time from a shared cursor, so a
	 * slow one never blocks a worker that is free.
	 */
	let next = 0
	const runWorker = async (index) => {
		const context = await chromium.launchPersistentContext(profilePath(index, workers), {
			executablePath: chromiumExecutablePath(),
			headless: true,
			args: ['--no-sandbox'],
		})
		try {
			for (;;) {
				const scenario = scenarios[next]
				if (!scenario) return
				next += 1
				const lines = []
				const name = scenario.name ?? scenario.file.replace('.mjs', '')
				const page = await context.newPage()
				await page.setViewportSize({ width: 520, height: 1100 })
				const ctx = createContext(page, name)
				const started = Date.now()
				try {
					await withTimeout(scenario.run(ctx), SCENARIO_TIMEOUT_MS, name)
					await ctx.clean()
					lines.push(`✔ ${name} (${Date.now() - started} ms)`)
				} catch (error) {
					failures.push({ name, error })
					const shot = await ctx.shot('failure').catch(() => null)
					lines.push(`✖ ${name} (${Date.now() - started} ms)`)
					lines.push(
						...String(error.message)
							.split('\n')
							.map((line) => `  ${line}`),
					)
					if (shot) lines.push(`  screenshot: ${shot}`)
				} finally {
					await page.close()
					// A block per scenario, so two workers never interleave half a failure message.
					console.log(lines.join('\n'))
				}
			}
		} finally {
			await context.close()
		}
	}

	try {
		await Promise.all(profiles(workers).map(runWorker))
	} finally {
		server.kill()
	}

	console.log(`\n${scenarios.length - failures.length}/${scenarios.length} scenarios passed`)
	if (failures.length) {
		process.exit(1)
	}
}

main().catch((error) => {
	console.error(error)
	process.exit(1)
})
