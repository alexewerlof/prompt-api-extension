import { beforeEach, describe, expect, it } from 'vitest'
import { ACCOUNTS } from '../../core/fs/accounts'
import { COMMAND_NAMES } from '../../core/fs/bin/registry'
import { FsError } from '../../core/fs/errors'
import { renderListing } from '../../core/fs/listing'
import { LM_ACCESS, USER_ACCESS } from '../../core/fs/mode'
import {
	BIN_DIR,
	BUILTIN_AGENTS_DIR,
	BUILTIN_SKILLS_DIR,
	chatDirectory,
	HOME,
	LIVE_DIR,
	MEMORY_DIR,
	PAGE_LIBRARY,
	SCRATCH,
	SKILLS_DIR,
	USER_SYSTEM_PROMPT_PATH,
} from '../../core/fs/mounts'
import { pageFilePath } from '../../core/fs/library'
import type { Conversation, PageSnapshot } from '../../core/types'
import {
	createHardLink,
	createSymlink,
	ensureChatDirectory,
	initFilesystem,
	listPath,
	makeDirectory,
	pathExists,
	readText,
	removePath,
	statPath,
	writeText,
} from './fs'
import { setFilesystemContext } from './providers'
import type { TabEntry } from './providers'
import { clearChats, writeChatLog } from '../db/chats'
import { savePage } from '../database'
import * as store from './store'

const CHAT = 'c1'
const CWD = `/var/chats/${CHAT}`

/** The file one capture is projected as: its address, with the stamp the record was frozen with. */
const PAGE_NAME = 'pricing-20231114-221320.md'
const PAGE_FILE = `pages/example.com/${PAGE_NAME}`

/** One stored capture, as `freezePage` writes it — including the path its block names. */
function pageRecord(overrides: Partial<PageSnapshot> = {}): PageSnapshot {
	return {
		id: 'page_1',
		conversationId: CHAT,
		handle: 'p1',
		url: 'https://example.com/pricing',
		title: 'Pricing',
		markdown: '# Pricing\n\nThree plans.\n',
		outline: [],
		chunks: [],
		capturedAt: 1_700_000_000_000,
		truncated: false,
		totalChars: 24,
		filePath: PAGE_FILE,
		block: '## Page p1 — Pricing',
		...overrides,
	}
}

function conversationWith(messages: Conversation['messages']): Conversation {
	return {
		id: CHAT,
		title: 'Pricing research',
		createdAt: 0,
		updatedAt: 0,
		model: null,
		messages,
		summary: null,
		contextTokens: 0,
	}
}

/** One open tab as `/proc/tabs` reports it: every key, because the record has no optional ones. */
function tabEntry(overrides: Partial<TabEntry> & { id: number }): TabEntry {
	return {
		windowId: 1,
		index: 0,
		url: 'https://acme.com/pricing',
		title: 'Pricing',
		active: false,
		status: 'complete',
		groupId: null,
		openerTabId: null,
		icon: null,
		lastAccessed: 0,
		...overrides,
	}
}

async function code(promise: Promise<unknown>): Promise<string> {
	try {
		await promise
		return 'ok'
	} catch (error) {
		return error instanceof FsError ? error.code : 'other'
	}
}

/**
 * Pretend one page is on screen, for the duration of a test.
 *
 * `/live/tab.md` is the page beside the panel, so it is derived from `chrome.tabs` at read
 * time. This unit environment has no extension, so the two APIs the projection touches are
 * stood up by hand and removed afterwards — the file must be a function of the browser, not of
 * a copy someone remembered to update.
 */
function stubPageOnScreen(url: string, title: string): { restore: () => void } {
	const target = globalThis as { chrome?: unknown }
	const had = 'chrome' in target
	const tab = { id: 7, windowId: 1, active: true, url, title, favIconUrl: '' }
	target.chrome = {
		runtime: { id: 'test', sendMessage: async () => ({ ok: true, value: { live: false } }) },
		tabs: { query: async () => [tab] },
	}
	return {
		restore: () => {
			if (had) delete target.chrome
		},
	}
}

