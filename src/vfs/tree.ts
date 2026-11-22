import type { ProviderEntry } from '../core/fs/types'

/** A file a projection renders, named by its path below the projection's root. */
export interface RenderedFile {
	/** The path below the root, e.g. `pages/example.com/index-20261119-124007.md`. */
	segments: string[]
	file: Omit<ProviderEntry, 'name' | 'kind'>
}

/**
 * The children of one directory, out of a set of files a projection renders.
 *
 * A projection holds paths, while a listing asks for one level of them: a name that no file under
 * `dir` ends at is a directory, unique by name, and the rest are the files. That is what makes a
 * nested projection (`pages/<host>/<path>.md`) cost the same as the flat one it replaced — the
 * listing never builds a directory, it only names the ones the paths already imply.
 *
 * Two mounts render nested paths — a chat's `pages/`, and the shared library that lists the same
 * records — so the walk lives here rather than in either of them.
 */
export function treeEntries(files: readonly RenderedFile[], dir: readonly string[]): ProviderEntry[] {
	const matches = new Map<string, ProviderEntry>()
	const directories = new Set<string>()
	for (const { segments, file } of files) {
		if (segments.length <= dir.length) continue
		if (dir.some((name, index) => segments[index] !== name)) continue
		const name = segments[dir.length]
		if (name === undefined) continue
		if (segments.length === dir.length + 1) matches.set(name, { ...file, name, kind: 'file' })
		else directories.add(name)
	}
	return [...[...directories].map((name): ProviderEntry => ({ name, kind: 'dir' })), ...matches.values()]
}
