import { beforeEach, describe, expect, it } from 'vitest'
import { SCRATCH } from '../../core/fs/mounts'
import { USER_ACCESS } from '../../core/fs/mode'
import type { Conversation, PageSnapshot } from '../../core/types'
import { ensureChatDirectory, initFilesystem, makeDirectory, writeText } from './fs'
import { setFilesystemContext } from './providers'
import type { TabEntry } from './providers'
import { runShellCommand } from './shell'
import * as store from './store'
import { clearConversations, savePage } from '../database'
import { writeChatLog } from '../db/chats'

/**
 * The shell against the real tree.
 *
 * The command tests prove the semantics against an in-memory port; this file proves the port — that
 * `defaultCwd()` is the chat, that a mount renders where the shell looks, that a mode refuses the
 * model, and that a page is readable through the directory its chat projects.
 *
 * Every test seeds the *database*, because that is where a chat's content lives: the files the
 * shell reads are rendered from it per listing, not written beside it.
 */

const CHAT = 'c1'
const CWD = `/var/chats/${CHAT}`

/** The file the seeded capture is projected as, relative to the chat. */
const PAGE_FILE = 'pages/example.com/pricing-20231114-221320.md'

/** A chat with one page attached, as the log and the page record store it. */
async function pricingChat(markdown: string, pageId: string): Promise<Conversation> {
	const page: PageSnapshot = {
		id: pageId,
		conversationId: CHAT,
		handle: 'p1',
		url: 'https://example.com/pricing',
		title: 'Pricing',
		markdown,
		outline: [],
		chunks: [],
		capturedAt: 1_700_000_000_000,
		truncated: false,
		totalChars: markdown.length,
		filePath: PAGE_FILE,
		block: '## Page p1 — Pricing',
	}
	await savePage(page)
	return {
		id: CHAT,
		title: 'Pricing research',
		createdAt: 1_700_000_000_000,
		updatedAt: 1_700_000_000_000,
		model: null,
		messages: [
			{
				id: 'm1',
				role: 'user',
				parts: [
					{ type: 'page-ref', pageId },
					{ type: 'text', text: 'What does it cost?' },
				],
				createdAt: 1_700_000_000_000,
				status: 'complete',
			},
		],
		summary: null,
		contextTokens: 0,
	}
}

function oneTab(): TabEntry {
	return {
		id: 7,
		windowId: 1,
		index: 0,
		url: 'https://acme.com/pricing',
		title: 'Pricing',
		active: true,
		status: 'complete',
		groupId: null,
		openerTabId: null,
		icon: null,
		lastAccessed: 1_700_000_000_000,
	}
}

beforeEach(async () => {
	store.reset()
	await store.resetSession()
	await clearConversations()
	setFilesystemContext({
		conversationId: CHAT,
		tabs: [oneTab()],
		versions: { extension: '3.0.0', browser: 'Chrome 154', platform: 'Linux' },
	})
	await initFilesystem()
	await ensureChatDirectory(CHAT)
})

