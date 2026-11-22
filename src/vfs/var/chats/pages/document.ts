import { renderFrontmatter } from '../../../../core/fs/frontmatter'
import type { PageSnapshot } from '../../../../core/types'

/**
 * A capture, written as the document it is read as.
 *
 * A page or a paste is a record the projections render, and this is its body: the frontmatter a
 * `grep` or a reader finds it by, then the markdown. It is the same text at
 * `/var/chats/<id>/pages/<host>/<path>.md` (the path the frozen block names) and under
 * `~/.local/share/pages` (the library that lists every chat's captures) — one document, two
 * views, so the code lives with the original and the library borrows it.
 */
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
