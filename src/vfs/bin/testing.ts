import { FsError } from '../../core/fs/errors'
import { sortEntries } from '../../core/fs/listing'
import { canRead, canExecute, LM_ACCESS, MODE_DIR, MODE_FILE, type FsAccess } from '../../core/fs/mode'
import { basename, dirname, normalizePath, resolvePath } from '../../core/fs/path'
import type { FsStat } from '../../core/fs/types'
import type { ShellFs } from '../../core/fs/shell/types'

/**
 * An in-memory filesystem for command tests.
 *
 * Test-only: no command imports this, and nothing in the app bundles it. It exists because the
 * commands are pure functions over `ShellFs`, and proving that — `ls` on a file, `grep` through
 * a tree, `EACCES` from a mode — should cost milliseconds and no IndexedDB.
 *
 * The tree is written as paths, parent directories are implied, and each entry may carry a mode
 * so a permission test spells out the bits it is testing. Resolution uses the real `resolvePath`,
 * so `~` and `..` behave exactly as they do in the app.
 */

export interface TreeEntry {
	kind?: 'file' | 'dir'
	/** File content. A directory holds none. */
	text?: string
	/** Octal mode. Defaults to the standard file or directory mode. */
	mode?: number
	owner?: 'user' | 'lm'
	group?: string
}

interface Node {
	kind: 'file' | 'dir'
	text: string
	mode: number
	owner: 'user' | 'lm'
	group: string
}

export interface TestFsOptions {
	cwd: string
	home: string
	/** Who reads and lists. `lm` by default, because that is who the shell runs as. */
	access?: FsAccess
}

export function testFs(
	tree: Record<string, TreeEntry | string>,
	options: TestFsOptions,
): ShellFs & { paths(): string[] } {
	const access = options.access ?? LM_ACCESS
	const nodes = new Map<string, Node>()

	const put = (path: string, node: Node) => {
		nodes.set(path, node)
		// A file's parent directories exist because the file does.
		let parent = dirname(path)
		while (parent !== '/') {
			if (!nodes.has(parent)) {
				nodes.set(parent, { kind: 'dir', text: '', mode: MODE_DIR, owner: 'user', group: 'agents' })
			}
			parent = dirname(parent)
		}
	}

	for (const [path, value] of Object.entries(tree)) {
		const entry: TreeEntry = typeof value === 'string' ? { text: value } : value
		const kind = entry.kind ?? 'file'
		put(normalizePath(path), {
			kind,
			text: entry.text ?? '',
			mode: entry.mode ?? (kind === 'dir' ? MODE_DIR : MODE_FILE),
			owner: entry.owner ?? 'user',
			group: entry.group ?? 'agents',
		})
	}

	const resolve = (path: string) => resolvePath(path, options.cwd, options.home)

	const statOf = (path: string, node: Node): FsStat => ({
		path,
		name: basename(path),
		inode: `ino:${path}`,
		type: node.kind,
		mode: node.mode,
		owner: node.owner,
		group: node.group,
		size: node.text.length,
		mtime: 0,
		nlink: 1,
	})

	return {
		async stat(input) {
			const path = resolve(input)
			const node = nodes.get(path)
			if (!node) throw new FsError('ENOENT', path)
			// Search permission on every directory above the target, as POSIX means it.
			let parent = dirname(path)
			while (parent !== '/') {
				const directory = nodes.get(parent)
				if (directory && !canExecute(directory, access)) throw new FsError('EACCES', path)
				parent = dirname(parent)
			}
			return statOf(path, node)
		},

		async list(input) {
			const path = resolve(input)
			const node = nodes.get(path)
			if (!node) throw new FsError('ENOENT', path)
			if (node.kind !== 'dir') throw new FsError('ENOTDIR', path)
			if (!canRead(node, access)) throw new FsError('EACCES', path)

			const found: FsStat[] = []
			for (const [childPath, child] of nodes) {
				if (childPath === path || dirname(childPath) !== path) continue
				// Dot entries are hidden, exactly as `listPath` hides them: the app's own
				// bookkeeping is not a directory listing, and `.incoming` is not the model's to see.
				if (basename(childPath).startsWith('.')) continue
				found.push(statOf(childPath, child))
			}
			return sortEntries(found)
		},

		async read(input) {
			const path = resolve(input)
			const node = nodes.get(path)
			if (!node) throw new FsError('ENOENT', path)
			if (node.kind === 'dir') throw new FsError('EISDIR', path)
			if (!canRead(node, access)) throw new FsError('EACCES', path)
			return node.text
		},

		paths() {
			return [...nodes.keys()].sort()
		},
	}
}
