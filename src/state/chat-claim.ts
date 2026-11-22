/**
 * One chat is open in one window at a time.
 *
 * Two panels showing one chat is not two views of one conversation — it is two **writers** to one
 * append-only log. Each panel holds its own in-memory conversation, so each writes its own lines,
 * and the fold then shows a chat that is two interleaved conversations: the user reports exactly
 * that, "two separate chats even though in the history there's only one". Append-only plus fold
 * has no conflict resolution, so the answer is not to merge the writers but to refuse the second.
 *
 * The claim is a **lease**, not a flag, and that is what makes it safe rather than annoying:
 *
 *   - Chrome destroys a side panel without an event. Its window closes, the browser crashes, the
 *     extension reloads — and a row saying "owned by window 3" would then lock the chat for ever.
 *     So the holder refreshes `at` on a heartbeat, and a claim whose heartbeat has gone stale is
 *     free.
 *   - A **live** panel is still protected, and a blocked window can always **take over**. Without
 *     that escape hatch, a chat held by a window on another virtual desktop would be unreachable,
 *     which is a worse failure than the one the claim prevents. Taking over is announced, so the
 *     panel that loses the chat stops writing rather than racing.
 *
 * The row is `meta` beside the chat, not a field on it: which window is showing a chat is not a
 * fact about the conversation, so it has no place in the log.
 */

import { Store } from '../core/store'
import { now } from '../core/util'
import { notifyDatabase, watchDatabase } from './db/bus'
import { changeMeta, readMeta } from './db/kv'
import { panelOwner } from './panel-state'

/**
 * A chat this window cannot show, and why.
 *
 * `holder` is the window that has it — an id the user never sees, but the sentence needs to say
 * *something*, so the panel names the fact rather than the number.
 */
export interface ChatLock {
	conversationId: string
	/** The chat's title when it is known, so the sentence can name the chat. */
	title: string | null
	/** True when this window had the chat and another window took it. */
	lost: boolean
}

/** The lock screen's state: `null` means this window may write to the chat on screen. */
export const chatLockStore = new Store<ChatLock | null>(null)

const CLAIM_PREFIX = 'chat-claim.'

/**
 * How long a claim survives without a heartbeat.
 *
 * Generous on purpose. A background window's timers are throttled, and a claim that expired under
 * a live holder would hand the chat to a second writer — the failure this file exists to prevent.
 * A dead holder is not a disaster either: the claim only blocks an **explicit** attempt to open
 * that chat, and Take over is always one click away.
 */
const CLAIM_TTL_MS = 90_000

/** Well inside the TTL, and still inside a minute even when timers are throttled. */
const HEARTBEAT_MS = 25_000

interface ClaimRow {
	/** Which window holds the chat (`panelOwner()`). */
	owner: string
	/** When the holder last said so, in epoch milliseconds. */
	at: number
}

/** The chat this window holds, or null. */
let held: string | null = null
/**
 * This window's ownership epoch for `held`, bumped every time the chat changes hands.
 *
 * The claim row says *who*, and for how long; the epoch says *which tenure*. A run captures it at
 * the start and compares before each step, so a chat this window claimed, lost and claimed again
 * cannot have an older run keep writing into the new tenure — the owner name is the same window,
 * so an owner comparison alone would let it through.
 */
let heldEpoch = 0
/**
 * Whether this document may append to the chat it is showing.
 *
 * Separate from `held` and deliberately **synchronous**: appends are fire-and-forget, so a gate
 * that could only be checked after an `await` would be a gate the losing window passes. `lose()`
 * clears it in the same tick the claim is seen to be gone, which is what stops the `turn.finished`
 * a losing run would otherwise flush a heartbeat later.
 */
let writable = true
let timer: ReturnType<typeof setInterval> | null = null
let watching = false
/** Called when another window takes the chat this one was showing. */
let onLost: ((lock: ChatLock) => void) | null = null

/**
 * True in a document that is the **only** writer.
 *
 * The run host owns a chat by construction — there is one harness document per profile, so there is
 * no second writer to fence against — while the claim is a fact about windows and does not apply to
 * a document with none. So the host sets this and every gate below answers "yes" without ever
 * having claimed anything.
 */
let fenceBypass = false

/** Stop fencing this document: it is the one writer (`src/harness/host.ts`). */
export function bypassFence(on: boolean): void {
	fenceBypass = on
}

