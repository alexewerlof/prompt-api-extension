import { describe, expect, it } from 'vitest'
import {
	DEFAULT_LISTING_SORT,
	formatTimestamp,
	nextListingSort,
	renderListing,
	renderStat,
	sortEntries,
	sortListing,
} from './listing'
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

describe('sortListing', () => {
	const entries = [
		stat({ name: 'b.md', size: 200, mtime: 300 }),
		stat({ name: 'a.md', size: 100, mtime: 500 }),
		stat({ name: 'c', type: 'dir', mode: 0o770, size: 0, mtime: 100 }),
	]
	const names = (sort: Parameters<typeof sortListing>[1]) => sortListing(entries, sort).map((entry) => entry.name)

	it('opens in name order, which is what `ls` prints', () => {
		expect(names(DEFAULT_LISTING_SORT)).toEqual(['a.md', 'b.md', 'c'])
	})

	it('leaves the caller’s array alone', () => {
		const original = [...entries]
		sortListing(entries, { key: 'size', descending: true })
		expect(entries).toEqual(original)
	})

	it('orders by size and by time as numbers', () => {
		expect(names({ key: 'size', descending: false })).toEqual(['c', 'a.md', 'b.md'])
		expect(names({ key: 'size', descending: true })).toEqual(['b.md', 'a.md', 'c'])
		expect(names({ key: 'mtime', descending: false })).toEqual(['c', 'b.md', 'a.md'])
		expect(names({ key: 'mtime', descending: true })).toEqual(['a.md', 'b.md', 'c'])
	})

	it('orders by mode and by owner as text', () => {
		// Byte order, as `ls` prints: `-rw-r-----` starts with `-`, which sorts before `d`, so a
		// plain file comes before a directory.
		const byMode = [stat({ name: 'z', mode: 0o640 }), stat({ name: 'y', type: 'dir', mode: 0o750 })]
		expect(sortListing(byMode, { key: 'mode', descending: false }).map((entry) => entry.name)).toEqual(['z', 'y'])
		const byOwner = [stat({ name: 'z', owner: 'user' }), stat({ name: 'y', owner: 'lm' })]
		expect(sortListing(byOwner, { key: 'owner', descending: false }).map((entry) => entry.name)).toEqual(['y', 'z'])
	})

	it('keeps the name as the tie-break, so a column of equals never reshuffles', () => {
		const same = [stat({ name: 'c', size: 7 }), stat({ name: 'a', size: 7 }), stat({ name: 'b', size: 7 })]
		expect(sortListing(same, { key: 'size', descending: true }).map((entry) => entry.name)).toEqual(['a', 'b', 'c'])
	})

	it('sorts an undated entry with the oldest, not with the newest', () => {
		const undated = [stat({ name: 'new', mtime: 500 }), stat({ name: 'link', mtime: 0 })]
		expect(sortListing(undated, { key: 'mtime', descending: true }).map((entry) => entry.name)).toEqual([
			'new',
			'link',
		])
	})
})

describe('nextListingSort', () => {
	it('opens a new column ascending', () => {
		expect(nextListingSort({ key: 'name', descending: true }, 'size')).toEqual({ key: 'size', descending: false })
	})

	it('turns the column in use around', () => {
		expect(nextListingSort({ key: 'size', descending: false }, 'size')).toEqual({ key: 'size', descending: true })
		expect(nextListingSort({ key: 'size', descending: true }, 'size')).toEqual({ key: 'size', descending: false })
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
