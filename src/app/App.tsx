import { useMemo, useState } from 'react'
import { TriangleAlert, X } from 'lucide-react'
import {
	cancelStepLimit,
	clearRunError,
	compactNow,
	continueRun,
	conversationStore,
	contextStore,
	queuePausedStore,
	regenerate,
	removeConversation,
	resumeQueue,
	runStore,
	setModel,
	stepLimitStore,
	submitPrompt,
	stopGeneration,
	newChat,
	openConversation,
} from '../state/chat'
import { addPageBusyStore, addPageErrorStore } from '../state/composer'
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
import { Composer } from './components/Composer'
import { Header } from './components/Header'
import { HistoryPanel } from './components/HistoryPanel'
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
	const stepLimit = useStore(stepLimitStore)
	const addPageBusy = useStore(addPageBusyStore)
	const addPageError = useStore(addPageErrorStore)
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
				<div className="notice notice--strip notice--bad boot__message">
					<TriangleAlert size={14} />
					<span>The panel could not start. {bootStatus.message}</span>
					<span className="spacer" />
					<button type="button" className="button button--sm" onClick={() => location.reload()}>
						Reload
					</button>
				</div>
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

	return (
		<div className="page app">
			<Header conversation={conversation} onNew={() => void newChat()} onHistory={() => setHistoryOpen(true)} />

			{noModel && (
				<div className="notice notice--strip">
					<TriangleAlert size={14} />
					<span>No model is configured yet. Add a provider to get started.</span>
					<span className="spacer" />
					<button type="button" className="button button--sm" onClick={() => void openSettings('providers')}>
						Set up a model
					</button>
				</div>
			)}

			{/* Not dismissible: there is nothing to dismiss, and a notice the user can hide would
			    stop explaining why the add button is off for the rest of the session. */}
			{!captureAvailable && (
				<div className="notice notice--strip notice--warn">
					<TriangleAlert size={14} />
					<span>{PAGE_CAPTURE_UNAVAILABLE.strip}</span>
				</div>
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
				<div className="notice notice--strip notice--bad">
					<TriangleAlert size={14} />
					<span>
						{run.error.message}
						{run.error.kind === 'permission' && (
							<em> Right-click the page, choose “Add to chat”, then try again.</em>
						)}
					</span>
					<span className="spacer" />
					{/* A retry re-runs the answer, so it is only offered when the failure could have been
					    transient. A chat whose model was removed has nothing to retry: Dismiss is the move. */}
					{run.error.retryable && (
						<button type="button" className="button button--sm" onClick={() => void regenerate()}>
							Retry
						</button>
					)}
					<button
						type="button"
						className="button button--ghost button--icon button--sm"
						onClick={clearRunError}
						title="Dismiss"
					>
						<X size={13} />
					</button>
				</div>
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

			{stepLimit && (
				<div className="notice notice--strip notice--warn">
					<TriangleAlert size={14} />
					<span>
						Reached the limit of{' '}
						<button
							type="button"
							className="notice__link"
							onClick={() => void openSettings('general')}
							title="Change the tool-step limit in Settings"
						>
							{stepLimit.limit}
						</button>{' '}
						tool steps for this answer.
					</span>
					<span className="spacer" />
					<button
						type="button"
						className="button button--primary button--sm"
						onClick={() => void continueRun()}
					>
						Continue
					</button>
					<button type="button" className="button button--ghost button--sm" onClick={cancelStepLimit}>
						Cancel
					</button>
				</div>
			)}

			{mcpWarnings.map((warning) => (
				<div key={warning.id} className="notice notice--strip notice--warn">
					<TriangleAlert size={14} />
					<span>{warning.message}</span>
					<span className="spacer" />
					<button
						type="button"
						className="button button--ghost button--icon button--sm"
						onClick={() => dismissMcpWarning(warning.id)}
						title="Dismiss"
					>
						<X size={13} />
					</button>
				</div>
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
				addPageError={addPageError}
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