/** True while this document may write to the chat on screen. */
export function canWrite(): boolean {
	return writable || fenceBypass
}

/**
 * The epoch this window holds `conversationId` under, or null when it does not hold it.
 *
 * A run calls this once, before its first request, and refuses to start on null: a turn nobody
 * owns is a turn two documents would answer.
 */
export function beginWrite(conversationId: string): number | null {
	if (fenceBypass) return 0
	if (held !== conversationId || !writable) return null
	return heldEpoch
}

/**
 * Whether `epoch` is still this window's tenure of `conversationId`.
 *
 * Asked between steps. It checks the same-document gate first — which catches a loss that has
 * already been observed — and then the row, which catches a takeover whose broadcast has not been
 * delivered yet.
 */
export async function holdsWrite(conversationId: string, epoch: number): Promise<boolean> {
	// The host is the only writer, so its tenure never ends while it lives.
	if (fenceBypass) return true
	if (!writable || held !== conversationId || heldEpoch !== epoch) return false
	return stillMine(conversationId)
}

function key(conversationId: string): string {
	return `${CLAIM_PREFIX}${conversationId}`
}

async function readClaim(conversationId: string): Promise<ClaimRow | null> {
	const value = await readMeta<ClaimRow>(key(conversationId))
	if (!value || typeof value.owner !== 'string' || typeof value.at !== 'number') return null
	return value
}

function isFresh(row: ClaimRow): boolean {
	return now() - row.at < CLAIM_TTL_MS
}

/**
 * Who holds this chat, if it is someone else and still alive.
 *
 * `null` means the chat is free — never claimed, released, or claimed by a window that has since
 * gone quiet — and a caller may take it.
 */
export async function claimHolder(conversationId: string): Promise<string | null> {
	const mine = await panelOwner()
	const row = await readClaim(conversationId)
	if (!row || row.owner === mine || !isFresh(row)) return null
	return row.owner
}

async function writeClaim(conversationId: string): Promise<void> {
	const owner = await panelOwner()
	// Compare-and-set in one transaction: reading "free" and then writing is two operations, and
	// two windows doing that at once both conclude the chat is theirs. This is the same property
	// `allocateChatId` relies on for chat numbers.
	const outcome = await changeMeta<ClaimRow>(key(conversationId), () => ({
		kind: 'set',
		value: { owner, at: now() },
	}))
	// A refresh of our own row needs no announcement: the other window would re-check, find the
	// same name and write nothing, so notifying on every heartbeat is a broadcast a minute for no
	// fact. Only a change of hands is worth telling anyone about.
	if (outcome.changed && outcome.value?.owner === owner) notifyDatabase('claims')
}

/** Whether this window still holds the chat. A row that is gone is still ours to re-take. */
async function stillMine(conversationId: string): Promise<boolean> {
	const owner = await panelOwner()
	const row = await readClaim(conversationId)
	return !row || row.owner === owner
}

function stopHeartbeat(): void {
	if (timer) {
		clearInterval(timer)
		timer = null
	}
}

/**
 * Say so again, and find out whether this window still has the chat.
 *
 * The heartbeat is also the check: a row that no longer names this window means another window
 * took over, which is the one case where a panel must stop rather than keep writing.
 */
async function beat(conversationId: string): Promise<void> {
	if (!(await stillMine(conversationId))) {
		lose(conversationId)
		return
	}
	await writeClaim(conversationId)
}

/** Stop writing, and put the lock up. */
function lose(conversationId: string): void {
	// Stop the beat first, so a losing panel cannot re-claim by accident — and close the write gate
	// in the same tick, before the caller's `stopRun` has had a chance to flush anything.
	writable = false
	releaseHeld()
	onLost?.({ conversationId, title: null, lost: true })
}

function startHeartbeat(conversationId: string): void {
	stopHeartbeat()
	timer = setInterval(() => void beat(conversationId), HEARTBEAT_MS)
}

/** Forget the chat this window was holding, without touching the row. */
function releaseHeld(): void {
	stopHeartbeat()
	held = null
	writable = false
}

/** One claim at a time inside this document, so two of them cannot interleave. */
let chain: Promise<unknown> = Promise.resolve()

