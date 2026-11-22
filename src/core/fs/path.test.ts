import { describe, expect, it } from 'vitest'
import { FsError } from './errors'
import {
	basename,
	compactPath,
	dirname,
	expandHome,
	extensionOf,
	isAbsolutePath,
	isWithinMount,
	joinPath,
	normalizePath,
	pathSegments,
	resolvePath,
} from './path'

const HOME = '/home/user'
const CWD = '/var/chats/c1'

describe('normalizePath', () => {
	it('collapses repeated slashes, dots and parent segments', () => {
		expect(normalizePath('/a//b/./c')).toBe('/a/b/c')
		expect(normalizePath('/a/b/../c')).toBe('/a/c')
		expect(normalizePath('/a/b/../../..')).toBe('/')
		expect(normalizePath('/')).toBe('/')
	})

	it('keeps a relative path relative', () => {
		expect(normalizePath('a/./b')).toBe('a/b')
		expect(normalizePath('a/../b')).toBe('b')
		expect(normalizePath('')).toBe('.')
	})

	it('rejects a NUL byte and a path deeper than the cap', () => {
		expect(() => normalizePath('/a\0b')).toThrow(FsError)
		expect(() => normalizePath(`/${Array.from({ length: 40 }, (_, i) => `d${i}`).join('/')}`)).toThrow(FsError)
	})
})

describe('resolvePath', () => {
	it('makes a relative path absolute against the working directory', () => {
		expect(resolvePath('pages/p1', CWD, HOME)).toBe('/var/chats/c1/pages/p1')
		expect(resolvePath('../c2/x.md', CWD, HOME)).toBe('/var/chats/c2/x.md')
		expect(resolvePath('.', CWD, HOME)).toBe(CWD)
	})

	it('expands ~ and leaves absolute paths alone', () => {
		expect(resolvePath('~', CWD, HOME)).toBe(HOME)
		expect(resolvePath('~/memory/a.md', CWD, HOME)).toBe('/home/user/memory/a.md')
		expect(resolvePath('/tmp/x', CWD, HOME)).toBe('/tmp/x')
	})

	it('never escapes the root', () => {
		expect(resolvePath('/../../etc/passwd', CWD, HOME)).toBe('/etc/passwd')
	})

	it('refuses ~other, which this app has no user for', () => {
		expect(() => expandHome('~root/x', HOME)).toThrow(FsError)
	})
})

describe('path helpers', () => {
	it('splits, joins and names the way POSIX does', () => {
		expect(dirname('/a/b/c.md')).toBe('/a/b')
		expect(dirname('/a')).toBe('/')
		expect(dirname('/')).toBe('/')
		expect(basename('/a/b/c.md')).toBe('c.md')
		expect(basename('/')).toBe('/')
		expect(joinPath('/a', 'b', 'c')).toBe('/a/b/c')
		expect(pathSegments('/a/b')).toEqual(['a', 'b'])
		expect(pathSegments('/')).toEqual([])
	})

	it('reads an extension only when there is one', () => {
		expect(extensionOf('page.md')).toBe('md')
		expect(extensionOf('.hidden')).toBeUndefined()
		expect(extensionOf('noext')).toBeUndefined()
		expect(extensionOf('trailing.')).toBeUndefined()
	})

	it('detects an absolute path', () => {
		expect(isAbsolutePath('/a')).toBe(true)
		expect(isAbsolutePath('a')).toBe(false)
	})
})

describe('isWithinMount', () => {
	it('compares whole segments, not prefixes', () => {
		expect(isWithinMount('/home/user/memory', '/home/user')).toBe(true)
		expect(isWithinMount('/home/user', '/home/user')).toBe(true)
		expect(isWithinMount('/home/user2/x', '/home/user')).toBe(false)
		expect(isWithinMount('/anything', '/')).toBe(true)
	})
})

describe('compactPath', () => {
	const long = '/home/user/.local/share/pages/example.com/pricing-20261106-124007.md'

	it('leaves a path that already fits alone', () => {
		expect(compactPath('/etc', 24)).toBe('/etc')
		expect(compactPath('/', 24)).toBe('/')
	})

	it('drops whole leading segments, keeping the end where the user is', () => {
		expect(compactPath(long, 28)).toBe('…/pricing-20261106-124007.md')
		expect(compactPath(long, 44)).toBe('…/example.com/pricing-20261106-124007.md')
	})

	it('never exceeds the room it was given', () => {
		for (const max of [4, 8, 12, 16, 24, 32]) {
			expect(compactPath(long, max).length).toBeLessThanOrEqual(max)
		}
	})

	it('cuts inside a single segment only when even that cannot fit', () => {
		const cut = compactPath('/var/chats/a-very-long-chat-name', 12)
		expect(cut.startsWith('…')).toBe(true)
		expect(cut.length).toBe(12)
		expect(cut.endsWith('chat-name')).toBe(true)
	})

	it('normalises before measuring', () => {
		expect(compactPath('/etc/', 4)).toBe('/etc')
	})
})
