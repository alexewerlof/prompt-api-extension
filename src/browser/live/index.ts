/**
 * The live page bridge: the injected script that stays in the document after the capture.
 *
 * A capture is a moment. The bridge is the page after it, so a chat can read the text as it
 * is now without a second gesture — which is the whole reason it exists. `tabs.sendMessage`
 * needs no host permission, so once this is in the document, reading the page costs one
 * message and asks the user nothing.
 *
 * Two rules shape it:
 *
 * - It reads nothing until it is asked. There is no timer, no polling and no copy of the
 *   page between calls; the DOM is the only place the text lives.
 * - It is idempotent. A second injection — the toolbar clicked twice, or a re-inject on a
 *   granted origin — must not stack two listeners answering the same message, so the token
 *   below is the guard.
 *
 * `chrome.scripting.executeScript({ func })` serializes this function and nothing from
 * module scope travels with it, so `scripts/extract-source.js` bundles this folder — and the
 * extractor it shares — into one self-contained function body at build time.
 */
import { extractPageInPageContext } from '../extract/inject/index'
import { isLiveRequest, type LivePing } from './messages'

/** Set on the isolated world's `globalThis`, which is shared by every injection from us. */
const INSTALLED = '__lbaiLiveBridge'

export function installLiveBridge(): LivePing {
	const world = globalThis as typeof globalThis & { [INSTALLED]?: true }
	const here = (): LivePing => ({ url: location.href, title: document.title })

	if (world[INSTALLED]) return here()
	world[INSTALLED] = true

	chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
		if (!isLiveRequest(message)) return false
		// Both answers are produced here and now, so `true` (keep the channel open) is never
		// needed and a page that is mid-load cannot leave a caller waiting on one.
		sendResponse(message.type === 'live.ping' ? here() : extractPageInPageContext({ mode: 'page' }))
		return false
	})

	return here()
}
