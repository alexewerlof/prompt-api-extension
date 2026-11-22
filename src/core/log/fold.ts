import type { ChatMessage, Conversation, MessagePart } from '../types'
import type { ChatEvent, ChatHeader, LoggedPart } from './events'

/**
 * The fold: a chat's log, read back as a conversation.
 *
 * One function, used both to load a stored chat and to answer "what did this chat contain at
 * line N", which is what makes the log safe to project in several places at once. It has no
 * dependency on IndexedDB, settings or the browser, so the same code path can be tested against
 * a hand-written log.
 *
 * Everything a conversation *is* comes from here. A transcript can therefore never disagree
 * with the history drawer, because both are derived from these lines.
 */

/** Start a header for a chat whose first line has not been written yet. */
export function emptyHeader(id: string, at: number): ChatHeader {
	return {
		id,
		title: 'New chat',
		createdAt: at,
		updatedAt: at,
		model: null,
		lastMessageAt: at,
		messageCount: 0,
		summary: null,
		lastSeq: 0,
		bytes: 0,
	}
}

/**
 * What one line does to the header.
 *
 * The header is a cache of the log, so this is the only place that decides how a line changes
 * it. `bytes` is not a field of any event: the writer adds the line's own size.
 */
export function applyChatEventToHeader(header: ChatHeader, event: ChatEvent): ChatHeader {
	const current = header.updatedAt > event.at ? header.updatedAt : event.at
	switch (event.type) {
		case 'chat.created':
			return {
				...header,
				title: event.title,
				model: event.model,
				createdAt: event.createdAt,
				updatedAt: current,
				lastMessageAt: event.createdAt,
			}
		case 'chat.retitled':
			return { ...header, title: event.title, updatedAt: current }
		case 'chat.model':
			return { ...header, model: event.model, updatedAt: current }
		case 'turn.started':
			return {
				...header,
				messageCount: header.messageCount + 1,
				lastMessageAt: Math.max(header.lastMessageAt, event.createdAt),
				updatedAt: current,
			}
		case 'message.started':
			return {
				...header,
				messageCount: header.messageCount + 1,
				lastMessageAt: Math.max(header.lastMessageAt, event.createdAt),
				updatedAt: current,
			}
		case 'message.retracted':
			// A retraction is `regenerate`, which removes the answer it replaces. The count is
			// kept approximate on purpose: the drawer's "N messages" is a label, while the log
			// and the fold are what the transcript shows.
			return {
				...header,
				messageCount: Math.max(0, header.messageCount - event.messageIds.length),
				updatedAt: current,
			}
		case 'chat.summarized':
			return { ...header, summary: event.summary, updatedAt: current }
		case 'message.imported':
			return {
				...header,
				messageCount: header.messageCount + 1,
				lastMessageAt: Math.max(header.lastMessageAt, event.message.createdAt),
				updatedAt: current,
			}
		default:
			return header.updatedAt === current ? header : { ...header, updatedAt: current }
	}
}

function loggedPart(part: LoggedPart): MessagePart {
	// A copy, not the live object: the run keeps mutating its own part while the fold is read
	// by a surface that must not see it change under itself.
	return { ...part }
}

/**
 * Read a chat back out of its log.
 *
 * The last answer of an interrupted run is reported as `interrupted`, never as still streaming:
 * a transcript that a crashed panel left mid-answer must not show a typing indicator for ever,
 * and it must not read as a Stop either — the user never asked for it to end, so Continue is a
 * legitimate offer (`core/run-pause.ts`). That is a rule of the read, so it costs no write and
 * cannot rewrite a past line.
 */
