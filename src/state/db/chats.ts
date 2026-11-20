import type { ChatEvent, ChatEventBody, ChatEventRow, ChatHeader } from '../../core/log/events'
import { applyChatEventToHeader, emptyHeader, foldChat } from '../../core/log/fold'
import { conversationToLog } from '../../core/log/import'
import { renderLogLine } from '../../core/log/jsonl'
import type { Conversation, ModelRef } from '../../core/types'
import { panelDatabase } from './open'

/**
 * The chat log's storage: one header per chat, one append-only stream of events.
 *
 * Every write is one transaction over both stores, so the header can never describe a log it
 * has not seen. `seq` is allocated inside that transaction from the header, which is what
 * keeps two windows appending to one chat ordered instead of racing.
 *
 * Nothing here rewrites an event. The only operations are append, fold and delete — which is
 * the promise the whole design rests on: a turn that was sent stays as it was sent.
 */

/** What the history drawer shows: a chat, without folding its log. */
export interface ConversationMeta {
	id: string
	title: string
	createdAt: number
	updatedAt: number
	/** When the newest message in the conversation was created; drives the history order. */
	lastMessageAt: number
	messageCount: number
	modelLabel: string
	/**
	 * Characters of this chat's log — the header counts them as it writes, so this is exactly
	 * the length of `history.jsonl` and costs nothing to state. The attachments are not in it;
	 * `listChatFootprints` adds them, because a row that says how much a delete frees needs both.
	 */
	bytes: number
	/** Characters of the compacted summary, which is a string on the header (`summary.md`). */
	summaryChars: number
}

/** Used when IndexedDB is unavailable (jsdom, private mode): the log lives for the page. */
const headerMemory = new Map<string, ChatHeader>()
const logMemory = new Map<string, ChatEvent[]>()

interface StoredEvent {
	seq: number
	event: ChatEvent
}

/** Fold one batch into the header, numbering the lines as they will be stored. */
function applyAppend(
	header: ChatHeader,
	bodies: readonly ChatEventBody[],
	at: number,
): { header: ChatHeader; stored: StoredEvent[] } {
	let next = header
	const stored: StoredEvent[] = []
	for (const body of bodies) {
		const event = { ...body, at } as ChatEvent
		const seq = next.lastSeq + 1
		next = applyChatEventToHeader(next, event)
		// Counted from the line as it will be written, so `bytes` is the size of `history.jsonl`
		// and a listing can report it without rendering the file.
		const line = renderLogLine({ conversationId: header.id, seq, event })
		next = { ...next, lastSeq: seq, bytes: next.bytes + line.length }
		stored.push({ seq, event })
	}
	return { header: next, stored }
}

/**
 * Make sure a chat has a header and an opening line.
 *
 * Called when a chat first receives anything worth storing. A chat that never had a turn has
 * no log and no directory, which is why an untitled scratch chat does not clutter history.
 *
 * The title is what a chat is called, and it is only worked out on the first turn — but a page
 * can be attached before that, opening the log with the placeholder title. So a header that is
 * still called `New chat` is renamed in place rather than left wrong for ever.
 */
export async function ensureChat(chat: {
	id: string
	title: string
	model: ModelRef | null
	createdAt: number
}): Promise<void> {
	const opening: ChatEventBody = {
		type: 'chat.created',
		title: chat.title,
		model: chat.model,
		createdAt: chat.createdAt,
	}
	const db = panelDatabase()
	if (!db) {
		const existing = headerMemory.get(chat.id)
		if (!existing) {
			const { header, stored } = applyAppend(emptyHeader(chat.id, chat.createdAt), [opening], chat.createdAt)
			headerMemory.set(chat.id, header)
			logMemory.set(
				chat.id,
				stored.map((entry) => entry.event),
			)
			return
		}
		if (existing.title === 'New chat' && chat.title !== existing.title) {
			const { header, stored } = applyAppend(existing, [{ type: 'chat.retitled', title: chat.title }], Date.now())
			headerMemory.set(chat.id, header)
			logMemory.set(chat.id, [...(logMemory.get(chat.id) ?? []), ...stored.map((entry) => entry.event)])
		}
		return
	}
	const handle = await db
	const tx = handle.transaction(['chats', 'events'], 'readwrite')
	const chats = tx.objectStore('chats')
	const events = tx.objectStore('events')
	const existing = await chats.get(chat.id)
	const bodies: ChatEventBody[] = existing
		? existing.title === 'New chat' && chat.title !== existing.title
			? [{ type: 'chat.retitled', title: chat.title }]
			: []
		: [opening]
	if (bodies.length === 0) {
		await tx.done
		return
	}
	const at = existing ? Date.now() : chat.createdAt
	const { header, stored } = applyAppend(existing ?? emptyHeader(chat.id, at), bodies, at)
	await chats.put(header)
	for (const entry of stored) {
		await events.put({ conversationId: chat.id, seq: entry.seq, event: entry.event })
	}
	await tx.done
}

