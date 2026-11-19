import { describe, expect, it } from 'vitest'
import { MAX_PIPELINES, MAX_STAGES, parseShellLine, renderCommand, renderPipeline, shellQuote } from './parse'

/** Every stage of every pipeline, so an assertion about a plain command stays the same shape. */
function words(line: string): string[][] {
	const parsed = parseShellLine(line)
	if (!parsed.ok) throw new Error(parsed.error)
	return parsed.pipelines.flatMap((pipeline) => pipeline.stages.map((stage) => stage.words))
}

/** The pipelines, each as its stage words joined — the shape a `|` has to produce. */
function shape(line: string): string[][] {
	const parsed = parseShellLine(line)
	if (!parsed.ok) throw new Error(parsed.error)
	return parsed.pipelines.map((pipeline) => pipeline.stages.map((stage) => stage.words.join(' ')))
}

function error(line: string): string {
	const parsed = parseShellLine(line)
	if (parsed.ok) throw new Error('expected a refusal')
	return parsed.error
}

describe('parseShellLine', () => {
	it('splits on whitespace', () => {
		expect(words('ls -l /home/user')).toEqual([['ls', '-l', '/home/user']])
	})

	it('collapses runs of whitespace, including tabs', () => {
		expect(words('  cat \t a.md   b.md ')).toEqual([['cat', 'a.md', 'b.md']])
	})

	it('reads an empty line as no commands', () => {
		expect(parseShellLine('')).toEqual({ ok: true, pipelines: [] })
		expect(parseShellLine('   ')).toEqual({ ok: true, pipelines: [] })
	})

	it('groups inside single and double quotes', () => {
		expect(words(`grep 'two words' x.md`)).toEqual([['grep', 'two words', 'x.md']])
		expect(words('grep "two words" x.md')).toEqual([['grep', 'two words', 'x.md']])
	})

	it('keeps quotes of the other kind inside a quoted word', () => {
		expect(words(`grep "it's here" x.md`)).toEqual([['grep', "it's here", 'x.md']])
	})

	it('reads an empty quoted argument as an argument', () => {
		expect(words('grep "" x.md')).toEqual([['grep', '', 'x.md']])
		expect(words('cat ""')).toEqual([['cat', '']])
	})

	it('does not split on a separator inside quotes', () => {
		expect(words('grep "a;b" x.md')).toEqual([['grep', 'a;b', 'x.md']])
		expect(words('grep "a&&b" x.md')).toEqual([['grep', 'a&&b', 'x.md']])
	})

	it('treats a quoted metacharacter as literal text', () => {
		expect(words('ls "*"')).toEqual([['ls', '*']])
		expect(words('grep "a.b" x.md')).toEqual([['grep', 'a.b', 'x.md']])
	})

	it('chains with a semicolon, recording the connector', () => {
		const parsed = parseShellLine('pwd; ls /tmp')
		expect(parsed).toEqual({
			ok: true,
			pipelines: [
				{ stages: [{ words: ['pwd'] }], connector: 'first' },
				{ stages: [{ words: ['ls', '/tmp'] }], connector: 'always' },
			],
		})
	})

	it('chains with &&, which the runner runs only after a success', () => {
		const parsed = parseShellLine('ls /nope && pwd')
		expect(parsed.ok && parsed.pipelines.map((pipeline) => pipeline.connector)).toEqual(['first', 'and'])
	})

	it('joins two commands into one pipeline', () => {
		expect(shape('find . -name *.md | grep pricing | head -n 3')).toEqual([
			['find . -name *.md', 'grep pricing', 'head -n 3'],
		])
	})

	it('counts a pipeline as one entry in a chain', () => {
		// One echo and one exit status per entry, so `;` separates pipelines and `|` joins stages.
		expect(shape('find . | wc -l; pwd')).toEqual([['find .', 'wc -l'], ['pwd']])
		expect(shape('pwd && find . | tail -n 2')).toEqual([['pwd'], ['find .', 'tail -n 2']])
	})

	it('refuses a stage with no command, at either end or in the middle', () => {
		const sentence = 'a pipeline stage is empty; name a command on both sides of |'
		expect(error('| ls')).toBe(sentence)
		expect(error('ls |')).toBe(sentence)
		expect(error('ls | | tail')).toBe(sentence)
		expect(error('find . |   ')).toBe(sentence)
	})

	it('refuses || by name, since the shell runs ; and && instead', () => {
		expect(error('ls /nope || pwd')).toBe('|| is not supported; use ; to run a command whatever happened')
	})

	it('refuses a pipeline longer than the cap', () => {
		const line = Array.from({ length: MAX_STAGES + 1 }, () => 'pwd').join(' | ')
		expect(error(line)).toMatch(new RegExp(`at most ${MAX_STAGES} commands can be piped`))
	})

	it('ignores an empty segment, so a trailing separator is harmless', () => {
		expect(words('pwd;')).toEqual([['pwd']])
		expect(words('pwd;;ls')).toEqual([['pwd'], ['ls']])
		expect(words('pwd && && ls')).toEqual([['pwd'], ['ls']])
	})

	it('refuses a chain longer than the cap', () => {
		const line = Array.from({ length: MAX_PIPELINES + 1 }, () => 'pwd').join('; ')
		expect(error(line)).toMatch(new RegExp(`at most ${MAX_PIPELINES} commands`))
	})

	it('names the feature it refuses, not the character', () => {
		expect(error('ls > out.txt')).toBe('redirection is not supported; this shell is read-only')
		expect(error('cat < in.txt')).toBe('redirection is not supported; this shell has no stdin')
		expect(error('cat $HOME/x')).toBe('variables are not supported; write the value out')
		expect(error('cat `pwd`/x')).toBe('command substitution is not supported')
		expect(error('cat a\\ b')).toBe('escapes are not supported; use quotes')
	})

	it('passes wildcards through, because only find expands them', () => {
		// No glob expansion happens here: `ls *.md` looks for a file named `*.md`, which is a
		// POSIX shell's own answer once nothing on the shell will expand it.
		expect(words('ls *.md')).toEqual([['ls', '*.md']])
		expect(words("find . -name '*.md'")).toEqual([['find', '.', '-name', '*.md']])
		expect(words('find . -name a?.md')).toEqual([['find', '.', '-name', 'a?.md']])
	})

	it('still refuses a character class, naming the wildcards it has instead', () => {
		// Unquoted, because quoting is what makes any metacharacter literal — and `find` is the
		// command that would have wanted a class.
		expect(error('find . -name [ab].md')).toBe('character classes are not supported; in find -name use * and ?')
	})

	it('refuses a lone & but allows the && between two commands', () => {
		expect(error('pwd &')).toMatch(/background jobs are not supported/)
		expect(words('pwd && ls')).toEqual([['pwd'], ['ls']])
	})

	it('reports an unterminated quote instead of guessing', () => {
		expect(error("grep 'abc x.md")).toBe('unterminated single quote')
		expect(error('grep "abc x.md')).toBe('unterminated double quote')
	})
})

