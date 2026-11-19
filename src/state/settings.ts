import { debounce } from '../core/util'
import { applyAppearance } from '../core/appearance'
import { defaultSettings, normalizeSettings } from '../core/settings'
import { Store } from '../core/store'
import type { AppSettings } from '../core/types'
import { syncOriginStripping } from '../platform/net-rules'
import { notifyDatabase, watchDatabase } from './db/bus'
import { readSettingsDocument, writeSettingsDocument } from './db/kv'

/**
 * The settings document.
 *
 * It is a row in the one database now, rewritten whole on a change, exactly as it was written
 * whole to `chrome.storage.local` before. Two things follow:
 *
 *   - a change is announced on the database's own channel, so the panel, Settings, the explorer
 *     and the Markdown view see the same document without either of them polling; and
 *   - the document is part of the same store as the chats, which is what lets a projection
 *     read settings and history in one place.
 */

export const settingsStore = new Store<AppSettings>(defaultSettings())
export const settingsStatusStore = new Store<'loading' | 'ready'>('loading')

const persist = debounce((settings: AppSettings) => {
	void writeSettingsDocument(settings).then(() => notifyDatabase('settings'))
}, 250)

/**
 * MCP servers may ask for requests without an `Origin` header. The rules live in the
 * browser, not in settings, so they must be rebuilt whenever settings land.
 */
function applyNetworkRules(settings: AppSettings): void {
	void syncOriginStripping(settings.tools.mcp)
}

function apply(settings: AppSettings): void {
	settingsStore.set(settings)
	applyAppearance(document.documentElement, settings.ui)
	applyNetworkRules(settings)
}

export async function loadSettings(): Promise<AppSettings> {
	const settings = normalizeSettings(await readSettingsDocument())
	apply(settings)
	settingsStatusStore.set('ready')
	return settings
}

let initialized = false

/** Load once and follow changes made by another surface. */
export async function initSettings(): Promise<void> {
	if (initialized) return
	initialized = true
	await loadSettings()
	watchDatabase((scope) => {
		if (scope !== 'settings') return
		void readSettingsDocument().then((stored) => apply(normalizeSettings(stored)))
	})
}

export function updateSettings(update: (settings: AppSettings) => AppSettings): void {
	const next = update(settingsStore.get())
	apply(next)
	persist(next)
}

export async function flushSettings(): Promise<void> {
	persist.flush()
}
