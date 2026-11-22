/**
 * The dev sandbox: the panel, served by Vite, with the e2e harness's `chrome` shim installed.
 *
 * `scripts/dev.js` injects this module (serve only, skipped by `LB_AI_SANDBOX=0`) as a deferred
 * script, so it runs before `/src/app/main.tsx`. `chromeShim` assigns `globalThis.chrome`
 * outright — it does not merge — which is what makes the loop deterministic in a host that
 * already carries a partial `chrome` namespace (the VS Code integrated browser does: a
 * `runtime.id` and no `getURL`).
 *
 * What this buys is the one thing a plain page cannot do: a tab to read. Everything else — chats,
 * Settings, the filesystem, the shell, memory — already works without an extension.
 *
 * Two things the sandbox deliberately does not do:
 *
 * - It never adds a page by itself. `LBAI.add()` is a click you make, because judging the add is
 *   part of what is being judged.
 * - It never ships. The plugin is wired in `scripts/dev.js`, and `dev/` never reaches `dist/`.
 *
 * The evidence for "what was the model actually asked" is already in the product: `request.sent`
 * in the chat log (`src/core/log/events.ts`) holds the assembled system prompt, every context
 * part with its token cost, and the tool names. `LBAI.lastRequest()` reads it, and `?debug=1`
 * draws it — a screenshot then answers the question without a console.
 */
import { chromeShim } from '../e2e/chrome-shim.mjs'
import { localSettings } from '../e2e/fixtures.mjs'

const dev = globalThis.__LB_AI_DEV__ ?? {}
const endpoint = typeof dev.endpoint === 'string' && dev.endpoint ? dev.endpoint : null
const model = typeof dev.model === 'string' && dev.model ? dev.model : null
const apiKey = typeof dev.apiKey === 'string' ? dev.apiKey : ''
const headers = dev.headers && typeof dev.headers === 'object' ? dev.headers : null
const contextWindow = typeof dev.contextWindow === 'number' && dev.contextWindow > 0 ? dev.contextWindow : null

/** The provider a `.env` configures, and the label that says where it came from. */
const ENV_PROVIDER = 'local'
const ENV_LABEL = '.env server'

/**
 * The settings document a `.env` implies, from the same fixture the e2e scenarios use.
 *
 * `localSettings()` names `fake-model` because every scenario needs a model id it controls, so
 * the id is passed in rather than inherited. With a real endpoint and no `LB_AI_MODEL` the list
 * is emptied instead: better that the picker shows nothing and Settings asks once than that a
 * request goes to a model the server does not serve.
 */
function envSettings() {
	const settings = localSettings(endpoint, model ? { model } : {})
	const provider = settings.providers[0]
	provider.label = ENV_LABEL
	provider.apiKey = apiKey
	if (headers) provider.headers = { ...headers }
	// The catalog's guess for an unknown id is a guess; a llama.cpp server's `--ctx-size` is the
	// fact. `LB_AI_CONTEXT_WINDOW` is how the loop says which one it is.
	if (contextWindow) provider.contextWindowOverride = contextWindow
	if (!model) {
		provider.models = []
		settings.defaultModel = null
	}
	return settings
}

/**
 * The stored settings with the `.env` provider applied, and nothing else touched.
 *
 * `.env` is the authority for the provider it names, on every reload — otherwise the second edit
 * of the file would be silently ignored, because the first one is already a settings row. Every
 * other field (theme, tools, templates, other providers) is the user's and is left alone, and so
 * is a default model that points somewhere else.
 */
function withEnvProvider(settings) {
	if (!settings || typeof settings !== 'object') return envSettings()
	const providers = Array.isArray(settings.providers) ? settings.providers : []
	const existing = providers.find((provider) => provider?.id === ENV_PROVIDER)
	const provider = {
		...(existing ?? {}),
		id: ENV_PROVIDER,
		label: ENV_LABEL,
		baseURL: endpoint,
		apiKey,
		...(headers ? { headers: { ...(existing?.headers ?? {}), ...headers } } : {}),
		// A model named in `.env` is the one to offer; without one, keep whatever the row had so
		// a model picked in Settings survives a reload.
		...(model ? { models: [model] } : {}),
		...(contextWindow ? { contextWindowOverride: contextWindow } : {}),
	}
	const current = settings.defaultModel
	const keepDefault = current && current.providerId !== ENV_PROVIDER
	return {
		...settings,
		providers: existing
			? providers.map((entry) => (entry.id === ENV_PROVIDER ? provider : entry))
			: [...providers, provider],
		defaultModel: model && !keepDefault ? { providerId: ENV_PROVIDER, modelId: model } : (current ?? null),
	}
}

