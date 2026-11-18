import { useEffect, useState } from 'react'
import { Copy } from 'lucide-react'
import { fsMessage } from '../core/fs/errors'
import { USER_ACCESS } from '../core/fs/mode'
import { basename, ROOT } from '../core/fs/path'
import { formatBytes } from '../core/util'
import { readText } from '../state/fs/fs'

/**
 * A file stops being worth printing past this: the pane is for diagnosis, and a rendered
 * transcript of a long chat would spend a second painting something nobody reads to the end.
 */
const MAX_PREVIEW_CHARS = 200_000

/**
 * The file pane: its own heading, and the file under it.
 *
 * The heading is the file's name, with the copy action on its trailing edge — the name names
 * the thing and the button copies the thing, so the two belong on one row rather than on a bar
 * of their own. The name rather than the path, because the breadcrumb above already names the
 * directory and the path itself is on the heading's tooltip. The size is not there because the
 * heading is the name and nothing else: a figure that has to be read to be useful is one the
 * mode column already answers, and the truncation notice states the one case where it matters.
 *
 * There is no empty state, because the pane is only mounted when there is a file to show.
 */
export function FileContent({ path, revision }: { path: string; revision: number }) {
	const [text, setText] = useState<string | null>(null)
	const [error, setError] = useState<string | null>(null)
	const [copied, setCopied] = useState(false)

	useEffect(() => {
		setCopied(false)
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

	const clipped = text !== null && text.length > MAX_PREVIEW_CHARS
	const body = text !== null && clipped ? text.slice(0, MAX_PREVIEW_CHARS) : text

	return (
		<>
			<p className="files__pane-head files__pane-head--split" title={path}>
				<span className="files__pane-head__path">{basename(path)}</span>
				{text !== null && (
					<button
						type="button"
						className="button button--ghost button--sm files__pane-head__action"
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
				)}
			</p>
			{error ? (
				<p className="empty-text">{error}</p>
			) : body === null ? (
				<p className="empty-text">Reading…</p>
			) : (
				<div className="content">
					<pre className="code-block code-block--fill code-block--small">{body}</pre>
					{clipped && (
						<p className="empty-text">
							Showing the first {formatBytes(MAX_PREVIEW_CHARS)} of {formatBytes(text.length)}.
						</p>
					)}
				</div>
			)}
		</>
	)
}
