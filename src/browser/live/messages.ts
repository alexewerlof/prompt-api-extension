/**
 * The vocabulary of the live page bridge.
 *
 * The bridge is injected into a tab and stays there for the life of the document, so the
 * worker and the page have to agree on a message shape. That agreement lives here and is
 * imported by both sides — the worker bundle directly, the injected function through the
 * bundle `scripts/extract-source.js` assembles — so there is no second copy of a string
 * that a typo could split in two.
 */

/** Names the messages this extension's bridge answers, so a page cannot imitate one. */
export const LIVE_MESSAGE_FLAG = '__lbai_live__'

/** Ask whether a bridge is alive here, and which document it is on. */
export interface LivePing {
	url: string
	title: string
}

export type LiveRequest =
	| { flag: typeof LIVE_MESSAGE_FLAG; type: 'live.ping' }
	| {
			flag: typeof LIVE_MESSAGE_FLAG
			type: 'live.extract'
	  }

/** A request the bridge should answer, whatever else arrived on the channel. */
export function isLiveRequest(message: unknown): message is LiveRequest {
	if (!message || typeof message !== 'object') return false
	const record = message as Record<string, unknown>
	return record.flag === LIVE_MESSAGE_FLAG && (record.type === 'live.ping' || record.type === 'live.extract')
}

/** The message a caller sends for one kind of question. */
export function liveRequest(type: LiveRequest['type']): LiveRequest {
	return { flag: LIVE_MESSAGE_FLAG, type }
}
