import { useMemo, useState } from 'react'
import { Lock } from 'lucide-react'
import {
	cancelRunLimit,
	clearRunError,
	compactNow,
	continueRun,
	conversationStore,
	contextStore,
	dismissInterrupted,
	interruptedStore,
	queuePausedStore,
	regenerate,
	removeConversation,
	resumeQueue,
	runStore,
	setModel,
	runLimitStore,
	submitPrompt,
	stopGeneration,
	takeOverChat,
	newChat,
	openConversation,
} from '../state/chat'
import { chatLockStore } from '../state/chat-claim'
import { addPageBusyStore } from '../state/composer'
import {
	addCurrentPage,
	addPageCopy,
	allowPageAccess,
	bootStatusStore,
	cancelPageAccess,
	pageAccessStore,
	replacePendingPage,
} from '../state/bootstrap'
import { dismissMcpWarning, mcpWarningsStore } from '../state/mcp'
import { settingsStore } from '../state/settings'
import { openSettings, hasBackgroundWorker } from '../platform/chrome'
import { focusPage, activeTabStore } from '../state/browser'
import { pagesStore, isPageReference, removePage } from '../state/pages'
import { hostOf } from '../platform/permissions'
import { describePageAccess, PAGE_CAPTURE_UNAVAILABLE, type PageAccessChoice } from '../core/page-access'
import { describeInterruptedRun } from '../core/run-pause'
import { formatRunLimitSeconds } from '../core/run-limit'
import { Composer } from './components/Composer'
import { Header } from './components/Header'
import { HistoryPanel } from './components/HistoryPanel'
import { Notice } from './components/Notice'
import { PageAccessBox } from './components/PageAccessBox'
import { Transcript } from './components/Transcript'
import { useStore } from './useStore'

/**
 * Hand one answer of the page-access box to the code that performs it.
 *
 * The box draws its own buttons from `describePageAccess`, so the panel's only job is this
 * dispatch: one place where a label becomes an operation, which is what keeps three kinds of
 * question from growing three copies of the same wiring.
 */
function answerPageAccess(choice: PageAccessChoice): Promise<void> {
	if (choice === 'replace') return replacePendingPage()
	if (choice === 'copy') return addPageCopy()
	if (choice === 'continue') return allowPageAccess()
	return cancelPageAccess()
}

