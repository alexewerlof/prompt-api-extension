import type { DentType, FsIdentity, Permitted } from './types'

/**
 * Permission bits, and the triad that decides for a given identity.
 *
 * The `user` account is root: the panel and Settings must be able to show the user their own
 * data, so the bits describe what the **model** may do. That is one deliberate departure from
 * Unix, where a mode binds everyone — but it is what every app sandbox does, and the
 * alternative (a model that can chmod itself out of a restriction) is not a sandbox at all.
 */

export const READ = 4
export const WRITE = 2
export const EXECUTE = 1

/** Only the owner may remove entries inside a sticky directory. Used by the scratchpads. */
export const STICKY = 0o1000

export const MODE_FILE = 0o640
export const MODE_FILE_READONLY = 0o440
export const MODE_DIR = 0o750
export const MODE_DIR_SHARED = 0o770
export const MODE_DIR_SCRATCH = 0o1770
export const MODE_DIR_PRIVATE = 0o700
export const MODE_LINK = 0o777

export interface FsAccess {
	identity: FsIdentity
	/** Groups the identity belongs to. */
	groups: readonly string[]
}

/** What the panel and Settings act as: root, so no mode can lock the user out of their data. */
export const USER_ACCESS: FsAccess = { identity: 'user', groups: [] }

/** What the model acts as. `agents` is the only group, for now and for sub-agents later. */
export const LM_ACCESS: FsAccess = { identity: 'lm', groups: ['agents'] }

/** The three bits that apply: owner, group or other, in that order. */
export function permittedBits(subject: Permitted, access: FsAccess): number {
	if (access.identity === 'user') return READ | WRITE | EXECUTE
	if (subject.owner === access.identity) return (subject.mode >> 6) & 7
	if (access.groups.includes(subject.group)) return (subject.mode >> 3) & 7
	return subject.mode & 7
}

export function canRead(subject: Permitted, access: FsAccess): boolean {
	return (permittedBits(subject, access) & READ) !== 0
}

export function canWrite(subject: Permitted, access: FsAccess): boolean {
	return (permittedBits(subject, access) & WRITE) !== 0
}

export function canExecute(subject: Permitted, access: FsAccess): boolean {
	return (permittedBits(subject, access) & EXECUTE) !== 0
}

/** `drwxrwx--T` — the exact column `ls -l` prints, special bits included. */
export function modeString(type: DentType, mode: number): string {
	const lead = type === 'dir' ? 'd' : type === 'symlink' ? 'l' : '-'
	/**
	 * One triad. A special bit takes the place of the execute flag: lowercase when execute is
	 * also set (`t`), uppercase when it is not (`T`), which is how GNU distinguishes them.
	 */
	const triad = (shift: number, special: string, specialBit: number): string => {
		const bits = (mode >> shift) & 7
		const execute = bits & EXECUTE ? 'x' : '-'
		const last = mode & specialBit ? (bits & EXECUTE ? special : special.toUpperCase()) : execute
		return `${bits & READ ? 'r' : '-'}${bits & WRITE ? 'w' : '-'}${last}`
	}
	return `${lead}${triad(6, 's', 0o4000)}${triad(3, 's', 0o2000)}${triad(0, 't', STICKY)}`
}
