import type { MouseEvent } from 'react'
import { Markdown } from '../app/components/Markdown'
import { useStore } from '../app/useStore'
import { openUrl } from '../browser/client'
import { parseFrontmatter } from '../core/fs/frontmatter'
import { settingsStore } from '../state/settings'
// The order the Markdown view uses: Tailwind's theme layer first, then the shared rules that
// give a document its measure in this app. Both arrive in this module's chunk, which is the
// point — the explorer's first paint stays as light as it was before a file could be rendered.
import '../app/tailwind.css'
import '../styles/markdown.css'

/**
 * A markdown file read as a document, in the explorer's contents pane.
 *
 * It is the panel's own `Markdown`, so a heading, a table and a fence look the same here as in
 * the transcript: one `.markdown` stylesheet, never a second copy. Rendered assistant output is
 * untrusted the same way, so the sanitising and the missing `rehype-raw` come with it.
 *
 * Lazy, because this is the one part of the pane that is not free: Streamdown, the Tailwind
 * utilities it emits and the markdown stylesheet are a chunk of their own, fetched the first
 * time someone asks to see a file as prose.
 *
 * The frontmatter is dropped: it is how the record describes itself to a reader of the raw file,
 * and rendered as a document it would open with `url: …` and `captured: …` set as a heading —
 * the very lines the Rendered view exists to get past. Raw keeps every byte, as does `cat`.
 */
export default function MarkdownBody({ text }: { text: string }) {
	const math = useStore(settingsStore).rendering.math
	const body = parseFrontmatter(text).body

	/**
	 * A link opens a tab instead of navigating this page: the explorer is the surface the user
	 * is working in, and following a link in place would lose the pane they opened it from.
	 */
	function handleClick(event: MouseEvent<HTMLDivElement>): void {
		const anchor = (event.target as HTMLElement | null)?.closest('a')
		const href = anchor?.getAttribute('href') ?? ''
		if (!anchor || !/^https?:\/\//i.test(href)) return
		event.preventDefault()
		void openUrl(href).catch((error: unknown) => {
			console.warn('[lbai] could not open the link', error)
		})
	}

	return (
		<div onClick={handleClick}>
			<Markdown text={body} math={math} />
		</div>
	)
}
