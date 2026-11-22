import type { RunPause } from '../../core/run-pause'
import { panelDatabase } from './open'

/**
 * The one run fact a reload has to keep.
 *
 * Everything else about a run is already in the chat's log: the turn that started, the parts that
 * finished, the tools that ran. What the log cannot express is what is happening *now* — that the
 * answer is still streaming, or that it stopped and is waiting for the user. Without this row,
 * reopening the panel lost the offer and the only way back was to regenerate the whole answer.
 *
 * A row is per conversation, because a chat has one run at a time. Two statuses, and the difference
 * is who has to act next:
 *
 * - `running` is a claim by the host that was streaming. A panel that reads it and did not write it
 *   knows the host is gone, so the answer was **interrupted** — and the row is the offer to pick it
 *   up, kept until the user answers it (`core/run-pause.ts`).
 * - `paused` is a question, and `pause` says which. A `run-limit` outlives everything because it is
 *   a decision the user has not made; an `approval` or a `site-access` row names a promise that
 *   died with its document, which is why the offer says what the run was waiting for.
 *
 * `interrupted` is deliberately not a status here: nobody can write it while dead. It is what a
 * `running` row means once a later reader finds it.
 *
 * A fallback map keeps the store behaving where IndexedDB is unavailable (jsdom, private mode),
 * exactly as the settings row does.
 */

export type RunRowStatus = 'running' | 'paused'

export interface RunRow {
	conversationId: string
	status: RunRowStatus
	/** The answer the run is writing, so the panel can point the Continue offer at it. */
	messageId: string
	/** The question the run is waiting on. Present exactly when `status` is `paused`. */
	pause?: RunPause
	updatedAt: number
}

const memory = new Map<string, RunRow>()

export async function readRun(conversationId: string): Promise<RunRow | undefined> {
	const db = panelDatabase()
	if (!db) return memory.get(conversationId)
	try {
		return await (await db).get('runs', conversationId)
	} catch {
		return undefined
	}
}

export async function writeRun(row: RunRow): Promise<void> {
	memory.set(row.conversationId, row)
	const db = panelDatabase()
	if (!db) return
	try {
		await (await db).put('runs', row, row.conversationId)
	} catch {
		// A full or unavailable database must not fail a run: the row is a convenience, and the
		// transcript is the record.
	}
}

export async function clearRun(conversationId: string): Promise<void> {
	memory.delete(conversationId)
	const db = panelDatabase()
	if (!db) return
	try {
		await (await db).delete('runs', conversationId)
	} catch {
		// ignore
	}
}
