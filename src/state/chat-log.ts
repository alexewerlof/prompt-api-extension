import type { ChatEventBody } from '../core/log/events'
import type { Conversation } from '../core/types'
import { notifyDatabase } from './db/bus'
import { appendChatEvents, ensureChat } from './db/chats'

/**
 * Writing a chat's log.
 *
 * Every append is queued through one chain, so the lines land in the order the run produced
 * them and a `seq` never depends on which `await` resolved first. The chain is also what lets a
 * caller fire and forget: the transcript is already on screen (the fold of what is in memory),
 * and a write that is still in flight cannot make it wrong, only late.
 *
 * `flushChatLog` is the one place that waits, and it exists for tests and for a conversation
 * swap: the log of the chat being left must be on disk before the panel loads another.
 */

let chain: Promise<void> = Promise.resolve()

/** Fields the opening line needs. A caller that only appends to an existing chat passes `id`. */
export type ChatIdentity = { id: string } & Partial<Pick<Conversation, 'title' | 'model' | 'createdAt'>>

/** A deep copy that works in a page, a worker and jsdom. */
function frozen<T>(value: T): T {
	if (typeof structuredClone === 'function') return structuredClone(value)
	return JSON.parse(JSON.stringify(value)) as T
}

/** Append lines to a chat, opening its log if this is the first one. */
export function persistChatEvents(conversation: ChatIdentity, bodies: readonly ChatEventBody[]): void {
	if (bodies.length === 0) return
	// Copied at call time: the run keeps mutating its own objects, and a line must record what
	// happened when it was written rather than what the object says a moment later.
	const lines = bodies.map((body) => frozen(body))
	chain = chain
		.then(async () => {
			if (conversation.title !== undefined) {
				await ensureChat({
					id: conversation.id,
					title: conversation.title,
					model: conversation.model ?? null,
					createdAt: conversation.createdAt ?? Date.now(),
				})
			}
			await appendChatEvents(conversation.id, lines)
		})
		.then(() => notifyDatabase('chats'))
}

/** Await every append queued so far. */
export function flushChatLog(): Promise<void> {
	return chain
}
