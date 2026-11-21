import {
	chatSegment,
	BIN_DIR,
	BUILTIN_AGENTS_DIR,
	BUILTIN_SKILLS_DIR,
	CHAT_ROOT,
	LIVE_DIR,
	MEMORY_DIR,
	PAGE_DIR,
	PAGE_LIBRARY,
	PASTE_DIR,
	SYSTEM_PROMPT_FILE,
	SYSTEM_SHARE,
} from '../../core/fs/mounts'
import { renderGroup, renderPasswd } from '../../core/fs/accounts'
import { executableFiles } from '../../core/fs/bin/executables'
import { renderFrontmatter } from '../../core/fs/frontmatter'
import { SYSTEM_NAME } from '../../core/fs/system'
import type { MountProviderId } from '../../core/fs/mounts'
import type { ProviderEntry } from '../../core/fs/types'
import type { Conversation, PageSnapshot } from '../../core/types'
import type { ChatHeader } from '../../core/log/events'
import { foldChat } from '../../core/log/fold'
import { renderChatJsonl } from '../../core/log/jsonl'
import { liveMemories, normalizeMemoryDocument } from '../../core/memory'
import { builtInAgentFiles, builtInSkillFiles, builtInSystemPrompt } from '../../builtin'
import { allPages } from '../database'
import { listChatHeaders, readChatRows } from '../db/chats'
import { readMemoryDocument } from '../db/kv'
import { attachmentSegments, librarySegments, renderPageDocument, slugify } from '../../core/fs/library'
import { LIVE_TAB_FILE, liveFileName, renderLiveDocument, renderLiveTabDocument } from '../../core/fs/live'
import { sameDocument } from '../../core/page-url'
import { currentPageTab, readLivePage } from '../browser'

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
		case 'pages':
			return pagesEntries(dir)
		case 'memory':
			return memoryEntries(dir)
		case 'skills':
			return skillsEntries(dir)
		case 'agents':
			return agentsEntries(dir)
		case 'system':
			return systemEntries(dir)
		case 'live':
			return liveEntries(dir)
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

/**
 * `/var/chats` and everything below it, read from the chat log.
 *
 * Every stored chat has a directory — not just the open one — and every file in it is a view
 * of the database rather than a copy: `history.jsonl` is the log itself, `transcript.md` is the
 * fold of it, and `pages/` and `pastes/` are the chat's page records. Nothing is written at
 * capture time, so the panel and the explorer cannot disagree about what a chat holds: they
 * read the same rows.
 */
async function chatEntries(dir: string): Promise<ProviderEntry[]> {
	if (!dir.startsWith(CHAT_ROOT)) return []
	const headers = await listChatHeaders()
	if (dir === CHAT_ROOT) {
		// The chat directories themselves are real (they are the shell's working directories);
		// only the index is rendered, because nothing has to be written to keep it current.
		const at = headers.reduce((newest, header) => Math.max(newest, header.updatedAt), 0)
		return [{ name: 'index.md', kind: 'file', text: chatIndex(headers), mode: 0o440, at }]
	}
	const [segment, ...rest] = dir.slice(CHAT_ROOT.length + 1).split('/')
	const header = headers.find((entry) => chatSegment(entry.id) === segment)
	if (!header) return []
	if (rest.length === 0) return chatDirectoryEntries(header)
	if (rest[0] !== PAGE_DIR && rest[0] !== PASTE_DIR) return []
	return attachmentEntries(header.id, rest)
}

/**
 * The files of one chat.
 *
 * None of them is rendered here. `ls` needs a name, a mode and a date, and both documents come
 * from the same log: producing them for a listing would fold a whole chat every time a directory
 * is listed — which is once per keystroke in the shell, and once per click in the explorer. So
 * each states what it can (the log's size is exact, because the writer counts its lines) and
 * renders when someone actually reads it.
 */
function chatDirectoryEntries(header: ChatHeader): ProviderEntry[] {
	const entries: ProviderEntry[] = [
		{
			name: 'history.jsonl',
			kind: 'file',
			mode: 0o440,
			at: header.updatedAt,
			size: header.bytes,
			read: async () => renderChatJsonl(await readChatRows(header.id)),
		},
		{
			name: 'transcript.md',
			kind: 'file',
			mode: 0o440,
			at: header.updatedAt,
			read: async () => {
				const rows = await readChatRows(header.id)
				return renderTranscript(
					foldChat(
						header,
						rows.map((row) => row.event),
					),
				)
			},
		},
	]
	if (header.summary) {
		// The summary is already a string on the header, so it is cheaper to hand over than to defer.
		entries.push({
			name: 'summary.md',
			kind: 'file',
			text: header.summary.text,
			mode: 0o440,
			at: header.summary.createdAt,
		})
	}
	entries.push({ name: PAGE_DIR, kind: 'dir' }, { name: PASTE_DIR, kind: 'dir' })
	return entries
}

