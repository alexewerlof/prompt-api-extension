import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, BookMarked, ListOrdered, Play, Square, Trash2, TriangleAlert, X } from 'lucide-react'
import type {
	AppSettings,
	Conversation,
	ModelRef,
	PageSnapshot,
	QueuedPrompt,
	ThinkingSelection,
} from '../../core/types'
import type { ContextSnapshot, RunState } from '../../state/chat'
import {
	addPageProblemStore,
	clearComposer,
	dismissAddPageProblem,
	dismissPasteProblem,
	draftStore,
	pasteProblemStore,
	pendingAgentStore,
	pendingSkillsStore,
	promptTemplateStore,
	setDraft,
} from '../../state/composer'
import { attachmentProblemParts } from '../../state/attachment'
import { filePastedText, pasteFileProblem } from '../../state/pastes'
import { queueStore, removeQueuedPrompt } from '../../state/queue'
import { updateSettings } from '../../state/settings'
import { agentsStore } from '../../state/agents'
import { defaultEnabledSkills, skillsStore } from '../../state/skills'
import { effectiveBuiltInTools, resolveAgent } from '../../core/agents'
import { skillsUnavailableReason } from '../../core/skills'
import { agentHidingPageTools, hasPageTools } from '../../browser/tools'
import { estimateTokens } from '../../core/context/tokens'
import { shouldFilePaste } from '../../core/paste'
import { describeAddTitle } from '../../core/page-access'
import { thinkingForModel } from '../../core/settings'
import { formatTokens } from '../../core/util'
import { getModelInfo } from '../../providers/catalog'
import { clampSize, resizeLimits, sizeForChrome } from '../resize'
import { usePaneResize } from '../use-pane-resize'
import { ContextMeter } from './ContextMeter'
import { NoticeText } from './NoticeText'
import { PagesMenu } from './PagesMenu'
import { PromptTemplateMenu, SkillsMenu, ToolsMenu } from './ComposerMenus'
import { AgentName } from './AgentPicker'
import { ModelName } from './ModelPicker'
import { ThinkingMenu } from './ThinkingMenu'
import { useStore } from '../useStore'
import type { TabInfo } from '../../browser/protocol'

/**
 * What the prompt band holds besides its own padding: the textarea, which takes its own
 * click, and the slash menu, whose padding is menu surface rather than prompt chrome. Every
 * other control of the composer lives in the menu bar above or the meta row below, so none
 * of them is inside the element `focusPrompt` listens on.
 */
const BOX_CONTROL_SELECTOR = 'textarea, .slash'

