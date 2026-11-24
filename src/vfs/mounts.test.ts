import { describe, expect, it } from 'vitest'
import { canWrite, LM_ACCESS } from '../core/fs/mode'
import {
	BIN_DIR,
	chatDirectory,
	CHAT_ROOT,
	HOME,
	MEMORY_DIR,
	PAGE_LIBRARY,
	SKILLS_DIR,
	SCRATCH,
	SYSTEM_PROMPT_PATH,
} from '../core/fs/locations'
import {
	findMount,
	isMountAncestor,
	isWritableMountPoint,
	MOUNTS,
	MOUNT_DEVICE,
	mountFlags,
	mountFstype,
	mountRoots,
	ROOT_MOUNT,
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

	it('gives the accounts their own mount', () => {
		expect(findMount('/etc')?.path).toBe('/etc')
		expect(findMount('/etc/passwd')?.path).toBe('/etc')
		expect(findMount('/etc/group')?.path).toBe('/etc')
	})

	it('gives the shell commands a /bin of their own, one level deep', () => {
		expect(findMount(BIN_DIR)?.path).toBe(BIN_DIR)
		expect(findMount(`${BIN_DIR}/grep`)?.path).toBe(BIN_DIR)
	})

	it('gives the shared system prompt a file of its own under /usr/share', () => {
		// One path for the tree, the Settings link and the renderer: the prompt is a document the
		// user can open, not a field on a settings card.
		expect(SYSTEM_PROMPT_PATH).toBe('/usr/share/system.md')
		expect(findMount(SYSTEM_PROMPT_PATH)?.path).toBe('/usr/share')
		expect(isWritableMountPoint('/usr/share')).toBe(false)
	})
})

describe('the mount table', () => {
	it('lets the model write memory and the scratchpad', () => {
		// Memory is a short path under home, so `ls ~` shows it and `ls ~/memory` is the list of
		// notes. It stores its files rather than rendering them: a note is what the model wrote.
		expect(MEMORY_DIR).toBe(`${HOME}/memory`)
		expect(findMount(MEMORY_DIR)?.provider).toBeUndefined()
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

	it('keeps configuration, the browser state and the page library read-only for the model', () => {
		expect(isWritableMountPoint('/etc')).toBe(false)
		expect(isWritableMountPoint('/proc')).toBe(false)
		expect(isWritableMountPoint('/proc/version')).toBe(false)
		// The library is a projection of the page records, so there is no file to write.
		expect(isWritableMountPoint(PAGE_LIBRARY)).toBe(false)
	})

	it('keeps /bin read-only although its files are world-executable', () => {
		// The bits say r-x for group agents, which is what makes `ls -l /bin` read like a real one;
		// what stops a write is the mount being rendered, not the mode.
		const bin = findMount(BIN_DIR)
		expect(bin && canWrite(bin, LM_ACCESS)).toBe(false)
		expect(isWritableMountPoint(`${BIN_DIR}/ls`)).toBe(false)
	})

	it('asks before writing a skill, and never before writing memory', () => {
		expect(findMount(SKILLS_DIR)?.denied).toBe('ask')
		expect(findMount(`${HOME}/Documents`)?.denied).toBe('ask')
		expect(findMount(MEMORY_DIR)?.denied).toBe('fail')
		expect(findMount('/etc')?.denied).toBe('fail')
	})

	it('states every mount once', () => {
		const roots = mountRoots()
		expect(roots).toContain(HOME)
		expect(roots).toContain('/proc')
		expect(roots).toContain(SCRATCH)
		expect(roots).toContain(CHAT_ROOT)
		expect(new Set(MOUNTS.map((mount) => mount.path)).size).toBe(MOUNTS.length)
	})

	it('has no holes: a doubled comma would make a row `undefined` and crash every lookup', () => {
		expect(MOUNTS.every((mount) => mount !== undefined && typeof mount.path === 'string')).toBe(true)
	})

	it('derives the type and the flags `mount` prints', () => {
		const byPath = (path: string) => MOUNTS.find((mount) => mount.path === path)!

		expect(MOUNT_DEVICE).toBe('lbai')
		expect(mountFstype(byPath('/etc'))).toBe('render')
		expect(mountFstype(byPath(BIN_DIR))).toBe('render')
		expect(mountFstype(byPath(CHAT_ROOT))).toBe('idb')
		// A kernel filesystem names itself rather than being derived.
		expect(mountFstype(byPath('/proc'))).toBe('proc')

		// Every stored mount shares one backend; the scratchpad is also emptied at every start.
		expect(mountFlags(byPath(HOME))).toEqual(['shared'])
		expect(mountFlags(byPath(SCRATCH))).toEqual(['shared', 'cleared-on-start'])
		expect(mountFlags(byPath('/etc'))).toEqual([])
	})

	it('treats the directories above the mounts as the tree spine', () => {
		expect(isMountAncestor('/')).toBe(true)
		expect(isMountAncestor('/home')).toBe(true)
		expect(isMountAncestor('/var')).toBe(true)
		expect(isMountAncestor(MEMORY_DIR)).toBe(false)
		expect(isMountAncestor('/tmp')).toBe(false)
	})
})
