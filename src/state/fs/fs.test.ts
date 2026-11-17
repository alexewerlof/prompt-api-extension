import { beforeEach, describe, expect, it } from 'vitest'
import { ACCOUNTS } from '../../core/fs/accounts'
import { FsError } from '../../core/fs/errors'
import { renderListing } from '../../core/fs/listing'
import { LM_ACCESS, USER_ACCESS } from '../../core/fs/mode'
import { chatDirectory, HOME, MEMORY_DIR, PAGE_LIBRARY, SCRATCH, SKILLS_DIR } from '../../core/fs/mounts'
import { defaultSettings } from '../../core/settings'
import type { AppSettings, Conversation } from '../../core/types'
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
import * as store from './store'

const CHAT = 'c1'
const CWD = `/var/chats/${CHAT}`

function settingsWith(overrides: Partial<AppSettings> = {}): AppSettings {
	return { ...defaultSettings(), ...overrides }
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

beforeEach(async () => {
	store.reset()
	setFilesystemContext({ conversationId: CHAT })
	await initFilesystem()
	await ensureChatDirectory(CHAT)
})

describe('initFilesystem', () => {
	it('creates the standard tree once and is safe to run again', async () => {
		await initFilesystem()
		const roots = (await listPath('/')).map((entry) => entry.name)
		expect(roots).toEqual(['etc', 'home', 'proc', 'tmp', 'usr', 'var'])

		// `.config` and `.local` are dot entries, so a POSIX listing does not show them.
		const home = (await listPath(HOME)).map((entry) => entry.name)
		expect(home).toEqual(['Documents'])
	})

	it('gives each directory the mode the mount table promises', async () => {
		expect((await statPath(MEMORY_DIR)).mode).toBe(0o770)
		expect((await statPath(SKILLS_DIR)).mode).toBe(0o750)
		expect((await statPath(SCRATCH)).mode).toBe(0o1770)
		expect((await statPath(`${PAGE_LIBRARY}/.incoming`)).mode).toBe(0o700)
	})

	it('names a chat directory by its path segment, not by its stored id', async () => {
		expect(chatDirectory('chat_abc-123')).toBe('/var/chats/abc-123')
		expect(chatDirectory('abc-123')).toBe('/var/chats/abc-123')
		// A stored id can never introduce a separator or a traversal into a path.
		expect(chatDirectory('chat_../../etc')).toBe('/var/chats/..-..-etc')
		expect(chatDirectory('chat_')).toBe('/var/chats/_')
	})

	it('renames a chat directory created under its raw id, keeping what is inside', async () => {
		// Simulate a profile written before the rule: the directory is the raw id.
		await makeDirectory('/var/chats/chat_legacy', USER_ACCESS)
		await writeText('/var/chats/chat_legacy/notes.md', 'kept', USER_ACCESS)

		await initFilesystem()

		expect(await pathExists('/var/chats/chat_legacy', USER_ACCESS)).toBe(false)
		expect(await readText('/var/chats/legacy/notes.md', USER_ACCESS)).toBe('kept')
	})

	it('leaves a chat already at its clean name alone', async () => {
		await makeDirectory('/var/chats/clean', USER_ACCESS)
		await writeText('/var/chats/clean/a.md', 'x', USER_ACCESS)
		await initFilesystem()
		expect(await readText('/var/chats/clean/a.md', USER_ACCESS)).toBe('x')
	})

	it('empties the scratch directory on every start, keeping the directory', async () => {
		await writeText(`${SCRATCH}/notes.md`, 'scratch', USER_ACCESS)
		await makeDirectory(`${SCRATCH}/deep/er`, USER_ACCESS, '/', { recursive: true })
		await writeText(`${SCRATCH}/deep/er/x.md`, 'still scratch', USER_ACCESS)

		await initFilesystem()

		expect(await listPath(SCRATCH, USER_ACCESS)).toEqual([])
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
		expect(await code(writeText('/etc/local-browser-ai/settings.md', 'x'))).toBe('EACCES')
	})

	it('writes memory without a grant, because the directory is group-writable', async () => {
		const written = await writeText(`${MEMORY_DIR}/prefers-tabs.md`, 'Use tabs.')
		expect(written.owner).toBe('lm')
		expect(await readText(`${MEMORY_DIR}/prefers-tabs.md`)).toBe('Use tabs.')
	})

	it('lets the user write anywhere, including a read-only mount', async () => {
		expect(await code(writeText('/usr/share/notes.md', 'x', USER_ACCESS))).toBe('EACCES')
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

describe('the capture quarantine', () => {
	it('stays out of a listing and out of reach', async () => {
		const pages = (await listPath(PAGE_LIBRARY)).map((entry) => entry.name)
		expect(pages).toEqual([])
		expect(await code(readText(`${PAGE_LIBRARY}/.incoming/raw.md`))).toBe('EACCES')
	})

	it('is readable by the user, who does the scrubbing', async () => {
		await writeText(`${PAGE_LIBRARY}/.incoming/raw.md`, 'raw', USER_ACCESS)
		expect(await readText(`${PAGE_LIBRARY}/.incoming/raw.md`, USER_ACCESS)).toBe('raw')
	})

	it('shows a dot entry only when a caller asks for it, which is what the explorer does', async () => {
		await writeText(`${PAGE_LIBRARY}/.incoming/raw.md`, 'raw', USER_ACCESS)
		await writeText(`${PAGE_LIBRARY}/acme-pricing.md`, 'Price', USER_ACCESS)

		const hidden = (await listPath(PAGE_LIBRARY)).map((entry) => entry.name)
		expect(hidden).toEqual(['acme-pricing.md'])

		const shown = (await listPath(PAGE_LIBRARY, USER_ACCESS, '/', { hidden: true })).map((entry) => entry.name)
		expect(shown).toEqual(['.incoming', 'acme-pricing.md'])
	})
})

describe('links', () => {
	it('follows a symlink and shows it as a link in a listing', async () => {
		const library = await writeText(`${PAGE_LIBRARY}/acme-pricing.md`, 'Price: 42', USER_ACCESS)
		await createSymlink('pages/p1', library.path, USER_ACCESS)

		expect(await readText('pages/p1')).toBe('Price: 42')
		const [link] = await listPath('pages')
		expect(link?.type).toBe('symlink')
		expect(link?.target).toBe(library.path)
	})

	it('keeps the model from inventing a page handle', async () => {
		expect(await code(createSymlink('pages/p9', `${PAGE_LIBRARY}/x.md`))).toBe('EACCES')
	})

	it('stops a symlink loop instead of spinning', async () => {
		await createSymlink('a.md', `${CWD}/b.md`)
		await createSymlink('b.md', `${CWD}/a.md`)
		expect(await code(readText('a.md'))).toBe('ELOOP')
	})

	it('gives a shared file two names and a link count of 2', async () => {
		await writeText(`${PAGE_LIBRARY}/acme-pricing.md`, 'Price: 42', USER_ACCESS)
		const linked = await createHardLink('pages/p2', `${PAGE_LIBRARY}/acme-pricing.md`, USER_ACCESS)
		expect(linked.nlink).toBe(2)
		expect(await readText('pages/p2')).toBe('Price: 42')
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
		expect(await code(removePath(`${PAGE_LIBRARY}/.incoming`, USER_ACCESS, '/'))).toBe('EACCES')
		expect(await code(removePath('/home', USER_ACCESS, '/'))).toBe('EACCES')
		expect(await code(removePath('/var', USER_ACCESS, '/'))).toBe('EACCES')
		expect(await code(removePath('/tmp', USER_ACCESS, '/'))).toBe('EACCES')
	})

	it('keeps a shared inode alive while another name remains', async () => {
		const written = await writeText(`${PAGE_LIBRARY}/p.md`, 'x', USER_ACCESS)
		await createHardLink('pages/p2', `${PAGE_LIBRARY}/p.md`, USER_ACCESS)
		await removePath('pages/p2', USER_ACCESS)
		expect(store.getInode(written.inode)).toBeDefined()
	})
})

describe('rendered mounts', () => {
	it('renders the settings, with credentials replaced by their state', async () => {
		setFilesystemContext({
			conversationId: CHAT,
			settings: settingsWith({
				providers: [
					{
						id: 'local',
						label: 'Local',
						baseURL: 'http://127.0.0.1:8080',
						apiKey: 'sk-do-not-leak',
						headers: { Authorization: 'Bearer nope' },
						models: ['gemma'],
					},
				],
			}),
		})

		const names = (await listPath('/etc/local-browser-ai')).map((entry) => entry.name)
		expect(names).toEqual(['context.md', 'providers.md', 'settings.md', 'tools.md'])

		const providers = await readText('/etc/local-browser-ai/providers.md')
		expect(providers).toContain('Local')
		expect(providers).toContain('(set, hidden)')
		expect(providers).toContain('Authorization')
		expect(providers).not.toContain('sk-do-not-leak')
		expect(providers).not.toContain('Bearer nope')
	})

	it('names the accounts and groups the mode column uses', async () => {
		setFilesystemContext({ conversationId: CHAT, installedAt: 1_700_000_000_000 })

		const names = (await listPath('/etc')).map((entry) => entry.name)
		expect(names).toEqual(['group', 'local-browser-ai', 'passwd'])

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
		const conversation = { ...conversationWith([]), updatedAt: 1_700_000_001_000 }
		setFilesystemContext({
			conversationId: CHAT,
			conversation,
			installedAt: 1_700_000_000_000,
			startedAt: 1_700_000_000_500,
		})

		// A chat's transcript changed when the chat did, not when it was listed.
		expect((await statPath('transcript.md')).mtime).toBe(1_700_000_001_000)
		expect((await statPath('/proc/version')).mtime).toBe(1_700_000_000_000)
		expect((await statPath('/proc/cpuinfo')).mtime).toBe(1_700_000_000_500)
		// The mount table is generated from figures that carry no write time of their own.
		expect((await statPath('/proc/mounts')).mtime).toBe(0)

		const mountsLine = renderListing(await listPath('/proc'))
			.split('\n')
			.find((row) => row.endsWith(' mounts'))
		expect(mountsLine?.endsWith(' - mounts')).toBe(true)
	})

	it('renders the chat transcript and its summary next to the stored files', async () => {
		setFilesystemContext({
			conversationId: CHAT,
			conversation: conversationWith([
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
		})
		await writeText('draft.md', 'mine')

		const names = (await listPath('.')).map((entry) => entry.name)
		expect(names).toEqual(['draft.md', 'pages', 'memory', 'transcript.md'].sort())

		const transcript = await readText('transcript.md')
		expect(transcript).toContain('# Pricing research')
		expect(transcript).toContain('What does it cost?')
		expect(transcript).toContain('It costs 42.')
	})

	it('hides a rendered file from writes', async () => {
		setFilesystemContext({ conversationId: CHAT, conversation: conversationWith([]) })
		expect(await code(writeText('transcript.md', 'rewritten'))).toBe('EACCES')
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
		expect(proc).toEqual(['cpuinfo', 'mounts', 'tabs', 'version'])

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

	it('renders /proc/mounts in the kernel six-column shape, with the XDG paths', async () => {
		setFilesystemContext({
			conversationId: CHAT,
			storage: { used: '12 MB', available: '4.1 GB' },
		})
		const mounts = await readText('/proc/mounts')
		const lines = mounts.trimEnd().split('\n')

		// device mountpoint fstype options dump pass — and nothing invented.
		for (const line of lines) expect(line.split(' ')).toHaveLength(6)
		expect(lines.every((line) => line.startsWith('local-browser-ai '))).toBe(true)

		const row = (mount: string) => lines.find((line) => line.split(' ')[1] === mount)
		expect(row('/etc/local-browser-ai')).toContain('render')
		expect(row('/etc/local-browser-ai')).toContain('ro')
		expect(row(MEMORY_DIR)).toContain('idb')
		expect(row(MEMORY_DIR)).toContain('rw')
		// `/proc` is a kernel filesystem by name, and it renders everything it lists.
		expect(row('/proc')).toContain(' proc ')
		// The chat root stores directories and renders `index.md` beside them, so it is stored.
		expect(row('/var/chats')).toContain(' idb ')
		// Every stored mount shares one backend, so the figures ride on each of them.
		expect(row(MEMORY_DIR)).toContain('used=12MB')
		expect(row(MEMORY_DIR)).toContain('avail=4.1GB')
		expect(row(SCRATCH)).toContain('cleared-on-start')
		// The dot-directories are the point: a POSIX listing hides them, this file does not.
		expect(row(MEMORY_DIR)).toBeDefined()
		expect(row(PAGE_LIBRARY)).toBeDefined()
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
		// No storage figure means no `used=` option; the row is still a row.
		expect(await readText('/proc/mounts')).not.toContain('used=')
	})

	it('keeps prompt templates out of the model’s reach', async () => {
		// Templates are a composer convenience: the model receives the text as its prompt.
		expect((await listPath('/usr/share')).map((entry) => entry.name)).toEqual(['doc'])
		expect((await listPath('/usr/share/doc/local-browser-ai')).map((entry) => entry.name)).toEqual([
			'filesystem.md',
			'tools.md',
		])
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