export function Composer({
	settings,
	conversation,
	pages,
	activeTab,
	captureAvailable,
	run,
	context,
	addPageBusy,
	queuePaused,
	onSubmit,
	onStop,
	onContinue,
	onOpenPage,
	onRemovePage,
	onAddCurrentPage,
	onCompact,
	onModelChange,
}: {
	settings: AppSettings
	conversation: Conversation
	/** Pages in this chat, in the order they were added. */
	pages: PageSnapshot[]
	/** The tab on screen, which the add button would capture. Null when it cannot be read. */
	activeTab: TabInfo | null
	/** False on a page loaded outside the extension, where no tab can be captured. */
	captureAvailable: boolean
	run: RunState
	context: ContextSnapshot
	addPageBusy: boolean
	/** True when the user stopped the loop with prompts still queued. */
	queuePaused: boolean
	onSubmit: (text: string, promptTemplateId?: string) => void
	onStop: () => void
	onContinue: () => void
	onOpenPage: (page: PageSnapshot) => void
	onRemovePage: (page: PageSnapshot) => void
	onAddCurrentPage: () => void
	onCompact: () => void
	onModelChange: (ref: ModelRef) => void
}) {
	const draft = useStore(draftStore)
	const activeTemplate = useStore(promptTemplateStore)
	const queue = useStore(queueStore)
	const addPageProblem = useStore(addPageProblemStore)
	const pasteProblem = useStore(pasteProblemStore)
	/**
	 * The two inline rows above the prompt, worded from the settings on screen.
	 *
	 * A refusal is stored as the condition behind it rather than as a sentence, so it is re-worded
	 * here on every render: configuring a provider in Settings makes this row vanish by itself,
	 * where the stored words could only keep repeating a claim that had stopped being true.
	 */
	const addPageRow = attachmentProblemParts(addPageProblem, 'page')
	const pasteRow = attachmentProblemParts(pasteProblem, 'paste')
	const agents = useStore(agentsStore)
	const skills = useStore(skillsStore)
	const pendingAgent = useStore(pendingAgentStore)
	const pendingSkills = useStore(pendingSkillsStore)

	/**
	 * The agent and skills the next prompt would carry.
	 *
	 * A pending choice wins, because the user made it in this menu; otherwise the chat's own
	 * value stands, and a chat that never chose answers with the default agent — the picker's
	 * name is never empty. Neither is committed here — `submitPrompt` freezes them with the turn —
	 * so flipping back and forth costs nothing and leaves the cached prefix alone.
	 */
	const agent = resolveAgent(agents, pendingAgent !== undefined ? pendingAgent : conversation.agent)
	const enabledSkills = pendingSkills ?? conversation.skills ?? defaultEnabledSkills()
	const textareaRef = useRef<HTMLTextAreaElement>(null)
	const composerRef = useRef<HTMLDivElement>(null)
	const [slashOpen, setSlashOpen] = useState(false)
	/**
	 * The height of everything above the prompt at the last fit (the menu bar, the queue, the
	 * error line), so a change there can be given to the transcript instead of the prompt.
	 * `null` until the first measurement of a sized composer.
	 */
	const chromeRef = useRef<number | null>(null)

	/**
	 * What the DOM says about the gesture about to start: the composer's height now, the
	 * textarea's share of it (every other row keeps its own), and the room above. Measured,
	 * never guessed — the page list and the queue change how tall the chrome is.
	 */
	const readLayout = () => {
		const composer = composerRef.current
		const textarea = textareaRef.current
		if (!composer || !textarea) return null
		const size = composer.getBoundingClientRect().height
		// The composer does not own the transcript, so it is looked up once per gesture.
		const peerSize = document.querySelector('.transcript')?.getBoundingClientRect().height ?? 0
		const limits = resizeLimits({
			size,
			giveWaySize: textarea.clientHeight,
			giveWayFloor: Number.parseFloat(getComputedStyle(textarea).minHeight) || 0,
			peerSize,
		})
		return { size, peerSize, limits }
	}

	/**
	 * The height the user dragged the composer to, or `null` for the natural one the textarea's
	 * auto-grow produces. In-memory only: a reopened panel starts at the natural size, because
	 * a panel that opened half full of prompt would be a surprise.
	 *
	 * The gesture is the shared seam in `use-pane-resize.ts`: the composer is a region pinned to
	 * the panel's bottom edge, the prompt is the part of it that gives way, and the transcript
	 * above is what the ceiling protects.
	 */
	const resize = usePaneResize({
		axis: 'row',
		anchor: 'end',
		label: 'Resize prompt',
		title: 'Drag to resize · double-click to reset',
		measure: readLayout,
	})
	const { size: height, resizing, separatorProps, setSize, setLimits } = resize
	const sized = height !== null

	const hasPages = pages.length > 0
	const streaming = run.status === 'streaming'
	const busy = run.status !== 'idle'
	const modelRef = conversation.model ?? settings.defaultModel
	const provider = modelRef ? settings.providers.find((entry) => entry.id === modelRef.providerId) : undefined
	const info = provider && modelRef ? getModelInfo(modelRef.modelId) : undefined
	const draftTokens = useMemo(() => estimateTokens(draft), [draft])

	/** The star in the model picker: the model new chats start with, and nothing else. */
	const setDefaultModel = (ref: ModelRef) => updateSettings((current) => ({ ...current, defaultModel: ref }))

	const slashQuery = draft.startsWith('/') && !draft.includes('\n') ? draft.slice(1).toLowerCase() : null
	const slashMatches =
		slashQuery === null
			? []
			: settings.promptTemplates.filter((template) => template.name.toLowerCase().includes(slashQuery))

	useEffect(() => {
		const textarea = textareaRef.current
		if (!textarea) return
		if (sized) {
			// The box flex-fills the sized composer, so the textarea scrolls inside it instead
			// of growing past the height the user dragged.
			textarea.style.height = ''
			return
		}
		// The bounds belong to the stylesheet, so the prompt's minimum (three lines) and its
		// cap live in one place and a text-size change moves both: `min-height` is the floor
		// the textarea can never go under, `max-height` the cap the natural grow stops at.
		const style = getComputedStyle(textarea)
		const floor = Number.parseFloat(style.minHeight) || 0
		const cap = Number.parseFloat(style.maxHeight)
		textarea.style.height = '0px'
		const wanted = Math.max(floor, textarea.scrollHeight)
		textarea.style.height = `${Number.isFinite(cap) ? Math.min(cap, wanted) : wanted}px`
	}, [draft, sized])

	/**
	 * A row that arrives above the prompt — a queued item, an error line — is paid for by the
	 * transcript, never by the prompt: the composer grows upward by exactly what the row added
	 * and gives it back when the row goes, so the height the user dragged is the height of the
	 * prompt. Without this the rows above would eat the editor, and a composer at its floor
	 * would lose the prompt entirely.
	 *
	 * A fit caused by the window (no change in the chrome) still pulls the composer back
	 * inside the panel. `chromeRef` is the rows above the prompt at the last fit, and the
	 * updater form keeps `height` out of the dependency list, so this never re-runs for the
	 * height it may change.
	 */
	useEffect(() => {
		if (!sized) return
		const fit = () => {
			const measured = readLayout()
			if (!measured) return
			const composer = composerRef.current
			const box = composer?.querySelector('.composer__box')
			const chrome =
				composer && box ? composer.getBoundingClientRect().height - box.getBoundingClientRect().height : 0
			const delta = chromeRef.current === null ? 0 : chrome - chromeRef.current
			chromeRef.current = chrome
			setLimits(measured.limits)
			setSize((current) => {
				if (current === null) return null
				if (delta !== 0) {
					// The panel's own limit: the transcript may go to nothing, never negative.
					const panel = measured.size + measured.peerSize
					return sizeForChrome(current, delta, measured.limits.min, panel)
				}
				return clampSize(current, measured.limits)
			})
		}
		fit()
		window.addEventListener('resize', fit)
		return () => window.removeEventListener('resize', fit)
		// `sized` is the gate; the rest are the rows that can change the measured floor.
	}, [sized, queue.length, addPageRow, pasteRow, setSize, setLimits])

	useEffect(() => {
		setSlashOpen(slashQuery !== null && slashMatches.length > 0)
	}, [slashQuery, slashMatches.length])

	const submit = () => {
		const text = draftStore.get().trim()
		if (!text) return
		onSubmit(text, activeTemplate ?? undefined)
		clearComposer()
		setSlashOpen(false)
		// The click may have come from the Submit button (or a queued prompt's return), and
		// the prompt is where the next keystroke belongs. It is also what keeps the focus
		// ring honest: it is drawn for the prompt's focus, so the composer is ready to type
		// in exactly when it looks ready.
		textareaRef.current?.focus()
	}

	/**
	 * Pull a queued prompt back into the composer instead of deleting it: the user typed
	 * it already, so it replaces the draft and stays editable.
	 */
	const editQueued = async (item: QueuedPrompt) => {
		const removed = await removeQueuedPrompt(conversation.id, item.id)
		if (!removed) return
		setDraft(removed.text)
		promptTemplateStore.set(removed.promptTemplateId ?? null)
		setSlashOpen(false)
		// After React has written the new value, focus and put the caret at the end.
		requestAnimationFrame(() => {
			const textarea = textareaRef.current
			if (!textarea) return
			textarea.focus()
			const end = textarea.value.length
			textarea.setSelectionRange(end, end)
		})
	}

	const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
		if (event.key === 'Escape') {
			setSlashOpen(false)
			return
		}
		if (event.key !== 'Enter') return
		const wantsSubmit = settings.ui.submitKey === 'mod+enter' ? event.metaKey || event.ctrlKey : !event.shiftKey
		if (!wantsSubmit) return
		event.preventDefault()
		submit()
	}

	/**
	 * A paste too large to send becomes a file in this chat instead.
	 *
	 * The clipboard is read synchronously, because the event's `clipboardData` is empty after
	 * the handler returns. A paste below the threshold is left alone: the browser inserts it
	 * exactly as it always did, and the prompt is the right place for a paragraph. A paste that
	 * could not be read once filed is left alone too — cancelling it would throw the text away —
	 * and the notice says why it was not filed.
	 */
	const handlePaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
		const pasted = event.clipboardData.getData('text/plain')
		if (!shouldFilePaste(pasted)) return
		const problem = pasteFileProblem(pasted)
		if (problem) {
			pasteProblemStore.set(problem)
			return
		}
		// It is going to a file, so it must not also land in the prompt.
		event.preventDefault()
		void filePastedText(pasted)
	}

	/**
	 * The prompt band is one click surface: a click on its padding — above the first line,
	 * below the last — focuses the textarea. Clicking a non-focusable element would otherwise
	 * drop the caret to <body>, which is why only the text itself used to work. The slash menu
	 * keeps its own clicks, because its padding is menu surface rather than prompt chrome.
	 * Every other control of the composer is outside this element — the menus above it, the
	 * actions below it — so none of their clicks reach this handler.
	 */
	const focusPrompt = (event: React.MouseEvent<HTMLDivElement>) => {
		if (event.button !== 0 || event.defaultPrevented) return
		if ((event.target as HTMLElement).closest(BOX_CONTROL_SELECTOR)) return
		// Keep focus where it is instead of letting it fall to <body> and back.
		event.preventDefault()
		const textarea = textareaRef.current
		if (!textarea || document.activeElement === textarea) return
		textarea.focus()
		// The click was not about placing the caret, so put it after the existing text.
		const end = textarea.value.length
		textarea.setSelectionRange(end, end)
	}

	const applyTemplate = (promptTemplateId: string) => {
		const template = settings.promptTemplates.find((entry) => entry.id === promptTemplateId)
		if (!template) return
		promptTemplateStore.set(template.id)
		setDraft(template.prompt)
		setSlashOpen(false)
		textareaRef.current?.focus()
	}

	const setThinking = (thinking: ThinkingSelection) => {
		if (!modelRef) return
		// The menu is about the model on screen, so the choice is stored on that model
		// rather than changing every model's default.
		updateSettings((current) => ({
			...current,
			providers: current.providers.map((entry) =>
				entry.id === modelRef.providerId
					? {
							...entry,
							modelThinking: { ...(entry.modelThinking ?? {}), [modelRef.modelId]: thinking },
						}
					: entry,
			),
		}))
	}

	return (
		<div
			ref={composerRef}
			className={`composer${sized ? ' composer--sized' : ''}${resizing ? ' composer--resizing' : ''}`}
			style={height === null ? undefined : { height }}
		>
			{/* The composer's top edge: the kit's separator replaces the divider it used to draw,
			    and the strip around it is the grab area. `composer__resizer` only places it. */}
			<div
				className={`separator separator--row separator--bold composer__resizer${resizing ? ' separator--dragging' : ''}`}
				{...separatorProps}
			/>
			{addPageRow && (
				<div className="composer__error">
					<TriangleAlert size={14} />
					<span>
						<NoticeText parts={addPageRow} />
					</span>
					<span className="spacer" />
					<button
						type="button"
						className="button button--ghost button--icon button--sm"
						onClick={dismissAddPageProblem}
						title="Dismiss"
					>
						<X size={13} />
					</button>
				</div>
			)}

			{/* Why a large paste stayed in the prompt. A paste that became a file says nothing:
			    the Pages menu opens on its new row, the same signal an added page gives. */}
			{pasteRow && (
				<div className="notice notice--strip notice--warn">
					<TriangleAlert size={14} />
					<span>
						<NoticeText parts={pasteRow} />
					</span>
					<span className="spacer" />
					<button
						type="button"
						className="button button--ghost button--icon button--sm"
						onClick={dismissPasteProblem}
						title="Dismiss"
					>
						<X size={13} />
					</button>
				</div>
			)}

			{queue.length > 0 && (
				<div className="composer__queue" role="region" aria-label="Queued prompts">
					<div className="composer__queue-label">
						<ListOrdered size={12} />
						<span>Queued · {queue.length}</span>
					</div>
					{queue.map((item) => {
						const template = item.promptTemplateId
							? settings.promptTemplates.find((entry) => entry.id === item.promptTemplateId)
							: undefined
						return (
							<div key={item.id} className="composer__queue-item">
								<button
									type="button"
									className="button button--ghost button--icon composer__queue-remove"
									onClick={() => void editQueued(item)}
									title="Remove from queue and edit"
									aria-label={`Remove queued prompt and edit: ${item.text.slice(0, 60)}`}
								>
									<Trash2 size={12} />
								</button>
								{template && <BookMarked size={12} className="composer__queue-template" />}
								<span className="composer__queue-text">{item.text}</span>
							</div>
						)
					})}
				</div>
			)}

			{/* One band, flush with the resize line: the menus, in the order a window menu bar
			    puts them, then the prompt. Nothing is inset or bordered, so the composer uses
			    the whole panel width and the prompt's darker surface is its only edge. */}
			<div className={`composer__editor${streaming ? ' composer__editor--streaming' : ''}`}>
				<div className="menubar composer__menubar">
					<PagesMenu
						pages={pages}
						conversationId={conversation.id}
						busy={addPageBusy}
						addDisabled={!activeTab || addPageBusy}
						addTitle={describeAddTitle(activeTab, captureAvailable)}
						onAdd={onAddCurrentPage}
						onOpen={onOpenPage}
						onRemove={onRemovePage}
					/>

					<PromptTemplateMenu
						templates={settings.promptTemplates}
						onSelect={(template) => {
							promptTemplateStore.set(template.id)
							setDraft(template.prompt)
							textareaRef.current?.focus()
						}}
					/>

					<ToolsMenu
						settings={settings}
						agent={agent}
						onChange={(tools) => updateSettings((current) => ({ ...current, tools }))}
					/>

					{/* The count is the point: every enabled skill costs a line on every request, so
					    the figure sits on the bar where the prompt is typed rather than in the meter.
					    A skill is a file, so a turn with no shell sends none of them and the menu
					    says why instead of offering a catalogue nothing could read. */}
					<SkillsMenu
						skills={skills}
						enabled={enabledSkills}
						onChange={(ids) => pendingSkillsStore.set(ids)}
						disabledReason={
							skillsUnavailableReason({
								shell: hasPageTools(effectiveBuiltInTools(settings, agent)),
								agent: agentHidingPageTools(settings, agent),
							}) ?? undefined
						}
					/>

					{info && provider && modelRef && (
						<ThinkingMenu
							info={info}
							value={thinkingForModel(provider, modelRef.modelId)}
							onChange={setThinking}
						/>
					)}
				</div>

				<div className="composer__box" onMouseDown={focusPrompt}>
					{slashOpen && (
						<div className="slash">
							{slashMatches.map((template) => (
								<button
									key={template.id}
									type="button"
									className="slash__item"
									onMouseDown={(event) => event.preventDefault()}
									onClick={() => applyTemplate(template.id)}
								>
									<BookMarked size={12} />
									<span>{template.name}</span>
									{template.description && <span className="faint">{template.description}</span>}
								</button>
							))}
						</div>
					)}

					<textarea
						ref={textareaRef}
						id="composer-input"
						className="composer__input"
						placeholder={
							busy
								? 'Queue another message…'
								: hasPages
									? 'Ask about these pages…'
									: 'Ask anything, or type / for a template'
						}
						value={draft}
						rows={1}
						onChange={(event) => {
							setDraft(event.target.value)
							if (!event.target.value.trim()) promptTemplateStore.set(null)
						}}
						onPaste={handlePaste}
						onKeyDown={handleKeyDown}
						aria-label="Message"
					/>
				</div>
			</div>

			{/* The row under the prompt: who answers — the agent, then the model — then what the
			    context costs, then the actions. The send button left the prompt band so the accent
			    ring can wrap the prompt alone: a ring around a button says the button is where
			    typing goes. Both names open their picker, and both are here because the menu bar
			    names menus while this row names what they are set to. */}
			<div className="composer__meta">
				<AgentName agents={agents} current={agent} onSelect={(id) => pendingAgentStore.set(id)} />
				{/* Two names side by side would read as one phrase without this: who answers, and with
				    what. It is a separator, not a control, so it is hidden from the reader that cannot
				    use it. */}
				<span className="composer__meta-sep faint" aria-hidden="true">
					·
				</span>
				<ModelName
					settings={settings}
					current={modelRef}
					onSelect={onModelChange}
					onDefaultChange={setDefaultModel}
				/>
				<ContextMeter snapshot={context} busy={busy} onCompact={onCompact} />
				<span className="composer__count faint">
					{draft
						? `${formatTokens(draftTokens)} tok`
						: `${settings.ui.submitKey === 'enter' ? 'Enter' : '⌘↵'} to submit`}
				</span>

				{streaming && (
					<button
						type="button"
						className="button button--icon button--sm"
						onClick={onStop}
						title="Stop generating"
						aria-label="Stop generating"
					>
						<Square size={13} />
					</button>
				)}

				{/* Stop parks the queue; this is how the user restarts it. */}
				{queuePaused && queue.length > 0 && !busy && (
					<button
						type="button"
						className="button button--icon button--sm"
						onClick={onContinue}
						title="Continue queued prompts"
						aria-label="Continue"
					>
						<Play size={13} />
					</button>
				)}

				{/* Rendered once there is something to send: it sends when idle and queues while the agent works. */}
				{draft.trim() !== '' && (
					<button
						type="button"
						className="button button--primary button--icon button--sm composer__submit"
						onClick={submit}
						title={busy ? 'Queue prompt' : 'Submit'}
						aria-label="Submit"
					>
						<ArrowUp size={14} />
					</button>
				)}
			</div>
		</div>
	)
}
