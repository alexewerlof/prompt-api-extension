import type { NoticePart } from '../core/notice'
import { Store } from '../core/store'

export const draftStore = new Store('')
/** The prompt template the draft came from, shown as a badge once the turn is sent. */
export const promptTemplateStore = new Store<string | null>(null)

/**
 * The agent the composer is showing, before the user has sent anything.
 *
 * `undefined` means "follow the chat": the composer renders the conversation's agent and does
 * not touch it. A value is a *pending* choice — the user picked one and may change their mind —
 * and it is committed only when a prompt is submitted. That deferral is the whole point: an
 * agent changes the system prompt, so committing it early would throw away the cached prefix
 * for a decision the user then reverted.
 */
export const pendingAgentStore = new Store<string | null | undefined>(undefined)

/**
 * The skills the composer is showing, before the user has sent anything. Same contract as
 * `pendingAgentStore`: `undefined` follows the chat, an array is a pending choice.
 */
export const pendingSkillsStore = new Store<string[] | undefined>(undefined)

/** Set while a page is being captured, so the UI can show progress. */
export const addPageBusyStore = new Store(false)

/**
 * What the inline row above the prompt is saying, if anything.
 *
 * `refused` is a **condition**, not a sentence: no model, a removed provider, the shell off, an
 * agent that cannot read files. The sentence is worded when the row is drawn
 * (`attachmentProblemParts`), from the settings on screen, so fixing the cause in Settings makes
 * the row go away by itself. Storing the words instead is what left "Add a provider in Settings
 * before adding a page." on screen after a provider was added and a chat had already run: the
 * sentence was a claim about the app, and nothing re-read it.
 *
 * `failed` is about one attempt — the capture threw, there was no page on screen, a paste was over
 * the filesystem's ceiling. Nothing about the app can make it untrue, so it is kept verbatim until
 * the user dismisses it or the chat changes.
 */
export type AttachmentProblem = { kind: 'refused' } | { kind: 'failed'; parts: NoticePart[] }

export const addPageProblemStore = new Store<AttachmentProblem | null>(null)
/**
 * Why a large paste stayed in the prompt instead of becoming a file.
 *
 * A paste that can be filed says nothing: the Pages menu opens on the new row, which is the
 * same signal an added page gives. A paste that cannot be filed must say so, because the user
 * pasted something expecting it to be handled, and "your 40,000 characters landed in the
 * prompt" is the one thing they need to know.
 */
export const pasteProblemStore = new Store<AttachmentProblem | null>(null)

export function dismissAddPageProblem(): void {
	addPageProblemStore.set(null)
}

export function dismissPasteProblem(): void {
	pasteProblemStore.set(null)
}

export function setDraft(value: string): void {
	draftStore.set(value)
}

/** Append text to the draft at the caret, keeping block separation. */
export function insertIntoDraft(text: string): void {
	const current = draftStore.get()
	if (!current.trim()) {
		draftStore.set(text)
		return
	}
	draftStore.set(`${current.trimEnd()}\n\n${text}`)
}

export function quoteSelection(text: string): void {
	const quoted = text
		.split('\n')
		.map((line) => `> ${line}`)
		.join('\n')
	insertIntoDraft(`${quoted}\n\n`)
}

export function clearComposer(): void {
	draftStore.set('')
	promptTemplateStore.set(null)
}
