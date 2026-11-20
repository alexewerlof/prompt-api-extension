import { freezePage } from '../core/context/page-block'
import { pasteFileName } from '../core/fs/library'
import { PASTE_DIR } from '../core/fs/mounts'
import { splitIntoSections } from '../core/markdown/sections'
import { attachmentRefusal, pasteTitle, pasteTooLarge, shouldFilePaste } from '../core/paste'
import { normalizeSettings } from '../core/settings'
import { effectiveBuiltInTools } from '../core/agents'
import type { CapturedPage, PageSnapshot } from '../core/types'
import { createId, now } from '../core/util'
import { hasPageTools, agentHidingPageTools } from '../browser/tools'
import { appendPage, conversationStore } from './chat'
import { composerAgent } from './agents'
import { pasteErrorStore } from './composer'
import { MAX_FILE_CHARS } from './fs/fs'
import { nextPageHandle } from './pages'
import { settingsStore } from './settings'

/**
 * A large paste, filed as a chat attachment.
 *
 * The text never reaches the prompt. It is written into the chat's directory and recorded the
 * way a captured page is — with a handle, an outline and a frozen block naming the file — so the
 * model reads a slice of it with the shell instead of paying for the whole document on this turn
 * and every turn after it. Everything downstream is the existing page path: `startTurn` claims
 * the block into the next user message, compaction archives it, restore brings it back.
 *
 * Nothing is inserted into the draft. A paste is an attachment, not a prompt: the user still
 * says what they want done with it, exactly as they do after adding a page.
 */

/** One filing at a time: two pastes in one tick must not be handed the same page handle. */
let chain: Promise<unknown> = Promise.resolve()

/**
 * File a pasted text into the chat on screen.
 *
 * Returns the attachment, or undefined when the paste could not be filed — in which case the
 * text was left in the prompt and `pasteErrorStore` says why. Never throws: the caller is an
 * input handler, and a failed write must not take the composer with it.
 */
export function filePastedText(text: string): Promise<PageSnapshot | undefined> {
	const run = chain.then(
		() => filePaste(text),
		() => filePaste(text),
	)
	chain = run.catch(() => undefined)
	return run
}

/**
 * Why this paste cannot become a file, or null when it can.
 *
 * Synchronous on purpose: the composer has to decide whether to cancel the paste event inside
 * the handler, because `clipboardData` is empty once it returns. Everything it asks is in memory —
 * the settings, the chat's model and the enabled tools — so the answer needs no `await`.
 */
export function pasteFileRefusal(text: string): string | null {
	const settings = normalizeSettings(settingsStore.get())
	const conversation = conversationStore.get()
	const reference = conversation.model ?? settings.defaultModel
	const agent = composerAgent(conversation)
	// The agent is only to blame when its own list removed the shell; the default one removes
	// nothing, so "pick another agent" would be wrong advice for a setting that is already on.
	const hiddenBy = agentHidingPageTools(settings, agent)
	const refusal = attachmentRefusal(
		{
			model: reference,
			providerFound: reference ? settings.providers.some((entry) => entry.id === reference.providerId) : false,
			shell: hasPageTools(effectiveBuiltInTools(settings, agent)),
			...(hiddenBy ? { agent: hiddenBy } : {}),
		},
		'paste',
	)
	return refusal ?? pasteTooLarge(text.length, MAX_FILE_CHARS)
}

async function filePaste(text: string): Promise<PageSnapshot | undefined> {
	// A paste below the threshold is ordinary prompt text, and one over the filesystem's ceiling
	// cannot be a file; both stay inline.
	if (!shouldFilePaste(text)) return undefined

	const refusal = pasteFileRefusal(text)
	if (refusal) {
		pasteErrorStore.set(refusal)
		return undefined
	}

	const conversation = conversationStore.get()
	const at = now()
	const title = pasteTitle(text)
	// The name is computed, not written: `pastes/<stamp>-<slug>.md` is a file the explorer and
	// the shell project from this record, so the block can name a path that is certain to exist.
	const relative = `${PASTE_DIR}/${pasteFileName(title, at)}`

	// The outline is the same walk a captured page gets, so `toc` prints the headings the block
	// lists — one reader for both, and nothing the model is shown can disagree with the file.
	const { outline, chunks } = splitIntoSections(text)
	const captured: CapturedPage = {
		id: createId('page'),
		kind: 'paste',
		url: '',
		title,
		markdown: text,
		outline,
		chunks,
		capturedAt: at,
		truncated: false,
		totalChars: text.length,
		filePath: relative,
	}

	pasteErrorStore.set(null)
	const snapshot = freezePage(captured, conversation.id, nextPageHandle(), 'user')
	await appendPage(snapshot)
	return snapshot
}
