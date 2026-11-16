/**
 * The development-only record of what the extraction threw away.
 *
 * Extraction is judged on coverage — the words a chat receives against the words the page
 * showed — so "we lost most of this page" is a question about *which* subtree went. This is
 * the answer: `npm run pages` prints the biggest entries, and the panel never asks for any of
 * it. Building the entry costs a `textContent` read, so nothing is collected when off.
 */
import type { DroppedSubtree, DropReason } from './types'

export interface DropRecorder {
	/** Record one removed subtree. A no-op when the recorder is off. */
	record: (element: Element, reason: DropReason) => void
	/** What was collected, in removal order. */
	entries: () => DroppedSubtree[]
}

const MAX_CLASS_CHARS = 60

/** A recorder for one extraction; `enabled` is `request.debug`. */
export function createDropRecorder(enabled: boolean): DropRecorder {
	const dropped: DroppedSubtree[] = []
	return {
		record(element, reason) {
			if (!enabled) return
			dropped.push({
				tag: element.tagName.toLowerCase(),
				id: element.id || '',
				className: (element.getAttribute('class') ?? '').slice(0, MAX_CLASS_CHARS),
				role: element.getAttribute('role') ?? '',
				chars: (element.textContent ?? '').trim().length,
				reason,
			})
		},
		entries() {
			return dropped
		},
	}
}
