import { hostOf, originPattern } from '../core/host-access'
import { getChrome } from './chrome'

/**
 * The pattern an origin is granted as, and the host to show for one, are `core/host-access`:
 * this module asks for a grant and gives one up, and the list in Settings compares a grant with
 * the server that uses it. One rule for the pattern, so the two cannot disagree.
 */
export { hostOf, originPattern } from '../core/host-access'

/**
 * Whether the extension may call `url`'s origin.
 *
 * Nothing is granted at install time, loopback included: an endpoint on this machine is a
 * permission like any other, so the manifest carries no `host_permissions` and every host
 * arrives through one prompt. A `localhost` server that needs a grant is a click, while a
 * silent assumption about it is a grant the user never made.
 */
export async function hasHostAccess(url: string): Promise<boolean> {
	const pattern = originPattern(url)
	if (!pattern) return false
	const chromeApi = getChrome()
	if (!chromeApi?.permissions?.contains) return true
	try {
		return await chromeApi.permissions.contains({ origins: [pattern] })
	} catch {
		return false
	}
}

/**
 * Ask for host access, prompting the user when the origin is not granted yet.
 *
 * Chrome only shows that prompt from `chrome.permissions.request()`, and only while a user
 * gesture is live, so call this first in a click handler — before any other `await`.
 * Already-granted origins resolve `true` without a prompt, so the call is both the question and
 * the request: a caller never has to check first, and checking first would burn the gesture.
 * A URL that needs no grant at all (a non-http scheme) is not a permission, so it answers
 * `false` rather than claiming one.
 */
export async function requestHostAccess(url: string): Promise<boolean> {
	const pattern = originPattern(url)
	if (!pattern) return false
	const chromeApi = getChrome()
	if (!chromeApi?.permissions?.request) return true
	try {
		return await chromeApi.permissions.request({ origins: [pattern] })
	} catch {
		return false
	}
}

/**
 * Whether the browser can ask for a site through the toolbar chip instead of a modal.
 *
 * Chrome 133 added it; older builds and some forks only have `request()`.
 */
export function supportsHostAccessRequest(): boolean {
	return typeof getChrome()?.permissions?.addHostAccessRequest === 'function'
}

/**
 * Ask for host access from the page's own toolbar chip.
 *
 * Unlike `requestHostAccess` this needs no user gesture, so it may follow other awaits: it
 * does not open a modal, it puts a chip on the tab. Resolves false when the browser cannot
 * show one at all. There is no "denied" event either — an ignored chip and a dismissed one
 * look the same — so the caller waits for `onHostAccessGranted` instead of for an answer.
 */
export async function addHostAccessRequest(tabId: number): Promise<boolean> {
	const chromeApi = getChrome()
	const api = chromeApi?.permissions
	if (typeof api?.addHostAccessRequest !== 'function') return false
	try {
		await api.addHostAccessRequest({ tabId })
		return true
	} catch {
		return false
	}
}

/** Take the chip away again, so an abandoned request does not linger on the tab. */
export async function removeHostAccessRequest(tabId: number): Promise<void> {
	const api = getChrome()?.permissions
	if (typeof api?.removeHostAccessRequest !== 'function') return
	try {
		await api.removeHostAccessRequest({ tabId })
	} catch {
		// The chip is gone already, or the tab was closed.
	}
}

/**
 * Fires with the origins the user just granted, from any prompt or chip. Returns an
 * unsubscribe function.
 */
export function onHostAccessGranted(listener: (origins: string[]) => void): () => void {
	const event = getChrome()?.permissions?.onAdded
	if (!event) return () => {}
	const handler = (granted: chrome.permissions.Permissions) => {
		const origins = granted.origins ?? []
		if (origins.length > 0) listener(origins)
	}
	event.addListener(handler)
	return () => event.removeListener(handler)
}

/** Whether a grant reported by the browser covers `url`. */
export function grantsOrigin(origins: string[], url: string): boolean {
	const pattern = originPattern(url)
	const host = hostOf(url)
	return origins.some((origin) => origin === pattern || origin.includes(`//${host}/`))
}

/**
 * Whether this page can see the grants the browser holds.
 *
 * An extension page can; the web harness has no `chrome.permissions` at all, and there the
 * Settings section says so instead of drawing an empty list, because "nothing has been
 * granted" and "nothing can be granted here" are different answers.
 */
export function supportsOriginListing(): boolean {
	return typeof getChrome()?.permissions?.getAll === 'function'
}

/**
 * Every origin pattern the browser reports as granted, or `null` when it cannot be asked.
 *
 * This is both the required `host_permissions` the install holds and the ones granted since,
 * so the caller filters — `optionalOrigins` in `core/host-access` is that filter. A failed read
 * is `null` rather than an empty list, because "nothing has been granted" is a claim about the
 * user's choices and an unanswered question is not one.
 */
export async function listGrantedOrigins(): Promise<string[] | null> {
	const api = getChrome()?.permissions
	if (typeof api?.getAll !== 'function') return null
	try {
		const granted = await api.getAll()
		return granted.origins ?? []
	} catch {
		return null
	}
}

/**
 * Give up one granted origin, exactly as it is held (`https://example.com/*`).
 *
 * `false` covers both refusals Chrome reports by resolving and the throw it uses for a required
 * host, so the caller can say the grant is still there without reading which happened.
 */
export async function removeHostAccess(origin: string): Promise<boolean> {
	const api = getChrome()?.permissions
	if (typeof api?.remove !== 'function') return false
	try {
		return await api.remove({ origins: [origin] })
	} catch {
		return false
	}
}

/**
 * Fires whenever the grant set changes — granted here, revoked here, or changed from another
 * extension page or Chrome's own site settings. Returns an unsubscribe function.
 *
 * The listener gets no payload: every caller so far just re-reads the list, and an event that
 * carried a diff would invite patching it instead.
 */
export function onHostAccessChanged(listener: () => void): () => void {
	const api = getChrome()?.permissions
	const added = api?.onAdded
	const removed = api?.onRemoved
	if (!added || !removed) return () => {}
	const handler = () => listener()
	added.addListener(handler)
	removed.addListener(handler)
	return () => {
		added.removeListener(handler)
		removed.removeListener(handler)
	}
}
