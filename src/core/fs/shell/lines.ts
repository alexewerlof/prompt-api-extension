/**
 * Line handling the commands share.
 *
 * Only newlines count as separators: a lone `\r` would split a line a browser wrote and report a
 * number the model then uses to ask for the wrong range.
 */

/**
 * Split into lines without inventing a trailing empty one.
 *
 * `'a\nb\n'` is two lines, not three. Every command that counts lines depends on this: `head -n 2`
 * returning a blank second line because the file ends with a newline is the sort of off-by-one a
 * model cannot see and will not forgive.
 */
export function splitLines(text: string): string[] {
	if (text === '') return []
	const lines = text.split('\n')
	if (lines[lines.length - 1] === '') lines.pop()
	return lines
}

/** Lines back to text, with one trailing newline, the way `head` and `tail` print them. */
export function joinLines(lines: string[]): string {
	if (lines.length === 0) return ''
	return `${lines.join('\n')}\n`
}

/** Words, as `wc -w` counts them: runs of non-whitespace. */
export function countWords(text: string): number {
	const matches = text.match(/\S+/g)
	return matches ? matches.length : 0
}
