import type { ChatEvent, ChatEventRow } from './events'

/**
 * JSONL, which is why the log is shaped the way it is.
 *
 * One line per event, `seq` first and `at` next, so the file reads top to bottom as the chat
 * happened and `sort`/`grep`/`head` work on it without a parser. Nothing is pretty-printed:
 * a line is the unit, and a newline inside a string is escaped by `JSON.stringify`.
 *
 * The renderer takes rows and drops the chat id, which is the file's own name rather than a
 * fact about the chat — so a chat exported to `foo.jsonl`, imported into another chat, and
 * exported again reads the same.
 *
 * `renderLogLine` is also how the writer counts: the header's `bytes` is the sum of these, so
 * `ls -l history.jsonl` reports the file's real size without the file being rendered.
 */
/** One row as one line, newline included: the exact characters a `history.jsonl` holds for it. */
export function renderLogLine(row: ChatEventRow): string {
	return `${JSON.stringify({ seq: row.seq, ...row.event })}\n`
}

export function renderChatJsonl(rows: readonly ChatEventRow[]): string {
	return rows.map(renderLogLine).join('')
}

/** The line, without the row's key: what a JSONL file holds. */
export function toLogLine(row: ChatEventRow): ChatEvent & { seq: number } {
	return { seq: row.seq, ...row.event }
}