export function foldChat(header: ChatHeader, events: readonly ChatEvent[]): Conversation {
	let title = header.title
	let model = header.model
	let createdAt = header.createdAt
	let summary = header.summary
	/** Absent means the user never chose, which the panel reads as "the built-in skills". */
	let agent: string | null | undefined
	let skills: string[] | undefined

	const messages: ChatMessage[] = []
	const byId = new Map<string, ChatMessage>()
	const toolParts = new Map<string, { message: ChatMessage; part: Extract<MessagePart, { type: 'tool-call' }> }>()

	for (const event of events) {
		switch (event.type) {
			case 'chat.created': {
				title = event.title
				model = event.model
				createdAt = event.createdAt
				break
			}
			case 'chat.retitled':
				title = event.title
				break
			case 'chat.model':
				model = event.model
				break
			case 'chat.agent':
				agent = event.agent
				break
			case 'chat.skills':
				skills = [...event.skills]
				break
			case 'chat.summarized':
				summary = event.summary
				break
			case 'turn.started': {
				const user: ChatMessage = {
					id: event.messageId,
					role: 'user',
					parts: [
						...event.pages.map((page) => ({ type: 'page-ref' as const, pageId: page.pageId })),
						{ type: 'text', text: event.text },
					],
					createdAt: event.createdAt,
					status: 'complete',
					...(event.promptTemplateId ? { promptTemplateId: event.promptTemplateId } : {}),
					...(event.tab ? { tab: event.tab } : {}),
				}
				messages.push(user)
				byId.set(user.id, user)
				break
			}
			case 'message.started': {
				const assistant: ChatMessage = {
					id: event.messageId,
					role: 'assistant',
					parts: [],
					createdAt: event.createdAt,
					status: 'streaming',
				}
				messages.push(assistant)
				byId.set(assistant.id, assistant)
				break
			}
			case 'message.imported': {
				const message = event.message
				messages.push(message)
				byId.set(message.id, message)
				break
			}
			case 'part.appended': {
				const message = byId.get(event.messageId)
				if (!message) break
				if (event.index === message.parts.length) message.parts.push(loggedPart(event.part))
				else message.parts[event.index] = loggedPart(event.part)
				break
			}
			case 'tool.call': {
				const message = byId.get(event.messageId)
				if (!message) break
				const part: Extract<MessagePart, { type: 'tool-call' }> = {
					type: 'tool-call',
					toolCallId: event.toolCallId,
					toolName: event.toolName,
					input: event.input,
					state: 'running',
					...(event.label ? { label: event.label } : {}),
					...(event.server ? { server: event.server } : {}),
				}
				message.parts.push(part)
				toolParts.set(event.toolCallId, { message, part })
				break
			}
			case 'tool.result': {
				const target = toolParts.get(event.toolCallId)
				if (!target) break
				target.part.state = event.state
				if (event.output !== undefined) target.part.output = event.output
				if (event.error !== undefined) target.part.error = event.error
				break
			}
			case 'message.reset': {
				const message = byId.get(event.messageId)
				if (!message) break
				message.parts = []
				message.status = 'streaming'
				message.steps = undefined
				message.durationMs = undefined
				for (const [id, value] of toolParts) {
					if (value.message.id === message.id) toolParts.delete(id)
				}
				break
			}
			case 'turn.finished': {
				const message = byId.get(event.messageId)
				if (!message) break
				message.status = event.status
				if (event.usage) message.usage = event.usage
				if (event.model) message.model = event.model
				message.steps = event.steps
				message.durationMs = event.durationMs
				break
			}
			case 'message.retracted': {
				const gone = new Set(event.messageIds)
				for (let index = messages.length - 1; index >= 0; index -= 1) {
					const message = messages[index]
					if (!message || !gone.has(message.id)) continue
					messages.splice(index, 1)
					byId.delete(message.id)
				}
				break
			}
			case 'request.sent':
			case 'step.finished':
			case 'page.attached':
			case 'page.removed':
				break
		}
	}

	for (const message of messages) {
		// A run that never reached `turn.finished` lost its host; the log says so by ending where
		// it ends, so the fold finishes the sentence instead of inventing a status line.
		if (message.status === 'streaming') message.status = 'interrupted'
	}

	return {
		id: header.id,
		title,
		createdAt,
		updatedAt: header.updatedAt,
		model,
		messages,
		summary,
		...(agent !== undefined ? { agent } : {}),
		...(skills !== undefined ? { skills } : {}),
		contextTokens: 0,
	}
}
