import { chatSegment, BIN_DIR } from '../../core/fs/mounts'
import { renderGroup, renderPasswd } from '../../core/fs/accounts'
import { executableFiles } from '../../core/fs/bin/executables'
import { SYSTEM_NAME } from '../../core/fs/system'
import type { MountProviderId } from '../../core/fs/mounts'
import type { ProviderEntry } from '../../core/fs/types'
import type { Conversation } from '../../core/types'
import type { ConversationMeta } from '../database'

/**
 * The files a mount renders instead of storing.
 *
 * A projection, not a copy: `/etc/passwd` is read out of the account table on every read, and a
 * chat's transcript out of the conversation record. Nothing here is written back, which is why
 * these mounts can never drift from the thing they describe — and why `transcript.md` costs
 * nothing to keep current while a run streams a token at a time.
 *
 * The settings document is deliberately not one of them: its textual form answered no question
 * the model is asked, and it was one more surface to keep truthful for no gain.
 */

/**
 * A tab's load state, in `chrome.tabs.Tab.status`'s own words.
 *
 * `unloaded` is Chrome having discarded the page to save memory, which a tab that is simply
 * still loading never reports — and it is the one value that says a read would have to reload it.
 */
export type TabStatus = 'loading' | 'complete' | 'unloaded'

/**
 * One open tab, as `/proc/tabs` reports it.
 *
 * Metadata only — never content. Every field is either in the `tabs` permission the extension
 * already holds or the page's own favicon address, so this claims nothing the app cannot see.
 * The record is written with every key present (`null` where Chrome reported nothing) so two
 * reads of the same directory differ only where something really changed.
 */
export interface TabEntry {
	/** Chrome's tab id, which is also the file name. */
	id: number
	/** The window the tab is in. A tab can move between windows; it never changes chat. */
	windowId: number
	/** Position in that window's strip, 0-based: the only field that states the tab order. */
	index: number
	url: string
	title: string
	/** The tab is the one showing in its window. */
	active: boolean
	/** Whether the page has loaded, is still loading, or was unloaded to save memory. */
	status: TabStatus
	/** The tab group the user put it in, or `null` when it is ungrouped. */
	groupId: number | null
	/** The tab that opened this one, or `null` when nothing did. */
	openerTabId: number | null
	/** The favicon address, or `null` when Chrome reported none. */
	icon: string | null
	/**
	 * When the tab was last the visible one, in ms since the epoch; `0` when Chrome does not say.
	 *
	 * Also the file's own modification time: a tab's only write is an access, so the timestamp
	 * column is where it belongs and the JSON does not repeat it.
	 */
	lastAccessed: number
}

export interface FilesystemContext {
	/** The chat the panel is showing. Its directory is the working directory. */
	conversationId?: string
	/** The open chat, for `transcript.md` and `summary.md`. */
	conversation?: Conversation | null
	/** Every stored chat, for the index. */
	chats?: ConversationMeta[]
	/** Every open tab, metadata only, for `/proc/tabs`. */
	tabs?: ReadonlyArray<TabEntry>
	/** What `/proc/version` and `/proc/cpuinfo` report. */
	versions?: { extension: string; browser: string; platform: string }
	/** Logical cores, for `/proc/cpuinfo`. A browser may report none. */
	hardwareConcurrency?: number
	/** When this build first ran: the age of every file that ships with it. `0` when unknown. */
	installedAt?: number
	/** When the browser session started, for `/proc/cpuinfo`. `0` when the worker never saw it. */
	startedAt?: number
}

let context: FilesystemContext = {}

export function setFilesystemContext(next: FilesystemContext): void {
	context = next
}

export function filesystemContext(): FilesystemContext {
	return context
}

/** Entries a mount renders inside `dir`. Empty when it renders nothing there. */
export async function providerEntries(provider: MountProviderId, dir: string): Promise<ProviderEntry[]> {
	switch (provider) {
		case 'accounts':
			return accountsEntries(dir)
		case 'commands':
			return commandEntries(dir)
		case 'runtime':
			return runtimeEntries(dir)
		case 'chats':
			return chatEntries(dir)
	}
}

