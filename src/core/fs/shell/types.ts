import type { FsStat } from '../types'

/**
 * The shell's own vocabulary.
 *
 * A command is a pure function of an argument list and a context: it never imports `src/state`,
 * never resolves a path itself and never formats an error of its own. That is what lets every
 * command be tested in plain Node against an in-memory tree, and it is why the filesystem
 * arrives as the three calls below rather than as the stores behind them.
 */

/**
 * The filesystem as a command sees it.
 *
 * Three calls, because three is what the commands need: `stat` to tell a file from a directory,
 * `list` to read one directory, `read` to read one file. A path may be relative, absolute or
 * start with `~`; resolving it is the port's job, so a command that joins paths can never
 * disagree with the one that opened them.
 */
export interface ShellFs {
	stat(path: string): Promise<FsStat>
	list(path: string): Promise<FsStat[]>
	read(path: string): Promise<string>
}

/** What the environment says. Read by a command, never written by one. */
export interface ShellEnv {
	HOME: string
	/** The account commands run as. `lm` is the model, so what a terminal shows is what it sees. */
	USER: string
	/** IANA zone, for `date`. */
	TZ: string
	/** The user's locale tag, for `date`. */
	LANG: string
	/** What `uname` reports as the system name: this app, because a page has no kernel. */
	KERNEL: string
	/** What `uname -r` reports: the extension's own version. */
	RELEASE: string
	/** What `uname -m` reports: the platform the browser names, which is all a page can see. */
	MACHINE: string
}

/** Everything a command is given. Nothing else is available to one. */
export interface ShellContext {
	/**
	 * The directory relative paths resolve against.
	 *
	 * There is no `cd`: it would be state that changes what a later command means without
	 * changing a byte of the prompt, and a failed `cd` would silently move every later read.
	 */
	cwd: string
	env: ShellEnv
	fs: ShellFs
	/** The instant `date` reports. Injected so a test can pin it. */
	now: Date
	/** Ceiling for the whole result, applied once by the runner. */
	maxChars: number
}

/**
 * One command of a chain, as it ran.
 *
 * The same content the composed `output` carries, minus the `<cwd>$ ` echo, so a surface that
 * draws a prompt of its own does not have to take the model's line apart to get at it.
 */
export interface ShellSegment {
	/** The command line with its arguments re-quoted, and no working directory. */
	command: string
	/** What the command printed, clipped on its own. Empty when it printed nothing. */
	text: string
	status: number
}

/**
 * What a command produced, and what its exit status is. GNU's convention: 0 is success.
 *
 * Two views of the same run: `output` is what the model reads, one string with each command
 * echoed above its own output; `segments` is the same content per command, for a UI that draws
 * the echo itself.
 */
export interface ShellResult {
	output: string
	status: number
	segments: ShellSegment[]
}

/** A command's return value. The status is optional because most runs succeed. */
export interface CommandOutput {
	text: string
	status?: number
}

/**
 * One command.
 *
 * `argv[0]` is the command's own name, as in C, so a command can name itself in an error line
 * without being told twice.
 */
export type Command = (argv: string[], ctx: ShellContext) => CommandOutput | Promise<CommandOutput>

/** A command as the registry holds it, with the two strings the tool description is built from. */
export interface CommandEntry {
	/** One line, the shape `eval` would print, e.g. `head [-n N] file ...`. */
	usage: string
	/** What it does, in one clause, e.g. `print the first lines of a file`. */
	summary: string
	run: Command
}
