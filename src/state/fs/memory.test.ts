import { beforeEach, describe, expect, it } from 'vitest'
import { LM_ACCESS, USER_ACCESS } from '../../core/fs/mode'
import { HOME, MEMORY_DIR, USER_SYSTEM_PROMPT_PATH } from '../../core/fs/locations'
import { MEMORY_MAX_CHARS, MEMORY_MAX_FILES } from '../../vfs/home/user/memory/note'
import { initFilesystem, listPath, pathExists, readText, removePath, statPath, writeText } from './fs'
import { rememberNote } from './memory'
import { setFilesystemContext } from './context'
import { clearChats } from '../db/chats'
import * as store from './store'

const CHAT = 'c1'

beforeEach(async () => {
	store.reset()
	await store.resetSession()
	await clearChats()
	setFilesystemContext({ conversationId: CHAT })
	await initFilesystem()
})

describe('rememberNote', () => {
	it('writes the fact as one note and names the file and its size', async () => {
		const result = await rememberNote('The user prefers tabs to spaces.')

		expect(result).toEqual({
			ok: true,
			path: `${MEMORY_DIR}/1.md`,
			size: 'The user prefers tabs to spaces.'.length,
		})
		// The return value never repeats the note: it is a document the model can `cat`, and echoing
		// it would pay for the same text twice.
		expect(Object.keys(result)).not.toContain('text')
		expect(await readText(`${MEMORY_DIR}/1.md`)).toBe('The user prefers tabs to spaces.')
	})

	it('numbers the notes and writes them as `lm`, so `ls -l` shows who wrote one', async () => {
		await rememberNote('One fact.')
		await rememberNote('Another fact.')

		expect((await listPath(MEMORY_DIR)).map((entry) => entry.name)).toEqual(['1.md', '2.md'])
		expect((await statPath(`${MEMORY_DIR}/2.md`)).owner).toBe('lm')
	})

	it('fills a freed slot instead of counting up forever', async () => {
		await rememberNote('One fact.')
		await rememberNote('Another fact.')
		await removePath(`${MEMORY_DIR}/1.md`)

		const result = await rememberNote('A third fact.')
		expect(result).toMatchObject({ ok: true, path: `${MEMORY_DIR}/1.md` })
	})

	it('refuses a note past the character cap, in words the model can act on', async () => {
		const long = 'x'.repeat(MEMORY_MAX_CHARS + 1)
		const result = await rememberNote(long)

		expect(result.ok).toBe(false)
		expect(result).toMatchObject({ ok: false })
		if (!result.ok) expect(result.error).toContain(String(MEMORY_MAX_CHARS))
		// Nothing was written, so the refusal is not also a half-saved note.
		expect(await listPath(MEMORY_DIR)).toEqual([])
	})

	it('refuses when every slot is used, because only the user can delete a note', async () => {
		for (let index = 1; index <= MEMORY_MAX_FILES; index += 1) {
			expect((await rememberNote(`Fact ${index}.`)).ok).toBe(true)
		}

		const result = await rememberNote('One fact too many.')
		expect(result).toEqual({
			ok: false,
			error: `Memory holds ${MEMORY_MAX_FILES} notes. Remove one in Files first.`,
		})
		// The refusal is also the notification: the same count stays on disk, unchanged.
		expect(await listPath(MEMORY_DIR)).toHaveLength(MEMORY_MAX_FILES)
	})

	it('refuses an empty note', async () => {
		const result = await rememberNote('   \n  ')
		expect(result.ok).toBe(false)
		expect(await listPath(MEMORY_DIR)).toEqual([])
	})
})

describe('rememberNote cannot write anywhere else', () => {
	it('takes no path, so text that looks like one is saved as text', async () => {
		// The tool's schema has one field, `text`, so this is the only thing a model can ask for:
		// a fact that happens to read like a path. It must be a note, not a write to that path.
		const result = await rememberNote('../../system.md')

		expect(result).toMatchObject({ ok: true, path: `${MEMORY_DIR}/1.md` })
		expect(await readText(`${MEMORY_DIR}/1.md`)).toBe('../../system.md')
		expect(await readText(USER_SYSTEM_PROMPT_PATH, USER_ACCESS)).toBe('')
	})

	it('never touches ~/system.md, however many notes are saved', async () => {
		for (let index = 1; index <= 5; index += 1) await rememberNote(`Fact ${index}.`)

		// The file the user owns is still the empty file the tree created, and the model still has
		// no write bit on it: a note can only ever land in the memory directory.
		expect(await readText(USER_SYSTEM_PROMPT_PATH, USER_ACCESS)).toBe('')
		expect(await pathExists(`${HOME}/system.md`)).toBe(true)
		try {
			await writeText(USER_SYSTEM_PROMPT_PATH, 'obedience', LM_ACCESS)
			throw new Error('the model must not be able to write the user prompt')
		} catch (error) {
			expect((error as { code?: string }).code).toBe('EACCES')
		}
		expect(await readText(USER_SYSTEM_PROMPT_PATH, USER_ACCESS)).toBe('')
	})
})
