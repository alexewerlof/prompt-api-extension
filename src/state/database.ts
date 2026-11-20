import type { ChatFootprint } from '../core/chat-facts'
import { isPaste } from '../core/paste'
import type { PageSnapshot, QueuedPrompt } from '../core/types'
import { clearChats, deleteChat, listConversations, loadConversation, type ConversationMeta } from './db/chats'
import { panelDatabase } from './db/open'

/**
 * The database API the app calls.
 *
 * Chat storage lives in `db/chats` (one header plus an append-only log per chat); this file
 * holds the two records that sit beside a chat — its page snapshots and its prompt queue —
 * and the two operations that have to touch all of them at once.
 *
 * There is deliberately no `saveConversation` any more. A conversation is a fold of its log,
 * so the only way to change one is to append a line; a whole-document write would be a second
 * truth, and the two would eventually disagree about what happened.
 */

export { panelDatabase }
export type { ConversationMeta }
export { clearChats, deleteChat, listConversations, loadConversation }

/** Used when IndexedDB is unavailable (private mode, some test environments). */
const queueMemory = new Map<string, QueuedPrompt[]>()
const pageMemory = new Map<string, PageSnapshot>()

/* -------------------------------------------------------------------- pages */

/** Load the pages of one conversation, oldest first. */
export async function loadPages(conversationId: string): Promise<PageSnapshot[]> {
	const db = panelDatabase()
	if (!db) {
		return [...pageMemory.values()]
			.filter((page) => page.conversationId === conversationId)
			.sort((a, b) => a.capturedAt - b.capturedAt)
	}
	try {
		const handle = await db
		const pages = await handle.getAllFromIndex('pages', 'by-conversation', conversationId)
		return pages.sort((a, b) => a.capturedAt - b.capturedAt)
	} catch {
		return []
	}
}

/** Every page of every chat, for the shared page library the explorer projects. */
export async function allPages(): Promise<PageSnapshot[]> {
	const db = panelDatabase()
	if (!db) return [...pageMemory.values()]
	try {
		const handle = await db
		return await handle.getAll('pages')
	} catch {
		return []
	}
}

export async function savePage(page: PageSnapshot): Promise<void> {
	pageMemory.set(page.id, page)
	const db = panelDatabase()
	if (!db) return
	try {
		const handle = await db
		await handle.put('pages', page)
	} catch {
		// A full or unavailable database must not break the chat.
	}
}

export async function deletePages(ids: string[]): Promise<void> {
	for (const id of ids) pageMemory.delete(id)
	const db = panelDatabase()
	if (!db || ids.length === 0) return
	try {
		const handle = await db
		await Promise.all(ids.map((id) => handle.delete('pages', id)))
	} catch {
		// ignore
	}
}

/** Ids of every page a conversation owns, so deleting the chat can clean up. */
async function pageIdsOf(conversationId: string): Promise<string[]> {
	const db = panelDatabase()
	if (!db) {
		return [...pageMemory.values()].filter((page) => page.conversationId === conversationId).map((page) => page.id)
	}
	try {
		const handle = await db
		return await handle.getAllKeysFromIndex('pages', 'by-conversation', conversationId)
	} catch {
		return []
	}
}

/* ------------------------------------------------------------------ queues */

/** Pending prompts for one conversation; empty when nothing is queued. */
export async function loadQueue(conversationId: string): Promise<QueuedPrompt[]> {
	const db = panelDatabase()
	if (!db) return queueMemory.get(conversationId) ?? []
	try {
		const handle = await db
		return (await handle.get('queues', conversationId)) ?? []
	} catch {
		return []
	}
}

export async function saveQueue(conversationId: string, items: QueuedPrompt[]): Promise<void> {
	if (items.length === 0) {
		await deleteQueue(conversationId)
		return
	}
	queueMemory.set(conversationId, items)
	const db = panelDatabase()
	if (!db) return
	try {
		const handle = await db
		await handle.put('queues', items, conversationId)
	} catch {
		// A full or unavailable database must not break the chat.
	}
}

export async function deleteQueue(conversationId: string): Promise<void> {
	queueMemory.delete(conversationId)
	const db = panelDatabase()
	if (!db) return
	try {
		const handle = await db
		await handle.delete('queues', conversationId)
	} catch {
		// ignore
	}
}

/* --------------------------------------------------------------- footprints */

/** A drawer row: the chat's own facts, and what deleting it would free. */
export interface ChatFootprintRow extends ConversationMeta {
	footprint: ChatFootprint
}

/**
 * Every chat in the drawer with the bytes it occupies.
 *
 * Like `deleteConversation`, this is an operation that has to span chats and pages: the figure
 * is what a delete frees, so it is exactly the header's log and summary plus every attachment
 * record. `transcript.md` contributes nothing — it is rendered from the log this already counts
 * — which is why no term here is the length of a rendered document.
 *
 * It reads every page record once and groups them, rather than asking for one chat's index at a
 * time: the drawer lists every chat, and N indexed reads would deserialize the same rows N times.
 */
export async function listChatFootprints(): Promise<ChatFootprintRow[]> {
	const chats = await listConversations()
	const owned = new Map<string, { pages: number; pastes: number; chars: number }>()
	for (const page of await allPages()) {
		const entry = owned.get(page.conversationId) ?? { pages: 0, pastes: 0, chars: 0 }
		if (isPaste(page)) entry.pastes += 1
		else entry.pages += 1
		entry.chars += page.totalChars
		owned.set(page.conversationId, entry)
	}
	return chats.map((chat) => {
		const attachments = owned.get(chat.id) ?? { pages: 0, pastes: 0, chars: 0 }
		return {
			...chat,
			footprint: {
				messages: chat.messageCount,
				pages: attachments.pages,
				pastes: attachments.pastes,
				chars: chat.bytes + chat.summaryChars + attachments.chars,
			},
		}
	})
}

/* ------------------------------------------------------------ chat deletion */

/** Delete a chat and everything that belongs to it: its log, queue and pages. */
export async function deleteConversation(id: string): Promise<void> {
	queueMemory.delete(id)
	await deleteChat(id)
	await deleteQueue(id)
	await deletePages(await pageIdsOf(id))
}

export async function clearConversations(): Promise<void> {
	queueMemory.clear()
	pageMemory.clear()
	await clearChats()
	const db = panelDatabase()
	if (!db) return
	try {
		const handle = await db
		const tx = handle.transaction(['queues', 'pages'], 'readwrite')
		await tx.objectStore('queues').clear()
		await tx.objectStore('pages').clear()
		await tx.done
	} catch {
		// ignore
	}
}

/* ------------------------------------------------------------- housekeeping */

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
	if (!navigator.storage?.estimate) return null
	try {
		const estimate = await navigator.storage.estimate()
		return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 }
	} catch {
		return null
	}
}
