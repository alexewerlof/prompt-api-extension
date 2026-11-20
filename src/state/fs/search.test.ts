import { beforeEach, describe, expect, it } from 'vitest'
import { USER_ACCESS } from '../../core/fs/mode'
import { basename } from '../../core/fs/path'
import { ensureChatDirectory, initFilesystem, makeDirectory, writeText } from './fs'
import { setFilesystemContext } from './providers'
import { searchFileTree } from './search'
import * as store from './store'

/** The scratchpad is the one directory the user always owns, so a test writes there. */
const CWD = '/tmp'

const names = (matches: { path: string }[]): string[] => matches.map((match) => basename(match.path))

beforeEach(async () => {
	store.reset()
	await store.resetSession()
	setFilesystemContext({ conversationId: 'c1' })
	await initFilesystem()
	await ensureChatDirectory('c1')
	await makeDirectory(`${CWD}/nested`, USER_ACCESS)
	await makeDirectory(`${CWD}/.secret`, USER_ACCESS)
	await writeText(`${CWD}/Report.md`, '# report\n', USER_ACCESS)
	await writeText(`${CWD}/nested/q4.json`, '{}', USER_ACCESS)
	await writeText(`${CWD}/nested/deep-notes.md`, 'x', USER_ACCESS)
	await writeText(`${CWD}/.secret/hidden.md`, 'x', USER_ACCESS)
})

describe('searchFileTree', () => {
	it('finds a name case-insensitively, anywhere below the directory', async () => {
		const outcome = await searchFileTree(CWD, 'report')
		expect(names(outcome.matches)).toEqual(['Report.md'])
		expect(outcome.rootError).toBeNull()
	})

	it('finds a nested file by its substring, and reports its absolute path', async () => {
		const outcome = await searchFileTree(CWD, 'notes')
		expect(outcome.matches.map((match) => match.path)).toEqual([`${CWD}/nested/deep-notes.md`])
	})

	it('reads * and ? as wildcards, as `find -name` does', async () => {
		expect(names((await searchFileTree(CWD, '*.json')).matches)).toEqual(['q4.json'])
		expect(names((await searchFileTree(CWD, 'q?.json')).matches)).toEqual(['q4.json'])
		expect(names((await searchFileTree(CWD, 'q??.json')).matches)).toEqual([])
	})

	it('never reports the directory it searched', async () => {
		const outcome = await searchFileTree(CWD, 'tmp')
		expect(outcome.matches).toEqual([])
	})

	it('searches the dot directories the explorer shows', async () => {
		const outcome = await searchFileTree(CWD, 'hidden')
		expect(outcome.matches.map((match) => match.path)).toEqual([`${CWD}/.secret/hidden.md`])
	})

	it('stays inside its scope', async () => {
		const outcome = await searchFileTree(`${CWD}/nested`, 'report')
		expect(outcome.matches).toEqual([])
		// The sibling's files are outside the scope, which is the point of searching from the tree.
		expect((await searchFileTree(CWD, 'report')).matches).toHaveLength(1)
	})

	it('reports a scope that is not there in POSIX words', async () => {
		const outcome = await searchFileTree('/nope', 'anything')
		expect(outcome.matches).toEqual([])
		expect(outcome.rootError).toBe('No such file or directory')
	})

	it('sorts the hits by path, not by the order the walk met them', async () => {
		// `deep-notes.md` is met after `q4.json` in a depth-first walk, and `Report.md` before both.
		const outcome = await searchFileTree(CWD, '.md')
		expect(outcome.matches.map((match) => match.path)).toEqual([
			`${CWD}/.secret/hidden.md`,
			`${CWD}/Report.md`,
			`${CWD}/nested/deep-notes.md`,
		])
	})

	it('reports what compaction and pruning would hide from a listing', async () => {
		// A chat directory is a real directory with rendered files; the page can search it.
		const outcome = await searchFileTree('/var/chats', 'index')
		expect(outcome.matches.map((match) => match.path)).toEqual(['/var/chats/index.md'])
		expect(outcome.rootError).toBeNull()
	})
})
