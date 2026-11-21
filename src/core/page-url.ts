/**
 * Which document a URL names.
 *
 * The hash never reaches the server and a trailing slash is optional, so two spellings of one
 * page are one document. This has to be one rule in one place: the panel used to tolerate a
 * trailing slash while the worker did not, so a page added as `/pricing/` was one document to
 * the chat and two to the badge — and a reader cannot see a disagreement like that.
 */

/**
 * `origin + pathname + search`, hash dropped and trailing slashes trimmed; `null` when `url`
 * is not an http(s) address.
 *
 * Returning `null` rather than the raw string is the point: two unparseable strings must never
 * compare equal, or a badge could claim a page is connected because two broken addresses
 * happen to look alike.
 */
export function documentKey(url: string | undefined): string | null {
	if (!url) return null
	try {
		const parsed = new URL(url)
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
		const path = parsed.pathname.replace(/\/+$/, '')
		return `${parsed.origin}${path}${parsed.search}`
	} catch {
		return null
	}
}

/**
 * Whether two addresses name the same document.
 *
 * Identical strings always match, which keeps an address the parser cannot read honest —
 * `chrome.tabs` reports extension and `about:` URLs that `URL` handles, but a driver-provided
 * value might not. Anything else has to parse on both sides.
 */
export function sameDocument(left: string | undefined, right: string | undefined): boolean {
	if (!left || !right) return false
	if (left === right) return true
	const key = documentKey(left)
	return key !== null && key === documentKey(right)
}
