import { beforeEach, describe, expect, it } from 'vitest'
import { beginWrite, canWrite, claimChat, claimHolder, holdsWrite, releaseChat } from './chat-claim'
import { readMeta, removeMeta, writeMeta } from './db/kv'
import { panelOwner } from './panel-state'

/**
 * The chat claim, tested in the one document a unit test has.
 *
 * There is no second window here, so a claim held by somebody else is **seeded** — which is
 * exactly the fact the panel reads, and the fact that decides whether the second writer is
 * refused. The cross-document half (two windows, one log) is the browser scenario
 * `75-one-chat-one-window`, because only a real browser has two of anything.
 */

const OTHER = 'w-other'

function seedClaim(conversationId: string, owner: string, ageMs = 0): Promise<void> {
	return writeMeta(`chat-claim.${conversationId}`, { owner, at: Date.now() - ageMs })
}

describe('the chat claim', () => {
	beforeEach(async () => {
		await releaseChat()
	})

	it('takes a chat nobody holds', async () => {
		expect(await claimChat('a-free-chat')).toBe(true)
		expect(await claimHolder('a-free-chat')).toBeNull()
		expect(await readMeta('chat-claim.a-free-chat')).toMatchObject({ owner: await panelOwner() })
	})

	it('refuses a chat another window is showing', async () => {
		await seedClaim('a-held-chat', OTHER)
		expect(await claimChat('a-held-chat')).toBe(false)
		expect(await claimHolder('a-held-chat')).toBe(OTHER)
	})

	it('refuses it even when this window already holds another chat', async () => {
		// The refusal must not cost the caller the chat it does have: a window shows one chat, and
		// a click on a held chat is not a reason to lose the one on screen.
		expect(await claimChat('a-chat-i-have')).toBe(true)
		await seedClaim('a-chat-somebody-else-has', OTHER)
		expect(await claimChat('a-chat-somebody-else-has')).toBe(false)
		expect(await readMeta('chat-claim.a-chat-i-have')).toMatchObject({ owner: await panelOwner() })
	})

	it('takes over a claim whose holder has gone quiet', async () => {
		// A panel dies without an event, so a lease that outlived its window must not lock the
		// chat for ever. The heartbeat is what makes the row stale.
		await seedClaim('a-stale-chat', OTHER, 10 * 60_000)
		expect(await claimHolder('a-stale-chat')).toBeNull()
		expect(await claimChat('a-stale-chat')).toBe(true)
		expect(await readMeta('chat-claim.a-stale-chat')).toMatchObject({ owner: await panelOwner() })
	})

	it('takes over a live claim when asked to, which is Take over', async () => {
		await seedClaim('a-taken-chat', OTHER)
		expect(await claimChat('a-taken-chat', { force: true })).toBe(true)
		expect(await claimHolder('a-taken-chat')).toBeNull()
		expect(await readMeta('chat-claim.a-taken-chat')).toMatchObject({ owner: await panelOwner() })
	})

	it('releases the chat it was showing when it moves to another', async () => {
		expect(await claimChat('left-behind')).toBe(true)
		expect(await claimChat('moved-to')).toBe(true)
		// One window, one chat: the old claim must be gone, or the chat would stay locked to a window
		// that is not showing it.
		expect(await readMeta('chat-claim.left-behind')).toBeUndefined()
		expect(await readMeta('chat-claim.moved-to')).toBeDefined()
	})

	it('leaves a row alone when it releases a chat it does not hold', async () => {
		// This is what a losing panel does on its way out: it must not delete the winner's claim.
		await releaseChat()
		await seedClaim('not-mine', OTHER)
		await releaseChat()
		expect(await readMeta('chat-claim.not-mine')).toMatchObject({ owner: OTHER })
	})

	it('answers nothing for a chat that was never claimed', async () => {
		await removeMeta('chat-claim.never')
		expect(await claimHolder('never')).toBeNull()
	})
})

describe('the write fence', () => {
	beforeEach(async () => {
		await releaseChat()
	})

	it('refuses to begin a run for a chat this window does not hold', () => {
		// The backstop for a path that does not go through the composer — a restored queue
		// draining, an action fired from an event. Nobody owns it, so nobody answers it.
		expect(beginWrite('not-held')).toBeNull()
	})

	it('hands out an epoch for the chat it holds, and keeps it while it holds', async () => {
		expect(await claimChat('fenced')).toBe(true)
		const epoch = beginWrite('fenced')
		expect(epoch).not.toBeNull()
		expect(await holdsWrite('fenced', epoch ?? -1)).toBe(true)
		// Asking again must not mint a new tenure: a run re-checks between steps.
		expect(beginWrite('fenced')).toBe(epoch)
	})

	it('bumps the epoch when the chat changes hands, so an older run cannot continue it', async () => {
		expect(await claimChat('tenures')).toBe(true)
		const epoch = beginWrite('tenures') ?? 0
		// The row now names the other window, which is what a takeover leaves behind, and this
		// window takes it back by force. The epoch is per *tenure*, not per window: a run started
		// before the hand-over must not keep writing now that this window owns the chat again.
		await releaseChat()
		await seedClaim('tenures', OTHER)
		expect(await claimChat('tenures', { force: true })).toBe(true)
		expect(beginWrite('tenures')).toBeGreaterThan(epoch)
		expect(await holdsWrite('tenures', epoch)).toBe(false)
	})

	it('closes the gate when the chat is released, so an append in flight is dropped', async () => {
		expect(await claimChat('gated')).toBe(true)
		expect(canWrite()).toBe(true)
		const epoch = beginWrite('gated') ?? 0

		await releaseChat()

		// Synchronous, because appends are fire-and-forget: a gate that needed an `await` would be
		// a gate the losing window passes.
		expect(canWrite()).toBe(false)
		expect(beginWrite('gated')).toBeNull()
		expect(await holdsWrite('gated', epoch)).toBe(false)
	})

	it('reopens the gate when a new chat is claimed', async () => {
		expect(await claimChat('one')).toBe(true)
		await releaseChat()
		expect(canWrite()).toBe(false)

		expect(await claimChat('two')).toBe(true)
		expect(canWrite()).toBe(true)
		expect(beginWrite('two')).not.toBeNull()
	})
})
