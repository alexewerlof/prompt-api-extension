import { describe, expect, it } from 'vitest'
import {
	APPROVAL_EXPIRED_REASON,
	describeInterruptedRun,
	describeRunPause,
	RUN_PAUSE_TIMEOUT_MS,
	SITE_ACCESS_EXPIRED_REASON,
	type RunPause,
} from './run-pause'

/** Stand-in for `hostOf`, so the module is tested without a URL parser or a platform import. */
const hostOf = (url: string) => new URL(url).host

const approval: RunPause = { kind: 'approval', toolCallId: 'call_1', toolName: 'read_page' }
const siteAccess: RunPause = { kind: 'site-access', tabId: 42, url: 'https://docs.example.org/x' }
const runLimit: RunPause = { kind: 'run-limit', limit: { kind: 'steps', limit: 4 } }
const queue: RunPause = { kind: 'queue' }

describe('the pause a run waits on', () => {
	it('names the tool an approval is about', () => {
		expect(describeRunPause(approval, hostOf)).toBe('the approval to run “read_page”')
	})

	it('names the site a grant is about, by host rather than by path', () => {
		expect(describeRunPause(siteAccess, hostOf)).toBe('access to docs.example.org')
	})

	it('says what an interrupted answer was waiting for', () => {
		expect(describeInterruptedRun({ messageId: 'm1', pause: approval }, hostOf)).toBe(
			'The answer stopped while it was waiting for the approval to run “read_page”. Continue to pick it up where it stopped.',
		)
		expect(describeInterruptedRun({ messageId: 'm1', pause: siteAccess }, hostOf)).toBe(
			'The answer stopped while it was waiting for access to docs.example.org. Continue to pick it up where it stopped.',
		)
	})

	it('does not claim a question when none was being asked', () => {
		expect(describeInterruptedRun({ messageId: 'm1' }, hostOf)).toBe(
			'The answer was interrupted before it finished. Continue to pick it up where it stopped.',
		)
		// A bound and a parked queue are not interruptions of this kind, so they read the same.
		expect(describeInterruptedRun({ messageId: 'm1', pause: runLimit }, hostOf)).toContain(
			'The answer was interrupted before it finished.',
		)
		expect(describeInterruptedRun({ messageId: 'm1', pause: queue }, hostOf)).toContain(
			'The answer was interrupted before it finished.',
		)
	})

	it('has a deadline, and the expiry copy says nobody answered', () => {
		// Ten minutes: long enough for a user who walked away, short enough not to park a run for a day.
		expect(RUN_PAUSE_TIMEOUT_MS).toBe(10 * 60_000)
		expect(APPROVAL_EXPIRED_REASON).toMatch(/no answer/i)
		expect(SITE_ACCESS_EXPIRED_REASON).toMatch(/no answer/i)
		// Neither blames the user: they did not decline, they did not answer.
		expect(APPROVAL_EXPIRED_REASON).not.toMatch(/declined/i)
		expect(SITE_ACCESS_EXPIRED_REASON).not.toMatch(/declined/i)
	})
})
