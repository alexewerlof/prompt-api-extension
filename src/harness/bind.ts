/**
 * The one adapter: a `RunPort` over the stores a panel document owns today.
 *
 * This file is the seam's other half, and it is the only file in `src/harness` that names a
 * store. Everything else in the folder takes the port as an argument, which is what lets
 * phase 3 replace this implementation with one that answers over `BroadcastChannel`
 * messages without touching the loop.
 *
 * It deliberately does **not** import `chat.ts`: the four facts that live there (the
 * conversation on screen, its run state, the context meter and the queue pause) arrive as
 * a `RunHost` the panel passes in. That keeps the arrow one-way — `chat → harness` — and
 * means there is no import cycle to reason about.
 */

import { now } from '../core/util'
import { builtInSystemPrompt } from '../vfs/usr/share'
import { USER_SYSTEM_PROMPT_PATH } from '../core/fs/locations'
import { USER_ACCESS } from '../core/fs/mode'
import { buildTools, hasPageTools, toolDefinitionTokens } from '../browser/tools'
import { settingsStore } from '../state/settings'
import { agentsStore } from '../state/agents'
import { defaultEnabledSkills, skillsStore } from '../state/skills'
import { bindPages, findAttachedPage, pagesStore, pendingPages } from '../state/pages'
import { savePage } from '../state/database'
import { takeNextQueuedPrompt, restorePromptFront } from '../state/queue'
import { attachTabForTool, recordToolTab, requestApproval } from '../state/browser'
import { readText } from '../state/fs/fs'
import { rememberNote } from '../state/fs/memory'
import { runShellCommand } from '../state/fs/shell'
import { groupConversationTab } from '../state/tab-group'
import { buildMcpTools, enabledMcpServers, mcpWarningsStore } from '../state/mcp'
import { persistChatEvents } from '../state/chat-log'
import { clearRun, writeRun } from '../state/db/runs'
import { beginWrite, canWrite, holdsWrite } from '../state/chat-claim'
import type { RunHost, RunPort } from './ports'

/**
 * Build the port for one document.
 *
 * A single instance serves the whole document: the harness is the only writer, and a run
 * that ends while another chat is on screen still writes to its own conversation.
 */
export function createRunPort(host: RunHost): RunPort {
	return {
		/* --- what the run reads */
		settings: () => settingsStore.get(),
		conversation: () => host.conversation(),
		pages: () => pagesStore.get(),
		agents: () => agentsStore.get(),
		skills: () => skillsStore.get(),
		defaultSkills: () => defaultEnabledSkills(),
		builtInSystemPrompt: () => builtInSystemPrompt,
		readSystemPrompt: async () => {
			let user: string
			try {
				user = (await readText(USER_SYSTEM_PROMPT_PATH, USER_ACCESS)).trim()
			} catch {
				// An empty or missing file is simply no extra instructions, never a failed run.
				user = ''
			}
			return user ? `${builtInSystemPrompt}\n\n${user}` : builtInSystemPrompt
		},
		context: () => host.context(),
		run: () => host.run(),

		/* --- what the run publishes */
		commit: (conversation) => host.commit(conversation),
		isCurrentConversation: (id) => host.conversation().id === id,
		// Fenced: a document that has lost the chat may not append to its log. The gate is a plain
		// boolean read, so this costs nothing and cannot be interleaved by an `await`.
		log: (conversation, bodies) => {
			if (canWrite()) persistChatEvents(conversation, [...bodies])
		},
		setRun: (state) => host.setRun(state),
		setRunLimit: (limit) => host.setRunLimit(limit),
		setInterrupted: (run) => host.setInterrupted(run),
		setContext: (snapshot) => host.setContext(snapshot),

		/* --- the one run fact a reload keeps */
		writeRun: (conversationId, mark) =>
			canWrite() ? writeRun({ ...mark, conversationId, updatedAt: now() }) : Promise.resolve(),
		clearRun: (conversationId) => (canWrite() ? clearRun(conversationId) : Promise.resolve()),

		/* --- the write fence */
		canWrite: () => canWrite(),
		beginWrite: (conversationId) => beginWrite(conversationId),
		holdsWrite: (conversationId, epoch) => holdsWrite(conversationId, epoch),

		/* --- pages a turn claims */
		pendingPages: () => pendingPages(),
		savePage: (page) => savePage(page),
		bindPages: (pages) => bindPages(pages),

		/* --- the prompt queue */
		queuePaused: () => host.queuePaused(),
		takeNextQueuedPrompt: (conversationId) => takeNextQueuedPrompt(conversationId),
		restorePromptFront: (conversationId, item) => restorePromptFront(conversationId, item),

		/* --- the tools */
		hasPageTools: (ids) => hasPageTools([...ids]),
		toolTokens: (ids) => toolDefinitionTokens(ids),
		mcpLabels: () => enabledMcpServers(settingsStore.get().tools.mcp).map((server) => server.label),
		buildTools: (context, ids) => buildTools(context, [...ids]),
		buildMcpTools: (context, servers, signal) => buildMcpTools(context, servers, signal),
		setMcpWarnings: (warnings) => mcpWarningsStore.set([...warnings]),
		requestApproval: (toolCallId, toolName, input, signal) => requestApproval(toolCallId, toolName, input, signal),
		attachTab: (tabId, signal, source) => attachTabForTool(tabId, signal, source),
		remember: (text) => rememberNote(text),
		runShell: (command) => runShellCommand(command),
		onToolTab: (conversationId, toolCallId, tabId) => {
			recordToolTab(toolCallId, tabId)
			// A tab a tool opened is the extension's doing, not the user's: grouping it keeps
			// this chat's transient tabs apart from everything they opened themselves.
			void groupConversationTab(tabId, conversationId)
		},
		findPageByUrl: (url) => findAttachedPage(url),
	}
}