/* -------------------------------------------------------------------- commands */

/**
 * `/bin`, rendered from the shell's registry — the same source the tool description is built from.
 *
 * Dated by the build, like `/etc/passwd`: a command ships with it, and nothing a user or the model
 * does changes one. Every file is the same mode, so `ls -l` reads like the listing it is modelled
 * on rather than a table of exceptions.
 */
function commandEntries(dir: string): ProviderEntry[] {
	if (dir !== BIN_DIR) return []
	const at = context.installedAt ?? 0
	return executableFiles().map((file) => ({ name: file.name, kind: 'file', text: file.text, mode: file.mode, at }))
}

/* ------------------------------------------------------------------- accounts */

/**
 * `/etc/passwd` and `/etc/group`, rendered from the account table.
 *
 * Two files rather than a directory of cards, because this is the standard way to say who an
 * owner name is and an SLM has read these two files a great many times. They are dated by the
 * build: the accounts ship with it, and no user action changes them.
 */
function accountsEntries(dir: string): ProviderEntry[] {
	if (dir !== '/etc') return []
	const at = context.installedAt ?? 0
	return [
		{ name: 'passwd', kind: 'file', text: renderPasswd(), mode: 0o444, at },
		{ name: 'group', kind: 'file', text: renderGroup(), mode: 0o444, at },
	]
}

/* -------------------------------------------------------------------- runtime */

const TABS_DIR = '/proc/tabs'

/** The suffix of one tab's file. A tab is a record, so it is one file, not a little directory. */
const TAB_SUFFIX = '.json'

/**
 * `/proc`: what the browser knows right now.
 *
 * Everything here is generated on read and nothing is stored, which is the contract real `/proc`
 * has — a path can stop existing between one call and the next, and no space is taken by any of
 * it. The names are the kernel's own, so a model that has read `/proc/cpuinfo` or `/proc/version`
 * on a Linux machine can read these without a manual.
 *
 * The mount table is **not** a file here: it is the `mount` command, which is one of the few
 * commands the model can run and therefore cannot be forgotten the way a rendered path can.
 */
async function runtimeEntries(dir: string): Promise<ProviderEntry[]> {
	const installedAt = context.installedAt ?? 0
	if (dir === '/proc') {
		return [
			// `cpuinfo` describes the browser session, so it changed when the browser started;
			// `version` describes the build, so it changed when the build arrived.
			{ name: 'cpuinfo', kind: 'file', text: renderCpuinfo(), mode: 0o440, at: context.startedAt ?? 0 },
			{ name: 'tabs', kind: 'dir' },
			{ name: 'version', kind: 'file', text: renderVersion(), mode: 0o440, at: installedAt },
		]
	}
	if (dir === TABS_DIR) {
		return (context.tabs ?? []).map((tab) => ({
			name: `${tab.id}${TAB_SUFFIX}`,
			kind: 'file' as const,
			text: renderTab(tab),
			mode: 0o440,
			// A tab's only write is an access, so this is the one honest time it has.
			at: tab.lastAccessed,
		}))
	}
	return []
}

/**
 * One tab as JSON, pretty-printed so a reader can scan it and `grep` can match a line.
 *
 * Key order is fixed, and a group or an opener Chrome never reported is `null` rather than
 * absent: the file a model re-reads should differ only where the tab did.
 */
function renderTab(tab: TabEntry): string {
	return `${JSON.stringify(
		{
			id: tab.id,
			windowId: tab.windowId,
			index: tab.index,
			url: tab.url,
			title: tab.title,
			active: tab.active,
			status: tab.status,
			groupId: tab.groupId,
			openerTabId: tab.openerTabId,
			icon: tab.icon,
		},
		null,
		2,
	)}\n`
}

