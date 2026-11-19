import { beforeEach, describe, expect, it } from 'vitest'
import { FsError } from '../../core/fs/errors'
import { parseFrontmatter } from '../../core/fs/frontmatter'
import { LM_ACCESS, USER_ACCESS } from '../../core/fs/mode'
import { chatDirectory, HOME, PASTE_DIR } from '../../core/fs/mounts'
import type { PageSnapshot } from '../../core/types'
import { initFilesystem, listPath, readText, writeText } from './fs'
import { setFilesystemContext } from './providers'
import * as store from './store'
import { pasteFilePath, removePasteFile, writePasteFile } from './pastes'

const CHAT = 'c1'
const CWD = chatDirectory(CHAT)
const AT = new Date(2026, 10, 19, 10, 15, 0).getTime()

/** What the model may do, reduced to the code a refusal carries. */
async function code(action: Promise<unknown>): Promise<string> {
	try {
		await action
		return 'ok'
	} catch (error) {
		return error instanceof FsError ? error.code : 'other'
	}
}

beforeEach(async () => {
	store.reset()
	setFilesystemContext({ conversationId: CHAT })
	await initFilesystem()
})

describe('pasteFilePath', () => {
	it('names a paste by its stamp and its title', () => {
		expect(pasteFilePath('Error log', AT)).toBe(`${PASTE_DIR}/20261119-101500-error-log.md`)
	})

	it('falls back to a readable name when the title has no letters', () => {
		expect(pasteFilePath('***', AT)).toBe(`${PASTE_DIR}/20261119-101500-page.md`)
	})
})

describe('writePasteFile', () => {
	it('writes the text into the chat with its provenance in frontmatter', async () => {
		const result = await writePasteFile({
			conversationId: CHAT,
			text: 'ERROR boom\n\nsecond line',
			title: 'Error log',
			at: AT,
		})
		expect(result.ok).toBe(true)
		if (!result.ok) return

		expect(result.relative).toBe(`${PASTE_DIR}/20261119-101500-error-log.md`)
		expect(result.path).toBe(`${CWD}/${result.relative}`)

		const { data, body } = parseFrontmatter(await readText(result.path, USER_ACCESS, HOME))
		expect(data.title).toBe('Error log')
		expect(data.pasted).toBe(new Date(AT).toISOString())
		expect(data.lines).toBe('3')
		expect(data.chars).toBe(String('ERROR boom\n\nsecond line'.length))
		// The body is the paste verbatim: normalising it would change the user's own words.
		expect(body).toBe('ERROR boom\n\nsecond line')
	})

	it('is readable by the model and not writable by it', async () => {
		const result = await writePasteFile({ conversationId: CHAT, text: 'keep me', title: 'Note', at: AT })
		expect(result.ok).toBe(true)
		if (!result.ok) return

		expect(await readText(result.relative)).toBe(await readText(result.path, USER_ACCESS, HOME))
		const [entry] = await listPath(PASTE_DIR)
		expect(entry?.mode).toBe(0o640)
		expect(await code(writeText(result.relative, 'replaced', LM_ACCESS))).toBe('EACCES')
	})

	it('creates pastes/ for a chat that has never been opened', async () => {
		const result = await writePasteFile({ conversationId: 'c2', text: 'x', title: 'Note', at: AT })
		expect(result.ok).toBe(true)
		expect((await listPath(`${chatDirectory('c2')}/${PASTE_DIR}`)).length).toBe(1)
	})

	it('gives two pastes in one second two files', async () => {
		const first = await writePasteFile({ conversationId: CHAT, text: 'one', title: 'Note', at: AT })
		const second = await writePasteFile({ conversationId: CHAT, text: 'two', title: 'Note', at: AT })
		expect(first.ok && second.ok).toBe(true)
		if (!first.ok || !second.ok) return

		expect(second.path).toBe(first.path.replace(/\.md$/, '-2.md'))
		expect(await readText(first.path, USER_ACCESS, HOME)).toContain('one')
		expect(await readText(second.path, USER_ACCESS, HOME)).toContain('two')
	})
})

describe('removePasteFile', () => {
	it('deletes the file the paste was written to', async () => {
		const result = await writePasteFile({ conversationId: CHAT, text: 'gone', title: 'Note', at: AT })
		expect(result.ok).toBe(true)
		if (!result.ok) return

		await removePasteFile({
			kind: 'paste',
			conversationId: CHAT,
			filePath: result.relative,
		} satisfies Pick<PageSnapshot, 'kind' | 'conversationId' | 'filePath'>)

		expect(await listPath(PASTE_DIR)).toEqual([])
	})
})
