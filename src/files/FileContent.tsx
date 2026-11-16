import { useEffect, useState } from 'react'
import { Copy } from 'lucide-react'
import { fsMessage } from '../core/fs/errors'
import { USER_ACCESS } from '../core/fs/mode'
import { ROOT } from '../core/fs/path'
import { formatBytes } from '../core/util'
import { readText } from '../state/fs/fs'

/**
 * A file stops being worth printing past this: the pane is for diagnosis, and a rendered
 * transcript of a long chat would spend a second painting something nobody reads to the end.
 */
const MAX_PREVIEW_CHARS = 200_000

export function FileContent({ path, revision }: { path: string | null; revision: number }) {
	const [text, setText] = useState<string | null>(null)
	const [error, setError] = useState<string | null>(null)
	const [copied, setCopied] = useState(false)

	useEffect(() => {
		setCopied(false)
		if (!path) {
			setText(null)
			setError(null)
			return
		}
		let cancelled = false
		void readText(path, USER_ACCESS, ROOT)
			.then((content) => {
				if (cancelled) return
				setText(content)
				setError(null)
			})
			.catch((cause: unknown) => {
				if (cancelled) return
				setText(null)
				setError(fsMessage(cause))
			})
		return () => {
			cancelled = true
		}
	}, [path, revision])

	if (!path) return <p className="empty-text">Pick a file to read it.</p>
	if (error) return <p className="empty-text">{error}</p>
	if (text === null) return <p className="empty-text">Reading…</p>

	const clipped = text.length > MAX_PREVIEW_CHARS
	const body = clipped ? text.slice(0, MAX_PREVIEW_CHARS) : text

	return (
		<div className="content">
			<div className="content__bar">
				<span className="content__size">{formatBytes(text.length)}</span>
				<button
					type="button"
					className="button button--ghost button--sm"
					onClick={() => {
						void navigator.clipboard
							.writeText(text)
							.then(() => setCopied(true))
							.catch(() => undefined)
					}}
				>
					<Copy size={14} />
					{copied ? 'Copied' : 'Copy'}
				</button>
			</div>
			<pre className="code-block code-block--fill code-block--small">{body}</pre>
			{clipped && (
				<p className="empty-text">
					Showing the first {formatBytes(MAX_PREVIEW_CHARS)} of {formatBytes(text.length)}.
				</p>
			)}
		</div>
	)
}
