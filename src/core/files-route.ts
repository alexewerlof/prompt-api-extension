import { MAX_DEPTH, normalizePath, ROOT } from './fs/path'

/**
 * The file explorer's route: which directory is being looked at, and which file is open.
 *
 * The fragment is the route for the same reason it is in Settings — Chrome's extension loader
 * resolves a URL path verbatim to a file, so `files/etc` is a 404 and there is nothing to rewrite
 * it — but here the path itself is the value: `#/` is the root, `#/home/user` a directory and
 * `#/home/user/notes.md` a file. That makes the URL an honest statement of what is on screen, so
 * a reload and a Back button land on the same pair of panes, and a file can be linked to.
 *
 * Everything here is pure: the page decides what a path *is* (a `stat`), and this module only
 * decides how it is spelled and read back.
 */

/**
 * The path a fragment names.
 *
 * Anything that is not a path — an empty fragment (the bare page), a hand-typed word, a
 * malformed escape — is the root, so a mistyped URL opens a usable page instead of an error.
 * `..` collapses and clamps at the root exactly as it does everywhere else in the tree, and a
 * segment that decodes to a separator is refused rather than allowed to split a name in two.
 */
export function parseFilesHash(hash: string): string {
	const raw = hash.replace(/^#/, '')
	if (!raw.startsWith(ROOT)) return ROOT

	const segments: string[] = []
	for (const segment of raw.split(ROOT)) {
		if (segment === '' || segment === '.') continue
		if (segment === '..') {
			segments.pop()
			continue
		}
		let decoded: string
		try {
			decoded = decodeURIComponent(segment)
		} catch {
			return ROOT
		}
		const unusable =
			decoded === '' || decoded === '.' || decoded === '..' || decoded.includes(ROOT) || decoded.includes('\0')
		if (unusable) return ROOT
		segments.push(decoded)
	}

	if (segments.length > MAX_DEPTH) return ROOT
	return segments.length === 0 ? ROOT : `${ROOT}${segments.join(ROOT)}`
}

/** The canonical fragment for a path: `#/` for the root, one encoded segment per level after. */
export function filesHash(path: string): string {
	const normalized = normalizePath(path)
	if (normalized === ROOT) return `#${ROOT}`
	const encoded = normalized.slice(1).split(ROOT).map(encodeURIComponent).join(ROOT)
	return `#${ROOT}${encoded}`
}

/**
 * The page's own address for a path.
 *
 * Built through `URL` because assigning an empty string to `hash` *removes* the fragment,
 * whereas `history.replaceState(null, '', '')` would resolve to the page root and lose the file
 * name. The query string is kept, since it is not part of what this route names.
 */
export function filesUrl(href: string, path: string): string {
	const url = new URL(href)
	url.hash = filesHash(path)
	return url.href
}
