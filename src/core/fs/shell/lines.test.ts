import { describe, expect, it } from 'vitest'
import { countWords, joinLines, splitLines } from './lines'

describe('splitLines', () => {
	it('does not invent a trailing empty line', () => {
		expect(splitLines('a\nb\n')).toEqual(['a', 'b'])
		expect(splitLines('a\nb')).toEqual(['a', 'b'])
	})

	it('reads an empty file as no lines', () => {
		expect(splitLines('')).toEqual([])
	})

	it('keeps genuinely blank lines in the middle', () => {
		expect(splitLines('a\n\nb\n')).toEqual(['a', '', 'b'])
	})

	it('keeps a file of one blank line as one line', () => {
		expect(splitLines('\n')).toEqual([''])
	})

	it('does not split on a carriage return', () => {
		expect(splitLines('a\r\nb\n')).toEqual(['a\r', 'b'])
	})
})

describe('joinLines', () => {
	it('ends with one newline and nothing when there are no lines', () => {
		expect(joinLines(['a', 'b'])).toBe('a\nb\n')
		expect(joinLines([])).toBe('')
	})
})

describe('countWords', () => {
	it('counts runs of non-whitespace', () => {
		expect(countWords('one two\tthree\nfour')).toBe(4)
		expect(countWords('  spaced  out  ')).toBe(2)
		expect(countWords('')).toBe(0)
		expect(countWords('   \n\t ')).toBe(0)
	})
})
