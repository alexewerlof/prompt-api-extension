import { chatSegment, describeMounts, HOME, MOUNTS, PAGE_LIBRARY, SCRATCH } from '../../core/fs/mounts'
import { renderGroup, renderPasswd } from '../../core/fs/accounts'
import { SYSTEM_NAME } from '../../core/fs/system'
import { parseSettingsForDisplay } from './redact'
import type { MountProviderId } from '../../core/fs/mounts'
import type { ProviderEntry } from '../../core/fs/types'
import type { AppSettings, Conversation } from '../../core/types'
import type { ConversationMeta } from '../database'
import { settingsStore } from '../settings'

/**
 * The files a mount renders instead of storing.
 *
 * A projection, not a copy: `/etc/local-browser-ai` is read out of the settings document and
 * `/etc/passwd` out of the account table on every read, and a chat's transcript out of the
 * conversation record. Nothing here is written back, which is why these mounts can never drift
 * from the thing they describe — and why `transcript.md` costs nothing to keep current while a
 * run streams a token at a time.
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
	/** Storage figures for `/proc/mounts`: already formatted, because this layer renders strings. */
	storage?: { used: string; available: string }
	/** What `/proc/version` and `/proc/cpuinfo` report. */
	versions?: { extension: string; browser: string; platform: string }
	/** Logical cores, for `/proc/cpuinfo`. A browser may report none. */
	hardwareConcurrency?: number
	/** When this build first ran: the age of every file that ships with it. `0` when unknown. */
	installedAt?: number
	/** When the browser session started, for `/proc/cpuinfo`. `0` when the worker never saw it. */
	startedAt?: number
	/** Overrides the settings document, for tests. */
	settings?: AppSettings
}

let context: FilesystemContext = {}

export function setFilesystemContext(next: FilesystemContext): void {
	context = next
}

export function filesystemContext(): FilesystemContext {
	return context
}

function settings(): AppSettings {
	return context.settings ?? settingsStore.get()
}

/** Entries a mount renders inside `dir`. Empty when it renders nothing there. */
export async function providerEntries(provider: MountProviderId, dir: string): Promise<ProviderEntry[]> {
	switch (provider) {
		case 'settings':
			return settingsEntries(dir)
		case 'accounts':
			return accountsEntries(dir)
		case 'system':
			return systemEntries(dir)
		case 'runtime':
			return runtimeEntries(dir)
		case 'chats':
			return chatEntries(dir)
	}
}

/* ------------------------------------------------------------------ settings */

const SETTINGS_DIR = '/etc/local-browser-ai'

