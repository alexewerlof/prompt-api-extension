import { ClipboardPaste, FileText } from 'lucide-react'
import { isPaste } from '../../core/paste'
import type { PageSnapshot } from '../../core/types'
import { formatBytes, relativeTime } from '../../core/util'

function hostOf(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, '')
	} catch {
		return url
	}
}

/** The name a pasted text is shown by: its file, because it has no URL to name it. */
function pasteName(page: PageSnapshot): string {
	return page.filePath ?? page.handle
}

/**
 * One attachment in the chat.
 *
 * A page's title and URL form a single button, because clicking it brings the page back on
 * screen. A pasted text has no tab to bring back — it is a file in this chat — so it is a plain
 * row that names the file instead. Nothing here edits either: both are immutable once added,
 * which is what keeps the earlier turns cacheable.
 */
export function PageCard({ page, onOpen }: { page: PageSnapshot; onOpen: (page: PageSnapshot) => void }) {
	const paste = isPaste(page)
	const host = hostOf(page.url)
	const title = page.title || (paste ? 'Pasted text' : host)

	const body = (
		<>
			{paste ? (
				<ClipboardPaste className="page-card__icon" size={14} />
			) : page.faviconUrl ? (
				<img className="page-card__icon" src={page.faviconUrl} alt="" width={14} height={14} />
			) : (
				<FileText size={14} />
			)}
			<span className="page-card__text">
				<span className="page-card__title">{title}</span>
				<span className="page-card__url">{paste ? pasteName(page) : page.url}</span>
			</span>
		</>
	)

	return (
		<div className="page-card">
			{paste ? (
				<div className="page-card__link page-card__link--static" title={pasteName(page)}>
					{body}
				</div>
			) : (
				<button
					type="button"
					className="page-card__link"
					onClick={() => onOpen(page)}
					title={page.url}
					aria-label={`Open ${title} — ${page.url}`}
				>
					{body}
				</button>
			)}
			<span className="page-card__meta">
				{formatBytes(page.totalChars)} · {page.outline.length} headings
				{paste ? '' : page.representation === 'app' ? ' · app view' : ''}
				{page.truncated ? ' · truncated' : ''}
				{/* The stamp tells two captures of one page apart. */}· {relativeTime(page.capturedAt)}
			</span>
		</div>
	)
}