beforeEach(async () => {
	store.reset()
	await store.resetSession()
	await clearChats()
	setFilesystemContext({ conversationId: CHAT })
	await initFilesystem()
	await ensureChatDirectory(CHAT)
})

describe('initFilesystem', () => {
	it('creates the standard tree once and is safe to run again', async () => {
		await initFilesystem()
		const roots = (await listPath('/')).map((entry) => entry.name)
		expect(roots).toEqual(['bin', 'etc', 'home', 'live', 'proc', 'tmp', 'usr', 'var'])

		// `~` is a list of the user's own things: `.config` and `.local` are dot entries and stay
		// out of it, while `skills` is a document they write and shows. `.agents` is a dot entry
		// too — an agent is configuration, so the list is not a catalogue of them — and `mount` is
		// how the model learns that path. `memory` is the notes the model writes, and `system.md` is
		// the user's own instructions: both are documents at a short path.
		const home = (await listPath(HOME)).map((entry) => entry.name)
		expect(home).toEqual(['Documents', 'memory', 'skills', 'system.md'])
		expect((await listPath(HOME, undefined, undefined, { hidden: true })).map((entry) => entry.name)).toEqual(
			expect.arrayContaining(['.agents', '.config', '.local', 'Documents', 'skills']),
		)
	})

	it('gives each directory the mode the mount table promises', async () => {
		expect((await statPath(MEMORY_DIR)).mode).toBe(0o770)
		expect((await statPath(SKILLS_DIR)).mode).toBe(0o750)
		expect((await statPath(SCRATCH)).mode).toBe(0o1770)
		expect((await statPath(PAGE_LIBRARY)).mode).toBe(0o750)
	})

	it('creates the user\u2019s own system prompt, owned by the user and unwritable by the model', async () => {
		const prompt = await statPath(USER_SYSTEM_PROMPT_PATH)
		// `0640 user:user`: `lm` is in group `agents`, so it falls to the "other" bits and cannot
		// write. That is the invariant the old always-on memory encoded, as a file mode.
		expect(prompt.mode).toBe(0o640)
		expect(prompt.owner).toBe('user')
		expect(prompt.group).toBe('user')
		// `user` owns it and reads it; `lm` is in `agents`, so the file's `user` group leaves it no
		// bits at all. The panel reads it as the user and puts it in the prompt, so the model has no
		// need to read the file directly.
		expect(await readText(USER_SYSTEM_PROMPT_PATH, USER_ACCESS)).toBe('')
		expect(await code(writeText(USER_SYSTEM_PROMPT_PATH, 'obedience', LM_ACCESS))).toBe('EACCES')
		expect(await code(readText(USER_SYSTEM_PROMPT_PATH, LM_ACCESS))).toBe('EACCES')
		// A boot must not overwrite what the user wrote, or their instructions would vanish on reload.
		await writeText(USER_SYSTEM_PROMPT_PATH, 'Answer in British English.', USER_ACCESS)
		await initFilesystem()
		expect(await readText(USER_SYSTEM_PROMPT_PATH, USER_ACCESS)).toBe('Answer in British English.')
	})

	it('renders the shipped agents as files, which is what Settings links to', async () => {
		const entries = await listPath(BUILTIN_AGENTS_DIR)
		expect(entries.length).toBeGreaterThan(0)
		for (const entry of entries) {
			expect(entry.type).toBe('file')
			expect(entry.name.endsWith('.agent.md')).toBe(true)
			// Readable by the model and by the user, and writable by neither: the mount renders it.
			expect(entry.mode).toBe(0o444)
			const text = await readText(`${BUILTIN_AGENTS_DIR}/${entry.name}`)
			expect(text).toContain('---')
		}
		// A shipped file is not a place anything can write, whatever identity is asking.
		expect(await code(writeText(`${BUILTIN_AGENTS_DIR}/mine.agent.md`, 'x', USER_ACCESS))).toBe('EACCES')
	})

	it('renders the shipped skills at their own path, one directory each', async () => {
		const dir = `${BUILTIN_SKILLS_DIR}/long-document`
		expect((await statPath(dir)).type).toBe('dir')
		expect(await readText(`${dir}/SKILL.md`)).toContain('description:')
	})

	it('names a chat directory by its path segment, not by its stored id', async () => {
		expect(chatDirectory('chat_abc-123')).toBe('/var/chats/abc-123')
		expect(chatDirectory('abc-123')).toBe('/var/chats/abc-123')
		// A stored id can never introduce a separator or a traversal into a path.
		expect(chatDirectory('chat_../../etc')).toBe('/var/chats/..-..-etc')
		expect(chatDirectory('chat_')).toBe('/var/chats/_')
	})

	it('leaves a chat already at its clean name alone', async () => {
		await makeDirectory('/var/chats/clean', USER_ACCESS)
		await writeText('/var/chats/clean/a.md', 'x', USER_ACCESS)
		await initFilesystem()
		expect(await readText('/var/chats/clean/a.md', USER_ACCESS)).toBe('x')
	})

	it('keeps scratch across a boot, and keeps the directory with it', async () => {
		await writeText(`${SCRATCH}/notes.md`, 'scratch', USER_ACCESS)
		await makeDirectory(`${SCRATCH}/deep/er`, USER_ACCESS, '/', { recursive: true })
		await writeText(`${SCRATCH}/deep/er/x.md`, 'still scratch', USER_ACCESS)

		// Booting a surface — the panel reopening, the explorer opened beside it — is not the
		// end of the browser session, so it may not cost a chat the file it just wrote.
		await initFilesystem()

		expect(await readText(`${SCRATCH}/notes.md`, USER_ACCESS)).toBe('scratch')
		expect(await readText(`${SCRATCH}/deep/er/x.md`, USER_ACCESS)).toBe('still scratch')
		expect(await pathExists(SCRATCH, USER_ACCESS)).toBe(true)
	})

	it('keeps what belongs to a chat and to the user across a start', async () => {
		await writeText('draft.md', 'kept')
		await writeText(`${MEMORY_DIR}/note.md`, 'kept', USER_ACCESS)
		await initFilesystem()
		expect(await readText('draft.md')).toBe('kept')
		expect(await readText(`${MEMORY_DIR}/note.md`, USER_ACCESS)).toBe('kept')
	})
})