/**
 * One chat's attachments, at any depth below `pages/` or `pastes/`.
 *
 * A capture is named by the address it came from, so its directories are the host and the URL's
 * path. They are rendered on demand rather than created: nothing is stored for them, and a page
 * that leaves the chat takes its directories with it.
 */
async function attachmentEntries(conversationId: string, dir: readonly string[]): Promise<ProviderEntry[]> {
	const pages = (await allPages()).filter((page) => page.conversationId === conversationId)
	return treeEntries(
		pages.map((page) => ({ segments: attachmentSegments(page), file: pageFileEntry(page) })),
		dir,
	)
}

/** What every attachment file has, whatever it is named: its mode, its date, its size and its text. */
function pageFileEntry(page: PageSnapshot): Omit<ProviderEntry, 'name' | 'kind'> {
	return {
		mode: 0o440,
		at: page.capturedAt,
		// The record's own size; the frontmatter adds a line or two on top.
		size: page.totalChars,
		read: async () => renderPageDocument(page),
	}
}

/** A file a projection renders, named by its path below the projection's root. */
interface RenderedFile {
	/** The path below the root, e.g. `pages/example.com/index-20261119-124007.md`. */
	segments: string[]
	file: Omit<ProviderEntry, 'name' | 'kind'>
}

/**
 * The children of one directory, out of a set of files a projection renders.
 *
 * A projection holds paths, while a listing asks for one level of them: a name that no file under
 * `dir` ends at is a directory, unique by name, and the rest are the files. That is what makes a
 * nested projection (`pages/<host>/<path>.md`) cost the same as the flat one it replaced — the
 * listing never builds a directory, it only names the ones the paths already imply.
 */
function treeEntries(files: readonly RenderedFile[], dir: readonly string[]): ProviderEntry[] {
	const matches = new Map<string, ProviderEntry>()
	const directories = new Set<string>()
	for (const { segments, file } of files) {
		if (segments.length <= dir.length) continue
		if (dir.some((name, index) => segments[index] !== name)) continue
		const name = segments[dir.length]
		if (name === undefined) continue
		if (segments.length === dir.length + 1) matches.set(name, { ...file, name, kind: 'file' })
		else directories.add(name)
	}
	return [...[...directories].map((name): ProviderEntry => ({ name, kind: 'dir' })), ...matches.values()]
}