const seed = endpoint ? envSettings() : null

// A seeded provider for a fresh profile; `applyEnvProvider()` below keeps it current afterwards.
chromeShim(seed ? { settings: seed } : {})

/** The shim's own hooks. Its database name is the app's unless a scenario pinned another. */
const test = globalThis.__LB_AI_TEST__
const dbName = test?.dbName ?? 'local-browser-ai'

/** The row id of the settings document: there is exactly one, as in `state/db/kv.ts`. */
const APP_ROW = 'app'

/**
 * The pages a fixture question can be asked of.
 *
 * Hand-written rather than captured: the extractor does not run here — `processExtraction` runs
 * in the panel, against whatever `tab.extract` answers — so all a page needs is markup the real
 * pipeline can read. Three shapes cover the interesting cases: a short page with sections, a
 * docs page whose menu is a separate list, and a long article that must be read with `toc`.
 */
const PAGES = {
	pricing: {
		url: 'https://example.com/pricing',
		title: 'Example Pricing',
		text: 'Our pricing is simple. The Starter plan costs 10 EUR per month and includes one seat.',
		html: [
			'<html><head><title>Example Pricing</title></head><body>',
			'<article>',
			'<h1>Pricing</h1>',
			'<p>Our pricing is simple. The Starter plan costs 10 EUR per month and includes one seat.</p>',
			'<h2>Teams</h2>',
			'<p>The Teams plan costs 25 EUR per month per seat and adds shared workspaces and audit logs.</p>',
			'<h2>Enterprise</h2>',
			'<p>Enterprise pricing is annual and includes a dedicated support engineer.</p>',
			'<h2>FAQ</h2>',
			'<p>Can I change plans at any time? Yes. Upgrades are prorated.</p>',
			'</article>',
			'</body></html>',
		].join(''),
	},
	docs: {
		url: 'https://docs.example.com/handbook/retries',
		title: 'Retries — Service handbook',
		text: 'A retry repeats a request after a failure. Retry only idempotent calls.',
		html: [
			'<html><head><title>Retries — Service handbook</title></head><body>',
			'<article>',
			'<h1>Retries</h1>',
			'<p>A retry repeats a request after a failure. Retry only calls that are safe to repeat, and only for',
			'failures that a later attempt can plausibly fix.</p>',
			'<h2>Backoff</h2>',
			'<p>Use exponential backoff with jitter, so a thousand clients do not return in the same millisecond.</p>',
			'<pre><code>delay = min(cap, base * 2 ** attempt) * random()</code></pre>',
			'<h2>Budgets</h2>',
			'<p>A retry budget caps the extra load retries may add, as a ratio of first attempts.</p>',
			'<h2>When not to retry</h2>',
			'<p>Never retry a 4xx other than 408 and 429, and never retry a request that is not idempotent.</p>',
			'</article>',
			'</body></html>',
		].join(''),
		navigation: [
			{ title: 'Configuration', url: 'https://docs.example.com/handbook/configuration' },
			{ title: 'Observability', url: 'https://docs.example.com/handbook/observability' },
			{ title: 'Incident response', url: 'https://docs.example.com/handbook/incidents' },
		],
	},
	article: {
		url: 'https://example.org/what-is-a-cache',
		title: 'What is a cache?',
		text: 'A cache stores a copy of data so a later request can be answered without repeating the work.',
		html: [
			'<html><head><title>What is a cache?</title></head><body>',
			'<article>',
			'<h1>What is a cache?</h1>',
			'<p>A cache stores a copy of data so a later request can be answered without repeating the work that',
			'produced it. The trade is always the same: a faster answer in exchange for the risk of an answer',
			'that is no longer true.</p>',
			'<h2>Hit, miss, and the cost of both</h2>',
			'<p>A hit is a request answered from the cache; a miss is one that had to be computed. What matters is',
			'not the hit rate on its own but the time saved on a hit against the time a miss costs, which is why a',
			'cache with a ninety percent hit rate can still be slower than no cache at all.</p>',
			'<h2>Eviction</h2>',
			'<p>A cache is finite, so something must leave when something arrives. Least-recently-used is the',
			'common default; least-frequently-used suits a corpus that does not change; a time-to-live is the',
			'only policy that can promise the answer is at most a known age.</p>',
			'<h2>Invalidation</h2>',
			'<p>Invalidation is the hard part, and every design is a choice about who is allowed to be wrong. A',
			'write-through cache is never wrong and always slower; a write-behind cache is fast and can lose',
			'a write; a cache with no invalidation is a snapshot and must say so in its name.</p>',
			'<h2>Where this matters here</h2>',
			'<p>A page captured into a chat is frozen at the moment of capture, which is a cache with no',
			'invalidation: the block keeps the outline it had, and the live file is how a later question asks',
			'again.</p>',
			'</article>',
			'</body></html>',
		].join(''),
	},
}

