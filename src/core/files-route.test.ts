import { describe, expect, it } from 'vitest'
import { filesHash, filesUrl, parseFilesHash } from './files-route'

describe('parseFilesHash', () => {
	it('opens the root for the bare page, an empty fragment or a word', () => {
		expect(parseFilesHash('')).toBe('/')
		expect(parseFilesHash('#')).toBe('/')
		expect(parseFilesHash('#/')).toBe('/')
		// A fragment that is not a path is not a route: the landing pane is the usable page.
		expect(parseFilesHash('#containers')).toBe('/')
		expect(parseFilesHash('#etc')).toBe('/')
	})

	it('reads a directory or a file path', () => {
		expect(parseFilesHash('#/etc')).toBe('/etc')
		expect(parseFilesHash('#/var/chats')).toBe('/var/chats')
		expect(parseFilesHash('#/etc/passwd')).toBe('/etc/passwd')
	})

	it('collapses the spellings that name the same path', () => {
		expect(parseFilesHash('#/etc/')).toBe('/etc')
		expect(parseFilesHash('#//etc//passwd')).toBe('/etc/passwd')
		expect(parseFilesHash('#/home/./user')).toBe('/home/user')
		expect(parseFilesHash('#/home/user/../user/Documents')).toBe('/home/user/Documents')
	})

	it('clamps .. at the root, and never escapes it', () => {
		expect(parseFilesHash('#/..')).toBe('/')
		expect(parseFilesHash('#/../..')).toBe('/')
		expect(parseFilesHash('#/a/../../b')).toBe('/b')
	})

	it('decodes a segment, so a name with a space or punctuation round-trips', () => {
		expect(parseFilesHash('#/home/user/My%20Documents')).toBe('/home/user/My Documents')
		expect(parseFilesHash('#/tmp/a%23b')).toBe('/tmp/a#b')
		expect(parseFilesHash('#/tmp/a%3Fb')).toBe('/tmp/a?b')
	})

	it('refuses a malformed escape or a decoded separator', () => {
		expect(parseFilesHash('#/%E0%A4%A')).toBe('/')
		// `%2F` decodes to the separator itself, which cannot be part of one name.
		expect(parseFilesHash('#/a%2Fb')).toBe('/')
		expect(parseFilesHash('#/a%00b')).toBe('/')
	})
})

describe('filesHash', () => {
	it('names the root as #/', () => {
		expect(filesHash('/')).toBe('#/')
	})

	it('names one segment per level', () => {
		expect(filesHash('/etc')).toBe('#/etc')
		expect(filesHash('/var/chats/chat_1')).toBe('#/var/chats/chat_1')
	})

	it('encodes what a fragment cannot carry literally', () => {
		expect(filesHash('/home/user/My Documents')).toBe('#/home/user/My%20Documents')
		expect(filesHash('/tmp/a#b')).toBe('#/tmp/a%23b')
		expect(filesHash('/tmp/a?b')).toBe('#/tmp/a%3Fb')
	})

	it('round-trips every path it writes', () => {
		for (const path of [
			'/',
			'/etc',
			'/etc/passwd',
			'/home/user/My Documents',
			'/tmp/a#b',
			'/tmp/a?b',
			'/tmp/a%b',
		]) {
			expect(parseFilesHash(filesHash(path))).toBe(path)
		}
	})
})

describe('filesUrl', () => {
	it('writes the route into the page URL', () => {
		expect(filesUrl('http://localhost:4173/files.html', '/etc')).toBe('http://localhost:4173/files.html#/etc')
		expect(filesUrl('http://localhost:4173/files.html#/home', '/etc')).toBe('http://localhost:4173/files.html#/etc')
	})

	it('keeps the query string, which the route does not name', () => {
		expect(filesUrl('http://localhost:4173/files.html?tab=1', '/etc')).toBe(
			'http://localhost:4173/files.html?tab=1#/etc',
		)
	})
})