/**
 * `cpuinfo`, in the shape `/proc/cpuinfo` has: one block per logical processor, `key : value`.
 *
 * The values are what a browser page may know — how many logical cores there are, and the
 * platform from the user agent. The trailing note is deliberate: `cpu MHz` and `cache size` are
 * absent rather than invented, and saying so once stops a reader concluding the file is broken.
 */
function renderCpuinfo(): string {
	const cores = Math.max(1, Math.min(context.hardwareConcurrency ?? 1, 64))
	const platform = context.versions?.platform ?? 'unknown'
	const lines: string[] = []
	for (let index = 0; index < cores; index += 1) {
		lines.push(`processor\t: ${index}`)
		lines.push(`model name\t: ${platform}`)
		lines.push(`cpu cores\t: ${cores}`)
		lines.push('')
	}
	lines.push('# A browser page can see the core count and the platform, and nothing else.')
	lines.push('# Vendor, clock speed and cache size are not exposed, so they are left out rather')
	lines.push('# than guessed.')
	return `${lines.join('\n')}\n`
}

/** `version`, in the shape `/proc/version` has: who, what version, on what. */
function renderVersion(): string {
	const version = context.versions
	if (!version) return `${SYSTEM_NAME} (version not reported)\n`
	return `${SYSTEM_NAME} ${version.extension} on ${version.browser}, ${version.platform}\n`
}

/* --------------------------------------------------------------------- chats */

const CHAT_ROOT = '/var/chats'

async function chatEntries(dir: string): Promise<ProviderEntry[]> {
	if (dir === CHAT_ROOT) {
		// The index changed when the newest chat did.
		const at = (context.chats ?? []).reduce((newest, chat) => Math.max(newest, chat.lastMessageAt), 0)
		return [{ name: 'index.md', kind: 'file', text: chatIndex(), mode: 0o440, at }]
	}
	const segment = dir.slice(CHAT_ROOT.length + 1)
	if (!dir.startsWith(`${CHAT_ROOT}/`) || segment.includes('/')) return []
	// The directory is named by the id's path segment, not by the id: `chat_` is a log prefix.
	if (segment !== (context.conversationId ? chatSegment(context.conversationId) : undefined)) return []

	const conversation = context.conversation
	if (!conversation) return []
	// Both files are views of the conversation record, so they changed when it did.
	const entries: ProviderEntry[] = [
		{
			name: 'transcript.md',
			kind: 'file',
			text: renderTranscript(conversation),
			mode: 0o440,
			at: conversation.updatedAt,
		},
	]
	if (conversation.summary) {
		entries.push({
			name: 'summary.md',
			kind: 'file',
			text: conversation.summary.text,
			mode: 0o440,
			at: conversation.summary.createdAt,
		})
	}
	return entries
}

function chatIndex(): string {
	const chats = context.chats ?? []
	if (chats.length === 0) return '# Chats\n\nNo stored chats yet.\n'
	const lines = chats.map(
		(chat) =>
			`- ${new Date(chat.lastMessageAt).toISOString().slice(0, 10)} — ${chat.title || '(untitled)'} — ${chatSegment(chat.id)} — ${chat.messageCount} messages`,
	)
	return `# Chats\n\nThe name after the title is the directory under /var/chats.\n\n${lines.join('\n')}\n`
}

/** The chat as markdown, one section per message. */
function renderTranscript(conversation: Conversation): string {
	const lines: string[] = [`# ${conversation.title || '(untitled chat)'}`, '']
	for (const message of conversation.messages) {
		const heading = message.role === 'user' ? 'User' : message.role === 'assistant' ? 'Assistant' : 'System'
		lines.push(`## ${heading} — ${new Date(message.createdAt).toISOString()}`, '')
		for (const part of message.parts) {
			if (part.type === 'text') lines.push(part.text)
			else if (part.type === 'tool-call') lines.push(`_tool ${part.toolName} (${part.state})_`)
			else if (part.type === 'error') lines.push(`_error: ${part.message}_`)
		}
		lines.push('')
	}
	return lines.join('\n')
}
