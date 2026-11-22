/**
 * Thin platform layer so the app runs both inside the extension and inside the
 * browser-based e2e harness (a plain web page with a `chrome` shim).
 */

import { filesHash } from '../core/files-route'
import { settingsSectionHash, type SettingsSectionId } from '../core/settings-routes'

type ChromeLike = typeof chrome

export interface ManifestInfo {
	name: string
	version: string
	manifest_version?: number
	/** Hosts the install already holds. This build ships none, and a required host cannot be removed. */
	host_permissions?: string[]
}

export function getChrome(): ChromeLike | null {
	const candidate = (globalThis as { chrome?: ChromeLike }).chrome
	if (!candidate?.runtime?.id) return null
	return candidate
}

/**
 * Whether there is a service worker to send a request to.
 *
 * A **capability**, not a liveness check: MV3 starts the worker on the first message, so an idle
 * extension still answers. What this rules out is a plain web page, which has no `runtime.id` at
 * all, and a document loaded outside the extension — the two cases where every `callBackground`
 * would throw `unsupported` and nothing could ever be queued for the panel to drain.
 *
 * The panel therefore boots with or without it: chats, the shell, the filesystem and Settings are
 * the database and the stored tree, and page capture is the one feature that needs the worker.
 */
export function hasBackgroundWorker(): boolean {
	return typeof getChrome()?.runtime?.sendMessage === 'function'
}

export function getManifest(): ManifestInfo {
	const chromeApi = getChrome()
	// A host can carry `runtime.id` without `getManifest` — the VS Code integrated browser does —
	// so this is probed as a function rather than trusted because the namespace exists. The same
	// check keeps `extensionUrl` from throwing on a page that only needs a link, and here it is
	// the difference between a panel that boots and one that reports it could not start: the
	// install stamp is read on the way in (`state/boot.ts`).
	if (chromeApi && typeof chromeApi.runtime.getManifest === 'function') {
		return chromeApi.runtime.getManifest() as ManifestInfo
	}
	const injected = (globalThis as { __LB_AI_MANIFEST__?: ManifestInfo }).__LB_AI_MANIFEST__
	return injected ?? { name: 'Local Browser AI', version: '3.0.0-dev', manifest_version: 3 }
}

/**
 * The URL of a page this extension ships, relative in a plain web page.
 *
 * A browser that is not Chrome still has a `chrome` namespace with a `runtime` object on an
 * ordinary page, and `runtime.getURL` is not part of it — checking the function rather than the
 * namespace is what keeps the preview harness from throwing on a page that only needs a link.
 */
export function extensionUrl(path: string): string {
	const chromeApi = getChrome()
	if (chromeApi && typeof chromeApi.runtime.getURL === 'function') return chromeApi.runtime.getURL(path)
	return new URL(path, document.baseURI).toString()
}

/**
 * Open Settings at a section, reusing the tab that is already open.
 *
 * Chrome offers no "focus the Settings page" call, so the extension does it itself: `tabs.query`
 * gives it the tab URLs (that is what the `tabs` permission is for), the match is a prefix
 * because fragments are not part of a match pattern, and the section is applied with
 * `tabs.update`. Only one Settings tab is ever open.
 */
export async function openSettings(section?: SettingsSectionId): Promise<void> {
	const chromeApi = getChrome()
	const base = extensionUrl('settings.html')
	// General has no fragment at all, so its section hash is the empty string and `url` is the
	// bare page — the same URL `options_ui` opens.
	const sectionHash = section === undefined ? null : settingsSectionHash(section)
	const url = sectionHash === null ? base : `${base}${sectionHash}`
	if (!chromeApi?.tabs) {
		window.open(url, '_blank', 'noopener,noreferrer')
		return
	}
	try {
		const existing = (await chromeApi.tabs.query({})).find((tab) => tab.url?.startsWith(base))
		if (existing?.id !== undefined) {
			// A tab in a background window stays invisible until that window is focused.
			if (existing.windowId !== undefined) {
				await chromeApi.windows?.update(existing.windowId, { focused: true })
			}
			const currentHash = existing.url ? new URL(existing.url).hash : ''
			// Without a section the tab keeps the one it is showing; a different section navigates.
			const navigate = sectionHash !== null && currentHash !== sectionHash
			await chromeApi.tabs.update(existing.id, navigate ? { active: true, url } : { active: true })
			return
		}
	} catch (error) {
		// Reusing the tab is best effort: a stale tab id must not lose the request.
		console.warn('[lbai] could not focus the Settings tab, opening a new one', error)
	}
	await chromeApi.tabs.create({ url })
}