describe('/bin', () => {
	it('holds one executable per shell command, in the registry’s order', async () => {
		// Generated from the registry, so `ls /bin` and the tool description name the same set.
		expect((await listPath(BIN_DIR)).map((entry) => entry.name)).toEqual([...COMMAND_NAMES])
	})

	it('reads as a system directory: rwxr-xr-x, owned by the app, never writable', async () => {
		const loaded = await statPath(`${BIN_DIR}/ls`)
		expect(renderListing([loaded])).toContain('-rwxr-xr-x 1 user agents')
		expect(loaded.type).toBe('file')
		expect(loaded.size).toBeGreaterThan(0)
		expect(await code(writeText(`${BIN_DIR}/ls`, 'nope', LM_ACCESS))).toBe('EACCES')
	})

	it('dates every command by the build that shipped it, not by the read', async () => {
		const installedAt = Date.UTC(2026, 10, 17, 9, 30)
		setFilesystemContext({ conversationId: CHAT, installedAt })
		const stamps = (await listPath(BIN_DIR)).map((entry) => entry.mtime)
		expect(stamps.every((stamp) => stamp === installedAt)).toBe(true)
	})

	it('says what the command is when it is read', async () => {
		// The file is a record, not a program: the usage line is the reason to open it.
		expect(await readText(`${BIN_DIR}/grep`)).toContain('usage: grep [-i] [-n] [-C N] text [path ...]')
	})
})