describe('shellQuote', () => {
	it('leaves a plain word alone', () => {
		expect(shellQuote('/var/chats/c1/pages')).toBe('/var/chats/c1/pages')
		expect(shellQuote('grep')).toBe('grep')
	})

	it('quotes a word with a space or a metacharacter', () => {
		expect(shellQuote('two words')).toBe('"two words"')
		expect(shellQuote('a|b')).toBe('"a|b"')
	})

	it('falls back to single quotes when the word holds a double quote', () => {
		expect(shellQuote('say "hi"')).toBe(`'say "hi"'`)
	})

	it('renders an empty word as an empty pair of quotes', () => {
		expect(shellQuote('')).toBe("''")
	})
})

describe('renderCommand', () => {
	it('echoes the parsed words, so a quoted argument stays visibly quoted', () => {
		expect(renderCommand(['grep', 'two words', 'x.md'])).toBe('grep "two words" x.md')
	})
})

describe('renderPipeline', () => {
	it('joins the stages with the pipe the model wrote, quoting each stage on its own', () => {
		expect(
			renderPipeline({
				stages: [{ words: ['find', '.', '-name', '*.md'] }, { words: ['grep', 'two words'] }],
				connector: 'first',
			}),
		).toBe('find . -name "*.md" | grep "two words"')
	})

	it('leaves a single command exactly as renderCommand writes it', () => {
		const words = ['ls', '-l', '/etc']
		expect(renderPipeline({ stages: [{ words }], connector: 'first' })).toBe(renderCommand(words))
	})
})
