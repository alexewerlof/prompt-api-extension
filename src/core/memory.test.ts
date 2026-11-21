import { describe, expect, it } from 'vitest'
import {
	MEMORY_MAX_CHARS,
	MEMORY_MAX_FILES,
	describeMemoryFull,
	describeNoteTooLong,
	nextNoteName,
	normalizeNoteText,
	noteLength,
} from './memory'

describe('nextNoteName', () => {
	it('starts at 1.md in an empty directory', () => {
		expect(nextNoteName(new Set())).toBe('1.md')
	})

	it('fills the smallest free slot, not the next number after the highest', () => {
		// A removed note frees its name, which is the whole point of numbered slots: twenty notes
		// never need a twenty-first name, and a gap is what the next note fills.
		expect(nextNoteName(new Set(['1.md', '3.md', '4.md']))).toBe('2.md')
		expect(nextNoteName(new Set(['2.md', '3.md']))).toBe('1.md')
	})

	it('ignores names that are not notes', () => {
		const taken = new Set(['notes.txt', '1.md.bak', 'readme'])
		expect(nextNoteName(taken)).toBe('1.md')
	})

	it('refuses once every slot is used', () => {
		const full = new Set(Array.from({ length: MEMORY_MAX_FILES }, (_, index) => `${index + 1}.md`))
		expect(nextNoteName(full)).toBeNull()
		// One slot short is still one note of room.
		full.delete(`${MEMORY_MAX_FILES}.md`)
		expect(nextNoteName(full)).toBe(`${MEMORY_MAX_FILES}.md`)
	})
})

describe('the refusals', () => {
	it('names the cap and the only way out, which belongs to the user', () => {
		expect(describeMemoryFull()).toBe(`Memory holds ${MEMORY_MAX_FILES} notes. Remove one in Files first.`)
	})

	it('states the limit and the actual length, so the model can shorten the note', () => {
		expect(describeNoteTooLong(620)).toBe(
			`A note may hold at most ${MEMORY_MAX_CHARS} characters, and that one is 620. Save one fact in a sentence or two.`,
		)
	})
})

describe('normalizeNoteText', () => {
	it('trims the note and tidies Windows newlines', () => {
		expect(normalizeNoteText('  uses tabs\r\nfor indentation  ')).toBe('uses tabs\nfor indentation')
	})

	it('leaves the text itself alone, because a note is one fact', () => {
		expect(normalizeNoteText('Prefers short answers.')).toBe('Prefers short answers.')
	})
})

describe('noteLength', () => {
	it('counts code points, so an emoji is one character', () => {
		expect(noteLength('👍🏽')).toBe(2)
		expect(noteLength('abc')).toBe(3)
	})
})
