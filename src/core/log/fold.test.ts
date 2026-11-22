import { describe, expect, it } from 'vitest'
import type { Conversation, PageSnapshot } from '../types'
import type { ChatEvent } from './events'
import { applyChatEventToHeader, emptyHeader, foldChat } from './fold'
import { conversationToLog } from './import'
import { renderChatJsonl } from './jsonl'

/** A body as a caller writes it: the event without the moment the log stamps on it. */
type LogBody = ChatEvent extends infer T ? (T extends ChatEvent ? Omit<T, 'at'> : never) : never

/** A log written by hand, so a fold is tested against lines rather than against the writer. */
function log(...events: LogBody[]): { header: ReturnType<typeof emptyHeader>; events: ChatEvent[] } {
	let header = emptyHeader('chat_1', 1)
	const stamped: ChatEvent[] = []
	for (const event of events) {
		const line = { ...event, at: 1 } as ChatEvent
		header = applyChatEventToHeader(header, line)
		stamped.push(line)
	}
	return { header: { ...header, lastSeq: stamped.length }, events: stamped }
}

const opening = {
	type: 'chat.created' as const,
	title: 'Pricing',
	model: { providerId: 'local', modelId: 'm' },
	createdAt: 1,
}
const userTurn = {
	type: 'turn.started' as const,
	messageId: 'u1',
	text: 'What does it cost?',
	createdAt: 2,
	pages: [],
}
const answer = { type: 'message.started' as const, messageId: 'a1', createdAt: 3 }

describe('foldChat', () => {
	it('reads a chat back out of its lines', () => {
		const { header, events } = log(
			opening,
			userTurn,
			answer,
			{ type: 'part.appended', messageId: 'a1', index: 0, part: { type: 'text', text: 'It costs 42.' } },
			{ type: 'turn.finished', messageId: 'a1', status: 'complete', steps: 1, durationMs: 900 },
		)

		const conversation = foldChat(header, events)

		expect(conversation.title).toBe('Pricing')
		expect(conversation.messages).toHaveLength(2)
		expect(conversation.messages[0]).toMatchObject({ id: 'u1', role: 'user', status: 'complete' })
		expect(conversation.messages[1]).toMatchObject({
			id: 'a1',
			role: 'assistant',
			status: 'complete',
			steps: 1,
			durationMs: 900,
		})
		expect(conversation.messages[1]?.parts).toEqual([{ type: 'text', text: 'It costs 42.' }])
	})

	it('pairs a tool result with the call it answers, wherever the call was written', () => {
		const { header, events } = log(
			opening,
			userTurn,
			answer,
			{ type: 'tool.call', messageId: 'a1', toolCallId: 'c1', toolName: 'shell', input: { command: 'ls' } },
			{ type: 'tool.result', toolCallId: 'c1', state: 'complete', output: { ok: true } },
		)

		const [call] = foldChat(header, events).messages[1]?.parts ?? []

		expect(call).toMatchObject({ type: 'tool-call', toolCallId: 'c1', state: 'complete', output: { ok: true } })
	})

	it('reports an unfinished answer as interrupted, so a reopened chat has no typing indicator', () => {
		const { header, events } = log(opening, userTurn, answer, {
			type: 'part.appended',
			messageId: 'a1',
			index: 0,
			part: { type: 'text', text: 'half a sentence' },
		})

		const conversation = foldChat(header, events)

		expect(conversation.messages[1]).toMatchObject({ status: 'interrupted' })
		expect(conversation.messages[1]?.parts).toHaveLength(1)
	})

	it('drops the answers a regenerate retracted, and keeps the rest', () => {
		const { header, events } = log(
			opening,
			userTurn,
			answer,
			{ type: 'message.retracted', messageIds: ['a1'] },
			{ type: 'message.started', messageId: 'a2', createdAt: 4 },
			{ type: 'turn.finished', messageId: 'a2', status: 'complete', steps: 1, durationMs: 10 },
		)

		const conversation = foldChat(header, events)

		expect(conversation.messages.map((message) => message.id)).toEqual(['u1', 'a2'])
	})

	it('empties an answer the overflow retry is starting again', () => {
		const { header, events } = log(
			opening,
			userTurn,
			answer,
			{ type: 'part.appended', messageId: 'a1', index: 0, part: { type: 'text', text: 'cut off' } },
			{ type: 'message.reset', messageId: 'a1' },
			{ type: 'part.appended', messageId: 'a1', index: 0, part: { type: 'text', text: 'the whole answer' } },
			{ type: 'turn.finished', messageId: 'a1', status: 'complete', steps: 1, durationMs: 10 },
		)

		const parts = foldChat(header, events).messages[1]?.parts ?? []

		expect(parts).toEqual([{ type: 'text', text: 'the whole answer' }])
	})

	it('carries the summary without hiding the messages it covers', () => {
		const summary = {
			text: 'Earlier: they asked about pricing.',
			throughMessageId: 'u1',
			createdAt: 5,
			tokenEstimate: 8,
		}
		const { header, events } = log(opening, userTurn, { type: 'chat.summarized', summary }, answer)

		const conversation = foldChat(header, events)

		expect(conversation.summary).toEqual(summary)
		expect(conversation.messages).toHaveLength(2)
	})

	it('keeps a page reference on the turn that claimed it', () => {
		const { header, events } = log(opening, {
			...userTurn,
			pages: [{ pageId: 'page_1', handle: 'p1' }],
		})

		expect(foldChat(header, events).messages[0]?.parts[0]).toEqual({ type: 'page-ref', pageId: 'page_1' })
	})
})

