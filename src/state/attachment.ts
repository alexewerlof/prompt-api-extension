import { effectiveBuiltInTools } from '../core/agents'
import type { NoticePart } from '../core/notice'
import { attachmentRefusal, type AttachmentRefusal, type Readiness } from '../core/paste'
import { normalizeSettings } from '../core/settings'
import type { AttachmentKind } from '../core/types'
import { agentHidingPageTools, hasPageTools } from '../browser/tools'
import { composerAgent } from './agents'
import { conversationStore } from './chat'
import type { AttachmentProblem } from './composer'
import { settingsStore } from './settings'

/**
 * Whether a chat could read an attachment right now, and if not, why.
 *
 * One composition for the three callers that need the same answer: the page add, the paste, and
 * the row that explains the refusal. They read the *pending* agent deliberately —
 * `composerAgent` — because a page or a paste rides the next turn, and the next turn is the one
 * that agent would answer.
 */
export function attachmentReadiness(): Readiness {
	const settings = normalizeSettings(settingsStore.get())
	const conversation = conversationStore.get()
	const ref = conversation.model ?? settings.defaultModel
	const agent = composerAgent(conversation)
	// An agent narrows the tool set, so the shell can be on in Settings and still absent from the
	// request this chat would send. Only the agent's own list may be blamed for that: the default
	// agent narrows nothing, so its presence says nothing about why the shell is missing.
	const hiddenBy = agentHidingPageTools(settings, agent)
	return {
		model: ref,
		providerFound: ref ? settings.providers.some((entry) => entry.id === ref.providerId) : false,
		shell: hasPageTools(effectiveBuiltInTools(settings, agent)),
		...(hiddenBy ? { agent: hiddenBy } : {}),
	}
}

/** Why an attachment could not be read as things stand, or null when it can. */
export function attachmentRefusalNow(kind: AttachmentKind): AttachmentRefusal | null {
	return attachmentRefusal(attachmentReadiness(), kind)
}

/**
 * What the composer's inline row says, or nothing.
 *
 * A `refused` problem stores only the fact that a refusal happened; its sentence is worded here,
 * from the settings on screen. That is the point of keeping the condition instead of the words:
 * adding a provider in Settings makes a row that named the missing provider disappear by itself,
 * where a stored sentence could only go on repeating something that stopped being true. A
 * `failed` problem is about one attempt and has nothing to re-derive.
 */
export function attachmentProblemParts(problem: AttachmentProblem | null, kind: AttachmentKind): NoticePart[] | null {
	if (!problem) return null
	if (problem.kind === 'failed') return problem.parts
	return attachmentRefusalNow(kind)?.parts ?? null
}
