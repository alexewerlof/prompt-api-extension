import { describe, expect, it } from 'vitest'
import { ls } from './ls'
import { testContext } from './testing-context'

const tree = {
	'/home/user/Documents/a.md': 'hello\n',
	'/home/user/Documents/b.md': { text: 'x', mode: 0o600 },
	'/home/user/Documents/sub/c.md': 'deep\n',
	'/home/user/Documents/empty': { kind: 'dir' as const },
	// Group and other hold nothing, so the model cannot read it — the mode, not a setting.
	'/home/user/.secret': { kind: 'dir' as const, mode: 0o700 },
	'/home/user/.secret/key': 'k',
}

const run = (line: string) => ls.run(line.split(' '), testContext(tree))

describe('ls', () => {
	it('prints names one per line, with nothing appended', async () => {
		expect(await run('ls Documents')).toEqual({ text: 'a.md\nb.md\nempty\nsub', status: 0 })
	})

	it('defaults to the working directory and hides dot entries', async () => {
		expect((await run('ls')).text).toBe('Documents')
	})

	it('shows the mode, link count, owner, size and date with -l', async () => {
		expect((await run('ls -l Documents')).text).toBe(
			[
				'-rw-r----- 1 user agents 6 - a.md',
				'-rw------- 1 user agents 1 - b.md',
				'drwxr-x--- 1 user agents 0 - empty',
				'drwxr-x--- 1 user agents 0 - sub',
			].join('\n'),
		)
	})

	it('prints a file operand as it was written', async () => {
		expect((await run('ls Documents/a.md')).text).toBe('Documents/a.md')
	})

	it('stats a file operand with -l, which is how one file is examined', async () => {
		expect((await run('ls -l Documents/a.md')).text).toBe('-rw-r----- 1 user agents 6 - Documents/a.md')
	})

	it('expands ~ to the home directory', async () => {
		expect((await run('ls ~')).text).toBe('Documents')
	})

	it('header-separates several operands so two listings cannot read as one', async () => {
		expect((await run('ls Documents/empty Documents/sub')).text).toBe('Documents/empty:\n\nDocuments/sub:\nc.md')
	})

	it('prints nothing for an empty directory, as GNU does', async () => {
		expect(await run('ls Documents/empty')).toEqual({ text: '', status: 0 })
	})

	it('reports a missing path and still lists the rest', async () => {
		const result = await run('ls nope Documents/sub')
		expect(result.status).toBe(1)
		expect(result.text).toBe(`ls: cannot access 'nope': No such file or directory\n\nDocuments/sub:\nc.md`)
	})

	it('refuses a directory it may not read', async () => {
		const result = await run('ls .secret')
		expect(result.status).toBe(1)
		expect(result.text).toBe(`ls: cannot access '.secret': Permission denied`)
	})

	it('refuses an option it does not implement', async () => {
		const result = await run('ls -a')
		expect(result.status).toBe(2)
		expect(result.text).toBe(`ls: invalid option -- 'a'\nusage: ls [-l] [path ...]`)
	})
})
