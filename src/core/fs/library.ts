import type { PageSnapshot } from '../../core/types'
import { renderFrontmatter } from '../../core/fs/frontmatter'

/**
 * How a document is named in the tree.
 *
 * There is no writer any more: a page, a paste and a memory are records the projections render,
 * so the name is computed when a directory is listed. That makes the name a pure function of a
 * record, which is what lets two places — the block a capture printed, and the file the shell
 * reads — agree without either storing the other.
 */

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
 * The library file for a capture: `<host>-<path>-<stamp>.md`, or `<host>-<title>-<stamp>.md`
 * when the path says nothing. The stamp is what makes a second capture of one page a second
 * document, so "what changed?" has an answer.
 */
export function pageFileName(page: Pick<PageSnapshot, 'url' | 'title' | 'capturedAt'>): string {
	let host = 'page'
	let rest = ''
	try {
		const parsed = new URL(page.url)
		host = slugify(parsed.hostname, 40)
		rest = slugify(parsed.pathname, 48)
	} catch {
		// A capture always has a real URL; a malformed one still gets a stable name.
	}
	const name = rest && rest !== 'page' ? `${host}-${rest}` : `${host}-${slugify(page.title, 40)}`
	return `${name}-${captureStamp(page.capturedAt)}.md`
}

/** The name of a pasted text inside its chat: `<stamp>-<slug>.md`. */
export function pasteFileName(title: string, at: number): string {
	return `${captureStamp(at)}-${slugify(title, 40)}.md`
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
