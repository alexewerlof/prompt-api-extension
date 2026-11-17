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
export function sortEntries(entries: FsStat[]): FsStat[] {
	return [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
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
