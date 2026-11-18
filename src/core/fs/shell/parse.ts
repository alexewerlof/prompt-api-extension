/**
 * The command-line parser.
 *
 * It reads a line the way bash does, then stops: whitespace separates, `'…'` and `"…"` group,
 * `;` and `&&` join two commands. Everything else bash would interpret is refused **by name**,
 * because a refusal a model can act on costs one step and a generic syntax error costs three.
 */

/** One command in a chain, with the operator that reaches it. */
export interface Segment {
	words: string[]
	/** `first` runs; `always` follows `;`; `and` follows `&&` and is skipped when the last status was nonzero. */
	connector: 'first' | 'always' | 'and'
}

export type ParseResult = { ok: true; segments: Segment[] } | { ok: false; error: string }

/**
 * How many commands one call may chain.
 *
 * A chain is how a model expresses "look here, then there" without pipes, so it is worth
 * having — but an unbounded one turns one tool call into a program, and its output is clipped
 * at the end, which means the part that mattered could be the part that was cut.
 */
export const MAX_SEGMENTS = 4

/**
 * The characters this shell refuses, and the sentence that says what to do instead.
 *
 * Each message names the feature, not the character: `|` alone means nothing to a model that
 * has to work out why. `$` covers variables; the backtick covers substitution; `\` covers
 * escapes, which quoting replaces.
 *
 * `*` and `?` are deliberately **not** here: this shell never expands a glob, so they are
 * ordinary characters everywhere except `find -name`, which reads them itself. Refusing them
 * would reject the one command that wants them, and a quoted `'*.md'` was always accepted. `[`
 * and `]` stay refused, because character classes are the one wildcard form `find` does not have
 * and a bracket that silently means nothing is worse than a sentence naming the alternative.
 */
const REFUSALS: Readonly<Record<string, string>> = {
	'|': 'pipes are not supported; pass the path to grep instead',
	'>': 'redirection is not supported; this shell is read-only',
	'<': 'redirection is not supported; this shell has no stdin',
	'[': 'character classes are not supported; in find -name use * and ?',
	']': 'character classes are not supported; in find -name use * and ?',
	$: 'variables are not supported; write the value out',
	'`': 'command substitution is not supported',
	'\\': 'escapes are not supported; use quotes',
}

/** Parse one command line. Never throws: a bad line is a result, like any other failure. */
export function parseShellLine(line: string): ParseResult {
	const segments: Segment[] = []
	let words: string[] = []
	let word = ''
	/** True once a quote has been opened, so `""` is one empty argument and not no argument. */
	let inWord = false
	let quote: "'" | '"' | null = null
	/** The operator in front of the next segment. */
	let next: Segment['connector'] = 'first'

	const endWord = () => {
		if (!inWord) return
		words.push(word)
		word = ''
		inWord = false
	}

	/** Close the segment being built. An empty one (`;;`, a trailing `;`) means nothing. */
	const endSegment = (): string | undefined => {
		endWord()
		if (words.length === 0) return undefined
		if (segments.length >= MAX_SEGMENTS) {
			return `at most ${MAX_SEGMENTS} commands can be chained with ; or &&`
		}
		segments.push({ words, connector: next })
		words = []
		next = 'always'
		return undefined
	}

	for (let index = 0; index < line.length; index += 1) {
		const character = line[index]
		if (character === undefined) continue

		if (quote) {
			if (character === quote) {
				quote = null
				continue
			}
			word += character
			continue
		}

		if (character === "'" || character === '"') {
			quote = character
			inWord = true
			continue
		}

		if (/\s/.test(character)) {
			endWord()
			continue
		}

		if (character === ';') {
			const error = endSegment()
			if (error) return { ok: false, error }
			continue
		}

		if (character === '&') {
			if (line[index + 1] !== '&') {
				return { ok: false, error: 'background jobs are not supported (`&&` between two commands is)' }
			}
			index += 1
			const error = endSegment()
			if (error) return { ok: false, error }
			next = 'and'
			continue
		}

		const refusal = REFUSALS[character]
		if (refusal) return { ok: false, error: refusal }

		word += character
		inWord = true
	}

	if (quote) return { ok: false, error: `unterminated ${quote === "'" ? 'single' : 'double'} quote` }

	const error = endSegment()
	if (error) return { ok: false, error }
	return { ok: true, segments }
}

/**
 * Quote a word for the echo line, so the model can see what its own quoting produced.
 *
 * The echo is the only place a parse is made visible: `grep "a b" x` and `grep a b x` are
 * different commands, and an echo that dropped the quotes would make them look the same.
 */
export function shellQuote(word: string): string {
	if (word === '') return "''"
	if (/^[\w@%+=:,./~-]+$/.test(word)) return word
	if (!word.includes('"')) return `"${word}"`
	return `'${word}'`
}

/** One segment as it is echoed and as it is dispatched. */
export function renderCommand(words: string[]): string {
	return words.map(shellQuote).join(' ')
}
