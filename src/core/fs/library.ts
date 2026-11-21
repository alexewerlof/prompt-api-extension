import type { PageSnapshot } from '../../core/types'
import { renderFrontmatter } from '../../core/fs/frontmatter'
import { PAGE_DIR, PASTE_DIR } from './mounts'

/**
 * How a document is named in the tree.
 *
 * A page and a paste are records the projections render, so the name is computed when a
 * directory is listed. A memory note is not named here: `remember` writes a real file and
 * picks its own number. That makes the name a pure function of a
 * record, which is what lets two places — the block a capture printed, and the file the shell
 * reads — agree without either storing the other.
 */

/**
 * Everything naming a file needs, which a capture from a tab and a stored page both have.
 *
 * `filePath` wins when the record carries one: it was frozen into the block at capture, so the
 * two can never disagree, and a naming rule that changes later still finds the older document.
 */
export type PagePathSource = Pick<PageSnapshot, 'url' | 'title' | 'capturedAt'> &
	Partial<Pick<PageSnapshot, 'filePath' | 'kind' | 'handle'>>

/** A path segment that a shell, a URL and a person can all read. */
export function slugify(value: string, max = 48): string {
	const slug = value
		.toLowerCase()
		.replace(/^https?:\/\//, '')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+/, '')
		.replace(/-+$/, '')
	return slug.slice(0, max).replace(/-+$/, '') || 'page'
}

/**
 * A file-name-safe rendering of the capture instant, to the second, in the local zone.
 *
 * The tree stores epoch milliseconds; this is the presentation a file *name* needs — sorted,
 * unambiguous and free of the `:` and space a path cannot carry. It exists so two captures of one
 * page are two documents. The block prints the same instant for a human, through `Intl`; the two
 * never claim to be the same string, and only this one has to survive in a path.
 */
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

/** Extensions a URL's last segment wears as a file type rather than as part of its name. */
const PAGE_EXTENSIONS = new Set(['html', 'htm', 'php', 'asp', 'aspx', 'jsp', 'md'])

/**
 * How deep a capture's own path may go.
 *
 * A resolved path is capped at 32 segments, and the chat's directory takes five of them
 * (`var/chats/<id>/pages`), so the host plus the URL's path plus the file has to stay well
 * below that. A deeper URL keeps its deepest segments, which are the ones that name it.
 */
const MAX_PAGE_SEGMENTS = 24

/** Long enough for a real slug and a heading, short enough that three of them fit a panel. */
const MAX_SEGMENT_CHARS = 48

/**
 * One directory or file name, from one piece of a URL.
 *
 * Dots and dashes survive because a path often carries a version or a date (`v1.2`, `2026-11`);
 * a leading one does not, because a dot entry is hidden here and a name is no place for `..`.
 */
function pathSegment(value: string, max = MAX_SEGMENT_CHARS): string {
	const slug = value
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/g, '-')
		.replace(/-+/g, '-')
		.replace(/^[._-]+/, '')
		.replace(/[._-]+$/, '')
	return slug.slice(0, max).replace(/[._-]+$/, '')
}

/** A percent-encoded segment is the page's own text; a broken escape is taken as written. */
function decodeSegment(segment: string): string {
	try {
		return decodeURIComponent(segment)
	} catch {
		return segment
	}
}

/** `index.html` names a directory's front page, not a document called `index.html`. */
function stripPageExtension(segment: string): string {
	const cut = segment.lastIndexOf('.')
	if (cut <= 0) return segment
	return PAGE_EXTENSIONS.has(segment.slice(cut + 1).toLowerCase()) ? segment.slice(0, cut) : segment
}

/** The host as a directory name: lowercased, and a non-default port kept because it is another site. */
function hostSegment(parsed: URL): string {
	const raw = `${parsed.hostname}${parsed.port ? `-${parsed.port}` : ''}`.toLowerCase()
	return raw.replace(/[^a-z0-9.-]+/g, '-').replace(/^[.-]+|[.-]+$/g, '') || 'page'
}

