import type { Conversation } from '../types'
import type { ChatEvent, ChatHeader } from './events'
import { renderLogLine } from './jsonl'

/**
 * A conversation written before the log existed, expressed as one.
 *
 * The v6 upgrade runs this for every stored chat: `chat.created` carries the fields the
 * header needs, then each message is copied verbatim as `message.imported`. Copying rather
 * than reconstructing is deliberate — an old message may carry a usage total, a step count or
 * a template badge that no event would know how to rebuild, and an import that silently
 * dropped them would change a past transcript.
 *
 * Pure, so the upgrade path is tested against a conversation rather than a database.
 */
export function conversationToLog(conversation: Conversation): { header: ChatHeader; events: ChatEvent[] } {
	const events: ChatEvent[] = [
		{
			type: 'chat.created',
			at: conversation.createdAt,
			title: conversation.title,
			model: conversation.model,
			createdAt: conversation.createdAt,
		},
		...conversation.messages.map((message): ChatEvent => ({
			type: 'message.imported',
			at: message.createdAt,
			message,
		})),
	]
	if (conversation.summary) {
		events.push({
			type: 'chat.summarized',
			at: conversation.summary.createdAt,
			summary: conversation.summary,
		})
	}

	// Newest *message*, not newest write: a chat touched by a rename must not jump the history
	// order. With no messages the write stands in, which is the only time there is nothing else.
	const lastMessageAt =
		conversation.messages.reduce((latest, message) => Math.max(latest, message.createdAt), 0) ||
		conversation.updatedAt
	const header: ChatHeader = {
		id: conversation.id,
		title: conversation.title,
		createdAt: conversation.createdAt,
		updatedAt: conversation.updatedAt,
		model: conversation.model,
		lastMessageAt,
		messageCount: conversation.messages.length,
		summary: conversation.summary,
		lastSeq: events.length,
		// The same count the writer keeps: the size `history.jsonl` will have, not the size of the
		// unframed events.
		bytes: events.reduce(
			(total, event, index) =>
				total + renderLogLine({ conversationId: conversation.id, seq: index + 1, event }).length,
			0,
		),
	}
	return { header, events }
}