/** The extraction `tab.extract` answers with, in the shape the panel's pipeline reads. */
function extractionFor(entry) {
	return {
		url: entry.url,
		baseUrl: entry.url,
		canonicalUrl: entry.url,
		title: entry.title,
		description: '',
		lang: 'en',
		faviconUrl: '',
		byline: '',
		publishedTime: '',
		selection: '',
		truncated: false,
		text: entry.text,
		html: entry.html,
		aria: '',
		navigation: entry.navigation ?? [],
		controls: 0,
	}
}

/** Point the fake tab at one of the pages above, as following a link to it would. */
function page(name) {
	const entry = PAGES[name]
	if (!entry) {
		console.warn(`[lbai] no sandbox page "${name}". Have: ${Object.keys(PAGES).join(', ')}.`)
		return false
	}
	if (!test) return false
	test.navigateTab(entry.url, entry.title)
	test.setExtraction(extractionFor(entry))
	return true
}

/* --------------------------------------------------------------- the settings row, from .env */

/** Open the app's database at whatever version it holds. Never upgrades, never creates stores. */
function openDb() {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(dbName)
		request.onsuccess = () => resolve(request.result)
		request.onerror = () => reject(request.error)
	})
}

/**
 * The database, or `null` when it will not open in time.
 *
 * A panel that never paints because a write was waiting is worse than a panel with a stale
 * provider, so the wait is bounded — and the timer is cleared rather than left to fire into a
 * promise nobody reads.
 */
function openWithTimeout(ms) {
	return new Promise((resolve) => {
		const settle = (value) => {
			clearTimeout(timer)
			resolve(value)
		}
		const timer = setTimeout(() => settle(null), ms)
		openDb().then(
			(db) => settle(db),
			(error) => {
				console.warn('[lbai] the settings database did not open:', error)
				settle(null)
			},
		)
	})
}

/**
 * Whether the app has already created its database.
 *
 * Opening a database that does not exist *creates* one, at version 1 with no stores — which the
 * app's own upgrade would then have to clean up. Asking first keeps this a reader of the app's
 * data rather than a second creator of it.
 */
async function databaseExists() {
	if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') return false
	try {
		return (await indexedDB.databases()).some((entry) => entry.name === dbName)
	} catch {
		return false
	}
}

function readRow(db, store, key) {
	return new Promise((resolve, reject) => {
		const request = db.transaction(store, 'readonly').objectStore(store).get(key)
		request.onsuccess = () => resolve(request.result)
		request.onerror = () => reject(request.error)
	})
}

function writeRow(db, store, value, key) {
	return new Promise((resolve, reject) => {
		const request = db.transaction(store, 'readwrite').objectStore(store).put(value, key)
		request.onsuccess = () => resolve()
		request.onerror = () => reject(request.error)
	})
}

/**
 * Make the `.env` provider the row the app will read, on every load.
 *
 * The shim's seed only answers when there is **no** settings row, so the second edit of `.env`
 * would otherwise be ignored for ever — the first load stored it. Patching the row is what makes
 * the file editable: change the endpoint, reload, it is in use.
 *
 * A settings document written by another build is replaced rather than patched, because the app
 * discards it anyway (`SETTINGS_VERSION`) and patching it would only lose the endpoint twice.
 *
 * Never blocks the panel: a database that will not open, or a row that will not write, is a
 * warning and the app boots with whatever it had.
 */
async function applyEnvProvider() {
	if (!endpoint) return
	if (!(await databaseExists())) return
	const db = await openWithTimeout(2000)
	if (!db) {
		console.warn('[lbai] the settings row was not updated from .env: the database did not open.')
		return
	}
	try {
		const stored = await readRow(db, 'settings', APP_ROW)
		const next = !stored || stored.version !== seed.version ? seed : withEnvProvider(stored)
		if (JSON.stringify(next) !== JSON.stringify(stored)) await writeRow(db, 'settings', next, APP_ROW)
	} catch (error) {
		console.warn('[lbai] the settings row was not updated from .env:', error)
	} finally {
		db.close()
	}
}

