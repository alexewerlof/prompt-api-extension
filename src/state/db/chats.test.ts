import { beforeEach, describe, expect, it } from 'vitest'
import type { Conversation } from '../../core/types'
import {
	appendChatEvents,
	clearChats,
	deleteChat,
	ensureChat,
	listChatHeaders,
	listConversations,
	loadConversation,
	readChatRows,
	writeChatLog,
} from './chats'
import { resetDatabaseHandle } from './open'

/**
 * The chat log's storage, against its in-memory fallback.
 *
 * Node has no `indexedDB`, so `panelDatabase()` returns `null` and the store keeps its headers
 * and lines in maps — the same code path a browser in private mode takes. What is under test is
 * the *contract*: `seq` is dense and allocated on append, the header is updated in the same
 * call, a fold is what `loadConversation` returns, and deleting a chat takes its lines with it.
 */

function conversation(title: string, id = 'chat_1'): Conversation {
	return {
		id,
		title,
		createdAt: 1_000,
		updatedAt: 2_000,
		model: null,
		summary: null,
		contextTokens: 0,
		messages: [
			{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'hello' }], createdAt: 1_500, status: 'complete' },
		],
	}
}

beforeEach(async () => {
	resetDatabaseHandle()
	await clearChats()
})

describe('appendChatEvents', () => {
	it('numbers the lines from one and keeps the header in step', async () => {
		await ensureChat({ id: 'chat_1', title: 'New chat', model: null, createdAt: 1_000 })
		await appendChatEvents(
			'chat_1',
			[{ type: 'turn.started', messageId: 'u1', text: 'hi', createdAt: 2_000, pages: [] }],
			2_000,
		)
		await appendChatEvents('chat_1', [{ type: 'message.started', messageId: 'a1', createdAt: 2_001 }], 2_001)

		const rows = await readChatRows('chat_1')
		const [header] = await listChatHeaders()

		expect(rows.map((row) => row.seq)).toEqual([1, 2, 3])
		expect(header).toMatchObject({ title: 'New chat', messageCount: 2, lastSeq: 3 })
		expect(header?.bytes).toBeGreaterThan(0)
	})

	it('renames a chat that is still called New chat, once it knows its title', async () => {
		await ensureChat({ id: 'chat_1', title: 'New chat', model: null, createdAt: 1_000 })
		await ensureChat({ id: 'chat_1', title: 'What does it cost?', model: null, createdAt: 1_000 })
		// A second call with a real title must not rename it again.
		await ensureChat({ id: 'chat_1', title: 'Something else', model: null, createdAt: 1_000 })

		const rows = await readChatRows('chat_1')

		expect(rows.map((row) => row.event.type)).toEqual(['chat.created', 'chat.retitled'])
		expect((await loadConversation('chat_1'))?.title).toBe('What does it cost?')
	})

	it('says nothing for an empty batch', async () => {
		await appendChatEvents('chat_1', [])
		expect(await readChatRows('chat_1')).toEqual([])
	})
})

describe('loadConversation', () => {
	it('is the fold of the lines written for it', async () => {
		await writeChatLog(conversation('Pricing'))

		expect(await loadConversation('chat_1')).toEqual(conversation('Pricing'))
	})

	it('is null for a chat with no lines, so the panel opens a fresh one', async () => {
		await ensureChat({ id: 'chat_1', title: 'New chat', model: null, createdAt: 1_000 })
		await appendChatEvents('chat_1', [{ type: 'chat.retitled', title: 'Renamed' }])

		// A header with a real line has a conversation; an id that was never written has none.
		expect(await loadConversation('chat_missing')).toBeNull()
	})
})

describe('listConversations', () => {
	it('lists chats that hold messages, newest message first', async () => {
		await writeChatLog(conversation('Older', 'chat_a'))
		const newer = conversation('Newer', 'chat_b')
		newer.messages = [
			{ id: 'u2', role: 'user', parts: [{ type: 'text', text: 'later' }], createdAt: 5_000, status: 'complete' },
		]
		await writeChatLog(newer)

		expect((await listConversations()).map((entry) => entry.title)).toEqual(['Newer', 'Older'])
	})

	it('leaves a chat with no messages out, but still stores it', async () => {
		await ensureChat({ id: 'chat_empty', title: 'New chat', model: null, createdAt: 1_000 })

		expect(await listConversations()).toEqual([])
		expect(await listChatHeaders()).toHaveLength(1)
	})
})

describe('deleteChat', () => {
	it('takes the chat and every line of its log', async () => {
		await writeChatLog(conversation('Gone'))

		await deleteChat('chat_1')

		expect(await readChatRows('chat_1')).toEqual([])
		expect(await listChatHeaders()).toEqual([])
		expect(await loadConversation('chat_1')).toBeNull()
	})
})

describe('writeChatLog', () => {
	it('replaces a log rather than appending to one', async () => {
		await writeChatLog(conversation('First'))
		await writeChatLog(conversation('Second'))

		const rows = await readChatRows('chat_1')

		// `chat.created` + one message, not the four lines two writes would have left behind.
		expect(rows).toHaveLength(2)
		expect(await loadConversation('chat_1')).toEqual(conversation('Second'))
	})
})
