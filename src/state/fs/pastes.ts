import { renderFrontmatter } from '../../core/fs/frontmatter'
import { USER_ACCESS } from '../../core/fs/mode'
import { chatDirectory, HOME, PASTE_DIR } from '../../core/fs/mounts'
import { isPaste } from '../../core/paste'
import type { PageSnapshot } from '../../core/types'
import { now } from '../../core/util'
import { ensureChatDirectory, removePath, writeText } from './fs'
import { availablePath, captureStamp, slugify } from './naming'

/**
 * A pasted text, as a file in its chat.
 *
 * The text is too large to send, so it is written where the model can read a slice of it — the
 * chat's own `pastes/` directory, which is also the shell's working directory. Written as the
 * user, because the paste was the user's action: `-rw-r----- user agents` means the model reads
 * it and cannot rewrite it, and the modes on `pastes/` (0750) mean it cannot add a file either.
 *
 * Unlike a capture, this is not best effort. A capture is already in the chat before its file is
 * written, so a failed write costs only the document; a paste has no other copy, so a failure is
 * reported and the text stays in the prompt.
 */

export interface PasteFileRequest {
	conversationId: string
	/** The pasted text, exactly as the user pasted it. */
	text: string
	/** The one-line name the block and the card show. */
	title: string
	/** When the paste arrived; the name carries it to the second. */
	at?: number
}

export type PasteFileResult = { ok: true; path: string; relative: string } | { ok: false; message: string }

/** The chat-relative path a paste with this name would get: `pastes/20261119-101500-<slug>.md`. */
export function pasteFilePath(title: string, at: number): string {
	return `${PASTE_DIR}/${captureStamp(at)}-${slugify(title, 40)}.md`
}

/**
 * Write one pasted text into its chat's directory.
 *
 * The frontmatter is what `toc` prints as a heading's document title and what a reader sees
 * above the text: a paste has no URL, so its title and the moment it arrived are the identity.
 * The body is the paste verbatim — trimming or normalising it would change the user's own words.
 */
export async function writePasteFile(request: PasteFileRequest): Promise<PasteFileResult> {
	const at = request.at ?? now()
	try {
		const dir = await ensureChatDirectory(request.conversationId)
		const path = await availablePath(`${dir}/${pasteFilePath(request.title, at)}`)
		const body = renderFrontmatter(
			{
				title: request.title,
				pasted: new Date(at).toISOString(),
				lines: request.text.split('\n').length,
				chars: request.text.length,
			},
			request.text,
		)
		await writeText(path, body, USER_ACCESS, HOME, { origin: 'paste' })
		const relative = path.slice(dir.length + 1)
		return { ok: true, path, relative }
	} catch (error) {
		// A full or unavailable database is the only realistic failure, and the text has no other
		// copy: say so, and let the composer keep it inline.
		return { ok: false, message: `The paste could not be saved as a file: ${describe(error)}` }
	}
}

/** Remove a paste's file, for a paste whose record was just deleted. Best effort. */
export async function removePasteFile(page: Pick<PageSnapshot, 'kind' | 'conversationId' | 'filePath'>): Promise<void> {
	if (!isPaste(page) || !page.filePath) return
	try {
		await removePath(`${chatDirectory(page.conversationId)}/${page.filePath}`, USER_ACCESS, HOME)
	} catch {
		// The record is gone either way; an orphaned file is visible in the explorer and removable.
	}
}

/** The one sentence a failed write can say. `FsError` already carries POSIX wording. */
function describe(error: unknown): string {
	if (error instanceof Error && error.message) return error.message
	return 'the filesystem is unavailable.'
}
