import { beforeEach, describe, expect, it } from 'vitest'
import { parseFrontmatter } from '../../core/fs/frontmatter'
import { FsError } from '../../core/fs/errors'
import { LM_ACCESS, USER_ACCESS } from '../../core/fs/mode'
import { chatDirectory, HOME, PAGE_LIBRARY } from '../../core/fs/mounts'
import type { PageSnapshot } from '../../core/types'
import { freezePage } from '../../core/context/page-block'
import { initFilesystem, listPath, readText, statPath, writeText } from './fs'
import { setFilesystemContext } from './providers'
import * as store from './store'
import { forgetPageHandle, pageFilePath, storePageFile } from './pages'

const CHAT = 'c1'
const CWD = chatDirectory(CHAT)

/** What the model may do, reduced to the code a refusal carries. */
async function code(action: Promise<unknown>): Promise<string> {
	try {
		await action
		return 'ok'
	} catch (error) {
		return error instanceof FsError ? error.code : 'other'
	}
}

/** One write attempted as the model, which is what every permission test is really about. */
function writeFileAsModel(path: string): Promise<unknown> {
	return writeText(path, 'x', LM_ACCESS)
}

function captured(overrides: Partial<PageSnapshot> = {}): PageSnapshot {
	const page = freezePage(
		{
			id: 'page_1',
			url: 'https://acme.com/pricing?plan=team',
			title: 'Acme Pricing',
			markdown: '# Pricing\n\nTeam costs 42.\n',
			representation: 'article',
			lang: 'en',
			outline: [{ id: 'h0', level: 1, text: 'Pricing', line: 0 }],
			chunks: [{ id: 'chunk_1', heading: 'Pricing', text: 'Team costs 42.', line: 2 }],
			capturedAt: new Date(2026, 10, 16, 12, 40, 7).getTime(),
			truncated: false,
			totalChars: 26,
			...overrides,
		},
		CHAT,
		'p1',
	)
	return page
}

beforeEach(async () => {
	store.reset()
	setFilesystemContext({ conversationId: CHAT })
	await initFilesystem()
})

describe('pageFilePath', () => {
	it('names the capture by host, path and stamp, without the query', () => {
		expect(pageFilePath(captured())).toBe(`${PAGE_LIBRARY}/acme-com-pricing-20261116-124007.md`)
	})

	it('falls back to the title when the URL has no path to name', () => {
		expect(pageFilePath(captured({ url: 'https://acme.com/', title: 'Acme Home' }))).toBe(
			`${PAGE_LIBRARY}/acme-com-acme-home-20261116-124007.md`,
		)
	})

	it('gives two captures of one page two names', () => {
		const first = pageFilePath(captured())
		const second = pageFilePath(captured({ capturedAt: new Date(2026, 10, 17, 9, 15, 2).getTime() }))
		expect(first).not.toBe(second)
		expect(second.endsWith('20261117-091502.md')).toBe(true)
	})
})

describe('storePageFile', () => {
	it('writes the markdown into the library with its provenance in frontmatter', async () => {
		const page = captured()
		const path = await storePageFile(page)
		expect(path).toBe(pageFilePath(page))

		const text = await readText(path ?? '', USER_ACCESS, HOME)
		const { data, body } = parseFrontmatter(text)
		expect(data.url).toBe('https://acme.com/pricing?plan=team')
		expect(data.title).toBe('Acme Pricing')
		expect(data.page).toBe('p1')
		expect(data.representation).toBe('article')
		expect(data.words).toBe('5')
		expect(body.trim()).toBe('# Pricing\n\nTeam costs 42.')
	})

	it('gives the chat a handle that reads as the capture', async () => {
		const page = captured()
		const path = await storePageFile(page)
		expect(await readText(`${CWD}/pages/p1`, USER_ACCESS)).toBe(await readText(path ?? '', USER_ACCESS, HOME))

		// `stat` follows a link, as POSIX says it does; the listing is what shows it as one.
		const [handle] = await listPath(`${CWD}/pages`, USER_ACCESS)
		expect(handle?.type).toBe('symlink')
		expect(handle?.target).toBe(path)

		// A symlink is its own file, so it does not raise the target's link count — which is why
		// `ls -l` marks a shared page with `l` rather than with a number. A hard link would.
		const library = await statPath(path ?? '', USER_ACCESS, HOME)
		expect(library.nlink).toBe(1)
	})

	it('is readable by the model, because the user added the page', async () => {
		const page = captured()
		await storePageFile(page)
		expect(await readText(`${CWD}/pages/p1`)).toContain('Team costs 42.')
	})

	it('leaves an existing handle pointing at the bytes it always did', async () => {
		const first = captured()
		await storePageFile(first)

		// A second capture gets the next handle, so the first one is untouched.
		const second = captured({ id: 'page_2', markdown: '# Pricing\n\nTeam costs 45.\n' })
		const secondPage = { ...second, handle: 'p2' }
		await storePageFile(secondPage)

		expect(await readText(`${CWD}/pages/p1`, USER_ACCESS)).toContain('42')
		expect(await readText(`${CWD}/pages/p2`, USER_ACCESS)).toContain('45')
	})

	it('refuses to repoint a handle that already exists', async () => {
		const page = captured()
		await storePageFile(page)
		// Same handle, different capture: the name stays on the first file.
		const other = { ...captured({ capturedAt: Date.now() }), handle: 'p1' }
		await storePageFile(other)
		expect(await readText(`${CWD}/pages/p1`, USER_ACCESS)).toContain('42')
	})
})

describe('forgetPageHandle', () => {
	it('removes the name and keeps the document in the library', async () => {
		const page = captured()
		const path = await storePageFile(page)
		await forgetPageHandle(page)

		expect((await listPath(`${CWD}/pages`, USER_ACCESS)).map((entry) => entry.name)).toEqual([])
		expect(await readText(path ?? '', USER_ACCESS, HOME)).toContain('42')
	})

	it('cannot be written by the model, which never had a say in the capture', async () => {
		await storePageFile(captured())
		// `pages/` is the app's own list of handles: the model may read a handle and the file behind
		// it, but it cannot invent one, which is what stops a page block naming a page it made up.
		expect(await code(writeFileAsModel(`${CWD}/pages/p9`))).toBe('EACCES')
	})
})