describe('conversationToLog', () => {
	const conversation: Conversation = {
		id: 'chat_1',
		title: 'Pricing',
		createdAt: 1,
		updatedAt: 9,
		model: { providerId: 'local', modelId: 'm' },
		summary: null,
		contextTokens: 0,
		messages: [
			{
				id: 'u1',
				role: 'user',
				parts: [{ type: 'text', text: 'What does it cost?' }],
				createdAt: 2,
				status: 'complete',
			},
			{
				id: 'a1',
				role: 'assistant',
				parts: [{ type: 'text', text: 'It costs 42.' }],
				createdAt: 3,
				status: 'complete',
				usage: { inputTokens: 10, outputTokens: 4, exact: true },
				steps: 1,
				durationMs: 900,
			},
		],
	}

	it('round-trips a stored conversation through the log unchanged', () => {
		const { header, events } = conversationToLog(conversation)

		const folded = foldChat(header, events)

		// Every field survives, including the usage total and step count an event could not rebuild.
		expect(folded).toEqual(conversation)
	})

	it('renders as JSONL, one object per line, with `seq` first', () => {
		const { events } = conversationToLog(conversation)
		const rows = events.map((event, index) => ({ conversationId: conversation.id, seq: index + 1, event }))

		const lines = renderChatJsonl(rows).trimEnd().split('\n')

		expect(lines).toHaveLength(3)
		expect(Object.keys(JSON.parse(lines[0] ?? '{}'))[0]).toBe('seq')
		expect(JSON.parse(lines[1] ?? '{}')).toMatchObject({ type: 'message.imported', message: { id: 'u1' } })
	})
})

describe('applyChatEventToHeader', () => {
	it('counts messages and keeps the newest message time', () => {
		let header = emptyHeader('chat_1', 1)
		header = applyChatEventToHeader(header, { ...opening, at: 1 })
		header = applyChatEventToHeader(header, { ...userTurn, at: 2 })
		header = applyChatEventToHeader(header, { ...answer, at: 3 })

		expect(header.messageCount).toBe(2)
		expect(header.lastMessageAt).toBe(3)
		expect(header.updatedAt).toBe(3)
		expect(header.title).toBe('Pricing')
	})

	it('renames without moving the message count', () => {
		let header = emptyHeader('chat_1', 1)
		header = applyChatEventToHeader(header, { ...opening, at: 1 })
		header = applyChatEventToHeader(header, { type: 'chat.retitled', title: 'Costs', at: 2 })

		expect(header).toMatchObject({ title: 'Costs', messageCount: 0 })
	})
})

describe('PageSnapshot naming in a page.attached line', () => {
	it('is whatever the record says, because the line is a copy not a reference', () => {
		const page = { id: 'page_1', handle: 'p1', kind: 'page', title: 'Pricing', url: 'https://x/1' } as PageSnapshot
		const { header, events } = log(opening, {
			type: 'page.attached',
			pageId: page.id,
			handle: page.handle,
			kind: 'page',
			title: page.title,
			url: page.url,
			block: '## Page p1 — Pricing',
		})

		// The block is in the log, so an export carries what the model was given.
		expect(events.at(-1)).toMatchObject({ type: 'page.attached', block: '## Page p1 — Pricing' })
		expect(foldChat(header, events).messages).toHaveLength(0)
	})
})