export function App() {
	const bootStatus = useStore(bootStatusStore)
	const settings = useStore(settingsStore)
	const conversation = useStore(conversationStore)
	const run = useStore(runStore)
	const context = useStore(contextStore)
	const queuePaused = useStore(queuePausedStore)
	const runLimit = useStore(runLimitStore)
	const interrupted = useStore(interruptedStore)
	const addPageBusy = useStore(addPageBusyStore)
	const allPages = useStore(pagesStore)
	/**
	 * The pages the user sees. A search result page is captured so the model can read it,
	 * but it is the extension's working set rather than a reference: it stays out of the
	 * page list and out of the transcript cards.
	 */
	const pages = useMemo(() => allPages.filter(isPageReference), [allPages])
	const activeTab = useStore(activeTabStore)
	const pageAccess = useStore(pageAccessStore)
	const mcpWarnings = useStore(mcpWarningsStore)
	const chatLock = useStore(chatLockStore)
	const [historyOpen, setHistoryOpen] = useState(false)
	/**
	 * The grant question and its wording, or nothing. Both kinds of request — the composer's
	 * add button and a tool parked on a site — are answered by the same two buttons, so the
	 * copy is the only thing that differs.
	 */
	const pageAccessCopy = pageAccess ? describePageAccess(pageAccess, hostOf(pageAccess.url)) : null
	/**
	 * Whether the panel can capture a page at all.
	 *
	 * False on a page loaded outside the extension, where there is no service worker to ask. The
	 * chat, the shell, the filesystem and Settings all work there, so the panel states what is
	 * missing rather than pretending a page add is available and failing on the click.
	 */
	const captureAvailable = hasBackgroundWorker()

	if (bootStatus.state === 'failed') {
		return (
			<div className="boot">
				<Notice
					shape="strip"
					tone="bad"
					className="boot__message"
					actions={
						<button type="button" className="button button--sm" onClick={() => location.reload()}>
							Reload
						</button>
					}
				>
					The panel could not start. {bootStatus.message}
				</Notice>
			</div>
		)
	}

	if (bootStatus.state !== 'ready') {
		return (
			<div className="boot">
				<span className="typing">
					<span />
					<span />
					<span />
				</span>
			</div>
		)
	}

	const modelRef = conversation.model ?? settings.defaultModel
	const noModel = !modelRef

	// A chat belongs to one window at a time. The lock replaces the transcript and the composer,
	// because the point is that this window cannot write: a second panel with a live composer is
	// two writers to one log, and the fold shows two conversations interleaved.
	if (chatLock) {
		return (
			<div className="page app">
				<Header
					conversation={conversation}
					onNew={() => void newChat()}
					onHistory={() => setHistoryOpen(true)}
				/>
				<div className="empty">
					<div className="empty__mark">
						<Lock size={22} />
					</div>
					<h1 className="empty__title">Open in another window</h1>
					<p className="empty__subtitle">
						{chatLock.title ? `“${chatLock.title}” is` : 'This chat is'} open in another window.{' '}
						{chatLock.lost
							? 'It moved there, so this window stopped its answer to keep one writer.'
							: 'A chat can only be written from one window at a time, so it is read-only here until that window closes.'}
					</p>
					<div className="empty__actions">
						<button type="button" className="button button--primary" onClick={() => void takeOverChat()}>
							Take over here
						</button>
						<button type="button" className="button" onClick={() => void newChat()}>
							Start a new chat
						</button>
					</div>
				</div>
				<HistoryPanel
					open={historyOpen}
					currentId={conversation.id}
					onClose={() => setHistoryOpen(false)}
					onOpen={(id) => void openConversation(id)}
					onDelete={(id) => void removeConversation(id)}
				/>
			</div>
		)
	}

	return (
		<div className="page app">
			<Header conversation={conversation} onNew={() => void newChat()} onHistory={() => setHistoryOpen(true)} />

			{/* Nothing runs without a provider, so the gap is a failure rather than a hint. */}
			{noModel && (
				<Notice
					shape="strip"
					tone="bad"
					actions={
						<button
							type="button"
							className="button button--sm"
							onClick={() => void openSettings('providers')}
						>
							Set up a model
						</button>
					}
				>
					No model is configured yet. Add a provider to get started.
				</Notice>
			)}

			{/* Not dismissible: there is nothing to dismiss, and a notice the user can hide would
			    stop explaining why the add button is off for the rest of the session. */}
			{!captureAvailable && (
				<Notice shape="strip" tone="warn">
					{PAGE_CAPTURE_UNAVAILABLE.strip}
				</Notice>
			)}

			<Transcript
				conversation={conversation}
				settings={settings}
				pages={pages}
				run={run}
				captureAvailable={captureAvailable}
				onRegenerate={() => void regenerate()}
				onOpenPage={(page) => void focusPage(page.tabIdHint, page.url, conversation.id)}
			/>

			{run.error && (
				<Notice
					shape="strip"
					tone="bad"
					onDismiss={clearRunError}
					actions={
						// A retry re-runs the answer, so it is only offered when the failure could have been
						// transient. A chat whose model was removed has nothing to retry: Dismiss is the move.
						run.error.retryable && (
							<button type="button" className="button button--sm" onClick={() => void regenerate()}>
								Retry
							</button>
						)
					}
				>
					{run.error.message}
					{run.error.kind === 'permission' && (
						<em> Right-click the page, choose “Add to chat”, then try again.</em>
					)}
				</Notice>
			)}

			{pageAccessCopy && (
				<PageAccessBox
					message={pageAccessCopy.message}
					actions={pageAccessCopy.choices.map((choice) => ({
						label: choice.label,
						primary: choice.primary,
						onClick: () => void answerPageAccess(choice.choice),
					}))}
					onDismiss={() => void cancelPageAccess()}
				/>
			)}

			{/* A run whose host died. The row is the question, so this outlives the panel it was
			    asked in; Continue re-runs the same answer over the tool calls the transcript
			    already carries, which is why nothing is repeated. */}
			{interrupted && (
				<Notice
					shape="strip"
					tone="warn"
					actions={
						<>
							<button
								type="button"
								className="button button--primary button--sm"
								onClick={() => void continueRun()}
							>
								Continue
							</button>
							<button
								type="button"
								className="button button--ghost button--sm"
								onClick={dismissInterrupted}
							>
								Dismiss
							</button>
						</>
					}
				>
					{describeInterruptedRun(interrupted, hostOf)}
				</Notice>
			)}

			{runLimit && (
				<Notice
					shape="strip"
					tone="warn"
					actions={
						<>
							<button
								type="button"
								className="button button--primary button--sm"
								onClick={() => void continueRun()}
							>
								Continue
							</button>
							<button type="button" className="button button--ghost button--sm" onClick={cancelRunLimit}>
								Cancel
							</button>
						</>
					}
				>
					{/* One sentence per bound: the number is the setting that was reached, so it is the
					    link into the section that changes it. */}
					{runLimit.kind === 'steps' ? (
						<>
							Reached the limit of{' '}
							<button
								type="button"
								className="notice__link"
								onClick={() => void openSettings('general')}
								title="Change the run limits in Settings"
							>
								{runLimit.limit}
							</button>{' '}
							tool steps for this answer.
						</>
					) : (
						<>
							Reached the time limit of{' '}
							<button
								type="button"
								className="notice__link"
								onClick={() => void openSettings('general')}
								title="Change the run limits in Settings"
							>
								{formatRunLimitSeconds(runLimit.seconds)}
							</button>{' '}
							for this answer.
						</>
					)}
				</Notice>
			)}

			{mcpWarnings.map((warning) => (
				<Notice key={warning.id} shape="strip" tone="warn" onDismiss={() => dismissMcpWarning(warning.id)}>
					{warning.message}
				</Notice>
			))}

			<Composer
				settings={settings}
				conversation={conversation}
				pages={pages}
				activeTab={activeTab}
				captureAvailable={captureAvailable}
				run={run}
				context={context}
				addPageBusy={addPageBusy}
				queuePaused={queuePaused}
				onSubmit={(text, promptTemplateId) => void submitPrompt(text, promptTemplateId)}
				onStop={stopGeneration}
				onContinue={resumeQueue}
				onOpenPage={(page) => void focusPage(page.tabIdHint, page.url, conversation.id)}
				onAddCurrentPage={() => void addCurrentPage()}
				onRemovePage={(page) => void removePage(page)}
				onCompact={() => void compactNow()}
				onModelChange={(ref) => {
					// The picker is about this chat. The default for new chats is the star in
					// Settings → Model Providers, so switching models here must not move it.
					setModel(ref)
				}}
			/>

			<HistoryPanel
				open={historyOpen}
				currentId={conversation.id}
				onClose={() => setHistoryOpen(false)}
				onOpen={(id) => void openConversation(id)}
				onDelete={(id) => void removeConversation(id)}
			/>
		</div>
	)
}
