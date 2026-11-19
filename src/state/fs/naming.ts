import { USER_ACCESS } from '../../core/fs/mode'
import { HOME } from '../../core/fs/mounts'
import { pathExists } from './fs'

/**
 * How a document written into the tree is named.
 *
 * Two writers put text there — a captured page into the shared library, a pasted text into its
 * chat — and both need the same three answers: a name a shell can read, a stamp that tells two
 * documents apart, and a free name so nothing is ever overwritten. One copy, because a second
 * `slugify` would drift in the characters it strips and two writers would name one document two
 * ways.
 */

/** Directory names a document can be found by, without the punctuation a shell or a URL adds. */
export function slugify(value: string, max = 48): string {
	const slug = value
		.toLowerCase()
		.replace(/^https?:\/\//, '')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+/, '')
		.replace(/-+$/, '')
	return slug.slice(0, max).replace(/-+$/, '') || 'page'
}

/** Local time to the second, the stamp that tells two documents written in one chat apart. */
export function captureStamp(at: number): string {
	const date = new Date(at)
	const pad = (value: number) => String(value).padStart(2, '0')
	return [
		date.getFullYear(),
		pad(date.getMonth() + 1),
		pad(date.getDate()),
		'-',
		pad(date.getHours()),
		pad(date.getMinutes()),
		pad(date.getSeconds()),
	].join('')
}

/**
 * The first free name at or after `path`.
 *
 * The stamp is to the second, and two documents can land inside one second — a search result and
 * the user's own add, or two pastes. Overwriting the first would make one document's text the
 * other's, so the second gets `-2`.
 */
export async function availablePath(path: string): Promise<string> {
	if (!(await pathExists(path, USER_ACCESS, HOME))) return path
	const stem = path.replace(/\.md$/, '')
	for (let suffix = 2; suffix < 100; suffix += 1) {
		const candidate = `${stem}-${suffix}.md`
		if (!(await pathExists(candidate, USER_ACCESS, HOME))) return candidate
	}
	return path
}
