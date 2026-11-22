import {
	MEMORY_MAX_CHARS,
	MEMORY_MAX_FILES,
	describeMemoryFull,
	describeNoteTooLong,
	nextNoteName,
	normalizeNoteText,
	noteLength,
	type RememberResult,
} from '../../vfs/home/user/memory/note'
import { MEMORY_DIR } from '../../core/fs/locations'
import { FsError } from '../../core/fs/errors'
import { LM_ACCESS } from '../../core/fs/mode'
import { initFilesystem, listPath, writeText } from './fs'

/**
 * The model's only write.
 *
 * `remember` saves one fact as one note in `~/memory`, and this is the whole of it: the tool
 * takes text and nothing else, so the model cannot choose a path, a name or an id. That is what
 * keeps it out of `~/system.md` — a note can only ever land in the memory directory, under a
 * name this function picked — and why no approval is needed: there is no existing file to
 * overwrite, only a free slot to fill.
 *
 * The cap is the other half of the promise. The model cannot delete a note, so a refusal has to
 * say what the user must do; `describeMemoryFull` is that sentence, and it doubles as the
 * notification that memory needs pruning. Nothing is written when it is refused.
 */
export async function rememberNote(text: string): Promise<RememberResult> {
	const note = normalizeNoteText(text)
	if (!note) return { ok: false, error: 'A note needs some text. Pass one fact in a sentence.' }

	const chars = noteLength(note)
	if (chars > MEMORY_MAX_CHARS) return { ok: false, error: describeNoteTooLong(chars) }

	// The directory is part of the standard tree, but a surface can be opened before the panel
	// has booted, and this write must not depend on the order the two happened in.
	await initFilesystem()

	const taken = new Set((await listPath(MEMORY_DIR, LM_ACCESS)).map((entry) => entry.name))
	const name = nextNoteName(taken, MEMORY_MAX_FILES)
	if (!name) return { ok: false, error: describeMemoryFull(MEMORY_MAX_FILES) }

	const path = `${MEMORY_DIR}/${name}`
	try {
		// Written as `lm`: the owner column of `ls -l` is provenance for free, so a note is a file
		// the model wrote. The mount is group-writable for exactly this, and `denied: 'fail'`
		// means a mode that refuses it says so rather than asking.
		const stat = await writeText(path, note, LM_ACCESS, MEMORY_DIR, { origin: 'memory' })
		return { ok: true, path, size: stat.size }
	} catch (error) {
		const reason = error instanceof FsError ? error.message : 'the write failed'
		return { ok: false, error: `Could not save the note: ${reason}` }
	}
}