function settingsEntries(dir: string): ProviderEntry[] {
	if (dir !== SETTINGS_DIR) return []
	const view = parseSettingsForDisplay(settings())
	return [
		{ name: 'settings.md', kind: 'file', text: view.general, mode: 0o440 },
		{ name: 'providers.md', kind: 'file', text: view.providers, mode: 0o440 },
		{ name: 'tools.md', kind: 'file', text: view.tools, mode: 0o440 },
		{ name: 'context.md', kind: 'file', text: view.context, mode: 0o440 },
	]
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

/* -------------------------------------------------------------------- system */

/**
 * The manual.
 *
 * Prompt templates are deliberately absent: they are a composer convenience the user inserts,
 * and the model receives their text as the prompt it was sent. A copy here would invite it to
 * "read the templates" and quote a template back instead of answering.
 */
const SYSTEM_DOC = '/usr/share/doc/local-browser-ai'

function systemEntries(dir: string): ProviderEntry[] {
	if (dir === '/usr/share') return [{ name: 'doc', kind: 'dir' }]
	if (dir === '/usr/share/doc') return [{ name: 'local-browser-ai', kind: 'dir' }]
	if (dir === SYSTEM_DOC) {
		// The manual is part of the build, so it changed when the build arrived.
		const at = context.installedAt ?? 0
		return [
			{ name: 'filesystem.md', kind: 'file', text: FILESYSTEM_DOC, mode: 0o440, at },
			{ name: 'tools.md', kind: 'file', text: TOOLS_DOC, mode: 0o440, at },
		]
	}
	return []
}

const FILESYSTEM_DOC = `# The filesystem

This browser extension gives you a small POSIX-like filesystem. Paths are absolute or relative
to the working directory, which is the directory of the chat you are in. \`~\` means ${HOME}.

Mounts:

${describeMounts()}

Reading \`ls -l\` tells you what you may do. The first column is the mode, the third the owner,
the fourth the group. You are \`lm\` in the group \`agents\`; the user is the owner of the browser
and can do anything. A file you created is owned by you, so you can read and write it.

\`\`\`
drwxrwx--- 2 user agents    0 2026-11-16 10:22 memory      # you may write here
-rw-r----- 1 user agents 1204 2026-11-16 10:20 pricing.md  # read only
lrwxrwxrwx 1 user agents   58 2026-11-16 10:22 p1 -> ${PAGE_LIBRARY}/acme.com-pricing.md
\`\`\`

A symlink is another name for a file; \`cat\` follows it. A file with a link count above 1 has more
than one name, which is how a page can be shared by several chats.

Not every path is stored. \`/etc\`, \`/proc\`, \`/usr/share\`, and the transcript and summary of a
chat are rendered when read, so they are always current and never take up space. Nothing under
them can be written, and a path under \`/proc\` can stop existing between one call and the next.

\`/proc\` is the browser's own state, in the kernel's own names:

- \`/proc/tabs/<id>.json\` — one open tab: its \`url\`, \`title\`, whether it is \`active\` and its \`icon\`. That is metadata only: reading a
page's content still means attaching it.
- \`/proc/mounts\` — every mount, in the six columns \`/proc/mounts\` uses, with the storage left.
  This is where you find the full path of a dot-directory, which \`ls ~\` does not show.
- \`/proc/version\` — the extension and browser versions.
- \`/proc/cpuinfo\` — the logical processor count and the platform.

\`/etc/passwd\` and \`/etc/group\` name the accounts and groups the mode column uses: \`user\` is
the person whose browser this is, \`lm\` is you, and every agent shares the group \`agents\`. Read
them rather than guessing when a mode needs explaining.

\`/tmp\` is emptied every time the browser starts. Use it for scratch that you do not need back;
anything worth keeping belongs in the chat directory or in \`$XDG_DATA\`.

A page added to a chat is a document: \`pages/p1\` in the chat names
\`${PAGE_LIBRARY}/<host>-<slug>-<stamp>.md\`, which is shared by every chat. Read the file when
you want a range of lines, and the handle when the page block names one.
`

const TOOLS_DOC = `# Reading files

Everything is read with the \`shell\` tool: one command line per call, run as \`lm\`.

- \`ls -l /path\` — what is here, with the mode and owner that say what you may do.
- \`cat /path/file\` — a whole file.
- \`head -n 40 /path/file\` — the first lines, and \`tail -n 20\` the last.
- \`grep -n text /path\` — every line containing that text, with its line number. A directory is
  searched recursively, so \`grep -n pricing .\` searches the chat directory.
- \`wc -l /path/file\` — how many lines there are, before you decide how to read them.
- \`help\` — every command, or \`help <command>\` for one.

\`grep\` matches literal text, not patterns. There are no pipes, redirection or globs: pass a path
instead. Nothing you can run changes a file — the shell is read-only.

A page captured from a tab is a markdown file with frontmatter holding its URL and title, and a
chat reaches it through a handle such as \`pages/p1\`. Read the file, not the handle: the handle is
only a name.
`

/* -------------------------------------------------------------------- runtime */

const TABS_DIR = '/proc/tabs'

/** The suffix of one tab's file. A tab is a record, so it is one file, not a little directory. */
const TAB_SUFFIX = '.json'

/**
 * `/proc`: what the browser knows right now.
 *
 * Everything here is generated on read and nothing is stored, which is the contract real `/proc`
 * has — a path can stop existing between one call and the next, and no space is taken by any of
 * it. The names are the kernel's own, so a model that has read `/proc/mounts` or `/proc/cpuinfo`
 * on a Linux machine can read these without a manual.
 *
 * Only facts the extension can actually see appear here. RAM, clock speed and CPU vendor are
 * not available to an extension page, and a plausible-looking wrong number is worse than a
 * missing one — which is what the note at the end of `cpuinfo` says.
 */
async function runtimeEntries(dir: string): Promise<ProviderEntry[]> {
	const installedAt = context.installedAt ?? 0
	if (dir === '/proc') {
		return [
			// `cpuinfo` describes the browser session, so it changed when the browser started;
			// `version` describes the build, so it changed when the build arrived.
			{ name: 'cpuinfo', kind: 'file', text: renderCpuinfo(), mode: 0o440, at: context.startedAt ?? 0 },
			{ name: 'mounts', kind: 'file', text: renderMounts(), mode: 0o440 },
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
 * The mount table, in the kernel's six columns: device, mount point, filesystem type, options,
 * dump, pass.
 *
 * This is the file that tells a model where anything lives — including the dot-directories
 * under `~` that a POSIX listing does not show. `idb` means the contents are stored in
 * IndexedDB and survive; `render` means they are produced on read and cannot be written.
 */
function renderMounts(): string {
	const storage = context.storage
	const rows = MOUNTS.map((mount) => {
		// A mount renders its contents or stores them; `/proc` and the chat root name themselves
		// because one is a kernel filesystem and the other renders a file beside real directories.
		const fstype = mount.fstype ?? (mount.kind === 'virtual' ? 'render' : 'idb')
		const options = [mount.mode & 0o222 ? 'rw' : 'ro']
		if (fstype === 'idb') options.push('shared')
		if (mount.path === SCRATCH) options.push('cleared-on-start')
		// Every stored mount shares one backend, so the figures are the same on each of them and
		// the `shared` option is what says so. Mount options are comma-separated and space-free,
		// so `12 MB` is written `12MB` — a space here would split the row into extra columns.
		if (fstype === 'idb' && storage) {
			options.push(`used=${storage.used.replace(/ /g, '')}`, `avail=${storage.available.replace(/ /g, '')}`)
		}
		return [`local-browser-ai`, mount.path, fstype, options.join(','), '0', '0'].join(' ')
	})
	return `${rows.join('\n')}\n`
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