/**
 * One capture's path below its `pages` directory: the host, then the URL's own path, then the
 * file — `blog.example.com/p/ai-systems-engineering-patterns-20261119-124007.md`.
 *
 * The address is what says where the document came from, so the tree keeps it: the host is the
 * first directory and every path segment is another. The query and the fragment are dropped,
 * because they name a variant of one document rather than a different one, and a file type in
 * the last segment becomes the `.md` the document actually is. A site's root has no segment to
 * borrow a name from, so it is `index`, the name a web server gives it.
 *
 * The capture stamp is on every file, not only on a second one: it is what makes the name a
 * function of the record alone, so two captures of one page are two documents and nothing has
 * to look at what else the chat holds to name the next one.
 */
export function pageFileSegments(url: string, title: string, capturedAt: number): string[] {
	const path: string[] = []
	let host = 'page'
	try {
		const parsed = new URL(url)
		host = hostSegment(parsed)
		const decoded = parsed.pathname.split('/').filter(Boolean).map(decodeSegment)
		for (const [index, segment] of decoded.entries()) {
			const last = index === decoded.length - 1
			const slug = pathSegment(last ? stripPageExtension(segment) : segment)
			if (slug) path.push(slug)
		}
	} catch {
		// A capture always has a real URL; a malformed one is still named after its title.
		path.push(pathSegment(title) || 'page')
	}
	if (path.length === 0) path.push('index')

	const leaf = path.at(-1) ?? 'index'
	const directories = path.slice(0, -1)
	const stamp = captureStamp(capturedAt)
	return [host, ...directories.slice(-(MAX_PAGE_SEGMENTS - 2)), `${leaf}-${stamp}.md`]
}

/**
 * The file a capture is read at, relative to its chat: `pages/<host>/<path>-<stamp>.md`.
 *
 * Stored on the page record at capture (`freezePage`), because the block names it once and a
 * block is never re-rendered: the path a turn was told about has to keep naming the same file.
 */
export function pageFilePath(page: Pick<PageSnapshot, 'url' | 'title' | 'capturedAt'>): string {
	return [PAGE_DIR, ...pageFileSegments(page.url, page.title, page.capturedAt)].join('/')
}

/** The name of a pasted text inside its chat: `<stamp>-<slug>.md`. */
export function pasteFileName(title: string, at: number): string {
	return `${captureStamp(at)}-${slugify(title, 40)}.md`
}

/**
 * The file an attachment is read at, relative to its chat — `pages/example.com/pricing-…md` for
 * a capture, `pastes/…md` for a pasted text.
 *
 * The record's own `filePath` wins, so a page keeps the path its block already named; a record
 * that predates the field (or a test's bare capture) is named by the same rule the chat uses.
 */
export function attachmentPath(page: PagePathSource): string {
	if (page.filePath) return page.filePath
	if (page.kind === 'paste') {
		return `${PASTE_DIR}/${pasteFileName(page.title || page.handle || 'paste', page.capturedAt)}`
	}
	return pageFilePath(page)
}

/** The path split into segments, for a projection that has to render its directories. */
export function attachmentSegments(page: PagePathSource): string[] {
	return attachmentPath(page).split('/').filter(Boolean)
}

/**
 * A page's path inside the shared library: its chat path without the `pages` directory.
 *
 * The library holds every capture from every chat, so it nests the same way the chat does —
 * `example.com/pricing-…md` — with the capture stamp keeping two chats' captures of one page
 * two documents when they happened at different moments.
 */
export function librarySegments(page: PagePathSource): string[] {
	return attachmentSegments(page).slice(1)
}

/** A page or paste written as a document, with the frontmatter a `grep` or a reader finds it by. */
export function renderPageDocument(page: PageSnapshot): string {
	const at = new Date(page.capturedAt).toISOString()
	if (page.kind === 'paste') {
		return renderFrontmatter(
			{
				title: page.title,
				pasted: at,
				lines: page.markdown.split('\n').length,
				chars: page.markdown.length,
			},
			page.markdown,
		)
	}
	return renderFrontmatter(
		{
			url: page.url,
			title: page.title,
			page: page.handle,
			captured: at,
			...(page.representation ? { representation: page.representation } : {}),
			...(page.lang ? { lang: page.lang } : {}),
			words: (page.markdown.match(/\S+/g) ?? []).length,
			sections: page.outline.length,
			truncated: page.truncated,
		},
		page.markdown,
	)
}