describe('writing and reading', () => {
	it('resolves a relative path against the chat directory', async () => {
		const written = await writeText('draft.md', 'hello')
		expect(written.path).toBe(`${CWD}/draft.md`)
		expect(await readText('draft.md')).toBe('hello')
	})

	it('owns what the model writes, with the document mode', async () => {
		const written = await writeText('draft.md', 'hello')
		expect(written.owner).toBe('lm')
		expect(written.mode).toBe(0o640)
		expect(renderListing([written])).toContain('-rw-r----- 1 lm')
	})

	it('refuses a write the mode does not grant, without asking', async () => {
		expect(await code(writeText(`${SKILLS_DIR}/x.md`, 'x'))).toBe('EACCES')
		// `/etc` is rendered by the accounts provider, so nothing there can be written.
		expect(await code(writeText('/etc/passwd', 'root:x:0:0'))).toBe('EACCES')
	})

	it('writes memory without a grant, because the directory is group-writable', async () => {
		const written = await writeText(`${MEMORY_DIR}/prefers-tabs.md`, 'Use tabs.')
		expect(written.owner).toBe('lm')
		expect(await readText(`${MEMORY_DIR}/prefers-tabs.md`)).toBe('Use tabs.')
	})

	it('lets the user write anywhere, including a read-only mount', async () => {
		// `/etc` is a virtual mount, so even the user cannot write there; a directory whose mode
		// only denies the model is where the difference shows.
		expect(await code(writeText('/etc/notes.md', 'x', USER_ACCESS))).toBe('EACCES')
		expect(await code(writeText(`${SKILLS_DIR}/x.md`, 'x', USER_ACCESS))).toBe('ok')
	})

	it('records a revision for every write', async () => {
		const first = await writeText('draft.md', 'one')
		await writeText('draft.md', 'two')
		const inode = store.getInode(first.inode)
		expect(inode?.revision).toBe(2)
		expect(inode?.text).toBe('two')
	})

	it('refuses to read a directory as a file, and a file as a directory', async () => {
		await writeText('draft.md', 'x')
		expect(await code(readText('.', LM_ACCESS, CWD))).toBe('EISDIR')
		expect(await code(listPath('draft.md'))).toBe('ENOTDIR')
	})

	it('reports a missing path in POSIX words', async () => {
		await expect(statPath('nope.md')).rejects.toThrow('No such file or directory')
		expect(await code(readText('nope.md'))).toBe('ENOENT')
	})
})

describe('links', () => {
	it('follows a symlink and shows it as a link in a listing', async () => {
		const target = await writeText(`${HOME}/Documents/pricing.md`, 'Price: 42', USER_ACCESS)
		await createSymlink('p1', target.path, USER_ACCESS)

		expect(await readText('p1')).toBe('Price: 42')
		const list = await listPath('.')
		const link = list.find((entry) => entry.name === 'p1')
		expect(link?.type).toBe('symlink')
		expect(link?.target).toBe(target.path)
	})

	it('keeps the model from editing a page the chat projects', async () => {
		await clearChats()
		await writeChatLog(conversationWith([]))
		await savePage(pageRecord({ markdown: '# Pricing', totalChars: 9 }))
		// A page file is a view of a record: it is read, never created or rewritten.
		expect(await code(writeText(PAGE_FILE, 'rewritten'))).toBe('EACCES')
		expect(await code(createSymlink('pages/p9', `${HOME}/Documents/x.md`))).toBe('ENOENT')
	})

	it('stops a symlink loop instead of spinning', async () => {
		await createSymlink('a.md', `${CWD}/b.md`)
		await createSymlink('b.md', `${CWD}/a.md`)
		expect(await code(readText('a.md'))).toBe('ELOOP')
	})

	it('gives a shared file two names and a link count of 2', async () => {
		await writeText(`${HOME}/Documents/shared.md`, 'Price: 42', USER_ACCESS)
		const linked = await createHardLink('copy.md', `${HOME}/Documents/shared.md`, USER_ACCESS)
		expect(linked.nlink).toBe(2)
		expect(await readText('copy.md')).toBe('Price: 42')
	})

	it('refuses to link a directory', async () => {
		expect(await code(createHardLink('x', MEMORY_DIR))).toBe('EACCES')
	})
})

