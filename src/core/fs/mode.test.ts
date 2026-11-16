import { describe, expect, it } from 'vitest'
import {
	canExecute,
	canRead,
	canWrite,
	LM_ACCESS,
	MODE_DIR,
	MODE_DIR_PRIVATE,
	MODE_DIR_SCRATCH,
	MODE_DIR_SHARED,
	MODE_FILE,
	modeString,
	permittedBits,
	USER_ACCESS,
} from './mode'
import type { Permitted } from './types'

const subject = (overrides: Partial<Permitted> = {}): Permitted => ({
	owner: 'user',
	group: 'agents',
	mode: MODE_DIR,
	...overrides,
})

describe('permittedBits', () => {
	it('gives the owner the owner triad and a group member the group triad', () => {
		const dir = subject({ mode: 0o750 })
		expect(permittedBits(dir, LM_ACCESS)).toBe(0o5)
		expect(permittedBits({ ...dir, owner: 'lm' }, LM_ACCESS)).toBe(0o7)
	})

	it('falls through to other when neither owner nor group matches', () => {
		expect(permittedBits(subject({ group: 'user', mode: 0o705 }), LM_ACCESS)).toBe(0o5)
	})

	it('lets the user through everything, because the user is the owner of the browser', () => {
		expect(permittedBits(subject({ owner: 'lm', group: 'user', mode: 0o000 }), USER_ACCESS)).toBe(0o7)
	})
})

describe('canRead / canWrite / canExecute', () => {
	it('reads a page library file but cannot write it', () => {
		const page = subject({ mode: MODE_DIR })
		expect(canRead(page, LM_ACCESS)).toBe(true)
		expect(canWrite(page, LM_ACCESS)).toBe(false)
		expect(canExecute(page, LM_ACCESS)).toBe(true)
	})

	it('writes memory without asking, because the directory is group-writable', () => {
		expect(canWrite(subject({ mode: MODE_DIR_SHARED }), LM_ACCESS)).toBe(true)
	})

	it('cannot enter the capture quarantine: no triad grants anything', () => {
		const incoming = subject({ group: 'user', mode: MODE_DIR_PRIVATE })
		expect(canRead(incoming, LM_ACCESS)).toBe(false)
		expect(canExecute(incoming, LM_ACCESS)).toBe(false)
	})

	it('owns what it created, so a model file is readable and writable by the model', () => {
		const draft = subject({ owner: 'lm', mode: MODE_FILE })
		expect(canRead(draft, LM_ACCESS)).toBe(true)
		expect(canWrite(draft, LM_ACCESS)).toBe(true)
	})
})

describe('modeString', () => {
	it('prints the GNU column for the modes this app uses', () => {
		expect(modeString('dir', MODE_DIR)).toBe('drwxr-x---')
		expect(modeString('dir', MODE_DIR_SHARED)).toBe('drwxrwx---')
		expect(modeString('file', MODE_FILE)).toBe('-rw-r-----')
		expect(modeString('file', 0o444)).toBe('-r--r--r--')
		expect(modeString('symlink', 0o777)).toBe('lrwxrwxrwx')
	})

	it('prints the sticky bit as T when other has no execute, and t when it does', () => {
		expect(modeString('dir', MODE_DIR_SCRATCH)).toBe('drwxrwx--T')
		expect(modeString('dir', 0o1777)).toBe('drwxrwxrwt')
	})

	it('prints setuid and setgid in the execute position', () => {
		expect(modeString('file', 0o4755)).toBe('-rwsr-xr-x')
		expect(modeString('file', 0o4644)).toBe('-rwSr--r--')
		expect(modeString('file', 0o2755)).toBe('-rwxr-sr-x')
	})
})
