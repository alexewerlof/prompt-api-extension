/**
 * Memory: the notes the model saves, as files in `~/memory`.
 *
 * There is no store, no injection and no mode any more. A note is one `.md` file holding one
 * fact, and the shell that already exists is how it is read: `ls -l ~/memory` is the list,
 * `grep "…" ~/memory` finds one, and `grep "" ~/memory` reads them all. This module is the part
 * that is a rule rather than a file — what a note may hold and what its name is — which is what
 * lets `remember` write without ever taking a path from the model.
 *
 * Pure: no storage, no React. `src/state/fs/memory.ts` does the write.
 */

/** The most notes memory may hold. Past this the user prunes, in the Files page. */
export const MEMORY_MAX_FILES = 20

/** The most characters one note may hold. A note is a fact, not a document. */
export const MEMORY_MAX_CHARS = 400

/** What a note's file is called: `.md`, so the explorer offers it as a document. */
export const NOTE_EXTENSION = 'md'

/** What a note holds, in the model's own terms: surrounding whitespace removed, newlines tidied. */
export function normalizeNoteText(text: string): string {
	return text.replace(/\r\n?/g, '\n').trim()
}

/** Code points, so a note of emoji is not refused for being long in a unit nobody wrote. */
export function noteLength(text: string): number {
	return [...text].length
}

/**
 * The name for the next note: the smallest free slot, `1.md`, `2.md` …
 *
 * A number rather than a timestamp, because a name is paid for on every read the model does,
 * while the time a note was written is already in `ls -l`'s own column. Slots are reused, so
 * twenty notes never need a twenty-first name and the list stays short enough to read.
 *
 * `taken` is the set of names `~/memory` holds now. `null` means every slot is used, which the
 * caller turns into the refusal below.
 */
export function nextNoteName(taken: ReadonlySet<string>, max = MEMORY_MAX_FILES): string | null {
	for (let slot = 1; slot <= max; slot += 1) {
		const name = `${slot}.${NOTE_EXTENSION}`
		if (!taken.has(name)) return name
	}
	return null
}

/** The refusal when memory is full: the count, and the one way out, which belongs to the user. */
export function describeMemoryFull(max = MEMORY_MAX_FILES): string {
	return `Memory holds ${max} notes. Remove one in Files first.`
}

/**
 * The refusal when one note is too long.
 *
 * It states the limit and the actual length, so the model can shorten the sentence it was trying
 * to save rather than guess how much to cut.
 */
export function describeNoteTooLong(chars: number, max = MEMORY_MAX_CHARS): string {
	return `A note may hold at most ${max} characters, and that one is ${chars}. Save one fact in a sentence or two.`
}

/**
 * What `remember` answers.
 *
 * On success it names the file and its size and never repeats the text: the note is already a
 * document the model can read with `cat`, and echoing it back would pay for it twice. On failure
 * the sentence says what to do instead, because this is the model's only write and it cannot
 * delete.
 */
export type RememberResult = { ok: true; path: string; size: number } | { ok: false; error: string }
