import { FsError } from './errors'

/**
 * Path resolution, with the two properties a model relies on: `..` never escapes the root,
 * and a relative path is always relative to one fixed working directory.
 */

export const ROOT = '/'

/** Deep enough for any layout this app creates, shallow enough to bound a walk. */
export const MAX_DEPTH = 32

/** Collapse `.`, `..` and repeated slashes. `..` at the root stays at the root, like POSIX. */
export function normalizePath(input: string): string {
	if (input.includes('\0')) throw new FsError('EINVAL')
	const absolute = input.startsWith(ROOT)
	const parts: string[] = []
	for (const segment of input.split(ROOT)) {
		if (segment === '' || segment === '.') continue
		if (segment === '..') {
			parts.pop()
			continue
		}
		parts.push(segment)
	}
	if (parts.length > MAX_DEPTH) throw new FsError('EINVAL')
	if (absolute) return `${ROOT}${parts.join(ROOT)}`
	return parts.length === 0 ? '.' : parts.join(ROOT)
}

export function isAbsolutePath(path: string): boolean {
	return path.startsWith(ROOT)
}

/** `~` is the only expansion: there is one user, and no `~other` to confuse it with. */
export function expandHome(path: string, home: string): string {
	if (path === '~') return home
	if (path.startsWith('~/')) return `${home}${path.slice(1)}`
	if (path.startsWith('~')) throw new FsError('EINVAL', path)
	return path
}

/**
 * The one entry point every command and tool goes through: expand, make absolute, collapse.
 *
 * `cwd` is supplied by the caller and never mutated here, because a shell that persists its
 * working directory across turns makes the next call read the wrong tree after one failed
 * `cd`.
 */
export function resolvePath(input: string, cwd: string, home: string): string {
	const trimmed = input.trim()
	if (trimmed === '') return normalizePath(cwd)
	const expanded = expandHome(trimmed, home)
	return normalizePath(isAbsolutePath(expanded) ? expanded : joinPath(cwd, expanded))
}

export function joinPath(...parts: string[]): string {
	return normalizePath(parts.filter((part) => part !== '').join(ROOT))
}

/** Everything before the last segment; `/a` gives `/`, `/a/b` gives `/a`. */
export function dirname(path: string): string {
	const normalized = normalizePath(path)
	if (normalized === ROOT) return ROOT
	const cut = normalized.lastIndexOf(ROOT)
	return cut <= 0 ? ROOT : normalized.slice(0, cut)
}

export function basename(path: string): string {
	const normalized = normalizePath(path)
	if (normalized === ROOT) return ROOT
	return normalized.slice(normalized.lastIndexOf(ROOT) + 1)
}

/** Split into segments below the root: `/a/b` gives `['a', 'b']`, `/` gives `[]`. */
export function pathSegments(path: string): string[] {
	const normalized = normalizePath(path)
	if (normalized === ROOT) return []
	return normalized.slice(1).split(ROOT)
}

/** Extension without the dot, lowercased; `undefined` when there is none. */
export function extensionOf(name: string): string | undefined {
	const cut = name.lastIndexOf('.')
	if (cut <= 0 || cut === name.length - 1) return undefined
	return name.slice(cut + 1).toLowerCase()
}

/**
 * A path shortened from its **front**, for the one place where the end of a path matters more
 * than the beginning: a prompt naming where the next command runs. A shell's `PS1` is read at a
 * glance, and `…/local-browser-ai/pages` says where you are while `~/.local/share/local-brow…`
 * says where you have been.
 *
 * Whole leading segments go first, with a `…` standing in for them; a single segment too long
 * for the room is the only thing cut inside itself.
 */
export function compactPath(path: string, max: number): string {
	const normalized = normalizePath(path)
	if (normalized.length <= max) return normalized
	const segments = pathSegments(normalized)
	const leaf = segments.at(-1) ?? ''
	// Reversed, so `ancestors[0]` is the segment just above the leaf and a prefix of them is
	// always the *tail* of the path, which is what a shortened path must keep.
	const ancestors = segments.slice(0, -1).reverse()
	for (let kept = ancestors.length; kept > 0; kept -= 1) {
		const tail = [...ancestors.slice(0, kept).reverse(), leaf].join(ROOT)
		// Two characters for the marker and its slash.
		if (tail.length + 2 <= max) return `…${ROOT}${tail}`
	}
	return `…${normalized.slice(-Math.max(1, max - 1))}`
}

/** True when `path` is `mount` or sits below it. Segment-aware: `/home/user2` is not in `/home/user`. */
export function isWithinMount(path: string, mount: string): boolean {
	const normalized = normalizePath(path)
	const base = normalizePath(mount)
	if (base === ROOT) return true
	return normalized === base || normalized.startsWith(`${base}${ROOT}`)
}