/**
 * The patch has to land before the panel reads its settings, and a module script with a
 * top-level `await` is what buys that: every later module in the document — `main.tsx` — waits
 * for it to settle, so the row is already the `.env` provider when `initSettings()` reads it.
 */
await applyEnvProvider()

/* ------------------------------------------------------------------ the database, read-only */

function readAll(db, store) {
	return new Promise((resolve, reject) => {
		const request = db.transaction(store, 'readonly').objectStore(store).getAll()
		request.onsuccess = () => resolve(request.result)
		request.onerror = () => reject(request.error)
	})
}

function readChatEvents(db, conversationId) {
	return new Promise((resolve, reject) => {
		const request = db
			.transaction('events', 'readonly')
			.objectStore('events')
			.index('by-conversation')
			.getAll(conversationId)
		request.onsuccess = () => resolve(request.result)
		request.onerror = () => reject(request.error)
	})
}

/**
 * The newest chat's log, oldest line first.
 *
 * A chat is an append-only log, so "what happened" is a read rather than a reconstruction: the
 * same lines `history.jsonl` holds, without folding them.
 */
async function newestEvents() {
	if (typeof indexedDB === 'undefined') return []
	const db = await openDb()
	try {
		const chats = await readAll(db, 'chats')
		const chat = chats.sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0))[0]
		if (!chat) return []
		const rows = await readChatEvents(db, chat.id)
		return rows.sort((left, right) => left.seq - right.seq).map((row) => row.event)
	} catch {
		// A database that does not exist yet is not an error: no request has been sent.
		return []
	} finally {
		db.close()
	}
}

/** Every `tool.call`, paired with the `tool.result` that answered it. */
function toolCalls(events) {
	const calls = []
	for (const event of events) {
		if (event.type === 'tool.call') {
			calls.push({ name: event.toolName, input: event.input, id: event.toolCallId, server: event.server })
		} else if (event.type === 'tool.result') {
			const call = calls.find((entry) => entry.id === event.toolCallId)
			if (call) call.result = event
		}
	}
	return calls
}

/* ------------------------------------------------------------------------------ the console API */

/**
 * Clear every store and reload.
 *
 * Not `deleteDatabase`: the panel holds an open connection, so a delete blocks until the page is
 * gone and then races the reload's own upgrade. Clearing rows is the same answer to "give me a
 * fresh profile" and cannot deadlock — the shim's seeded settings come back on the next load,
 * because a missing settings row falls back to the harness seed.
 */
async function reset() {
	if (typeof indexedDB !== 'undefined') {
		const db = await openDb()
		const stores = [...db.objectStoreNames]
		if (stores.length > 0) {
			const tx = db.transaction(stores, 'readwrite')
			for (const store of stores) tx.objectStore(store).clear()
			await new Promise((resolve, reject) => {
				tx.oncomplete = () => resolve()
				tx.onerror = () => reject(tx.error)
			})
		}
		db.close()
	}
	sessionStorage.clear()
	location.reload()
}

const api = {
	/** The pages `LBAI.page(name)` understands. */
	pages: Object.keys(PAGES),
	/** Point the fake tab at a page, without adding it. */
	page,
	/** Simulate "Add this page to chat": the shim queues the tab and nudges the panel. */
	add() {
		if (!test) return false
		test.addPage()
		return true
	},
	/** `page(name)` then `add()`, which is the whole gesture in one line. */
	addPage(name) {
		return page(name) && api.add()
	},
	/** The newest `request.sent`: what the model was actually asked, with the meter's own counts. */
	async lastRequest() {
		const events = await newestEvents()
		return events.filter((event) => event.type === 'request.sent').at(-1) ?? null
	},
	/** The newest tool calls and their results, in order. */
	async lastToolCalls() {
		return toolCalls(await newestEvents())
	},
	/** The settings row the app is using. */
	settings() {
		return test?.currentSettings() ?? null
	},
	/** Fresh database, fresh session storage, reload. */
	reset,
	/** What is available, one line each. */
	help() {
		console.info(
			[
				'LBAI — the dev sandbox (nothing here ships)',
				`  pages        ${api.pages.join(', ')}`,
				'  page(name)   point the fake tab at a page',
				'  add()        add the tab to the chat, as the toolbar does',
				'  addPage(name) page() then add()',
				'  lastRequest()  the newest request.sent (system prompt, parts, tools)',
				'  lastToolCalls() the tool calls and their results',
				'  settings()   the settings row in use',
				'  reset()      clear the database and reload',
				'  ?debug=1     draw lastRequest() in the corner, for a screenshot',
			].join('\n'),
		)
	},
}

