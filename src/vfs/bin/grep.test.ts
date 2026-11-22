import { describe, expect, it } from 'vitest'
import { grep } from './grep'
import { testContext } from './testing-context'
import type { TreeEntry } from './testing'

const tree = {
	'/home/user/Documents/a.md': 'alpha\nBeta here\n',
	'/home/user/Documents/nested/c.md': 'deep alpha\n',
	'/home/user/notes.md': 'nothing to see\n',
	'/home/user/version.txt': 'v1x2 released\n',
}

const run = (line: string, source: Record<string, string | TreeEntry> = tree) =>
	grep.run(line.split(' '), testContext(source))

describe('grep', () => {
	it('prefixes every hit with its path', async () => {
		expect((await run('grep alpha Documents')).text).toBe('Documents/a.md:alpha\nDocuments/nested/c.md:deep alpha')
	})

	it('adds the line number with -n, so a hit can be read in one more call', async () => {
		expect((await run('grep -n Beta Documents')).text).toBe('Documents/a.md:2:Beta here')
	})

	it('ignores case with -i', async () => {
		expect((await run('grep -i beta Documents')).text).toBe('Documents/a.md:Beta here')
	})

	it('searches a single file', async () => {
		expect((await run('grep see notes.md')).text).toBe('notes.md:nothing to see')
	})

	it('matches literal text, so a dot is not a wildcard', async () => {
		// A pattern engine would match `1.2` against `1x2`; a literal search must not.
		expect((await run('grep 1.2 version.txt')).status).toBe(1)
		expect((await run('grep 1x2 version.txt')).text).toBe('version.txt:v1x2 released')
	})

	it('skips a file it may not read, naming it rather than counting it', async () => {
		const result = await run('grep alpha Documents', {
			'/home/user/Documents/a.md': 'alpha\n',
			'/home/user/Documents/secret.md': { text: 'alpha hidden', mode: 0o600 },
		})
		expect(result.text).toBe("Documents/a.md:alpha\ngrep: cannot open 'Documents/secret.md': Permission denied")
	})

	it('reports no matches with status 1 instead of printing nothing', async () => {
		const message = `grep: no matches for "zzz" in Documents`
		expect(await run('grep zzz Documents')).toEqual({
			text: message,
			// Nothing matched, so the pipe receives nothing to count.
			stdout: '',
			notes: [message],
			status: 1,
		})
	})

	it('reports a path that does not exist as skipped rather than throwing', async () => {
		const result = await run('grep alpha nowhere')
		expect(result.status).toBe(1)
		expect(result.text).toBe(
			'grep: no matches for "alpha" in nowhere\ngrep: cannot open \'nowhere\': No such file or directory',
		)
	})

	it('accepts the recursive flag, because a directory already recurses', async () => {
		// A model writes `-r` by habit. Refusing it read as "this shell cannot search a directory"
		// and cost three steps looking for another way, so every spelling is the search it asked for.
		const found = 'Documents/a.md:alpha\nDocuments/nested/c.md:deep alpha'
		expect((await run('grep -r alpha Documents')).text).toBe(found)
		expect((await run('grep -R alpha Documents')).text).toBe(found)
		expect((await run('grep -rn alpha Documents')).text).toBe(
			'Documents/a.md:1:alpha\nDocuments/nested/c.md:1:deep alpha',
		)
		expect((await run('grep --recursive alpha Documents')).text).toBe(found)
	})

	it('names a hit under the path as it was typed', async () => {
		expect((await run('grep see .')).text).toBe('./notes.md:nothing to see')
	})

	it('searches the pipe above it, with no path prefix on a hit', async () => {
		// The call this exists for: `find . -name '*.md' | grep pricing`. The paths are already
		// the answer, so repeating the whole tree in front of each line would be noise.
		const piped = testContext(tree, { stdin: './a.md\n./notes.md\n' })
		expect(await grep.run(['grep', 'md'], piped)).toEqual({
			text: './a.md\n./notes.md',
			stdout: './a.md\n./notes.md\n',
			status: 0,
		})
	})

	it('numbers the lines of a pipe with -n', async () => {
		const piped = testContext(tree, { stdin: 'alpha\nbeta\nalpha\n' })
		expect((await grep.run(['grep', '-n', 'alpha'], piped)).text).toBe('1:alpha\n3:alpha')
	})

	it('hands the pipe nothing when nothing matched', async () => {
		const piped = testContext(tree, { stdin: 'alpha\n' })
		const result = await grep.run(['grep', 'zzz'], piped)
		expect(result.stdout).toBe('')
		expect(result.text).toBe('grep: no matches for "zzz" in -')
		expect(result.status).toBe(1)
	})

	it('says when it stopped at the match cap, on a pipe as well as in a tree', async () => {
		// A search that quietly stopped is indistinguishable from one that found nothing, and a
		// piped `find` produces far more lines than this shell will report.
		const piped = testContext(tree, { stdin: Array.from({ length: 300 }, () => 'alpha').join('\n') })
		const result = await grep.run(['grep', 'alpha'], piped)
		expect(result.text).toContain('grep: stopped after 200 matches; narrow the search')
		expect((result.stdout ?? '').split('\n').filter((line) => line !== '')).toHaveLength(200)
	})

	it('says there is no input when nothing is piped and no path is given', async () => {
		// POSIX-strict: no path means the pipe, so a search of the working directory has to be
		// spelled `.` — a command that quietly found nothing is worse than one sentence.
		expect(await run('grep see')).toEqual({
			text: 'grep: no input; pass a file name, or put this command after a |',
			status: 1,
		})
	})

	it('refuses a pattern engine it does not implement', async () => {
		const result = await run('grep -E "a|b" Documents')
		expect(result.status).toBe(2)
		expect(result.text).toBe(`grep: invalid option -- 'E'\nusage: grep [-i] [-n] [-C N] text [path ...]`)
	})

	it('answers -A and -B by name, pointing at the option this shell has', async () => {
		// A model reaches for `-A 5` by habit. "invalid option -- 'A'" makes it guess; naming
		// `-C N` lets it recover in the step that failed.
		for (const line of ['grep -A 5 RAG page.md', 'grep -B2 RAG page.md', 'grep --after-context=5 RAG page.md']) {
			const result = await run(line)
			expect(result.status, line).toBe(2)
			expect(result.text, line).toContain('use -C N')
			expect(result.text, line).toContain('usage: grep [-i] [-n] [-C N] text [path ...]')
		}
	})

	it('does not mistake a search text for a context flag', async () => {
		// `grep -A` is a flag; the text `A-5` and a path are not.
		const context = testContext({ '/home/user/a.md': 'A-5 marker\n' })
		const result = await grep.run(['grep', 'A-5', 'a.md'], context)
		expect(result.text).toBe('a.md:A-5 marker')
	})

	it('asks for the search text when it is missing', async () => {
		expect((await run('grep')).status).toBe(2)
	})

	describe('-C', () => {
		const context = testContext({ '/home/user/a.md': 'one\ntwo\nTHREE\nfour\nfive\nsix\n' })

		it('adds the lines around a hit, marking the hit with a colon', async () => {
			// The model's next call after a bare hit is often "what was that sentence?", so the
			// window is one flag rather than a second command.
			const result = await grep.run(['grep', '-n', '-C', '1', 'THREE', 'a.md'], context)
			expect(result.text).toBe('a.md-2-two\na.md:3:THREE\na.md-4-four')
		})

		it('clamps the window at the ends of the file', async () => {
			expect((await grep.run(['grep', '-n', '-C', '2', 'six', 'a.md'], context)).text).toBe(
				'a.md-4-four\na.md-5-five\na.md:6:six',
			)
		})

		it('prints a line once when two hits share a window', async () => {
			const shared = testContext({ '/home/user/b.md': 'A\nx\nB\n' })
			expect((await grep.run(['grep', '-n', '-C', '1', 'A', 'b.md'], shared)).text).toBe('b.md:1:A\nb.md-2-x')
			// Both edges of the file, because a window wider than the file must not invent lines.
			expect((await grep.run(['grep', '-n', '-C', '2', 'A', 'b.md'], shared)).text).toBe(
				'b.md:1:A\nb.md-2-x\nb.md-3-B',
			)
		})

		it('shows context on a pipe, where the match is the only line with a colon', async () => {
			const piped = testContext({}, { stdin: 'one\ntwo\nTHREE\nfour\n' })
			expect((await grep.run(['grep', '-n', '-C', '1', 'THREE'], piped)).text).toBe('2-two\n3:THREE\n4-four')
		})

		it('refuses a context length that is not a whole number', async () => {
			const result = await run('grep -C two THREE a.md')
			expect(result.status).toBe(2)
			expect(result.text).toContain("invalid context length: 'two'")
		})
	})
})