/** Append one or more lines. The header is updated in the same transaction. */
export async function appendChatEvents(id: string, bodies: readonly ChatEventBody[], at = Date.now()): Promise<void> {
	if (bodies.length === 0) return
	const db = panelDatabase()
	if (!db) {
		const current = headerMemory.get(id) ?? emptyHeader(id, at)
		const { header, stored } = applyAppend(current, bodies, at)
		headerMemory.set(id, header)
		const log = logMemory.get(id) ?? []
		log.push(...stored.map((entry) => entry.event))
		logMemory.set(id, log)
		return
	}
	const handle = await db
	const tx = handle.transaction(['chats', 'events'], 'readwrite')
	const chats = tx.objectStore('chats')
	const events = tx.objectStore('events')
	const current = (await chats.get(id)) ?? emptyHeader(id, at)
	const { header, stored } = applyAppend(current, bodies, at)
	for (const entry of stored) {
		await events.put({ conversationId: id, seq: entry.seq, event: entry.event })
	}
	await chats.put(header)
	await tx.done
}

/**
 * Write a whole conversation as a log, replacing any log the chat already had.
 *
 * This is the import path: a stored conversation (the v6 upgrade, a fixture, and later a file
 * the user drops in) becomes a header and its lines. Nothing in the app calls it — a chat grows
 * by appending — so it is the one function that may write a chat's lines from scratch.
 */
export async function writeChatLog(conversation: Conversation): Promise<void> {
	const { header, events } = conversationToLog(conversation)
	const db = panelDatabase()
	if (!db) {
		headerMemory.set(conversation.id, header)
		logMemory.set(conversation.id, events)
		return
	}
	const handle = await db
	const tx = handle.transaction(['chats', 'events'], 'readwrite')
	const chatStore = tx.objectStore('chats')
	const eventStore = tx.objectStore('events')
	// Replacing: an import must not leave the previous log's tail behind.
	const stale = await eventStore.index('by-conversation').getAllKeys(conversation.id)
	await Promise.all(stale.map((key) => eventStore.delete(key)))
	await chatStore.put(header)
	for (const [index, event] of events.entries()) {
		await eventStore.put({ conversationId: conversation.id, seq: index + 1, event })
	}
	await tx.done
}

/** Every chat, newest activity first, without folding a single log. */
export async function listChatHeaders(): Promise<ChatHeader[]> {
	const db = panelDatabase()
	if (!db) return [...headerMemory.values()]
	try {
		const handle = await db
		const headers = await handle.getAll('chats')
		return headers.sort((a, b) => b.lastMessageAt - a.lastMessageAt)
	} catch {
		return []
	}
}

/** What the drawer lists: chats that hold messages, newest first. */
export async function listConversations(): Promise<ConversationMeta[]> {
	const headers = await listChatHeaders()
	return headers
		.filter((header) => header.messageCount > 0)
		.sort((a, b) => b.lastMessageAt - a.lastMessageAt)
		.map((header) => ({
			id: header.id,
			title: header.title,
			createdAt: header.createdAt,
			updatedAt: header.updatedAt,
			lastMessageAt: header.lastMessageAt || header.updatedAt,
			messageCount: header.messageCount,
			modelLabel: header.model ? `${header.model.providerId}:${header.model.modelId}` : '',
			bytes: header.bytes,
			summaryChars: header.summary?.text.length ?? 0,
		}))
}

/** One chat's header, or null when it has none. */
export async function loadChatHeader(id: string): Promise<ChatHeader | null> {
	const db = panelDatabase()
	if (!db) return headerMemory.get(id) ?? null
	try {
		const handle = await db
		return (await handle.get('chats', id)) ?? null
	} catch {
		return null
	}
}

/** One chat's lines, oldest first. */
export async function readChatRows(id: string): Promise<ChatEventRow[]> {
	const db = panelDatabase()
	if (!db) {
		const log = logMemory.get(id) ?? []
		return log.map((event, index) => ({ conversationId: id, seq: index + 1, event }))
	}
	try {
		const handle = await db
		const rows = await handle.getAllFromIndex('events', 'by-conversation', id)
		return rows.sort((a, b) => a.seq - b.seq)
	} catch {
		return []
	}
}

/**
 * Read a chat by folding its log.
 *
 * A header with no lines is a chat that never got a turn, so it has no conversation to show:
 * the panel opens a fresh one instead of an empty transcript it cannot save.
 */
export async function loadConversation(id: string): Promise<Conversation | null> {
	const header = await loadChatHeader(id)
	if (!header || header.lastSeq === 0) return null
	const rows = await readChatRows(id)
	return foldChat(
		header,
		rows.map((row) => row.event),
	)
}

/** Remove a chat and its log. Its queue and pages are the caller's to remove. */
export async function deleteChat(id: string): Promise<void> {
	const db = panelDatabase()
	if (!db) {
		headerMemory.delete(id)
		logMemory.delete(id)
		return
	}
	try {
		const handle = await db
		const tx = handle.transaction(['chats', 'events'], 'readwrite')
		const events = tx.objectStore('events')
		const keys = await events.index('by-conversation').getAllKeys(id)
		await Promise.all(keys.map((key) => events.delete(key)))
		await tx.objectStore('chats').delete(id)
		await tx.done
	} catch {
		// The next delete retries; a chat that cannot be removed must not take the panel down.
	}
}

export async function clearChats(): Promise<void> {
	headerMemory.clear()
	logMemory.clear()
	const db = panelDatabase()
	if (!db) return
	try {
		const handle = await db
		const tx = handle.transaction(['chats', 'events'], 'readwrite')
		await tx.objectStore('chats').clear()
		await tx.objectStore('events').clear()
		await tx.done
	} catch {
		// ignore
	}
}
