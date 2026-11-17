import { describe, expect, it } from 'vitest'
import { formatTimestamp, renderListing, renderStat, sortEntries } from './listing'
import type { FsStat } from './types'

const stat = (overrides: Partial<FsStat> = {}): FsStat => ({
	path: '/home/user/memory/prefers-tabs.md',
	name: 'prefers-tabs.md',
	inode: 'ino_1',
	type: 'file',
	mode: 0o640,
	owner: 'user',
	group: 'agents',
	size: 412,
	mtime: new Date(2026, 10, 16, 10, 20).getTime(),
	nlink: 1,
	...overrides,
})

describe('renderListing', () => {
	it('prints the GNU column layout, padded per listing', () => {
		const lines = renderListing([
			stat({ name: 'memory', type: 'dir', mode: 0o770, size: 0, nlink: 2 }),
			stat({ name: 'notes.md', size: 12_345 }),
		]).split('\n')

		expect(lines).toHaveLength(2)
		expect(lines[0]).toBe('drwxrwx--- 2 user agents     0 2026-11-16 10:20 memory')
		expect(lines[1]).toBe('-rw-r----- 1 user agents 12345 2026-11-16 10:20 notes.md')
	})

	it('shows where a symlink points', () => {
		const line = renderStat(
			stat({
				name: 'p1',
				type: 'symlink',
				mode: 0o777,
				size: 42,
				target: '/home/user/Downloads/pages/acme.com-pricing-20261106-124007.md',
			}),
		)
		expect(line).toBe(
			'lrwxrwxrwx 1 user agents 42 2026-11-16 10:20 p1 -> /home/user/Downloads/pages/acme.com-pricing-20261106-124007.md',
		)
	})

	it('sorts by byte order so a listing is stable everywhere', () => {
		const names = sortEntries([stat({ name: 'b' }), stat({ name: 'B' }), stat({ name: 'a' })]).map(
			(entry) => entry.name,
		)
		expect(names).toEqual(['B', 'a', 'b'])
	})

	it('renders nothing for an empty directory', () => {
		expect(renderListing([])).toBe('')
	})
})

describe('formatTimestamp', () => {
	it('is local time to the minute, zero padded', () => {
		expect(formatTimestamp(new Date(2026, 0, 5, 9, 7).getTime())).toBe('2026-01-05 09:07')
	})

	it('survives an unusable timestamp instead of printing NaN', () => {
		expect(formatTimestamp(Number.NaN)).toBe('0000-00-00 00:00')
	})

	it('says a file has no time rather than printing the epoch', () => {
		// A symlink is a name, and a rendered file can carry no write time; GNU would print 1970.
		expect(formatTimestamp(0)).toBe('-')
	})
})
