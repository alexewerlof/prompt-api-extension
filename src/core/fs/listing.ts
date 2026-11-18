import { modeString } from './mode'
import type { FsStat } from './types'

/**
 * `ls -l` output.
 *
 * The layout is GNU's, including the padded columns, because that shape is what the model has
 * seen in its training data: a mode, a link count, an owner and a group, a size, a timestamp
 * and a name. The timestamp is ISO rather than GNU's `Nov 16 10:20`, so it sorts and reads
 * without a locale, and the link count is real, so a shared page is visible as `nlink 3`.
 */

export interface ListingWidths {
	nlink: number
	owner: number
	group: number
	size: number
}

/**
 * Local time, to the minute, in a shape that sorts.
 *
 * `0` is the one value that means "no time": an entry the filesystem cannot date — a symlink,
 * which is a name rather than a stored file, or a rendered file whose source carries no write
 * time. GNU prints an epoch date there, which would read as a real one; `-` says the same thing
 * without inviting a model to subtract 1970 from anything.
 */
export function formatTimestamp(ms: number): string {
	if (ms <= 0) return '-'
	const date = new Date(ms)
	if (Number.isNaN(date.getTime())) return '0000-00-00 00:00'
	const pad = (value: number) => String(value).padStart(2, '0')
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Byte order, not locale order: the same listing on every machine and in every test. */
function compareBytes(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0
}

/**
 * The columns a listing can be ordered by: `ls -l`'s, minus the delete cell.
 *
 * `mtime` and `size` compare as numbers; the rest compare as text, byte by byte, so `B` sorts
 * before `a` on every machine and in every test — the same reason the default order is byte
 * order rather than a locale's.
 */
export type ListingSortKey = 'name' | 'mode' | 'owner' | 'size' | 'mtime'

/** Which column the listing is in, and which end of it comes first. */
export interface ListingSort {
	key: ListingSortKey
	descending: boolean
}

/** `ls`'s own order, which is therefore what a listing shows before anyone clicks a heading. */
export const DEFAULT_LISTING_SORT: ListingSort = { key: 'name', descending: false }

/**
 * What a heading click means: a new column opens at its first value, and the column already in
 * use turns around. So a click always does exactly what the arrow beside the heading says, and
 * no column has a private idea of which way "ascending" is.
 */
export function nextListingSort(sort: ListingSort, key: ListingSortKey): ListingSort {
	if (sort.key !== key) return { key, descending: false }
	return { key, descending: !sort.descending }
}

function sortValue(entry: FsStat, key: ListingSortKey): string | number {
	switch (key) {
		case 'name':
			return entry.name
		case 'mode':
			return modeString(entry.type, entry.mode)
		case 'owner':
			return `${entry.owner}:${entry.group}`
		case 'size':
			return entry.size
		case 'mtime':
			return entry.mtime
	}
}

/**
 * The listing in the order the user asked for.
 *
 * The name breaks a tie in every column, ascending either way: two entries of the same size have
 * no other fact to separate them, and a table that reshuffles itself between two identical reads
 * is a table nobody can scan. A missing timestamp (`0`, drawn as `-`) therefore sorts with the
 * oldest rather than jumping to the top, since `-` means "no time of its own", not "now".
 */
export function sortListing(entries: FsStat[], sort: ListingSort): FsStat[] {
	const direction = sort.descending ? -1 : 1
	return [...entries].sort((a, b) => {
		const left = sortValue(a, sort.key)
		const right = sortValue(b, sort.key)
		const compared =
			typeof left === 'number' && typeof right === 'number'
				? left - right
				: compareBytes(String(left), String(right))
		return compared === 0 ? compareBytes(a.name, b.name) : compared * direction
	})
}

/** `ls`'s order: by name, byte by byte. */
export function sortEntries(entries: FsStat[]): FsStat[] {
	return sortListing(entries, DEFAULT_LISTING_SORT)
}

/** Width of the widest value, so the columns line up the way GNU's do. */
function widest(values: Array<string | number>): number {
	return values.reduce<number>((max, value) => Math.max(max, String(value).length), 0)
}

export function listingWidths(entries: FsStat[]): ListingWidths {
	return {
		nlink: widest(entries.map((entry) => entry.nlink)),
		owner: widest(entries.map((entry) => entry.owner)),
		group: widest(entries.map((entry) => entry.group)),
		size: widest(entries.map((entry) => entry.size)),
	}
}

export function formatStatLine(stat: FsStat, widths: ListingWidths): string {
	const pad = (value: string | number, width: number) => String(value).padStart(width)
	const name = stat.type === 'symlink' && stat.target ? `${stat.name} -> ${stat.target}` : stat.name
	return [
		modeString(stat.type, stat.mode),
		pad(stat.nlink, widths.nlink),
		stat.owner.padEnd(widths.owner),
		stat.group.padEnd(widths.group),
		pad(stat.size, widths.size),
		formatTimestamp(stat.mtime),
		name,
	].join(' ')
}

/** A directory listing, one entry per line. */
export function renderListing(entries: FsStat[]): string {
	const sorted = sortEntries(entries)
	if (sorted.length === 0) return ''
	const widths = listingWidths(sorted)
	return sorted.map((entry) => formatStatLine(entry, widths)).join('\n')
}

/** One entry, when there is no listing to align against. */
export function renderStat(stat: FsStat): string {
	return formatStatLine(stat, listingWidths([stat]))
}
