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
export const addPageErrorStore = new Store<string | null>(null)
/**
 * Why a large paste stayed in the prompt instead of becoming a file.
 *
 * A paste that can be filed says nothing: the Pages menu opens on the new row, which is the
 * same signal an added page gives. A paste that cannot be filed must say so, because the user
 * pasted something expecting it to be handled, and "your 40,000 characters landed in the
 * prompt" is the one thing they need to know.
 */
export const pasteErrorStore = new Store<string | null>(null)

export function dismissPasteError(): void {
	pasteErrorStore.set(null)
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