/**
 * Take this chat for this window, or find out somebody else has it.
 *
 * `force` is Take over: it writes the claim even when another live window holds it, which is the
 * escape hatch. The losing panel is told through the database channel and stops.
 *
 * Calls are serialised: boot claims a chat, `newChat` claims another, and a restore may still be
 * finishing from the first `await` — two of those interleaving would leave the window holding one
 * row while believing it holds another.
 */
export function claimChat(conversationId: string, options: { force?: boolean } = {}): Promise<boolean> {
	const run = chain.then(() => claimChatInner(conversationId, options))
	chain = run.catch(() => undefined)
	return run
}

/** The body of `claimChat`, below, runs under that chain. */
async function claimChatInner(conversationId: string, options: { force?: boolean }): Promise<boolean> {
	if (held === conversationId) {
		await writeClaim(conversationId)
		return true
	}
	const owner = await panelOwner()
	const outcome = await changeMeta<ClaimRow>(key(conversationId), (current) => {
		const free = !current || current.owner === owner || !isFresh(current)
		if (!options.force && !free) return { kind: 'none' }
		return { kind: 'set', value: { owner, at: now() } }
	})
	if (outcome.value?.owner !== owner) return false
	// A window shows one chat at a time, so the chat it was holding is let go first. Released after
	// the new claim is won, so a refused claim never costs this window the chat it already had.
	if (held) await releaseChat()
	held = conversationId
	// A **new tenure**, so a new epoch: a run from the previous one must not keep writing into this
	// one, and the owner name is the same window, so an owner check alone could not tell them apart.
	heldEpoch = await bumpFence(conversationId)
	writable = true
	if (outcome.changed) notifyDatabase('claims')
	startHeartbeat(conversationId)
	watchClaims()
	return true
}

/**
 * The ownership counter for one chat.
 *
 * A number in `meta`, incremented in one transaction, because it only has to answer "is this the
 * same tenure I started in". It is not the claim row: that names a window and goes stale on a
 * heartbeat, while this is monotonic and never expires.
 */
async function bumpFence(conversationId: string): Promise<number> {
	const outcome = await changeMeta<number>(`chat-fence.${conversationId}`, (current) => ({
		kind: 'set',
		value: (typeof current === 'number' ? current : 0) + 1,
	}))
	return typeof outcome.value === 'number' ? outcome.value : 1
}

/** Let go of the chat this window is showing. Closing a panel releases the chat, not the run. */
export async function releaseChat(): Promise<void> {
	const conversationId = held
	releaseHeld()
	if (conversationId) await releaseRow(conversationId)
}

/** Let go of one chat, whether or not it is the one on screen (a chat being deleted). */
export async function releaseChatOf(conversationId: string): Promise<void> {
	if (held === conversationId) releaseHeld()
	await releaseRow(conversationId)
}

/** Remove the row, if it is still this window's. */
async function releaseRow(conversationId: string): Promise<void> {
	try {
		const owner = await panelOwner()
		// One transaction, so a release cannot delete a claim another window won a moment ago.
		const outcome = await changeMeta<ClaimRow>(key(conversationId), (current) =>
			!current || current.owner === owner ? { kind: 'delete' } : { kind: 'none' },
		)
		if (outcome.changed) notifyDatabase('claims')
	} catch {
		// A failed release is not worth surfacing; the claim expires on its own.
	}
}

/** The chat this window holds, for a caller that has to know (a delete, a release on unload). */
export function heldChat(): string | null {
	return held
}

/** Register what happens when another window takes the chat this one is showing. */
export function bindClaimLost(handler: (lock: ChatLock) => void): void {
	onLost = handler
}

/** Follow takeovers and releases made by the other window. */
function watchClaims(): void {
	if (watching) return
	watching = true
	watchDatabase((scope) => {
		if (scope !== 'claims' || !held) return
		// **Check only.** Writing here is what turned two panels into a ping-pong: each announce
		// made the other panel refresh, which announced, which made the first refresh. A panel that
		// still holds its chat has nothing to say back, so the exchange ends after one round.
		const conversationId = held
		void stillMine(conversationId).then((mine) => {
			if (!mine && held === conversationId) lose(conversationId)
		})
	})
}

/** A brand-new chat needs no lease: no other window can have heard of it yet. */
export async function claimNewChat(conversationId: string): Promise<void> {
	await claimChat(conversationId, { force: true })
}