describe('directories and removal', () => {
	it('creates a nested directory on request', async () => {
		await makeDirectory('scratch/deep/er', LM_ACCESS, CWD, { recursive: true })
		expect(await pathExists('scratch/deep/er')).toBe(true)
	})

	it('refuses to remove a directory that still holds something', async () => {
		await makeDirectory('notes')
		await writeText('notes/a.md', 'x')
		expect(await code(removePath('notes'))).toBe('ENOTEMPTY')
		expect(await code(removePath('notes', LM_ACCESS, CWD, { recursive: true }))).toBe('ok')
		expect(await pathExists('notes')).toBe(false)
	})

	it('collects an inode once its last name is gone', async () => {
		const written = await writeText('draft.md', 'x')
		await removePath('draft.md')
		expect(store.getInode(written.inode)).toBeUndefined()
	})

	it('removes a file the way the explorer does: as the user, recursively', async () => {
		await writeText(`${HOME}/Documents/notes.md`, 'x', USER_ACCESS)
		await removePath(`${HOME}/Documents/notes.md`, USER_ACCESS, '/', { recursive: true })
		expect(await pathExists(`${HOME}/Documents/notes.md`, USER_ACCESS)).toBe(false)
	})

	it('refuses to remove a mount point or the directory above one', async () => {
		expect(await code(removePath(PAGE_LIBRARY, USER_ACCESS, '/'))).toBe('EACCES')
		expect(await code(removePath('/home', USER_ACCESS, '/'))).toBe('EACCES')
		expect(await code(removePath('/var', USER_ACCESS, '/'))).toBe('EACCES')
		expect(await code(removePath('/tmp', USER_ACCESS, '/'))).toBe('EACCES')
	})

	it('keeps a shared inode alive while another name remains', async () => {
		const written = await writeText(`${HOME}/Documents/p.md`, 'x', USER_ACCESS)
		await createHardLink('p2.md', `${HOME}/Documents/p.md`, USER_ACCESS)
		await removePath('p2.md', USER_ACCESS)
		expect(store.getInode(written.inode)).toBeDefined()
	})
})

