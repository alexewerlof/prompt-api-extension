import { USER_ACCESS } from '../../core/fs/mode'
import { renderFrontmatter } from '../../core/fs/frontmatter'
import { chatDirectory, HOME, PAGE_LIBRARY } from '../../core/fs/mounts'
import type { PageSnapshot } from '../../core/types'
import { createSymlink, ensureChatDirectory, pathExists, removePath, writeText } from './fs'

/**
 * A captured page, as a file.
 *
 * The record in `pages` stays the source of truth for the prompt — its block is frozen at capture
 * and must never be re-rendered — but the markdown itself is a document, and a document belongs
 * in the filesystem where the model can `read_file` a range of it, `find_in_files` it, or hold
 * two versions side by side.
 *
 * Two names, one file, on purpose:
 *
 *   ~/.local/share/local-browser-ai/pages/<host>-<slug>-<stamp>.md   the library — shared, so a page attached to
 *                                               three chats is read three ways
 *   /var/chats/<id>/pages/<handle>               a symlink into it, so the chat has a short
 *                                               handle and `ls -l` shows it is shared
 *
 * A capture is never overwritten: the name carries the stamp, so re-adding a page yields a second
 * file and the earlier handle keeps pointing at the bytes it always did. That is what makes "what
 * changed?" answerable, and it is why this writes rather than rewrites.
 */

/** Directory names a page can be found by, without the punctuation a shell or a URL adds. */
function slugify(value: string, max = 48): string {
	const slug = value
		.toLowerCase()
		.replace(/^https?:\/\//, '')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+/, '')
		.replace(/-+$/, '')
	return slug.slice(0, max).replace(/-+$/, '') || 'page'
}

/** Local time to the second, the stamp that tells two captures of one page apart. */
function captureStamp(at: number): string {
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

/** The library path a capture of this page would get: readable, unique, and free of the query. */
export function pageFilePath(page: Pick<PageSnapshot, 'url' | 'title' | 'capturedAt'>): string {
	let host = 'page'
	let rest = ''
	try {
		const parsed = new URL(page.url)
		host = slugify(parsed.hostname, 40)
		rest = slugify(`${parsed.pathname}`, 48)
	} catch {
		// A capture always has a real URL; a malformed one still gets a stable name.
	}
	const name = rest && rest !== 'page' ? `${host}-${rest}` : `${host}-${slugify(page.title, 40)}`
	return `${PAGE_LIBRARY}/${name}-${captureStamp(page.capturedAt)}.md`
}

/**
 * Write one captured page into the library and give the chat a handle for it.
 *
 * Runs as the user, because the capture was the user's action: the model may read the result but
 * never had a say in it. Best effort by contract — a full or unavailable database must not fail
 * the add, because the page is already in the chat either way.
 */
export async function storePageFile(page: PageSnapshot): Promise<string | undefined> {
	try {
		await ensureChatDirectory(page.conversationId)
		const path = await availablePath(pageFilePath(page))
		const body = renderFrontmatter(
			{
				url: page.url,
				title: page.title,
				page: page.handle,
				captured: new Date(page.capturedAt).toISOString(),
				...(page.representation ? { representation: page.representation } : {}),
				...(page.lang ? { lang: page.lang } : {}),
				words: (page.markdown.match(/\S+/g) ?? []).length,
				sections: page.outline.length,
				truncated: page.truncated,
			},
			page.markdown,
		)
		await writeText(path, body, USER_ACCESS, HOME, { origin: 'capture' })

		const handle = `${chatDirectory(page.conversationId)}/pages/${page.handle}`
		// A handle that somehow exists is left alone: it already names a capture, and repointing
		// it would make a past turn's `pages/p1` mean different bytes.
		if (!(await pathExists(handle, USER_ACCESS))) {
			await createSymlink(handle, path, USER_ACCESS)
		}
		return path
	} catch {
		return undefined
	}
}

/**
 * The first free name at or after `path`.
 *
 * The stamp is to the second, and two captures can land inside one second — a search result and
 * the user's own add, or two tools reading two URLs. Overwriting the first would make one page's
 * text the other's, so the second gets `-2`.
 */
async function availablePath(path: string): Promise<string> {
	if (!(await pathExists(path, USER_ACCESS, HOME))) return path
	const stem = path.replace(/\.md$/, '')
	for (let suffix = 2; suffix < 100; suffix += 1) {
		const candidate = `${stem}-${suffix}.md`
		if (!(await pathExists(candidate, USER_ACCESS, HOME))) return candidate
	}
	return path
}

/** Remove the chat's handle for a page whose record was just deleted. Best effort. */
export async function forgetPageHandle(page: PageSnapshot): Promise<void> {
	try {
		const handle = `${chatDirectory(page.conversationId)}/pages/${page.handle}`
		await removePath(handle, USER_ACCESS, HOME)
	} catch {
		// The record is gone either way; a stale name is cleaned up by the next capture.
	}
}
