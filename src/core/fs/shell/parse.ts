/**
 * The command-line parser.
 *
 * It reads a line the way bash does, then stops: whitespace separates, `'…'` and `"…"` group,
 * `|` joins two commands into a pipeline, and `;` and `&&` join two pipelines. Everything else
 * bash would interpret is refused **by name**, because a refusal a model can act on costs one
 * step and a generic syntax error costs three.
 */

import type { Pipeline, Stage } from './types'

export type ParseResult = { ok: true; pipelines: Pipeline[] } | { ok: false; error: string }

/**
 * How many pipelines one call may chain, and how many commands one pipeline may join.
 *
 * A chain is how a model expresses "look here, then there"; a pipeline is how it expresses "take
 * what that found and narrow it". Both are worth having, and both are bounded: an unbounded call
 * turns one tool step into a program, and its output is clipped at the end, which means the part
 * that mattered could be the part that was cut.
 */
export const MAX_PIPELINES = 4
export const MAX_STAGES = 4

/** One sentence for both ends of a stray `|`: `| ls` and `ls |` are the same mistake. */
const EMPTY_STAGE = 'a pipeline stage is empty; name a command on both sides of |'

/**
 * The characters this shell refuses, and the sentence that says what to do instead.
 *
 * Each message names the feature, not the character: `>` alone means nothing to a model that
 * has to work out why. `$` covers variables; the backtick covers substitution; `\` covers
 * escapes, which quoting replaces.
 *
 * `*` and `?` are deliberately **not** here: this shell never expands a glob, so they are
 * ordinary characters everywhere except `find -name`, which reads them itself. Refusing them
 * would reject the one command that wants them, and a quoted `'*.md'` was always accepted. `[`
 * and `]` stay refused, because character classes are the one wildcard form `find` does not have
 * and a bracket that silently means nothing is worse than a sentence naming the alternative.
 *
 * `|` is not here either — it joins two commands into a pipeline, so the parser handles it the
 * way it handles `;`.
 */
const REFUSALS: Readonly<Record<string, string>> = {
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
	const pipelines: Pipeline[] = []
	let stages: Stage[] = []
	let words: string[] = []
	let word = ''
	/** True once a quote has been opened, so `""` is one empty argument and not no argument. */
	let inWord = false
	let quote: "'" | '"' | null = null
	/** The operator in front of the next pipeline. */
	let next: Pipeline['connector'] = 'first'
	/** True once a `|` has closed a stage, so a trailing one is a mistake and not a no-op. */
	let piped = false

	const endWord = () => {
		if (!inWord) return
		words.push(word)
		word = ''
		inWord = false
	}

	/** Close the stage being built. A stage with no words is nothing, unless a `|` asked for it. */
	const endStage = (): string | undefined => {
		endWord()
		if (words.length === 0) return undefined
		if (stages.length >= MAX_STAGES) return `at most ${MAX_STAGES} commands can be piped`
		stages.push({ words })
		words = []
		return undefined
	}

	/** Close the pipeline being built. An empty one (`;;`, a trailing `;`) means nothing. */
	const endPipeline = (): string | undefined => {
		endWord()
		if (words.length === 0) {
			// A `|` with nothing after it is a mistake; a bare `;;` is not.
			return piped ? EMPTY_STAGE : undefined
		}
		const error = endStage()
		if (error) return error
		if (pipelines.length >= MAX_PIPELINES) {
			return `at most ${MAX_PIPELINES} commands can be chained with ; or &&`
		}
		pipelines.push({ stages, connector: next })
		stages = []
		next = 'always'
		piped = false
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

		if (character === '|') {
			if (line[index + 1] === '|') {
				return { ok: false, error: '|| is not supported; use ; to run a command whatever happened' }
			}
			// `| ls`, `ls | | tail` and `ls |` are one mistake: a stage with no command in it.
			if (words.length === 0) return { ok: false, error: EMPTY_STAGE }
			const error = endStage()
			if (error) return { ok: false, error }
			piped = true
			continue
		}

		if (character === ';') {
			const error = endPipeline()
			if (error) return { ok: false, error }
			continue
		}

		if (character === '&') {
			if (line[index + 1] !== '&') {
				return { ok: false, error: 'background jobs are not supported (`&&` between two commands is)' }
			}
			index += 1
			const error = endPipeline()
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

	const error = endPipeline()
	if (error) return { ok: false, error }
	return { ok: true, pipelines }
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

/** One command as it is echoed and as it is dispatched. */
export function renderCommand(words: string[]): string {
	return words.map(shellQuote).join(' ')
}

/**
 * One pipeline as it is echoed: its stages, re-quoted, joined by the `|` it was written with.
 *
 * The echo stays one line for the whole pipeline because that is what the exit status belongs
 * to, and because a model reading its own call back should see the shape it wrote.
 */
export function renderPipeline(pipeline: Pipeline): string {
	return pipeline.stages.map((stage) => renderCommand(stage.words)).join(' | ')
}
