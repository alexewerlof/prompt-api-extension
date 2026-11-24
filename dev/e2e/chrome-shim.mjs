/**
 * Installed in the page before any app script runs. Provides the slice of the
 * `chrome.*` API the panel and Settings page use, so the real UI can run as an
 * ordinary web page.
 *
 * @param {object} config
 * @param {object} [config.settings] The settings document the app should treat as its row.
 * @param {Record<string, unknown>} [config.storage] Extra entries for the harness's own store.
 * @param {object} [config.tab] The tab the extension is attached to.
 * @param {object} [config.extraction] Result returned by `tab.extract`.
 * @param {string} [config.selection] Text returned by `tab.selection`.
 * @param {string[]} [config.openTabs] Already-open tabs, as paths resolved against the page.
 * @param {boolean} [config.denyExtraction] Make extraction fail like a missing activeTab grant.
 * @param {'granted'|'ask'|'deny'} [config.hostAccess] Whether site access is already granted
 *   (`granted`, the default), still waiting for the user (`ask`), or refused (`deny`).
 * @param {string[]} [config.grantedOrigins] Origins `permissions.getAll()` reports as granted,
 *   in addition to the ones a seeded provider or MCP server implies. Settings → Site access lists
 *   these, so a scenario can hand it rows without inventing a provider for each. A removal is
 *   not remembered across a reload: the set is rebuilt from this config on every load.
 */