/**
 * Open the file explorer, reusing the tab that is already open.
 *
 * Same rule as Settings: the page URL is the identity, so a second click focuses the tab rather
 * than opening a copy of a page that shows the same tree.
 *
 * With a `path` the tab is moved to that entry as well — `#/home/user/skills/x/SKILL.md` — which
 * is how Settings links to a file without rendering it. The hash is read from the tab's own URL,
 * so an explorer already showing the file is only focused, never reloaded.
 */
export async function openFiles(path?: string): Promise<void> {
	const chromeApi = getChrome()
	const base = extensionUrl('files.html')
	const url = path === undefined ? base : `${base}${filesHash(path)}`
	if (!chromeApi?.tabs) {
		window.open(url, '_blank', 'noopener,noreferrer')
		return
	}
	try {
		const existing = (await chromeApi.tabs.query({})).find((tab) => tab.url?.startsWith(base))
		if (existing?.id !== undefined) {
			if (existing.windowId !== undefined) {
				await chromeApi.windows?.update(existing.windowId, { focused: true })
			}
			const currentHash = existing.url ? new URL(existing.url).hash : ''
			// Without a path the tab keeps the entry it is showing; a different one navigates.
			const navigate = path !== undefined && currentHash !== filesHash(path)
			await chromeApi.tabs.update(existing.id, navigate ? { active: true, url } : { active: true })
			return
		}
	} catch (error) {
		// Reusing the tab is best effort: a stale tab id must not lose the request.
		console.warn('[lbai] could not focus the Files tab, opening a new one', error)
	}
	await chromeApi.tabs.create({ url })
}

/** Chrome's per-extension page, which owns the controls no extension can reproduce. */
const PLATFORM_SETTINGS_BASE =
	'chrome://extensions/?id=' /** Chrome's per-extension site settings: permissions, notifications and pop-ups for this origin. */
const SITE_DETAILS_BASE = 'chrome://settings/content/siteDetails?site=chrome-extension://'

/**
 * Both links are a `chrome://` URL naming this extension, so they can only be opened with
 * `tabs.create`: rendering one as an `<a href>` would be a renderer-initiated navigation to a
 * privileged scheme, which Chrome blocks. `null` outside an extension, where there is no
 * `runtime.id` to name.
 */
function extensionChromeUrl(base: string): string | null {
	const chromeApi = getChrome()
	return chromeApi ? `${base}${chromeApi.runtime.id}` : null
}

/**
 * The URL of this extension's entry in Chrome's Extensions page — shortcuts, allow-in-incognito
 * and the update controls all live there.
 */
export function platformSettingsUrl(): string | null {
	return extensionChromeUrl(PLATFORM_SETTINGS_BASE)
}

/**
 * The URL of this extension's own entry in Chrome's site settings — the page that grants or
 * blocks location, camera, notifications and pop-ups for the `chrome-extension://` origin.
 */
export function extensionSiteDetailsUrl(): string | null {
	return extensionChromeUrl(SITE_DETAILS_BASE)
}

/**
 * Open one of Chrome's own pages in a new tab.
 *
 * Always a new tab, never a reused one: `chrome://` is Chrome's page, so it takes no part in the
 * one-Settings-tab rule `openSettings` enforces, and navigating a tab Chrome already owns is not
 * this extension's call.
 */
async function openChromePage(url: string | null, failure: string): Promise<void> {
	const chromeApi = getChrome()
	if (!chromeApi?.tabs || url === null) return
	try {
		await chromeApi.tabs.create({ url })
	} catch (error) {
		console.warn(`[lbai] ${failure}`, error)
	}
}

/** Open Chrome's Extensions page at this extension's entry. */
export async function openPlatformSettings(): Promise<void> {
	await openChromePage(platformSettingsUrl(), 'could not open the Extensions page')
}

/** Open Chrome's site settings at this extension's entry. */
export async function openExtensionSiteDetails(): Promise<void> {
	await openChromePage(extensionSiteDetailsUrl(), 'could not open the site settings page')
}