globalThis.LBAI = api
console.info(
	`[lbai] dev sandbox: ${api.pages.length} pages, ${endpoint ? `model seeded from ${endpoint}` : 'no endpoint seeded — set one in Settings'}. LBAI.help()`,
)

/* ------------------------------------------------------------------------------- ?debug=1 panel */

/** One line of the overlay: a label, and a value that may wrap. */
function line(label, value) {
	const row = document.createElement('div')
	row.style.cssText = 'display:flex;gap:6px;align-items:baseline'
	const name = document.createElement('span')
	name.textContent = label
	name.style.cssText = 'flex:none;opacity:.6'
	const text = document.createElement('span')
	text.textContent = value
	text.style.cssText = 'white-space:pre-wrap;word-break:break-word'
	row.append(name, text)
	return row
}

function short(value) {
	const text = typeof value === 'string' ? value : JSON.stringify(value)
	return text === undefined ? '' : text.length > 400 ? `${text.slice(0, 400)}…` : text
}

/** Draw the newest request, so a screenshot answers "what was sent". */
function renderPanel(node, request, calls) {
	node.replaceChildren()
	const title = document.createElement('div')
	title.textContent = 'LBAI · last request'
	title.style.cssText = 'font-weight:600;margin-bottom:4px'
	node.append(title)

	if (!request) {
		node.append(line('', 'No request yet — send a prompt.'))
		return
	}

	const total = request.parts.reduce((sum, part) => sum + part.tokens, 0)
	node.append(
		line('model', `${request.model?.modelId ?? 'none'} · agent ${request.agent ?? 'none'} · ~${total} tok`),
		line('tools', request.tools.length > 0 ? request.tools.join(', ') : 'none'),
	)

	const parts = document.createElement('div')
	parts.style.cssText = 'margin:4px 0;border-top:1px solid #444;padding-top:4px'
	for (const part of request.parts) {
		parts.append(line(part.id, `${part.tokens} tok · ${part.label}`))
	}
	node.append(parts)

	if (calls.length > 0) {
		const list = document.createElement('div')
		list.style.cssText = 'margin:4px 0;border-top:1px solid #444;padding-top:4px'
		for (const call of calls.slice(-6)) {
			const state = call.result?.state ?? 'no result'
			list.append(line(call.name, `${short(call.input)} → ${state}`))
		}
		node.append(list)
	}

	const system = document.createElement('details')
	const summary = document.createElement('summary')
	summary.textContent = `system prompt · ${request.system.length} chars`
	system.append(summary)
	const body = document.createElement('pre')
	body.textContent = request.system
	body.style.cssText = 'white-space:pre-wrap;margin:4px 0 0;max-height:30vh;overflow:auto'
	system.append(body)
	node.append(system)
}

function mountDebugPanel() {
	if (new URLSearchParams(location.search).get('debug') !== '1') return
	const node = document.createElement('div')
	node.id = 'lbai-debug'
	node.style.cssText = [
		'position:fixed',
		'right:8px',
		'bottom:8px',
		'z-index:2147483000',
		'width:min(440px, 46vw)',
		'max-height:70vh',
		'overflow:auto',
		'padding:8px 10px',
		'border-radius:8px',
		'background:#16181c',
		'color:#e6e6e6',
		'font:11px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace',
		'box-shadow:0 8px 24px rgb(0 0 0 / .35)',
	].join(';')
	const close = document.createElement('button')
	close.textContent = '×'
	close.title = 'Hide (reload to bring it back)'
	close.style.cssText =
		'position:absolute;top:2px;right:6px;border:0;background:none;color:inherit;font-size:14px;cursor:pointer'
	close.addEventListener('click', () => node.remove())
	node.append(close)
	document.body.append(node)

	let busy = false
	const refresh = async () => {
		// One read in flight: a slow database must not stack timers on top of each other.
		if (busy || !node.isConnected) return
		busy = true
		try {
			const events = await newestEvents()
			const request = events.filter((event) => event.type === 'request.sent').at(-1) ?? null
			renderPanel(node, request, toolCalls(events))
		} finally {
			busy = false
		}
	}
	void refresh()
	setInterval(() => void refresh(), 1500)
}

if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', mountDebugPanel, { once: true })
} else {
	mountDebugPanel()
}