function chatIndex(headers: ChatHeader[]): string {
	if (headers.length === 0) return '# Chats\n\nNo stored chats yet.\n'
	const lines = headers.map(
		(header) =>
			`- ${new Date(header.lastMessageAt).toISOString().slice(0, 10)} — ${header.title || '(untitled)'} — ${chatSegment(header.id)} — ${header.messageCount} messages`,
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

/* ------------------------------------------------------------------- library */

/**
 * The shared page library: every capture any chat holds, one file each, nested by address.
 *
 * The path is the one the chat uses without its `pages` directory, so `example.com/pricing-…md`
 * reads the same in both trees and a document's identity never depends on which chat found it.
 * Two chats that captured one page in the same second hold the same path, which is one file.
 */
async function pagesEntries(dir: string): Promise<ProviderEntry[]> {
	if (dir !== PAGE_LIBRARY && !dir.startsWith(`${PAGE_LIBRARY}/`)) return []
	const pages = (await allPages()).filter((page) => page.kind !== 'paste')
	return treeEntries(
		pages.map((page) => ({ segments: librarySegments(page), file: pageFileEntry(page) })),
		dir.slice(PAGE_LIBRARY.length).split('/').filter(Boolean),
	)
}

/* ------------------------------------------------------------------- live pages */

/**
 * The open chat's pages as they are right now, plus the page on screen.
 *
 * A page block is frozen at capture, so the page as it is *today* is a file here rather than
 * a rewriting of a turn. The listing costs nothing: names come from the records, and the text
 * is produced only when someone opens the file — which is when the tab has to be asked.
 *
 * `tab.md` is the second question: "the page in front of me, now". It is a different document
 * as soon as the user follows a link, so it is named by the tab rather than by a handle, and
 * it is absent when the tab on screen is already one the chat holds — there, its own handle
 * file is the answer, and two names for one page would invite a second read.
 *
 * A file whose tab is gone still reads. It falls back to the capture and says `live: false`
 * in its frontmatter, because a race between a question and a navigation must not leave the
 * model with nothing — and a stale answer that says it is stale is the honest one.
 */
async function liveEntries(dir: string): Promise<ProviderEntry[]> {
	const conversationId = context.conversationId
	if (!conversationId || dir !== LIVE_DIR) return []
	const pages = (await allPages()).filter((page) => page.conversationId === conversationId && page.kind !== 'paste')
	const entries = pages.map((page): ProviderEntry => ({
		name: liveFileName(page.handle),
		kind: 'file',
		mode: 0o440,
		// Nothing is counted without producing it: the text only exists once the tab answers.
		size: 0,
		read: async () => {
			const live = await readLivePage(page.url)
			return renderLiveDocument(
				page,
				live ? { markdown: live.page.markdown, title: live.page.title, readAt: live.readAt } : null,
			)
		},
	}))

	const tab = await currentPageTab()
	if (tab && !pages.some((page) => sameDocument(page.url, tab.url))) {
		entries.push({
			name: LIVE_TAB_FILE,
			kind: 'file',
			mode: 0o440,
			size: 0,
			read: async () => {
				const live = await readLivePage(tab.url)
				return renderLiveTabDocument(
					tab,
					live ? { markdown: live.page.markdown, title: live.page.title, readAt: live.readAt } : null,
				)
			},
		})
	}
	return entries
}

/* -------------------------------------------------------------------- memory */

/**
 * Memory as files, one per live item.
 *
 * Read-only, and read from its own row rather than from `memoryStore`: the explorer is a page
 * of its own and never calls `initMemory`, and a projection that only worked in the panel would
 * be empty in the one place a user goes to check it.
 */
async function memoryEntries(dir: string): Promise<ProviderEntry[]> {
	if (dir !== MEMORY_DIR) return []
	const document = normalizeMemoryDocument(await readMemoryDocument(), Date.now())
	return liveMemories(document.items).map((item) => ({
		name: `${slugify(item.title || item.text, 40)}-${item.id.replace(/^mem_/, '')}.md`,
		kind: 'file',
		text: renderFrontmatter(
			{
				title: item.title || '',
				mode: item.mode,
				updated: new Date(item.updatedAt).toISOString(),
			},
			item.text,
		),
		mode: 0o440,
		at: item.updatedAt,
	}))
}

/* -------------------------------------------------------------------- system */

/**
 * The shared system prompt, as one file at `/usr/share`.
 *
 * It is the text every request starts with, so the user can read exactly what the model is told
 * before any agent says a word — Settings → Context links here instead of printing it on a card,
 * for the same reason the agent rows do. Dated by the build, like an agent: it ships with the
 * extension and no user action changes it.
 */
function systemEntries(dir: string): ProviderEntry[] {
	if (dir !== SYSTEM_SHARE) return []
	const at = context.installedAt ?? 0
	return [
		{
			name: SYSTEM_PROMPT_FILE,
			kind: 'file',
			text: builtInSystemPrompt,
			mode: 0o444,
			at,
			size: builtInSystemPrompt.length,
		},
	]
}

/* -------------------------------------------------------------------- agents */

/**
 * The agents that ship with the extension, as one markdown file each.
 *
 * Rendered from the bundle at `/usr/share/.agents`, which is where a user looks for them and
 * what Settings links to: an agent's instructions are content, so the page that lists an agent
 * opens its file rather than printing the paragraph a second time. Dated by the build, like
 * `/bin` — an agent ships with the extension and no user action changes one.
 */
function agentsEntries(dir: string): ProviderEntry[] {
	if (dir !== BUILTIN_AGENTS_DIR) return []
	const at = context.installedAt ?? 0
	return builtInAgentFiles.map((file) => ({
		name: file.name,
		kind: 'file',
		text: file.text,
		mode: 0o444,
		at,
		size: file.text.length,
	}))
}

/* -------------------------------------------------------------------- skills */

/**
 * The skills that ship with the extension, as the files the catalogue names.
 *
 * A built-in skill has to be *readable by the model* — the block prints a path and the shell
 * opens it — so it cannot live in the user's data directory. `/usr/share/skills` is where a
 * Linux package puts exactly this, and it is rendered from the bundle rather than
 * stored: nothing is written, so the tree and the panel cannot disagree about what a skill says.
 *
 * Dated by the build, like `/bin`: a skill ships with the extension, and no user action changes
 * one. A reference beside the `SKILL.md` lists at the same depth it does in a user's directory,
 * so `ls -l` reads the same in both.
 */
function skillsEntries(dir: string): ProviderEntry[] {
	if (dir !== BUILTIN_SKILLS_DIR && !dir.startsWith(`${BUILTIN_SKILLS_DIR}/`)) return []
	const at = context.installedAt ?? 0
	const files = builtInSkillFiles.map((file) => ({
		segments: [file.skillId, ...file.name.split('/')],
		file: { text: file.text, mode: 0o444, at, size: file.text.length },
	}))
	return treeEntries(files, dir.slice(BUILTIN_SKILLS_DIR.length).split('/').filter(Boolean))
}