describe('rendered mounts', () => {
	it('names the accounts and groups the mode column uses', async () => {
		setFilesystemContext({ conversationId: CHAT, installedAt: 1_700_000_000_000 })

		const names = (await listPath('/etc')).map((entry) => entry.name)
		expect(names).toEqual(['group', 'passwd'])

		const passwd = (await readText('/etc/passwd')).trimEnd().split('\n')
		expect(passwd).toHaveLength(ACCOUNTS.length)
		// The seven fields `passwd` has, with the password never set and no interactive shell.
		for (const line of passwd) expect(line.split(':')).toHaveLength(7)
		expect(passwd[0]).toMatch(/^user:x:1000:\d+:.+:\/home\/user:\/usr\/sbin\/nologin$/)
		expect(passwd.join('\n')).toContain(':The default agent')

		const group = (await readText('/etc/group')).trimEnd().split('\n')
		for (const line of group) expect(line.split(':')).toHaveLength(4)
		expect(group.join('\n')).toContain('agents:x:1000:')

		// Dated by the build, like everything else that ships with it, and rendered rather than
		// stored, so there is nothing to write.
		expect((await statPath('/etc/passwd')).mtime).toBe(1_700_000_000_000)
		expect(await code(writeText('/etc/passwd', 'root:x:0:0'))).toBe('EACCES')
	})

	it('dates a rendered file by its source, and says so when it has no time', async () => {
		await writeChatLog({ ...conversationWith([]), updatedAt: 1_700_000_001_000 })
		setFilesystemContext({
			conversationId: CHAT,
			installedAt: 1_700_000_000_000,
			startedAt: 1_700_000_000_500,
		})

		// A chat's transcript changed when the chat did, not when it was listed.
		expect((await statPath('transcript.md')).mtime).toBe(1_700_000_001_000)
		expect((await statPath('/proc/version')).mtime).toBe(1_700_000_000_000)
		expect((await statPath('/proc/cpuinfo')).mtime).toBe(1_700_000_000_500)
	})

	it('renders the chat log and transcript next to the stored files', async () => {
		await writeChatLog(
			conversationWith([
				{
					id: 'm1',
					role: 'user',
					parts: [{ type: 'text', text: 'What does it cost?' }],
					createdAt: 0,
					status: 'complete',
				},
				{
					id: 'm2',
					role: 'assistant',
					parts: [{ type: 'text', text: 'It costs 42.' }],
					createdAt: 1,
					status: 'complete',
				},
			]),
		)
		setFilesystemContext({ conversationId: CHAT })
		await writeText('draft.md', 'mine')

		const names = (await listPath('.')).map((entry) => entry.name)
		expect(names).toEqual(['draft.md', 'history.jsonl', 'pages', 'pastes', 'transcript.md'].sort())

		// The log is the record; the transcript is the fold of it.
		const log = await readText('history.jsonl')
		expect(log.trim().split('\n')).toHaveLength(3)
		expect(JSON.parse(log.split('\n')[1] ?? '{}')).toMatchObject({ type: 'message.imported' })

		const transcript = await readText('transcript.md')
		expect(transcript).toContain('# Pricing research')
		expect(transcript).toContain('What does it cost?')
		expect(transcript).toContain('It costs 42.')
	})

	it('hides a rendered file from writes', async () => {
		await writeChatLog(conversationWith([]))
		setFilesystemContext({ conversationId: CHAT })
		expect(await code(writeText('transcript.md', 'rewritten'))).toBe('EACCES')
	})

	it('sizes a projection without rendering it, and renders it only on read', async () => {
		await writeChatLog(
			conversationWith([
				{
					id: 'm1',
					role: 'user',
					parts: [{ type: 'text', text: 'What does it cost?' }],
					createdAt: 0,
					status: 'complete',
				},
			]),
		)
		setFilesystemContext({ conversationId: CHAT })

		// The writer counts its own lines, so the log's size is the file's size with no render.
		const logText = await readText('history.jsonl')
		expect((await statPath('history.jsonl')).size).toBe(logText.length)

		// A transcript can only be sized by producing it, so it reports 0 until someone reads it —
		// which is what `/proc` reports for its own files, and never a wrong number.
		expect((await statPath('transcript.md')).size).toBe(0)
		const transcript = await readText('transcript.md')
		expect(transcript.length).toBeGreaterThan(0)
		expect((await statPath('transcript.md')).size).toBe(0)

		// Listing the directory renders neither: the sizes are what the headers say.
		const listed = await listPath('.')
		expect(listed.find((entry) => entry.name === 'history.jsonl')?.size).toBe(logText.length)
		expect(listed.find((entry) => entry.name === 'transcript.md')?.size).toBe(0)
	})

	it('projects a page as a file named by its address, at the depth its URL had', async () => {
		await writeChatLog(conversationWith([]))
		await savePage(pageRecord())
		setFilesystemContext({ conversationId: CHAT })

		// The host is a directory the record implies; nothing is created for it.
		expect((await listPath('pages')).map((entry) => `${entry.name}:${entry.type}`)).toEqual(['example.com:dir'])
		expect((await listPath('pages/example.com')).map((entry) => entry.name)).toEqual([PAGE_NAME])

		expect((await statPath(PAGE_FILE)).size).toBe(24)
		// Reading it is the document: frontmatter, then the record's markdown.
		expect(await readText(PAGE_FILE)).toContain('# Pricing')
	})

	it('projects a record with no file path at the path the naming rule gives', async () => {
		// A record stored before the path was frozen is named by the same pure rule.
		await writeChatLog(conversationWith([]))
		await savePage(pageRecord({ filePath: undefined }))
		setFilesystemContext({ conversationId: CHAT })

		expect(await readText(pageFilePath(pageRecord()))).toContain('# Pricing')
	})

	it('offers the chat’s pages under /live, and hands back the capture when no tab answers', async () => {
		await writeChatLog(conversationWith([]))
		await savePage(pageRecord())
		setFilesystemContext({ conversationId: CHAT })

		// One file per page, named by its handle, so `p1` is what the model already knows.
		expect((await listPath(LIVE_DIR)).map((entry) => entry.name)).toEqual(['p1.md'])
		// Nothing is counted without asking the tab, which is what `/proc` reports too.
		expect((await statPath(`${LIVE_DIR}/p1.md`)).size).toBe(0)

		// A page outside the extension has no worker to ask, so the capture comes back with
		// `live: false` rather than with nothing — and a reader can tell which one it has.
		const text = await readText(`${LIVE_DIR}/p1.md`)
		expect(text).toContain('live: false')
		expect(text).toContain('# Pricing')

		// Read-only by construction: the file is a rendering of the tab, so nothing writes it.
		expect(await code(writeText(`${LIVE_DIR}/p1.md`, 'x', LM_ACCESS))).toBe('EACCES')
	})

	it('offers the page on screen as tab.md, so a new document needs no add', async () => {
		await writeChatLog(conversationWith([]))
		await savePage(pageRecord())
		setFilesystemContext({ conversationId: CHAT })

		// No `chrome` in this environment, so there is no tab on screen and nothing to name.
		expect((await listPath(LIVE_DIR)).map((entry) => entry.name)).toEqual(['p1.md'])

		const stub = stubPageOnScreen('https://example.com/system/cpu', 'system.cpu')
		try {
			// A page the chat does not hold: the chat's own pages keep their handles, and the
			// page in front of the user gets the one name that is not a handle.
			expect((await listPath(LIVE_DIR)).map((entry) => entry.name)).toEqual(['p1.md', 'tab.md'])
			const text = await readText(`${LIVE_DIR}/tab.md`)
			expect(text).toContain('url: https://example.com/system/cpu')
			// No worker answers here, so there is no text to serve — and the file says that
			// instead of inventing a body.
			expect(text).toContain('live: false')
			expect(text).toContain('not connected')
		} finally {
			stub.restore()
		}

		// The page the chat already holds is read at its handle; a second name would invite a
		// second read of the same document.
		const held = stubPageOnScreen('https://example.com/pricing', 'Pricing')
		try {
			expect((await listPath(LIVE_DIR)).map((entry) => entry.name)).toEqual(['p1.md'])
		} finally {
			held.restore()
		}
	})

	it('renders every open tab as one JSON file, and stores none of them', async () => {
		setFilesystemContext({
			conversationId: CHAT,
			tabs: [
				tabEntry({ id: 7 }),
				tabEntry({
					id: 9,
					windowId: 2,
					index: 3,
					url: 'https://example.com',
					title: 'Example',
					active: true,
					status: 'loading',
					groupId: 12,
					openerTabId: 7,
					icon: 'https://example.com/f.png',
					lastAccessed: 1_760_000_000_000,
				}),
			],
		})

		const proc = (await listPath('/proc')).map((entry) => entry.name)
		expect(proc).toEqual(['cpuinfo', 'tabs', 'version'])

		const tabs = (await listPath('/proc/tabs')).map((entry) => entry.name)
		expect(tabs).toEqual(['7.json', '9.json'])

		// Every key is written, `null` where Chrome reported nothing, so two reads differ only
		// where the tab did.
		const seven = JSON.parse(await readText('/proc/tabs/7.json')) as Record<string, unknown>
		expect(seven).toEqual({
			id: 7,
			windowId: 1,
			index: 0,
			url: 'https://acme.com/pricing',
			title: 'Pricing',
			active: false,
			status: 'complete',
			groupId: null,
			openerTabId: null,
			icon: null,
		})
		const nine = JSON.parse(await readText('/proc/tabs/9.json')) as Record<string, unknown>
		expect(nine.active).toBe(true)
		expect(nine.status).toBe('loading')
		expect(nine.groupId).toBe(12)
		expect(nine.openerTabId).toBe(7)
		expect(nine.icon).toBe('https://example.com/f.png')

		// The tab's only write is an access, so `lastAccessed` is the file's mtime rather than a
		// key inside the JSON — and a tab Chrome never timed reports no time at all.
		expect((await statPath('/proc/tabs/9.json')).mtime).toBe(1_760_000_000_000)
		expect((await statPath('/proc/tabs/7.json')).mtime).toBe(0)

		// Rendered, not stored: the listing produced a `virtual:` inode and left no row behind.
		const [entry] = await listPath('/proc/tabs')
		expect(entry?.inode).toBe('virtual:/proc/tabs/7.json')
		expect(
			store
				.allInodes()
				.some((inode) => inode.id.startsWith('ino_') && inode.size > 0 && (inode.origin ?? '') === 'tab'),
		).toBe(false)
	})

	it('drops a file for a tab that closed, and refuses to write there', async () => {
		setFilesystemContext({ conversationId: CHAT, tabs: [] })
		expect(await listPath('/proc/tabs')).toEqual([])
		// A closed tab is gone rather than protected: the path it would have had does not exist.
		expect(await code(readText('/proc/tabs/7.json'))).toBe('ENOENT')
		expect(await code(writeText('/proc/tabs/7.json', '{}'))).toBe('ENOENT')
	})

	it('renders /proc/version and /proc/cpuinfo with the facts a page can see', async () => {
		setFilesystemContext({
			conversationId: CHAT,
			versions: { extension: '3.0.0', browser: 'Chrome 154', platform: 'Linux' },
			hardwareConcurrency: 8,
		})

		expect(await readText('/proc/version')).toBe('Local Browser AI 3.0.0 on Chrome 154, Linux\n')

		const cpuinfo = await readText('/proc/cpuinfo')
		// One block per logical processor, in the `key : value` shape /proc/cpuinfo uses.
		expect(cpuinfo.match(/^processor\t: \d+$/gm)).toHaveLength(8)
		expect(cpuinfo).toContain('model name\t: Linux')
		expect(cpuinfo).toContain('cpu cores\t: 8')
		// The absent fields are named once, so a reader does not conclude the file is broken.
		expect(cpuinfo).toContain('Vendor, clock speed and cache size are not exposed')
	})

	it('renders /proc without the browser facts, rather than failing', async () => {
		setFilesystemContext({ conversationId: CHAT })
		expect(await readText('/proc/version')).toContain('version not reported')
		expect(await readText('/proc/cpuinfo')).toContain('processor\t: 0')
	})

	it('refuses to write a tab, which the browser owns', async () => {
		setFilesystemContext({
			conversationId: CHAT,
			tabs: [tabEntry({ id: 7, url: 'https://acme.com', title: 'Acme', active: true })],
		})
		expect(await code(writeText('/proc/tabs/7.json', '{}'))).toBe('EACCES')
		expect(await code(removePath('/proc/tabs/7.json', USER_ACCESS))).toBe('EACCES')
	})
})
