import { describe, expect, it } from 'vitest'
import { clipOutput, failure, fileHeader, joinParts, output, plural, shellResultText, usageError } from './output'

describe('status helpers', () => {
	it('defaults to success and marks a failure with status 1', () => {
		expect(output('done')).toEqual({ text: 'done', status: 0 })
		expect(failure('no matches')).toEqual({ text: 'no matches', status: 1 })
	})

	it('uses status 2 for a command line that did not make sense', () => {
		expect(usageError('head', `invalid option -- 'c'`, 'head [-n N] [file ...]')).toEqual({
			text: `head: invalid option -- 'c'\nusage: head [-n N] [file ...]`,
			status: 2,
		})
	})
})

describe('clipOutput', () => {
	it('leaves text under the ceiling alone', () => {
		expect(clipOutput('abc', 10)).toBe('abc')
	})

	it('keeps text exactly at the ceiling', () => {
		expect(clipOutput('abcd', 4)).toBe('abcd')
	})

	it('marks a clip with the commands that would narrow it', () => {
		const clipped = clipOutput('abcdefghij', 4)
		expect(clipped.startsWith('abcd\n')).toBe(true)
		expect(clipped).toContain('clipped at 4 characters')
		expect(clipped).toContain('head -n')
		expect(clipped).toContain('tail -n')
		expect(clipped).toContain('grep -n')
	})

	it('names the document reader first, because a clipped page is read with toc', () => {
		// A long markdown file is not narrowed with `head`: it is read a section at a time.
		const clipped = clipOutput('abcdefghij', 4)
		expect(clipped).toContain('`toc <file>`')
		expect(clipped).toContain('`toc -s "## Heading" <file>`')
		expect(clipped.indexOf('toc <file>')).toBeLessThan(clipped.indexOf('head -n'))
	})
})

describe('shellResultText', () => {
	it('sends a successful result as its text, with no wrapper', () => {
		expect(shellResultText({ output: '/var/chats/2$ pwd\n/var/chats/2', status: 0 })).toBe(
			'/var/chats/2$ pwd\n/var/chats/2',
		)
	})

	it('appends the status only when the command failed', () => {
		const output = "/var/chats/2$ cat nope\ncat: cannot open 'nope': No such file or directory"
		expect(shellResultText({ output, status: 1 })).toBe(`${output}\nexit 1`)
	})

	it('distinguishes a usage error from a command that ran and failed', () => {
		expect(shellResultText({ output: 'usage: head [-n N] [file ...]', status: 2 })).toBe(
			'usage: head [-n N] [file ...]\nexit 2',
		)
	})

	it('does not start with a blank line when the command printed nothing', () => {
		expect(shellResultText({ output: '', status: 1 })).toBe('exit 1')
	})
})

describe('file sections', () => {
	it('announces a file the way GNU does', () => {
		expect(fileHeader('/tmp/a.md')).toBe('==> /tmp/a.md <==')
	})

	it('puts exactly one newline between two files', () => {
		expect(
			joinParts([
				{ header: 'a', text: 'one\n' },
				{ header: 'b', text: 'two\n' },
			]),
		).toBe('==> a <==\none\n==> b <==\ntwo\n')
	})

	it('separates a file from the line before it even when the text has no newline', () => {
		expect(
			joinParts([
				{ header: 'a', text: 'one' },
				{ header: 'b', text: 'two' },
			]),
		).toBe('==> a <==\none\n==> b <==\ntwo')
	})

	it('keeps a failure where its operand was', () => {
		expect(
			joinParts([{ text: "cat: cannot open 'x': No such file or directory" }, { header: 'a', text: 'one\n' }]),
		).toBe("cat: cannot open 'x': No such file or directory\n==> a <==\none\n")
	})
})

describe('plural', () => {
	it('follows GNU wording', () => {
		expect(plural(1, 'file')).toBe('1 file')
		expect(plural(3, 'file')).toBe('3 files')
		expect(plural(0, 'match', 'matches')).toBe('0 matches')
	})
})
