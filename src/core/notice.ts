import type { SettingsSectionId } from './settings-routes'

/**
 * A notice sentence, as parts.
 *
 * Some sentences have to say where the fix is — "Add a provider in Settings", "enable it in
 * Settings → Tools" — and a sentence that names a place is a sentence with a link in it. Keeping
 * the words apart from the link is what lets the panel draw the word as the kit's `.notice__link`
 * (a button that opens that section) while a tool result or a test reads the same sentence as
 * plain text.
 *
 * This layer is the vocabulary only: which words a refusal uses, and which section they open, is
 * decided where the refusal is decided (`core/paste.ts`), never in a component.
 */
export type NoticePart =
	| { kind: 'text'; text: string }
	/** The word that opens a Settings section, e.g. `Settings → Tools`. Its `text` is the label. */
	| { kind: 'link'; text: string; section: SettingsSectionId; title: string }

/** One sentence with nowhere to go, as the single part a notice can draw. */
export function noticeSentence(text: string): NoticePart[] {
	return [{ kind: 'text', text }]
}

/** The same sentence flattened, for a surface that cannot draw a button or a test that reads text. */
export function noticeText(parts: NoticePart[]): string {
	return parts.map((part) => part.text).join('')
}
