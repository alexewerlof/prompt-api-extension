import { useEffect, useState } from 'react'
import { Check, Copy, Printer, RefreshCw } from 'lucide-react'
import type { MouseEvent } from 'react'
import type { CapturedPage, PageRepresentation } from '../core/types'
import { describePageSize, pageStats } from '../core/context/page-block'
import { stampTime } from '../core/util'
import { toAppError } from '../providers/errors'
import { extractTab, getTabInfo, openUrl } from '../browser/client'
import { processExtraction } from '../browser/extract/pipeline'
import { Markdown } from '../app/components/Markdown'
import { Notice } from '../app/components/Notice'
import { useStore } from '../app/useStore'
import { settingsStore } from '../state/settings'

/** The two ways to read one capture. */
type View = 'rendered' | 'raw'

/**
 * How the extractor's choice reads in the bar. `article` is cleaned prose, `app view` is
 * the accessibility skeleton of a control-heavy page, `text` is the plain fallback — the
 * same words the page card in the transcript uses, so one capture is described one way.
 */
const REPRESENTATION_LABEL: Record<PageRepresentation, string> = {
	article: 'article',
	app: 'app view',
	text: 'text',
}

type State =
	| { status: 'missing' }
	| { status: 'loading' }
	| { status: 'ready'; page: CapturedPage }
	| { status: 'error'; message: string }

/**
 * Convert one tab and show it as markdown.
 *
 * The conversion is the chat's own pipeline — the worker reads the tab, and
 * `processExtraction` picks the representation here in the page — so what this view shows
 * is exactly what the model would receive, not a second opinion about the page. It is
 * also why the extraction happens here and not in the worker, which has no DOM.
 *
 * Read-only on purpose: nothing here adds a page to a chat or touches a conversation.
 */
export function MarkdownView({ tabId }: { tabId: number | undefined }) {
	const [attempt, setAttempt] = useState(0)
	// A URL that names no tab is the first thing that can be wrong, and it is known before
	// anything runs: waiting for an extraction that was never asked for would show a
	// loading line forever.
	const [state, setState] = useState<State>(() =>
		tabId === undefined ? { status: 'missing' } : { status: 'loading' },
	)
	const [view, setView] = useState<View>('rendered')
	const [copied, setCopied] = useState(false)
	const math = useStore(settingsStore).rendering.math

	useEffect(() => {
		if (tabId === undefined) return
		let cancelled = false
		setState({ status: 'loading' })

		void (async () => {
			try {
				const info = await getTabInfo(tabId)
				const page = processExtraction(await extractTab(info.id))
				// The worker's tab metadata is fresher than the page's own: a title-less tab
				// still has one.
				if (!page.title) page.title = info.title
				if (cancelled) return
				setState({ status: 'ready', page })
			} catch (error) {
				if (!cancelled) setState({ status: 'error', message: toAppError(error).message })
			}
		})()

		return () => {
			cancelled = true
		}
	}, [tabId, attempt])

	const title = state.status === 'ready' ? state.page.title : ''
	useEffect(() => {
		// This tab is a document: its title is the page's, so two conversions are two entries
		// in the tab strip.
		document.title = title ? `${title} — Markdown` : 'Local Browser AI — Markdown'
	}, [title])

	if (state.status === 'loading') {
		return (
			<main className="markdown-view">
				<p className="markdown-view__status" role="status">
					Converting the page…
				</p>
			</main>
		)
	}

	if (state.status === 'missing' || state.status === 'error') {
		const missing = state.status === 'missing'
		return (
			<main className="markdown-view">
				<div className="markdown-view__status markdown-view__status--error" role="alert">
					<p className="markdown-view__status-title">
						{missing
							? 'This view was opened without a page to convert.'
							: 'This page could not be converted.'}
					</p>
					{missing ? (
						<p>Right-click a page and choose Local Browser AI → Convert to Markdown.</p>
					) : (
						<>
							<p>{state.message}</p>
							<p className="markdown-view__status-hint">
								Converting it again from the page's right-click menu grants access to the tab once more.
							</p>
							<button
								type="button"
								className="button button--sm"
								onClick={() => setAttempt((value) => value + 1)}
							>
								<RefreshCw size={13} />
								Convert again
							</button>
						</>
					)}
				</div>
			</main>
		)
	}

	const { page } = state
	const summary = [
		describePageSize(pageStats(page)),
		page.representation ? REPRESENTATION_LABEL[page.representation] : '',
	]
		.filter(Boolean)
		.join(' · ')

	async function copy(): Promise<void> {
		try {
			await navigator.clipboard.writeText(page.markdown)
			setCopied(true)
			setTimeout(() => setCopied(false), 1200)
		} catch (error) {
			// A denied clipboard is the browser's decision; there is nothing useful to show.
			console.warn('[lbai] could not copy the markdown', error)
		}
	}

	/**
	 * A link in the rendered view opens a tab instead of navigating this one away: the view
	 * exists to be read, and following a link in place would lose the capture.
	 */
	function handleContentClick(event: MouseEvent<HTMLDivElement>): void {
		const anchor = (event.target as HTMLElement | null)?.closest('a')
		const href = anchor?.getAttribute('href') ?? ''
		if (!anchor || !/^https?:\/\//i.test(href)) return
		event.preventDefault()
		void openUrl(href).catch((error: unknown) => {
			console.warn('[lbai] could not open the link', error)
		})
	}

	return (
		<main className="page page--scroll markdown-view">
			<header className="markdown-view__bar">
				<div className="markdown-view__identity">
					<span className="markdown-view__title" title={page.title}>
						{page.title}
					</span>
					<span className="markdown-view__summary">{summary}</span>
				</div>

				<div className="markdown-view__actions">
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
					<button
						type="button"
						className="button button--ghost button--sm"
						onClick={() => void copy()}
						title="Copy the Markdown"
					>
						{copied ? <Check size={13} /> : <Copy size={13} />}
						{copied ? 'Copied' : 'Copy Markdown'}
					</button>
					<button
						type="button"
						className="button button--ghost button--sm"
						onClick={() => window.print()}
						title="Print this page"
					>
						<Printer size={13} />
						Print
					</button>
				</div>
			</header>

			{/* Printed only: the browser's own header would name this tab, not the page. */}
			<div className="markdown-view__print-head">
				<h1>{page.title}</h1>
				<p>
					{page.url} · captured {stampTime(page.capturedAt)}
				</p>
			</div>

			{page.truncated ? (
				<Notice shape="inline" tone="warn" className="markdown-view__notice">
					The page was larger than the extraction limit, so this capture is cut short.
				</Notice>
			) : null}

			<div className="markdown-view__content" onClick={handleContentClick}>
				{view === 'rendered' ? (
					<Markdown text={page.markdown} math={math} />
				) : (
					<pre className="code-block">
						<code>{page.markdown}</code>
					</pre>
				)}
			</div>
		</main>
	)
}
