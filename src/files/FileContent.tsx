import { Fragment, Suspense, lazy, useEffect, useMemo, useState } from 'react'
import { Copy } from 'lucide-react'
import { highlightCode, languageForPath } from '../app/components/code-highlight'
import { fsMessage } from '../core/fs/errors'
import { USER_ACCESS } from '../core/fs/mode'
import { basename, extensionOf, ROOT } from '../core/fs/path'
import { formatBytes } from '../core/util'
import { readText } from '../state/fs/fs'

/**
 * A file stops being worth printing past this: the pane is for diagnosis, and a rendered
 * transcript of a long chat would spend a second painting something nobody reads to the end.
 */
const MAX_PREVIEW_CHARS = 200_000

/**
 * Highlighting pays a span per token, so its ceiling is the token count rather than the clip:
 * a log twice this long still opens — it opens as text, which is what it was before there was
 * a colour to put on it.
 */
const MAX_HIGHLIGHT_CHARS = 100_000

/**
 * The rendered reading is its own chunk — Streamdown, the Tailwind utilities it emits and the
 * shared markdown stylesheet — so a reader who only inspects `history.jsonl` never fetches it.
 */
const MarkdownBody = lazy(() => import('./MarkdownBody'))

/**
 * The extensions this pane can read as a document as well as as source.
 *
 * That is the explorer's decision, not the highlighter's: `languageForPath` asks a grammar what
 * a file is, while this asks whether showing it as prose is worth a click. `mkd` and `mkdown`
 * are markdown too but vanishingly rare; a file that is only coloured is not wrong.
 */
const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown'])

/** How the body is read: the file's own characters, or the document they describe. */
type View = 'raw' | 'rendered'

/** One line of tokens as spans, so the colours come from one hint per grammar rather than a theme. */
function Highlighted({ tokens }: { tokens: ReturnType<typeof highlightCode>['tokens'] }) {
	return (
		<>
			{tokens.map((line, index) => (
				<Fragment key={index}>
					{index > 0 ? '\n' : null}
					{line.map((token, position) =>
						token.color || token.htmlStyle ? (
							<span key={position} style={{ color: token.color, ...token.htmlStyle }}>
								{token.content}
							</span>
						) : (
							<Fragment key={position}>{token.content}</Fragment>
						),
					)}
				</Fragment>
			))}
		</>
	)
}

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
 * A file whose extension names a grammar is coloured with that grammar, by the highlighter the
 * transcript already uses, so `history.jsonl` reads like the chat it is. A markdown file also
 * offers the document it describes: the same text through the panel's own renderer, never a
 * second stylesheet. Raw is the default even for markdown, because the pane is the file first.
 *
 * There is no empty state, because the pane is only mounted when there is a file to show.
 */
export function FileContent({ path, revision }: { path: string; revision: number }) {
	const [text, setText] = useState<string | null>(null)
	const [error, setError] = useState<string | null>(null)
	const [copied, setCopied] = useState(false)
	// Remembered across files, like the listing's sort: the way the user reads is theirs, and a
	// reload opens on the source.
	const [view, setView] = useState<View>('raw')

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

	const language = languageForPath(path)
	const tokens = useMemo(() => {
		if (body === null || body.length > MAX_HIGHLIGHT_CHARS || language === undefined) return null
		return highlightCode(body, language).tokens
	}, [body, language])

	const extension = extensionOf(basename(path))
	const renderable = extension !== undefined && MARKDOWN_EXTENSIONS.has(extension)
	const rendered = renderable && view === 'rendered' && body !== null

	return (
		<>
			<div className="files__pane-head files__pane-head--split" title={path}>
				<span className="files__pane-head__path">{basename(path)}</span>
				<div className="files__pane-head__group">
					{renderable && text !== null && (
						<div className="segmented" role="group" aria-label="View">
							<button
								type="button"
								className="segmented__item"
								aria-pressed={view === 'rendered'}
								onClick={() => setView('rendered')}
							>
								Rendered
							</button>
							<button
								type="button"
								className="segmented__item"
								aria-pressed={view === 'raw'}
								onClick={() => setView('raw')}
							>
								Raw
							</button>
						</div>
					)}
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
				</div>
			</div>
			{error ? (
				<p className="empty-text">{error}</p>
			) : body === null ? (
				<p className="empty-text">Reading…</p>
			) : (
				<div className="content">
					{rendered ? (
						<div className="content__document">
							<Suspense fallback={<p className="empty-text">Rendering…</p>}>
								<MarkdownBody text={body} />
							</Suspense>
						</div>
					) : (
						<pre className="code-block code-block--fill code-block--small">
							{tokens ? <Highlighted tokens={tokens} /> : body}
						</pre>
					)}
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