export function chromeShim(config = {}) {
	const STORAGE_KEY = '__lb_ai_storage__'
	const DELETED_KEY = '__lb_ai_deleted__'
	let persisted
	try {
		persisted = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}')
	} catch {
		persisted = {}
	}

	/**
	 * Keys the app removed. Without them a reload would revive every seeded key, because
	 * the scenario config is applied again on each navigation — so "taken once" would be
	 * untestable.
	 */
	let deleted
	try {
		deleted = new Set(JSON.parse(sessionStorage.getItem(DELETED_KEY) ?? '[]'))
	} catch {
		deleted = new Set()
	}

	const seeded = { ...(config.storage ?? {}) }
	if (config.settings) seeded['settings.v1'] = config.settings
	for (const key of deleted) delete seeded[key]
	// Persisted values win on reload; the scenario config only seeds a fresh page.
	const storage = new Map(Object.entries({ ...seeded, ...persisted }))

	/** `http://127.0.0.1:9931/v1` -> `http://127.0.0.1/*`, the pattern a grant is keyed by. */
	function originPattern(url) {
		try {
			const parsed = new URL(url)
			if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
			return `${parsed.protocol}//${parsed.hostname}/*`
		} catch {
			return null
		}
	}

	const changeListeners = []
	const messageListeners = []

	function flushStorage() {
		try {
			sessionStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(storage)))
			sessionStorage.setItem(DELETED_KEY, JSON.stringify([...deleted]))
		} catch {
			// Storage can be unavailable; tests still work within one page load.
		}
	}

	function notify(key, newValue, oldValue) {
		const changes = { [key]: { oldValue, newValue } }
		for (const listener of changeListeners) {
			try {
				listener(changes, 'local')
			} catch {
				// ignore
			}
		}
	}

	/** Delete a value and remember the deletion, so the next page load cannot revive it. */
	function deleteStored(key) {
		storage.delete(key)
		deleted.add(key)
	}

	/**
	 * Announce a database change the way the app does.
	 *
	 * A `BroadcastChannel` does not deliver a message to the channel object that sent it, but it
	 * does deliver to every *other* object on the same name — including one created in this same
	 * page. So the shim's own channel reaches the app's listener, which is what a scenario's
	 * `setSettings` needs to make a running page re-read.
	 */
	function broadcast(scope) {
		try {
			const channel = new BroadcastChannel('local-browser-ai:db')
			channel.postMessage({ scope })
			channel.close()
		} catch {
			// No BroadcastChannel (an old engine): the write is still in the mirror.
		}
	}

	const inertEvent = () => {
		const listeners = []
		return {
			addListener(listener) {
				listeners.push(listener)
			},
			removeListener(listener) {
				const index = listeners.indexOf(listener)
				if (index >= 0) listeners.splice(index, 1)
			},
			hasListener: (listener) => listeners.includes(listener),
			emit(...args) {
				for (const listener of listeners) listener(...args)
			},
		}
	}

	/**
	 * The window this page stands for.
	 *
	 * `config.windowId` names it outright — that is how a scenario opens a second page in “another
	 * window”. Without it the id is stable **per tab** (`sessionStorage` survives a reload), which
	 * is what makes a reloaded page the same window while two tabs are two different ones.
	 */
	function currentWindowId() {
		if (typeof config.windowId === 'number') return config.windowId
		return stablePerPageId('lbai.test.window')
	}

	/**
	 * The tab this page stands for. Like the window id: stable per tab, so a reload is still the
	 * same tab, and two pages in one window are still two tabs.
	 */
	function currentTabId() {
		if (typeof config.tab?.id === 'number') return config.tab.id
		return stablePerPageId('lbai.test.tab')
	}

	/** A number that survives a reload of this tab. */
	function stablePerPageId(key) {
		try {
			const existing = sessionStorage.getItem(key)
			if (existing) return Number(existing)
			const generated = 1 + Math.floor(Math.random() * 1_000_000)
			sessionStorage.setItem(key, String(generated))
			return generated
		} catch {
			return 1
		}
	}

	const tab = {
		id: config.tab?.id ?? 42,
		windowId: config.tab?.windowId ?? currentWindowId(),
		url: config.tab?.url ?? 'https://example.com/pricing',
		title: config.tab?.title ?? 'Example Pricing',
		favIconUrl: config.tab?.favIconUrl ?? '',
		// A tab that has finished loading, so anything waiting on the load resolves at once.
		status: 'complete',
		// Ungrouped, like `chrome.tabGroups.TAB_GROUP_ID_NONE`.
		groupId: -1,
	}

	const defaultExtraction = {
		url: tab.url,
		baseUrl: tab.url,
		canonicalUrl: tab.url,
		title: tab.title,
		description: 'Example document for the harness',
		lang: 'en',
		faviconUrl: '',
		byline: '',
		publishedTime: '',
		selection: '',
		truncated: false,
		text: 'Pricing plans start at 10 EUR per month for the Starter plan.',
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
	}

	let extraction = config.extraction ?? defaultExtraction
	/** Extraction per tab id, for scenarios that add more than one page. */
	const extractionByTab = new Map() // `config.tab` means "the user added this page before the panel opened".
	/** Tabs the user asked to add, and the gesture that asked: `menu` or `toolbar`. */
	let pendingPages = config.tab ? [{ tabId: config.tab.id ?? 42, via: 'menu' }] : []
	/**
	 * Tabs holding the live bridge.
	 *
	 * A real page keeps the script until its document is replaced, so a scenario models that by
	 * adding and removing tab ids: `addPage` connects the tab it adds, and `navigateTab`
	 * disconnects it, exactly as a navigation does.
	 */
	const liveTabs = new Set()
	/** The badge each tab was last painted with: `{ text, color, title }`. */
	const badges = new Map()
	const opened = []
	const searches = []
	/**
	 * Site access the shim currently grants, and the requests the extension made.
	 *
	 * `config.hostAccess` decides the starting point: `granted` answers every check, `ask`
	 * makes the extension offer a chip and wait, `deny` refuses both the chip's grant and
	 * the modal. A scenario grants with `__LB_AI_TEST__.grantHostAccess(pattern).`
	 */
	let hostAccess = config.hostAccess ?? 'granted'
	/**
	 * The origins the shim reports as granted: what `getAll` answers with, and what Settings can
	 * then give up. It is deliberately **not** "anything the extension asked about": under
	 * `hostAccess: 'granted'` `contains` answers yes to everything, standing in for a user who
	 * accepted every prompt, while `getAll` still names only the grants that exist — otherwise
	 * every scenario that runs the panel would list an all-sites pattern in Settings. A removal is
	 * not remembered across a reload, because the set is rebuilt from the config on every load.
	 */
	const grantedOrigins = new Set(config.grantedOrigins ?? [])
	/**
	 * Under `ask` the user has simply not answered yet, and an endpoint in the seeded settings is
	 * one they saved — saving is what raised that prompt, so its origin is already granted.
	 * Without this a scenario that asks about a *page's* site would also refuse the model server,
	 * and no run could start. `deny` means the user refused every prompt, so nothing is granted
	 * and the panel's own gate reports the missing permission.
	 */
	if (hostAccess !== 'deny') {
		for (const provider of config.settings?.providers ?? []) {
			const pattern = originPattern(provider.baseURL)
			if (pattern) grantedOrigins.add(pattern)
		}
		for (const server of config.settings?.tools?.mcp ?? []) {
			const pattern = originPattern(server.url)
			if (pattern) grantedOrigins.add(pattern)
		}
	}
	const hostAccessRequests = []
	/**
	 * Origins the extension asked Chrome for with `permissions.request()`, in order.
	 *
	 * A different thing from `hostAccessRequests`: that one is the address-bar chip, which asks
	 * without a gesture. This is the modal a click raises, and headless Chromium cannot show one,
	 * so recording the call is how a scenario proves the button really asked.
	 */
	const permissionRequests = []
	const hostAccessRemoved = []
	const permissionsAdded = inertEvent()
	const permissionsRemoved = inertEvent()
	/** `page.focus` calls, in order: which page a card click asked to bring back. */
	const focusedPages = []
	// Tabs beyond the attached one, so a scenario can start with Settings already open.
	const otherTabs = (config.openTabs ?? []).map((path, index) => ({
		id: 500 + index,
		windowId: 2,
		active: false,
		url: new URL(path, location.href).toString(),
		title: 'Settings',
		groupId: -1,
	}))
	/** The fixture tab first, then anything a scenario or the app opened. */
	const tabsById = () => [tab, ...otherTabs].filter((entry) => !entry.closed)
	let nextTabId = 600
	/** Tab groups, as Chrome would hold them: one id per group, tabs point at it. */
	const tabGroups = new Map()
	let nextGroupId = 900
	const updatedTabs = []
	const focusedWindows = []

	/** A tab a tool or the panel opened: real, findable and ungrouped. */
	function openTab(url, extra = {}) {
		const created = {
			id: nextTabId++,
			windowId: 2,
			active: true,
			status: 'complete',
			title: url,
			url,
			favIconUrl: '',
			groupId: -1,
			...extra,
		}
		otherTabs.push(created)
		return created
	}

	/**
	 * The badge the worker would have painted: recorded so a scenario can read it back.
	 *
	 * The table is a mirror of `src/browser/badge.ts`. The rule itself is covered by that
	 * module's unit test, and the real worker by `npm run e2e:ext`; what a scenario needs is the
	 * facts a click has to reach — text and colour — not a second opinion about the rule. Colour
	 * is the script, symbol is the chat, which is why `+` appears twice; an unreadable page is a
	 * grey dash, which is neither, and its button stays live.
	 */
	function paintBadge(tabId, { readable = true, live = false, member = false } = {}) {
		const spec = !readable
			? { text: '–', color: '#5f6368', title: 'Local Browser AI cannot read this page' }
			: live && member
				? {
						text: '✓',
						color: '#1e8e3e',
						title: 'In this chat, connected: the chat can read this page as it is now',
					}
				: live
					? { text: '+', color: '#1e8e3e', title: 'Connected, not in this chat: click to add this page' }
					: member
						? {
								text: '✓',
								color: '#e8710a',
								title: 'In this chat as the copy you added, but not connected: a click connects this page',
							}
						: { text: '+', color: '#e8710a', title: 'Click to add this page to the chat' }
		badges.set(tabId, spec)
	}

	/** The pages the open chat holds, as the panel last reported them. */
	let chatPageUrls = []

	async function handleRequest(request) {
		switch (request.type) {
			case 'harness.ensure': {
				// The worker's answer, with the same two facts: a document can exist without having
				// booted, and the panel waits for that one rather than taking the log from under it.
				const exists = harnessPageOpen()
				return { ok: true, value: { exists, running: exists } }
			}
			case 'page.pending': {
				const pages = pendingPages
				pendingPages = []
				return { ok: true, value: { pages } }
			}
			case 'prompt.pending': {
				// Same take-once contract as the worker: the entry is gone the moment a panel
				// takes it, so a reload cannot replay it.
				const key = 'session:pendingOmniboxPrompt'
				const prompt = storage.get(key) ?? null
				if (prompt) {
					deleteStored(key)
					flushStorage()
				}
				return { ok: true, value: { prompt } }
			}
			case 'page.focus': {
				focusedPages.push({ tabId: request.tabId ?? null, url: request.url })
				// A tab still showing the page is the user's own; one that is gone comes back as
				// a tab the extension opened, which is what the panel groups.
				const existing = tabsById().find((entry) => entry.id === request.tabId)
				if (existing) return { ok: true, value: { tabId: existing.id, opened: false } }
				const created = openTab(request.url)
				return { ok: true, value: { tabId: created.id, opened: true } }
			}
			case 'tab.info':
				return { ok: true, value: tabsById().find((entry) => entry.id === request.tabId) ?? tab }
			case 'tabs.list':
				// `/proc/tabs` as the worker builds it, from the same fake tabs the panel reads.
				return {
					ok: true,
					value: tabsById()
						.filter((entry) => entry.url?.startsWith('http'))
						.map((entry) => ({
							id: entry.id,
							windowId: entry.windowId,
							index: entry.index ?? 0,
							url: entry.url,
							title: entry.title || entry.url,
							active: Boolean(entry.active),
							status: entry.status ?? 'complete',
							groupId: entry.groupId === undefined || entry.groupId === -1 ? null : entry.groupId,
							openerTabId: entry.openerTabId ?? null,
							icon: entry.favIconUrl || null,
							lastAccessed: entry.lastAccessed ?? 0,
						})),
				}
			case 'tab.extract': {
				if (config.denyExtraction) {
					return {
						ok: false,
						error: {
							kind: 'permission',
							message: 'Could not read this page. Open the extension from the toolbar first.',
						},
					}
				}
				return { ok: true, value: extractionByTab.get(request.tabId) ?? extraction }
			}
			case 'tab.selection':
				return { ok: true, value: { text: config.selection ?? '' } }
			case 'tab.open': {
				opened.push(request.url)
				// A real tab, not a bare id: `tab.info` and `tab.extract` look it up, and a
				// missing one silently falls back to the fixture tab.
				const created = openTab(request.url)
				return { ok: true, value: { tabId: created.id } }
			}
			case 'search.query': {
				searches.push({
					text: request.text,
					disposition: request.disposition,
					conversationId: request.conversationId,
				})
				// The worker works the results tab out of the tabs that appeared around the call;
				// the shim creates one, so a search leaves a real tab behind like a browser does.
				const results = openTab(`https://www.google.com/search?q=${encodeURIComponent(request.text)}`, {
					title: `${request.text} - Search`,
				})
				return { ok: true, value: { disposition: request.disposition, tabId: results.id, url: results.url } }
			}
			case 'tab.live.install': {
				const target = tabsById().find((entry) => entry.id === (request.tabId ?? tab.id))
				if (!target) return { ok: true, value: { live: false } }
				if (request.urls) chatPageUrls = request.urls
				liveTabs.add(target.id)
				paintBadge(target.id, { live: true, member: chatPageUrls.includes(target.url) })
				return { ok: true, value: { live: true, url: target.url, title: target.title } }
			}
			case 'tab.live.state': {
				const target = tabsById().find((entry) => entry.url === request.url)
				return { ok: true, value: { live: Boolean(target && liveTabs.has(target.id)) } }
			}
			case 'tab.live.refresh': {
				// What the worker does on a tab event: ask the tab, then paint. The shim records the
				// paint so a scenario can read the badge it would have produced.
				if (request.urls) chatPageUrls = request.urls
				const target =
					request.tabId === undefined ? tab : tabsById().find((entry) => entry.id === request.tabId)
				if (!target) return { ok: true, value: { live: false } }
				const live = liveTabs.has(target.id)
				paintBadge(target.id, { live, member: chatPageUrls.includes(target.url) })
				return { ok: true, value: { live } }
			}
			case 'tab.live.read': {
				const target = tabsById().find((entry) => entry.url === request.url)
				if (!target || !liveTabs.has(target.id)) return { ok: true, value: { live: false } }
				return {
					ok: true,
					value: { live: true, result: extractionByTab.get(target.id) ?? extraction },
				}
			}
			default:
				return { ok: false, error: { kind: 'invalid-request', message: 'Unknown request' } }
		}
	}

	function sendMessage(message) {
		if (message && message.__lbai_rpc__ === true) {
			return handleRequest(message.request)
		}
		return new Promise((resolve) => {
			let answered = false
			const sendResponse = (response) => {
				if (answered) return
				answered = true
				resolve(response)
			}
			for (const listener of messageListeners) {
				try {
					if (listener(message, { id: 'harness' }, sendResponse) === true) return
				} catch (error) {
					console.debug('Message listener rejected a message', error)
				}
			}
			resolve(undefined)
		})
	}

	/**
	 * The tab lifecycle events the app listens to.
	 *
	 * Declared outside the `chrome` object because a scenario's helpers emit them: `navigateTab`
	 * has to announce a load the way Chrome does, or the panel's badge would never hear about a
	 * navigation and a scenario would pass on a badge a real browser would have corrected.
	 */
	const tabEvents = {
		onActivated: inertEvent(),
		onUpdated: inertEvent(),
	}

	/**
	 * A stand-in for the offscreen document.
	 *
	 * `chrome.offscreen` exists only in an extension, and the run host is a page — so a scenario
	 * that wants one opens `harness.html` as a second page in this context (`config.harness`) and
	 * this registry is the marker that lets the panel's own probe answer "yes". The page really is
	 * open and really shares the database and the `BroadcastChannel`; only the creation call is
	 * simulated, because a page cannot open another page.
	 *
	 * `localStorage` rather than the harness's own store, because the marker has to be visible to
	 * *both* documents, and it must disappear when the page closes rather than with a reload.
	 */
	const HARNESS_MARK = `lbai:harness:${config?.dbName ?? 'default'}`
	if (location.pathname.endsWith('/harness.html')) {
		try {
			localStorage.setItem(HARNESS_MARK, String(Date.now()))
		} catch {
			// A storage-disabled context still has the channel, which is what matters.
		}
		// A closed document is a gone document: the marker has to go with the page, or the probe
		// would keep reporting a host that no longer exists — the exact lie `hasDocument` must not
		// tell. `pagehide` covers a close, a reload and a crash alike.
		addEventListener('pagehide', () => {
			try {
				if (localStorage.getItem(HARNESS_MARK) !== null) localStorage.removeItem(HARNESS_MARK)
			} catch {
				// ignore
			}
		})
	}
	function harnessPageOpen() {
		try {
			return localStorage.getItem(HARNESS_MARK) !== null
		} catch {
			return false
		}
	}

	/** Alarms: enough for a caller to register one and for a scenario to read it back. */
	const alarms = new Map()
	const alarmListeners = []

	globalThis.chrome = {
		runtime: {
			id: 'harness',
			getManifest: () => globalThis.__LB_AI_MANIFEST__ ?? { name: 'Local Browser AI', version: '0.0.0' },
			getURL: (path) => new URL(path, location.href).toString(),
			sendMessage,
			onMessage: {
				addListener(listener) {
					messageListeners.push(listener)
				},
				removeListener(listener) {
					const index = messageListeners.indexOf(listener)
					if (index >= 0) messageListeners.splice(index, 1)
				},
			},
			openOptionsPage: async () => {
				window.__lbaiOpenSettingsRequested = true
			},
			onConnect: inertEvent(),
			onInstalled: inertEvent(),
			connect() {
				throw new Error('chrome.runtime.connect is not available in the harness')
			},
			/**
			 * The context list the run host's own probe reads.
			 *
			 * Answered from the marker, so an ordinary page reports that an offscreen document
			 * exists exactly when a scenario opened one — which is the fact the panel and the worker
			 * would both read in an extension.
			 */
			async getContexts(query) {
				const wantsOffscreen = (query?.contextTypes ?? []).includes('OFFSCREEN_DOCUMENT')
				if (wantsOffscreen && harnessPageOpen())
					return [{ contextType: 'OFFSCREEN_DOCUMENT', documentUrl: 'harness.html' }]
				return []
			},
		},
		offscreen: {
			async hasDocument() {
				return harnessPageOpen()
			},
			async createDocument() {
				throw new Error('chrome.offscreen.createDocument can only be simulated by opening harness.html')
			},
			async closeDocument() {
				try {
					localStorage.removeItem(HARNESS_MARK)
				} catch {
					// ignore
				}
			},
		},
		alarms: {
			async get(name) {
				return alarms.get(name)
			},
			async getAll() {
				return [...alarms.values()]
			},
			async create(name, info) {
				alarms.set(name, { name, periodInMinutes: info?.periodInMinutes, scheduledTime: Date.now() })
			},
			async clear(name) {
				return alarms.delete(name)
			},
			onAlarm: {
				addListener(listener) {
					alarmListeners.push(listener)
				},
				removeListener(listener) {
					const index = alarmListeners.indexOf(listener)
					if (index >= 0) alarmListeners.splice(index, 1)
				},
			},
		},
		storage: {
			local: {
				async get(keys) {
					if (keys == null) return Object.fromEntries(storage)
					if (typeof keys === 'string') {
						return storage.has(keys) ? { [keys]: storage.get(keys) } : {}
					}
					if (Array.isArray(keys)) {
						return Object.fromEntries(
							keys.filter((key) => storage.has(key)).map((key) => [key, storage.get(key)]),
						)
					}
					const result = {}
					for (const [key, fallback] of Object.entries(keys)) {
						result[key] = storage.has(key) ? storage.get(key) : fallback
					}
					return result
				},
				async set(items) {
					for (const [key, value] of Object.entries(items)) {
						const oldValue = storage.get(key)
						storage.set(key, value)
						deleted.delete(key)
						notify(key, value, oldValue)
					}
					flushStorage()
				},
				async remove(keys) {
					for (const key of Array.isArray(keys) ? keys : [keys]) {
						const oldValue = storage.get(key)
						deleteStored(key)
						notify(key, undefined, oldValue)
					}
					flushStorage()
				},
				async clear() {
					for (const key of Object.keys(seeded)) deleted.add(key)
					storage.clear()
					flushStorage()
				},
			},
			session: {
				async get(keys) {
					// The real area answers `get()` with everything, which is how a caller
					// enumerates a prefix of it — and the scratch mount does exactly that.
					const entries = Object.fromEntries(
						[...storage]
							.filter(([key]) => key.startsWith('session:'))
							.map(([key, value]) => [key.slice('session:'.length), value]),
					)
					if (keys == null) return entries
					if (typeof keys === 'string') {
						return keys in entries ? { [keys]: entries[keys] } : {}
					}
					if (Array.isArray(keys)) {
						return Object.fromEntries(
							keys.filter((key) => key in entries).map((key) => [key, entries[key]]),
						)
					}
					const result = {}
					for (const [key, fallback] of Object.entries(keys)) {
						result[key] = key in entries ? entries[key] : fallback
					}
					return result
				},
				async set(items) {
					for (const [key, value] of Object.entries(items)) {
						storage.set(`session:${key}`, value)
						deleted.delete(`session:${key}`)
					}
					flushStorage()
				},
				async remove(keys) {
					for (const key of Array.isArray(keys) ? keys : [keys]) deleteStored(`session:${key}`)
					flushStorage()
				},
			},
			onChanged: {
				addListener(listener) {
					changeListeners.push(listener)
				},
				removeListener(listener) {
					const index = changeListeners.indexOf(listener)
					if (index >= 0) changeListeners.splice(index, 1)
				},
			},
		},
		permissions: {
			async request({ origins = [] } = {}) {
				permissionRequests.push([...origins])
				if (hostAccess === 'deny') return false
				// An accepted prompt: the grant lands origin by origin, like Chrome's own.
				for (const origin of origins) grantedOrigins.add(origin)
				if (origins.length > 0) permissionsAdded.emit({ origins })
				return true
			},
			async contains({ origins = [] } = {}) {
				if (hostAccess === 'granted') return true
				return origins.length > 0 && origins.every((origin) => grantedOrigins.has(origin))
			},
			async getAll() {
				// Only the named grants, never `contains`'s blanket yes: see `grantedOrigins`.
				return { permissions: [], origins: [...grantedOrigins] }
			},
			async remove({ origins = [] } = {}) {
				const held = origins.filter((origin) => grantedOrigins.has(origin))
				for (const origin of held) grantedOrigins.delete(origin)
				if (held.length > 0) permissionsRemoved.emit({ origins: held })
				return held.length === origins.length && held.length > 0
			},
			async addHostAccessRequest({ tabId } = {}) {
				hostAccessRequests.push(tabId)
			},
			async removeHostAccessRequest({ tabId } = {}) {
				hostAccessRemoved.push(tabId)
			},
			onAdded: permissionsAdded,
			onRemoved: permissionsRemoved,
		},
		contextMenus: {
			create() {},
			update: async () => {},
			removeAll: async (callback) => callback?.(),
			onClicked: inertEvent(),
		},
		sidePanel: {
			setPanelBehavior: async () => {},
			open: async () => {},
		},
		action: {
			onClicked: inertEvent(),
			async setBadgeText({ tabId, text } = {}) {
				const current = badges.get(tabId) ?? { color: '#5f6368', title: '' }
				badges.set(tabId, { ...current, text: text ?? '' })
			},
			async setBadgeBackgroundColor({ tabId, color } = {}) {
				const current = badges.get(tabId) ?? { text: '', title: '' }
				badges.set(tabId, { ...current, color })
			},
			async setTitle({ tabId, title } = {}) {
				const current = badges.get(tabId) ?? { text: '', color: '#5f6368' }
				badges.set(tabId, { ...current, title: title ?? '' })
			},
			async getBadgeText({ tabId } = {}) {
				return badges.get(tabId)?.text ?? ''
			},
		},
		windows: {
			/**
			 * Which window this page stands for.
			 *
			 * The app keys its remembered chat and its chat claim by window, so a scenario that opens
			 * two pages has to be able to say “this one is another window”. `config.windowId` does
			 * that; without it the id is stable per tab (sessionStorage survives a reload), which is
			 * what lets a reloaded page be recognised as the same window.
			 */
			async getCurrent() {
				return { id: currentWindowId() }
			},
			create: async () => ({ tabs: [{ id: 999 }] }),
			async update(id, props) {
				focusedWindows.push({ id, ...props })
				return { id }
			},
		},
		scripting: {
			async executeScript({ func, target } = {}) {
				// The live bridge installs a listener and answers with the page it is on; the
				// extractor answers with the page content. A scenario never runs either for real.
				if (func?.name === 'installLiveBridge') {
					const id = target?.tabId ?? tab.id
					liveTabs.add(id)
					const installed = tabsById().find((entry) => entry.id === id) ?? tab
					return [{ result: { url: installed.url, title: installed.title } }]
				}
				return [{ result: extraction }]
			},
		},
		tabs: {
			/**
			 * The tab this document is in, as Chrome answers it for an extension page opened as a
			 * tab. A side panel has none — the real API resolves `undefined` there — which is why
			 * the app treats "no tab" as "the window is my place".
			 */
			async getCurrent() {
				return { id: currentTabId() }
			},
			// The attached tab first, then whatever the scenario says is already open.
			async query(queryInfo = {}) {
				const all = tabsById()
				// `groupId` is the one filter the app relies on: it is how a stored group id
				// is checked without the `tabGroups` permission.
				if (typeof queryInfo.groupId === 'number') {
					return all.filter((entry) => entry.groupId === queryInfo.groupId)
				}
				return all
			},
			async get(id) {
				return tabsById().find((entry) => entry.id === id) ?? tab
			},
			async create({ url }) {
				opened.push(url)
				return openTab(url)
			},
			/** Group tabs, creating the group when no live one is named — like Chrome. */
			async group({ tabIds, groupId, createProperties } = {}) {
				const ids = Array.isArray(tabIds) ? tabIds : [tabIds]
				let target = groupId
				if (target === undefined) {
					target = nextGroupId++
					const first = tabsById().find((entry) => entry.id === ids[0])
					tabGroups.set(target, { id: target, windowId: createProperties?.windowId ?? first?.windowId ?? 1 })
				} else if (!tabGroups.has(target)) {
					// Chrome rejects an id that no longer names a group; the app recovers by
					// asking for a new one.
					throw new Error(`No group with id: ${target}`)
				}
				for (const id of ids) {
					const entry = tabsById().find((candidate) => candidate.id === id)
					if (entry) entry.groupId = target
				}
				return target
			},
			async update(id, props) {
				const target = tabsById().find((entry) => entry.id === id)
				if (target) {
					if (props.url !== undefined) target.url = props.url
					if (props.active !== undefined) target.active = props.active
				}
				updatedTabs.push({ id, ...props })
				return target
			},
			async sendMessage(message) {
				// The live bridge answers its own channel; everything else is a harness event.
				if (message && typeof message === 'object' && message.__lbai_live__ === true) {
					const target = tabsById().find((entry) => entry.id === message.tabId) ?? tab
					if (message.type === 'live.ping') return { url: target.url, title: target.title }
					return extractionByTab.get(target.id) ?? extraction
				}
				return sendMessage(message)
			},
			onActivated: tabEvents.onActivated,
			onUpdated: tabEvents.onUpdated,
		},
	}

	globalThis.__LB_AI_MANIFEST__ = globalThis.__LB_AI_MANIFEST__ ?? {
		name: 'Local Browser AI',
		version: '3.0.0-test',
	}

	globalThis.__LB_AI_TEST__ = {
		opened,
		searches,
		focusedPages,
		/** Tabs the extension asked Chrome to show a host access chip on. */
		hostAccessRequests,
		/**
		 * Origins the extension asked Chrome for through the modal, one array per call.
		 * A scenario reads this to prove a click raised the prompt instead of only checking.
		 */
		permissionRequests,
		/** Tabs whose chip the extension took back (cancel, or after a grant). */
		hostAccessRemoved,
		/**
		 * Accept the host access request in the address bar, as the user would.
		 * The origins are the ones the extension asked for, e.g. `https://example.com/*`.
		 */
		grantHostAccess(...origins) {
			for (const origin of origins) grantedOrigins.add(origin)
			permissionsAdded.emit({ origins })
		},
		/** The origins the page would see in Settings: what `getAll` has answered with. */
		grantedHosts() {
			return [...grantedOrigins]
		},
		/** Switch `config.hostAccess` at runtime, for a second turn in one page load. */
		setHostAccess(next) {
			hostAccess = next
		},
		/** `tabs.update` calls, in order: the tab the app activated (and navigated, if any). */
		updatedTabs,
		focusedWindows,
		/**
		 * The tab groups on the strip, with the tabs each one holds.
		 * A group with no tabs left is gone, because Chrome deletes it.
		 */
		get tabGroups() {
			return [...tabGroups.values()]
				.map((group) => ({
					id: group.id,
					windowId: group.windowId,
					tabs: tabsById()
						.filter((entry) => entry.groupId === group.id)
						.map((entry) => entry.id),
				}))
				.filter((group) => group.tabs.length > 0)
		},
		/** Close every tab of a group, as clicking the group's X does. */
		closeGroup(groupId) {
			for (const entry of tabsById()) {
				if (entry.groupId === groupId) entry.closed = true
			}
		},
		/** Close one tab, so a card has to reopen its page. */
		closeTab(tabId) {
			const tabToClose = tabsById().find((entry) => entry.id === tabId)
			if (tabToClose) tabToClose.closed = true
		},
		/**
		 * Navigate the tab the panel is attached to, as following a link in it does.
		 *
		 * The panel reads the tab at Submit rather than from an event, so a prompt never depends
		 * on this. The events are still emitted, because the toolbar badge is painted from them:
		 * a real browser reports a load starting and finishing, and `keepBridge` is the one case
		 * where only the address moves — a same-document route change, where the script is still
		 * there. A scenario that skipped these would assert a badge no browser would produce.
		 */
		navigateTab(url, title, options = {}) {
			tab.url = url
			if (title) tab.title = title
			if (options.extraction) extractionByTab.set(tab.id, options.extraction)
			if (options.keepBridge) {
				// A router moved the address; the document, and the script, survived it.
				tabEvents.onUpdated.emit(tab.id, { url }, tab)
				return
			}
			liveTabs.delete(tab.id)
			tabEvents.onUpdated.emit(tab.id, { status: 'loading' }, tab)
			tabEvents.onUpdated.emit(tab.id, { status: 'complete' }, tab)
		},
		setExtraction(next) {
			extraction = next
		},
		/** Simulate "Add this page to chat" from the context menu, or the toolbar button. */
		addPage(nextTab = tab.id, nextExtraction, via = 'menu') {
			const descriptor = typeof nextTab === 'number' ? { id: nextTab } : nextTab
			if (!tabsById().some((entry) => entry.id === descriptor.id)) {
				otherTabs.push({
					windowId: 2,
					active: false,
					title: 'Page',
					favIconUrl: '',
					groupId: -1,
					...descriptor,
				})
			}
			if (nextExtraction) extractionByTab.set(descriptor.id, nextExtraction)
			// Both gestures leave the page connected: `activeTab` is what they spend.
			liveTabs.add(descriptor.id)
			pendingPages.push({ tabId: descriptor.id, via })
			globalThis.__LB_AI_TEST__.emit({ type: 'page.add', tabId: descriptor.id, via })
		},
		/** The badge the worker painted on a tab, or `undefined` when it never did. */
		badge(nextTab = tab.id) {
			return badges.get(typeof nextTab === 'number' ? nextTab : nextTab.id)
		},
		/** Whether a tab holds a live bridge. */
		isLive(nextTab = tab.id) {
			return liveTabs.has(typeof nextTab === 'number' ? nextTab : nextTab.id)
		},
		/**
		 * Simulate a prompt accepted in the address bar on the tab on screen.
		 *
		 * The worker stores one entry and nudges the panel; the panel takes it with
		 * `prompt.pending`. Seeding `session:pendingOmniboxPrompt` before load covers the
		 * panel-that-boots case, and this covers the panel-already-open one.
		 */
		omniboxPrompt(text, nextTab = tab.id) {
			const key = 'session:pendingOmniboxPrompt'
			storage.set(key, { text, tabId: nextTab, createdAt: Date.now() })
			deleted.delete(key)
			flushStorage()
			globalThis.__LB_AI_TEST__.emit({ type: 'prompt.add' })
		},
		setSettings(settings) {
			const oldValue = storage.get('settings.v1')
			storage.set('settings.v1', settings)
			flushStorage()
			notify('settings.v1', settings, oldValue)
			// The app re-reads its settings when a surface announces a change; announcing one is
			// what makes a scenario's write visible to a page that is already running.
			broadcast('settings')
		},
		emit(event) {
			const message = { __lbai_event__: true, event }
			for (const listener of messageListeners) {
				try {
					listener(message, { id: 'harness' }, () => {})
				} catch {
					// ignore
				}
			}
		},
		/**
		 * The settings document the app should treat as its row.
		 *
		 * Settings lives in IndexedDB, which an init script cannot seed
		 * deterministically, so the app asks here first and falls back to the database. A
		 * harness with no `chrome` namespace would never reach this; a real extension does not
		 * define the global at all.
		 */
		get seed() {
			return { settings: storage.get('settings.v1') }
		},
		/** The database this page uses; the app reads it before it opens anything. */
		dbName: config.dbName || 'local-browser-ai',
		/** Called by the app after every settings write, so the accessors stay synchronous. */
		remember(store, value) {
			storage.set(store === 'settings' ? 'settings.v1' : store, value)
			flushStorage()
		},
		async readSettings() {
			return storage.get('settings.v1')
		},
		/** Synchronous accessor for `waitForFunction` polling. */
		currentSettings() {
			return storage.get('settings.v1')
		},
	}
}
