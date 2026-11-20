import { beforeEach, describe, expect, it } from 'vitest'
import { USER_ACCESS } from '../core/fs/mode'
import { ensureChatDirectory, createSymlink, initFilesystem, makeDirectory, writeText } from '../state/fs/fs'
import { setFilesystemContext } from '../state/fs/providers'
import * as store from '../state/fs/store'
import { resolveFilesRoute } from './route'

beforeEach(async () => {
	store.reset()
	await store.resetSession()
	setFilesystemContext({ conversationId: 'c1' })
	await initFilesystem()
	await ensureChatDirectory('c1')
	await makeDirectory('/tmp/briefs', USER_ACCESS)
	await writeText('/tmp/notes.md', '# notes\n', USER_ACCESS)
})

describe('resolveFilesRoute', () => {
	it('lists a directory and opens no file', async () => {
		expect(await resolveFilesRoute('/')).toEqual({ cwd: '/', file: null })
		expect(await resolveFilesRoute('/tmp/briefs')).toEqual({ cwd: '/tmp/briefs', file: null })
	})

	it('opens a file beside the directory it lives in', async () => {
		expect(await resolveFilesRoute('/tmp/notes.md')).toEqual({ cwd: '/tmp', file: '/tmp/notes.md' })
	})

	it('opens a rendered file, which is stored nowhere', async () => {
		expect(await resolveFilesRoute('/etc/passwd')).toEqual({ cwd: '/etc', file: '/etc/passwd' })
	})

	it('asks the tree instead of reading the name, so an extension proves nothing', async () => {
		// A directory with a dot in its name is still a directory.
		await makeDirectory('/tmp/v1.2', USER_ACCESS)
		expect(await resolveFilesRoute('/tmp/v1.2')).toEqual({ cwd: '/tmp/v1.2', file: null })
	})

	it('follows a symlink to decide what it opens', async () => {
		await makeDirectory('/var/chats/chat_9', USER_ACCESS)
		await writeText('/var/chats/chat_9/capture.md', 'x', USER_ACCESS)
		await createSymlink('/tmp/p9', '/var/chats/chat_9/capture.md', USER_ACCESS)
		expect(await resolveFilesRoute('/tmp/p9')).toEqual({ cwd: '/tmp', file: '/tmp/p9' })
	})

	it('keeps a path that is not there as the directory, so the pane can say why', async () => {
		expect(await resolveFilesRoute('/nope')).toEqual({ cwd: '/nope', file: null })
		expect(await resolveFilesRoute('/etc/passwd/inside')).toEqual({ cwd: '/etc/passwd/inside', file: null })
	})
})
