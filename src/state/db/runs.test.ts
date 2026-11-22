import { beforeEach, describe, expect, it } from 'vitest'
import { clearRun, readRun, writeRun, type RunRow } from './runs'

/**
 * The run row, in the environment a test has: no IndexedDB, so the module's own fallback map
 * answers. That is the same path a private-mode browser takes, and the behaviour the panel
 * depends on — write, read back, clear — is the whole of the contract.
 *
 * The row is a *question* as often as it is a status, so both shapes are exercised: a bound the
 * user has not answered, and a run that is merely streaming.
 */

const paused: RunRow = {
	conversationId: '7',
	status: 'paused',
	messageId: 'msg_1',
	pause: { kind: 'run-limit', limit: { kind: 'steps', limit: 2 } },
	updatedAt: 1,
}

const running: RunRow = { conversationId: '7', status: 'running', messageId: 'msg_1', updatedAt: 2 }

describe('run rows', () => {
	beforeEach(async () => {
		await clearRun('7')
		await clearRun('8')
	})

	it('reads back what it wrote', async () => {
		await writeRun(paused)
		expect(await readRun('7')).toEqual(paused)
	})

	it('keeps one row per chat', async () => {
		await writeRun(paused)
		await writeRun({ ...running, conversationId: '8' })
		expect((await readRun('7'))?.status).toBe('paused')
		expect((await readRun('8'))?.status).toBe('running')
	})

	it('replaces a row rather than appending', async () => {
		await writeRun(paused)
		await writeRun(running)
		expect(await readRun('7')).toEqual(running)
	})

	it('carries the question a run is waiting on', async () => {
		const approval: RunRow = {
			...paused,
			pause: { kind: 'approval', toolCallId: 'call_1', toolName: 'read_page' },
		}
		await writeRun(approval)
		const row = await readRun('7')
		expect(row?.pause).toEqual({ kind: 'approval', toolCallId: 'call_1', toolName: 'read_page' })
	})

	it('clears a chat whose question was answered', async () => {
		await writeRun(paused)
		await clearRun('7')
		expect(await readRun('7')).toBeUndefined()
	})

	it('answers nothing for a chat that never ran', async () => {
		expect(await readRun('never')).toBeUndefined()
	})
})
