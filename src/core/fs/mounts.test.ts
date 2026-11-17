import { describe, expect, it } from 'vitest'
import { canWrite, LM_ACCESS } from './mode'
import {
	chatDirectory,
	CHAT_ROOT,
	describeMounts,
	findMount,
	HOME,
	MEMORY_DIR,
	PAGE_LIBRARY,
	SKILLS_DIR,
	isMountAncestor,
	isWritableMountPoint,
	MOUNTS,
	mountRoots,
	ROOT_MOUNT,
	SCRATCH,
} from './mounts'

describe('findMount', () => {
	it('picks the most specific mount', () => {
		expect(findMount(`${MEMORY_DIR}/a.md`)?.path).toBe(MEMORY_DIR)
		expect(findMount(`${PAGE_LIBRARY}/x.md`)?.path).toBe(PAGE_LIBRARY)
		expect(findMount(`${SKILLS_DIR}/x/SKILL.md`)?.path).toBe(SKILLS_DIR)
		expect(findMount('/home/user/other.md')?.path).toBe(HOME)
		expect(findMount('/tmp/notes.md')?.path).toBe(SCRATCH)
	})

	it('keeps a chat directory inside the chat mount, which is where its own mode applies', () => {
		expect(findMount(chatDirectory('c1'))?.path).toBe(CHAT_ROOT)
		expect(findMount('/var/chats/c1/pages/p1')?.path).toBe(CHAT_ROOT)
		expect(findMount('/var/chats/index.md')?.path).toBe(CHAT_ROOT)
	})
	it('does not match a prefix that is not a whole segment', () => {
		expect(findMount('/home/user2/x')?.path).toBe('/')
	})

	it('falls back to the read-only root mount for a directory above the mounts', () => {
		expect(findMount('/nowhere/x')?.path).toBe('/')
		expect(findMount('/home')?.path).toBe('/')
		expect(findMount('/var')?.path).toBe('/')
		expect(canWrite(ROOT_MOUNT, LM_ACCESS)).toBe(false)
	})

	it('gives the accounts their own mount above the settings one', () => {
		expect(findMount('/etc')?.path).toBe('/etc')
		expect(findMount('/etc/passwd')?.path).toBe('/etc')
		expect(findMount('/etc/group')?.path).toBe('/etc')
		// A more specific row wins, so the settings stay beside the accounts.
		expect(findMount('/etc/local-browser-ai/settings.md')?.path).toBe('/etc/local-browser-ai')
	})
})

describe('the mount table', () => {
	it('lets the model write memory and the scratchpad', () => {
		expect(isWritableMountPoint(MEMORY_DIR)).toBe(true)
		expect(isWritableMountPoint(SCRATCH)).toBe(true)
	})

	it('keeps the home root, the chat root and the user-facing directories read-only until a grant', () => {
		expect(isWritableMountPoint(HOME)).toBe(false)
		expect(isWritableMountPoint(CHAT_ROOT)).toBe(false)
		expect(isWritableMountPoint(SKILLS_DIR)).toBe(false)
		expect(isWritableMountPoint(`${HOME}/Documents`)).toBe(false)
		expect(isWritableMountPoint(HOME)).toBe(false)
	})

	it('keeps configuration, the shipped tree and the quarantine read-only for the model', () => {
		expect(isWritableMountPoint('/etc/local-browser-ai')).toBe(false)
		expect(isWritableMountPoint('/usr/share/doc')).toBe(false)
		expect(isWritableMountPoint('/proc/tabs')).toBe(false)
		expect(isWritableMountPoint(`${PAGE_LIBRARY}/.incoming`)).toBe(false)
	})

	it('asks before writing a skill, and never before writing memory', () => {
		expect(findMount(SKILLS_DIR)?.denied).toBe('ask')
		expect(findMount(`${HOME}/Documents`)?.denied).toBe('ask')
		expect(findMount(MEMORY_DIR)?.denied).toBe('fail')
		expect(findMount('/etc/local-browser-ai')?.denied).toBe('fail')
	})

	it('grants the model no access at all to the capture quarantine', () => {
		const incoming = findMount(`${PAGE_LIBRARY}/.incoming`)
		expect(incoming && canWrite(incoming, LM_ACCESS)).toBe(false)
		expect(incoming?.group).toBe('user')
	})

	it('states every mount once', () => {
		const roots = mountRoots()
		expect(roots).toContain('/etc/local-browser-ai')
		expect(roots).toContain(HOME)
		expect(roots).toContain('/usr/share')
		expect(roots).toContain(SCRATCH)
		expect(roots).toContain(CHAT_ROOT)
		expect(new Set(MOUNTS.map((mount) => mount.path)).size).toBe(MOUNTS.length)
	})

	it('has no holes: a doubled comma would make a row `undefined` and crash every lookup', () => {
		expect(MOUNTS.every((mount) => mount !== undefined && typeof mount.path === 'string')).toBe(true)
	})

	it('describes itself for the tool description, marking what is writable', () => {
		const text = describeMounts()
		expect(text).toContain(`${MEMORY_DIR} (writable)`)
		expect(text).toContain(`${HOME} (read-only)`)
		expect(text).toContain('/etc/local-browser-ai (read-only)')
	})

	it('treats the directories above the mounts as the tree spine', () => {
		expect(isMountAncestor('/')).toBe(true)
		expect(isMountAncestor('/home')).toBe(true)
		expect(isMountAncestor('/var')).toBe(true)
		expect(isMountAncestor(MEMORY_DIR)).toBe(false)
		expect(isMountAncestor('/tmp')).toBe(false)
	})
})
