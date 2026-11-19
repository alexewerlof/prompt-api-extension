import { createId } from '../../core/util'
import { panelDatabase } from './open'

/**
 * The name a new chat is given.
 *
 * A chat's id is the one identifier the model pays for on every step: it is the directory name
 * in the working-directory echo of every shell result (`/var/chats/7$ cat pages/example.com/pricing-…md`), so a uuid
 * there spends tokens on every command and says nothing. A number is as short as that gets.
 *
 * A counter is what makes a number safe, and the transaction is what makes the counter safe:
 * the read, the increment and the write happen in one readwrite transaction over `meta` and
 * `chats`, which IndexedDB serializes across windows, so two panels creating a chat at the same
 * moment are handed two numbers rather than one.
 *
 * The `meta` row is the guard. The check beside it only means a counter that went missing costs
 * one skipped number instead of two chats sharing a log — the number a header already holds is
 * never handed out again.
 */

/** The `meta` key holding the last number handed out. */
const CHAT_SEQUENCE = 'chat.sequence'

/** A profile with no database to count in (jsdom, private mode) still has to name its chat. */
let memorySequence = 0

/** The next chat's number: one past the last handed out, and past any a header already holds. */
export async function allocateChatId(): Promise<string> {
	const db = panelDatabase()
	if (!db) return String(++memorySequence)
	try {
		const handle = await db
		const tx = handle.transaction(['chats', 'meta'], 'readwrite')
		const meta = tx.objectStore('meta')
		const chats = tx.objectStore('chats')
		const stored = Number(await meta.get(CHAT_SEQUENCE))
		const taken = new Set(await chats.getAllKeys())
		let next = Number.isSafeInteger(stored) && stored > 0 ? stored : 0
		do {
			next += 1
		} while (taken.has(String(next)))
		await meta.put(next, CHAT_SEQUENCE)
		await tx.done
		return String(next)
	} catch {
		// A database that cannot answer is not a reason to have no chat. A random id is what
		// every other record in the app uses, and it can never collide with a number.
		return createId('chat')
	}
}