describe('runShellCommand', () => {
	it('runs in the chat directory', async () => {
		const result = await runShellCommand('pwd')
		expect(result.output).toBe(`${CWD}$ pwd\n${CWD}`)
		expect(result.status).toBe(0)
	})

	it('treats ./ as the chat directory, so a relative path needs no prefix', async () => {
		await writeText(`${CWD}/note.md`, 'hello\n', USER_ACCESS)
		expect((await runShellCommand('cat note.md')).output).toBe(`${CWD}$ cat note.md\nhello\n`)
	})

	it('lists the mounts at the root', async () => {
		const output = (await runShellCommand('ls /')).output.split('\n')
		expect(output.slice(1)).toEqual(['bin', 'etc', 'home', 'live', 'proc', 'tmp', 'usr', 'var'])
	})

	it('shows the mode and owner column that says what the model may do', async () => {
		const output = (await runShellCommand('ls -l /')).output
		// Mode, link count, owner, group, size, stamp, name — GNU's columns, on the real tree.
		expect(output).toMatch(/dr-xr-x--- 1 user agents 0 \d{4}-\d{2}-\d{2} \d{2}:\d{2} etc/)
		// `/tmp` is the sticky scratch directory, which is what the capital T says.
		expect(output).toMatch(/drwxrwx--T 1 user agents 0 \d{4}-\d{2}-\d{2} \d{2}:\d{2} tmp/)
	})

	it('reads an account file a mount renders', async () => {
		const output = (await runShellCommand('cat /etc/passwd')).output
		expect(output).toContain('user:x:1000:1001:')
		expect(output).toContain('lm:x:1001:1000:')
	})

	it('reads a tab record that /proc renders', async () => {
		const output = (await runShellCommand('cat /proc/tabs/7.json')).output
		expect(output).toContain('"url": "https://acme.com/pricing"')
	})

	it('refuses a directory the model has no bits for', async () => {
		// A mode is what refuses the model, not a name: `owner user, group user` gives `lm` nothing.
		await makeDirectory('private', USER_ACCESS, CWD, { mode: 0o700, group: 'user' })
		await writeText('private/secret.md', 'x', USER_ACCESS)

		const result = await runShellCommand('ls -l private')
		expect(result.status).toBe(1)
		expect(result.output).toContain('ls: cannot access')
		expect(result.output).toContain('Permission denied')
	})

	it('reads a page through the nested directory the chat projects', async () => {
		await writeChatLog(await pricingChat('# Pricing\n\nThree plans.\n', 'page_1'))

		// There is no file on disk: the host directory and the file are both the page record.
		expect((await runShellCommand('ls pages')).output.split('\n').slice(1)).toEqual(['example.com'])
		expect((await runShellCommand('ls pages/example.com')).output.split('\n').slice(1)).toEqual([
			'pricing-20231114-221320.md',
		])

		const read = (await runShellCommand(`head -n 12 ${PAGE_FILE}`)).output
		expect(read).toContain('# Pricing')
	})

	it('searches the log and the files the chat projects', async () => {
		await writeChatLog(await pricingChat('# Chat\n\nWe discussed pricing.\n', 'page_2'))
		const output = (await runShellCommand(`grep -n pricing ${PAGE_FILE}`)).output
		expect(output).toContain('We discussed pricing.')
	})

	it('falls back to the scratch directory when no chat is open', async () => {
		setFilesystemContext({ conversationId: undefined })
		expect((await runShellCommand('pwd')).output).toBe(`${SCRATCH}$ pwd\n${SCRATCH}`)
	})

	it('reports the date in the browser session’s own zone', async () => {
		const output = (await runShellCommand('date')).output
		expect(output).toContain('local  ')
		expect(output).toContain('ISO week')
	})

	it('names the account it runs as, which is the account /etc/passwd describes', async () => {
		expect((await runShellCommand('whoami')).output).toBe(`${CWD}$ whoami\nlm`)
	})

	it('reports the same system facts /proc/version does', async () => {
		const output = (await runShellCommand('uname -a')).output
		expect(output).toBe(`${CWD}$ uname -a\nLocal Browser AI 3.0.0 Linux`)
	})

	it('says it does not know the version rather than inventing one', async () => {
		// A page whose boot facts never arrived (a worker that woke after a restart) has nothing
		// truthful to report, so it reports nothing.
		setFilesystemContext({ conversationId: CHAT })
		expect((await runShellCommand('uname -a')).output).toBe(`${CWD}$ uname -a\nLocal Browser AI unknown unknown`)
	})

	it('lists every command it can run when asked for help', async () => {
		const output = (await runShellCommand('help')).output
		for (const name of [
			'cat',
			'date',
			'find',
			'grep',
			'head',
			'help',
			'ls',
			'mount',
			'pwd',
			'sort',
			'tail',
			'uname',
			'uniq',
		]) {
			expect(output).toContain(`${name} `)
		}
	})

	it('answers an unknown command with the list, not an exception', async () => {
		const result = await runShellCommand('curl https://example.com')
		expect(result.status).toBe(2)
		expect(result.output).toContain(
			'command not found: curl (commands: cat date find grep head help ls mount pwd sort tail toc uname uniq wc whoami)',
		)
	})

	it('narrows a real listing through a pipe', async () => {
		// The whole point of the change, against the stored tree rather than an in-memory port.
		const result = await runShellCommand('ls / | tail -n 2')
		expect(result.output).toBe(`${CWD}$ ls / | tail -n 2\nusr\nvar\n`)
		expect(result.pipelines).toHaveLength(1)
	})
})
