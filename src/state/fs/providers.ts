import { chatSegment, describeMounts, HOME, MOUNTS, PAGE_LIBRARY, SCRATCH } from '../../core/fs/mounts'
import { parseSettingsForDisplay } from './redact'
import type { MountProviderId } from '../../core/fs/mounts'
import type { ProviderEntry } from '../../core/fs/types'
import type { AppSettings, Conversation } from '../../core/types'
import type { ConversationMeta } from '../database'
import { settingsStore } from '../settings'

/**
 * The files a mount renders instead of storing.
 *
 * A projection, not a copy: `/etc` is read out of the settings document on every read, and a
 * chat's transcript out of the conversation record. Nothing here is written back, which is why
 * these mounts can never drift from the thing they describe — and why `transcript.md` costs
 * nothing to keep current while a run streams a token at a time.
 */

/**
 * One open tab, as `/proc/tabs` reports it.
 *
 * URL, title and icon only — never content. That is exactly what the `tabs` permission carries,
 * so this claims nothing the app cannot already see.
 */
export interface TabEntry {
	id: number
	url: string
	title: string
	/** The tab is the one open in its window. */
	active: boolean
	/** The page's favicon address, when Chrome reported one. */
	icon?: string
}

export interface FilesystemContext {
	/** The chat the panel is showing. Its directory is the working directory. */
	conversationId?: string
	/** The open chat, for `transcript.md` and `summary.md`. */
	conversation?: Conversation | null
	/** Every stored chat, for the index. */
	chats?: ConversationMeta[]
	/** Every open tab, URL and title only, for `/proc/tabs`. */
	tabs?: ReadonlyArray<TabEntry>
	/** Storage figures for `/proc/mounts`: already formatted, because this layer renders strings. */
	storage?: { used: string; available: string }
	/** What `/proc/version` and `/proc/cpuinfo` report. */
	versions?: { extension: string; browser: string; platform: string }
	/** Logical cores, for `/proc/cpuinfo`. A browser may report none. */
	hardwareConcurrency?: number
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
		return [
			{ name: 'filesystem.md', kind: 'file', text: FILESYSTEM_DOC, mode: 0o440 },
			{ name: 'tools.md', kind: 'file', text: TOOLS_DOC, mode: 0o440 },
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

A symlink is another name for a file; \`read_file\` follows it. A file with a link count above 1
has more than one name, which is how a page can be shared by several chats.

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

\`/tmp\` is emptied every time the browser starts. Use it for scratch that you do not need back;
anything worth keeping belongs in the chat directory or in \`$XDG_DATA\`.

A page added to a chat is a document: \`pages/p1\` in the chat names
\`${PAGE_LIBRARY}/<host>-<slug>-<stamp>.md\`, which is shared by every chat. Read the file when
you want a range of lines, and the handle when the page block names one.
`

const TOOLS_DOC = `# Reading files

\`list_dir\` prints a directory. \`read_file\` reads one file, or a range of lines of it; pass
\`outline: true\` to get just the headings of a markdown file. \`find_in_files\` searches text.
\`write_file\` and \`edit_file\` change files you are allowed to write.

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
	if (dir === '/proc') {
		return [
			{ name: 'cpuinfo', kind: 'file', text: renderCpuinfo(), mode: 0o440 },
			{ name: 'mounts', kind: 'file', text: renderMounts(), mode: 0o440 },
			{ name: 'tabs', kind: 'dir' },
			{ name: 'version', kind: 'file', text: renderVersion(), mode: 0o440 },
		]
	}
	if (dir === TABS_DIR) {
		return (context.tabs ?? []).map((tab) => ({
			name: `${tab.id}${TAB_SUFFIX}`,
			kind: 'file' as const,
			text: renderTab(tab),
			mode: 0o440,
		}))
	}
	return []
}

/** One tab as JSON, pretty-printed so a reader can scan it and `find_in_files` can match a line. */
function renderTab(tab: TabEntry): string {
	return `${JSON.stringify(
		{ id: tab.id, url: tab.url, title: tab.title, active: tab.active, icon: tab.icon ?? null },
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
	if (!version) return 'Local Browser AI (version not reported)\n'
	return `Local Browser AI ${version.extension} on ${version.browser}, ${version.platform}\n`
}

/* --------------------------------------------------------------------- chats */

const CHAT_ROOT = '/var/chats'

async function chatEntries(dir: string): Promise<ProviderEntry[]> {
	if (dir === CHAT_ROOT) {
		return [{ name: 'index.md', kind: 'file', text: chatIndex(), mode: 0o440 }]
	}
	const segment = dir.slice(CHAT_ROOT.length + 1)
	if (!dir.startsWith(`${CHAT_ROOT}/`) || segment.includes('/')) return []
	// The directory is named by the id's path segment, not by the id: `chat_` is a log prefix.
	if (segment !== (context.conversationId ? chatSegment(context.conversationId) : undefined)) return []

	const conversation = context.conversation
	if (!conversation) return []
	const entries: ProviderEntry[] = [
		{ name: 'transcript.md', kind: 'file', text: renderTranscript(conversation), mode: 0o440 },
	]
	if (conversation.summary) {
		entries.push({ name: 'summary.md', kind: 'file', text: conversation.summary.text, mode: 0o440 })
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
