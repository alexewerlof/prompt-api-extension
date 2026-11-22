import { useMemo, useState } from 'react'
import { BookMarked, Check, Copy, RefreshCw, TriangleAlert } from 'lucide-react'
import type { ChatMessage, PageSnapshot } from '../../core/types'
import { describeModel, getProvider, modelTitle } from '../../core/settings'
import type { AppSettings } from '../../core/types'
import { isStepPart, stepParts } from '../../core/steps'
import { formatDuration, formatTokens } from '../../core/util'
import { Markdown } from './Markdown'
import { PageCard } from './PageCard'
import { StepsGroup } from './StepsGroup'

export function MessageItem({
	message,
	settings,
	pages,
	isLast,
	canRegenerate,
	onRegenerate,
	onOpenPage,
}: {
	message: ChatMessage
	settings: AppSettings
	pages: PageSnapshot[]
	isLast: boolean
	canRegenerate: boolean
	onRegenerate: () => void
	onOpenPage: (page: PageSnapshot) => void
}) {
	const [copied, setCopied] = useState(false)
	const streaming = message.status === 'streaming'

	const plainText = useMemo(
		() =>
			message.parts
				.filter((part): part is Extract<typeof part, { type: 'text' }> => part.type === 'text')
				.map((part) => part.text)
				.join('\n\n'),
		[message.parts],
	)

	const copy = async () => {
		try {
			await navigator.clipboard.writeText(plainText)
			setCopied(true)
			setTimeout(() => setCopied(false), 1200)
		} catch {
			// Clipboard permission can be denied; nothing useful to show.
		}
	}

	if (message.role === 'user') {
		const template = message.promptTemplateId
			? settings.promptTemplates.find((entry) => entry.id === message.promptTemplateId)
			: undefined
		// The cards mark where the pages entered the chat; the block itself rides this turn.
		const attached = message.parts.flatMap((part) => {
			if (part.type !== 'page-ref') return []
			const page = pages.find((candidate) => candidate.id === part.pageId)
			return page ? [page] : []
		})
		return (
			<article className="message message--user">
				{attached.length > 0 && (
					<div className="message__pages">
						{attached.map((page) => (
							<PageCard key={page.id} page={page} onOpen={onOpenPage} />
						))}
					</div>
				)}
				<div className="message__bubble">
					{template && (
						<div className="message__template">
							<BookMarked size={12} />
							{template.name}
						</div>
					)}
					<div className="message__text">{plainText}</div>
				</div>
			</article>
		)
	}

	const usage = message.usage
	const modelLabel = message.model ? describeModel(settings, message.model) : ''
	// The footer names the model the way the picker does; the id stays on its tooltip, because
	// the caption has room for one name and the id is still what the server was sent.
	const modelTitleText = message.model
		? modelTitle(getProvider(settings, message.model.providerId), message.model.modelId)
		: ''
	const hasError = message.parts.some((part) => part.type === 'error')
	// A local runtime spends 10-20s chewing on tool results before the first token, and the
	// answer already has parts (the tool cards), so the dots have to follow them rather
	// than wait for an empty message. Without this the panel looks asleep mid-run.
	const answered = message.parts.some((part) => part.type === 'text' && part.text.trim().length > 0)
	const waiting = streaming && !answered
	const waitingLabel =
		message.parts.length > 0 ? 'Waiting for the model to read the tool results' : 'The model is responding'
	// Every step goes into one group, rendered where the first step sits, so the answer text
	// keeps its place after the work that produced it.
	const steps = stepParts(message.parts)
	const firstStep = message.parts.findIndex(isStepPart)

	return (
		<article className={`message message--assistant${isLast ? ' message--last' : ''}`}>
			<div className="message__body">
				{message.parts.map((part, index) => {
					if (isStepPart(part)) {
						return index === firstStep ? (
							<StepsGroup
								key="steps"
								message={message}
								parts={steps}
								streaming={streaming}
								isLast={isLast}
							/>
						) : null
					}
					switch (part.type) {
						case 'text':
							return (
								<Markdown
									key={`text-${index}`}
									text={part.text}
									streaming={streaming}
									math={settings.rendering.math}
								/>
							)
						case 'error':
							return (
								<div className="message__error" key={`error-${index}`}>
									<TriangleAlert size={14} />
									<div>
										<strong>{part.message}</strong>
										{part.retryable && <span className="faint"> This may be temporary.</span>}
									</div>
								</div>
							)
						default:
							return null
					}
				})}

				{waiting && (
					<div className="typing" aria-label={waitingLabel} role="status">
						<span />
						<span />
						<span />
					</div>
				)}
			</div>

			{!streaming && (plainText || hasError) && (
				<footer className="message__footer">
					{message.status === 'aborted' && <span className="badge">stopped</span>}
					{message.status === 'interrupted' && <span className="badge">interrupted</span>}
					{modelLabel && (
						<span className="faint" title={modelTitleText}>
							{modelLabel}
						</span>
					)}
					{usage && (
						<span className="faint" title="input tokens used in the last step">
							{formatTokens(usage.inputTokens)} in / {formatTokens(usage.outputTokens)} out
						</span>
					)}
					<span className="spacer" />
					{plainText && (
						<button
							type="button"
							className="button button--ghost button--icon button--sm"
							onClick={() => void copy()}
							title="Copy answer"
							aria-label="Copy answer"
						>
							{copied ? <Check size={13} /> : <Copy size={13} />}
						</button>
					)}
					{canRegenerate && (
						<button
							type="button"
							className="button button--ghost button--sm"
							onClick={onRegenerate}
							title="Generate this answer again"
						>
							<RefreshCw size={13} />
							Retry
						</button>
					)}
				</footer>
			)}
		</article>
	)
}

export function StreamingStats({
	startedAt,
	firstTokenAt,
	finishedAt,
	outputTokens,
}: {
	startedAt?: number
	firstTokenAt?: number
	finishedAt?: number
	outputTokens?: number
}) {
	if (!startedAt) return null
	const end = finishedAt ?? Date.now()
	const total = end - startedAt
	const ttft = firstTokenAt ? firstTokenAt - startedAt : undefined
	const tps = outputTokens && total > 0 ? Math.round((outputTokens / total) * 1000) : undefined
	return (
		<span className="faint">
			{formatDuration(total)}
			{ttft !== undefined ? ` · ttft ${formatDuration(ttft)}` : ''}
			{tps ? ` · ${tps} tok/s` : ''}
		</span>
	)
}
