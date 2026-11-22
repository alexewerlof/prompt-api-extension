import type { Conversation } from '../../../core/types'

/**
 * A chat's `transcript.md`: the whole conversation as markdown, one section per message.
 *
 * A fold of the append-only log, so it costs nothing to keep current while a run streams a token
 * at a time — and it is why the model can re-read what compaction dropped.
 */
export function renderTranscript(conversation: Conversation): string {
	const lines: string[] = [`# ${conversation.title || '(untitled chat)'}`, '']
	for (const message of conversation.messages) {
		const heading = message.role === 'user' ? 'User' : message.role === 'assistant' ? 'Assistant' : 'System'
		lines.push(`## ${heading} — ${new Date(message.createdAt).toISOString()}`, '')
		for (const part of message.parts) {
			if (part.type === 'text') lines.push(part.text)
			else if (part.type === 'tool-call') lines.push(`_tool ${part.toolName} (${part.state})_`)
			else if (part.type === 'error') lines.push(`_error: ${part.message}_`)
		}
		lines.push('')
	}
	return lines.join('\n')
}
