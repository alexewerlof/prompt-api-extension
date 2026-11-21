import { noticeSentence, noticeText, type NoticePart } from './notice'
import type { AttachmentKind, ModelRef } from './types'

/**
 * A large paste, as a chat attachment.
 *
 * Pasting a log, a diff or a spec into the composer used to put all of it in the prompt:
 * the model paid for those tokens on that turn and on every turn after it, and a small
 * context window was spent before the question was even asked. Above this size the text is
 * written into the chat's own directory instead, and the prompt carries only a block naming
 * the file — the same shape a page has, and read the same way, with the shell.
 */

/**
 * Characters at which a paste stops being prompt text and becomes a file.
 *
 * Two thousand characters is about 500 tokens, which is already a quarter of a small
 * window's working room, and it is comfortably larger than a paragraph a user would rather
 * see and edit inline. It is a constant rather than a setting on purpose: this is a rule
 * about the context budget, not a preference, and a field would have to be documented,
 * migrated and explained.
 */
export const PASTE_TO_FILE_CHARS = 2_000

/** The one test for "this attachment is a pasted text": `kind` is absent on a page. */
export function isPaste(attachment: { kind?: AttachmentKind }): boolean {
	return attachment.kind === 'paste'
}

/** Longest title the block prints, before the first line of the paste becomes a paragraph. */
const MAX_TITLE_CHARS = 60

/** Leading markers a first line may carry before its words: `##`, `> `, `- `, `* `, `+ `. */
const LEADING_MARKERS = /^[#>*+-]+\s*/

/**
 * Whether a pasted text is large enough to be filed instead of sent inline.
 *
 * The trimmed length is what counts, because the composer trims the draft before sending:
 * a paste padded with blank lines is not large, and treating it as large would write a file
 * for nothing.
 */
export function shouldFilePaste(text: string): boolean {
	return text.trim().length >= PASTE_TO_FILE_CHARS
}

/**
 * A one-line name for a pasted text: the words of its first line.
 *
 * The first line of a pasted document is usually its title or its header line; anything
 * markdown marks as a heading, quote or list item is stripped, since the block prints the
 * title as plain text. A paste that opens with a very long line — a log entry, a minified
 * blob — is clipped rather than allowed to become an unreadable card.
 */
export function pasteTitle(text: string): string {
	const first = text
		.split('\n')
		.map((line) => line.trim())
		.find((line) => line !== '')
	if (!first) return 'Pasted text'

	const flat = first.replace(LEADING_MARKERS, '').replace(/\s+/g, ' ').trim()
	if (!flat) return 'Pasted text'
	if (flat.length <= MAX_TITLE_CHARS) return flat

	const cut = flat.slice(0, MAX_TITLE_CHARS)
	const space = cut.lastIndexOf(' ')
	return `${(space > MAX_TITLE_CHARS * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/**
 * What a chat needs before a filed text can be read, in the same terms a page add uses.
 *
 * Both attachments are read with the shell — a page's markdown through `pages/<host>/<path>.md`, a
 * paste through `pastes/<name>` — so the same three answers decide whether adding one would
 * leave an outline nobody can expand.
 */
export interface Readiness {
	/** The model the chat would answer with, or null when none is chosen. */
	model: ModelRef | null
	/** Whether that model's provider still exists. */
	providerFound: boolean
	/** Whether `shell` is enabled: the only thing that can read a filed attachment. */
	shell: boolean
	/**
	 * The agent that would answer, when one is selected.
	 *
	 * An agent narrows the tool set, so it can be the reason the shell is unavailable even
	 * though Settings has it on. Naming it is the difference between "enable the shell" — which
	 * is already true — and "this agent cannot read files".
	 */
	agent?: string | null
}

/**
 * A refusal, as the sentence the user reads.
 *
 * The sentence is parts because one word in it names the place that fixes it, and a user who is
 * told "add a provider in Settings" should not then have to find Settings → Model Providers
 * themselves. `text` is the same sentence flattened, for the two surfaces that cannot draw a
 * button: a tool result and a test.
 */
export interface AttachmentRefusal {
	parts: NoticePart[]
	text: string
}

function refusal(parts: NoticePart[]): AttachmentRefusal {
	return { parts, text: noticeText(parts) }
}

/**
 * The word "Settings" in a refusal, and the section it opens.
 *
 * The label is the sentence's own word, so the link reads as part of the sentence rather than as
 * an instruction bolted onto it; the section and the tooltip are what make it exact.
 */
const PROVIDERS_LINK: NoticePart = {
	kind: 'link',
	text: 'Settings',
	section: 'providers',
	title: 'Manage model providers',
}

const TOOLS_LINK: NoticePart = {
	kind: 'link',
	text: 'Settings → Tools',
	section: 'tools',
	title: 'Manage tools',
}

/**
 * Why an attachment would be unreadable, or null when it can be added.
 *
 * The two nouns exist because the sentence has to name what the user was doing. A page add is
 * refused before a page is captured; a paste is never cancelled — the text stays in the prompt
 * and the sentence is shown above it, because throwing away what the user just pasted would be
 * worse than a large prompt.
 */
export function attachmentRefusal(readiness: Readiness, kind: AttachmentKind): AttachmentRefusal | null {
	if (!readiness.model) {
		return refusal([
			{ kind: 'text', text: 'Add a provider in ' },
			PROVIDERS_LINK,
			{
				kind: 'text',
				text: kind === 'page' ? ' before adding a page.' : ' before pasting a large text.',
			},
		])
	}
	if (!readiness.providerFound) {
		// No link: the fix is the composer's own model picker, which is on screen behind this row.
		return refusal(noticeSentence('The selected provider was removed. Pick another model in the composer.'))
	}
	if (!readiness.shell) {
		// An agent's own tool list is the usual reason the shell is missing while Settings shows
		// it on, so the sentence says which agent and what to do about it. No link for the same
		// reason as above: the agent is chosen in the composer, and Settings → Agents only holds
		// the files.
		if (readiness.agent) {
			return refusal(
				noticeSentence(
					kind === 'page'
						? `The “${readiness.agent}” agent cannot use the shell, so it could not read a page. Pick another agent to add one.`
						: `The “${readiness.agent}” agent cannot use the shell, so the model could not read a pasted file. The text stays in the prompt — pick another agent to file it instead.`,
				),
			)
		}
		return refusal([
			{
				kind: 'text',
				text:
					kind === 'page'
						? 'The shell is turned off. Enable it in '
						: 'The shell is turned off, so the model could not read a pasted file. The text stays in the prompt — enable it in ',
			},
			TOOLS_LINK,
			{
				kind: 'text',
				text: kind === 'page' ? ' to add and read pages.' : ' to file it instead.',
			},
		])
	}
	return null
}

/**
 * Why a paste is too large to file, or null when the filesystem will take it.
 *
 * The ceiling is the filesystem's, not this feature's, so the number is passed in rather than
 * restated: `MAX_FILE_CHARS` is the one answer to "how big may a file be".
 */
export function pasteTooLarge(chars: number, maxFileChars: number): string | null {
	if (chars <= maxFileChars) return null
	return `That paste is ${chars.toLocaleString('en-US')} characters, over the ${maxFileChars.toLocaleString('en-US')} a file can hold. It stays in the prompt; send part of it instead.`
}
