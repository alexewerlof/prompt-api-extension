/**
 * POSIX failures, in POSIX words.
 *
 * The model has read `No such file or directory` a million times, so the message is copied
 * from the C library rather than invented: a familiar error is one it can act on, and an
 * unfamiliar one costs a whole extra step to diagnose.
 */

export type FsErrorCode =
	'ENOENT' | 'EACCES' | 'EISDIR' | 'ENOTDIR' | 'EEXIST' | 'ENOTEMPTY' | 'ELOOP' | 'EINVAL' | 'ENOSPC'

const MESSAGES: Record<FsErrorCode, string> = {
	ENOENT: 'No such file or directory',
	EACCES: 'Permission denied',
	EISDIR: 'Is a directory',
	ENOTDIR: 'Not a directory',
	EEXIST: 'File exists',
	ENOTEMPTY: 'Directory not empty',
	ELOOP: 'Too many levels of symbolic links',
	EINVAL: 'Invalid argument',
	ENOSPC: 'No space left on device',
}

export class FsError extends Error {
	readonly code: FsErrorCode
	/** The path the failure is about, when one is known. */
	readonly path: string | undefined

	constructor(code: FsErrorCode, path?: string) {
		super(MESSAGES[code])
		this.name = 'FsError'
		this.code = code
		this.path = path
	}
}

export function isFsError(error: unknown): error is FsError {
	return error instanceof FsError
}

/** The code for a failure, defaulting to `EINVAL` so an unexpected throw is still reportable. */
export function fsErrorCode(error: unknown): FsErrorCode {
	return isFsError(error) ? error.code : 'EINVAL'
}

/**
 * `ls: cannot access 'x': No such file or directory` — the shell shape, so a tool result and
 * a `run_command` result read the same.
 */
export function describeFsError(command: string, path: string, error: unknown): string {
	const message = isFsError(error) ? error.message : error instanceof Error ? error.message : String(error)
	// `find` walks directories, so it names a path rather than a file it tried to open.
	const verb =
		command === 'ls' || command === 'stat' || command === 'find'
			? 'cannot access'
			: command === 'cd'
				? 'cannot cd to'
				: 'cannot open'
	return `${command}: ${verb} '${path}': ${message}`
}

/** The message a surface shows for a failure: the POSIX wording when there is one. */
export function fsMessage(error: unknown): string {
	if (isFsError(error)) return error.message
	return error instanceof Error ? error.message : String(error)
}
