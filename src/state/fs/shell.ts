import { runShell } from '../../core/fs/bin'
import { localTimeZone } from '../../core/clock'
import { LM_ACCESS } from '../../core/fs/mode'
import { HOME } from '../../core/fs/mounts'
import { SYSTEM_NAME } from '../../core/fs/system'
import type { ShellEnv, ShellResult } from '../../core/fs/shell/types'
import { MAX_TOOL_CHARS } from '../../core/tool-text'
import { defaultCwd, listPath, readText, statPath } from './fs'
import { filesystemContext } from './providers'

/**
 * The account every shell command runs as: `lm`, the model.
 *
 * Exported because a surface that names the account (the terminal's prompt) must not spell it a
 * second time — a prompt reading `user $` above a `whoami` that answers `lm` would be a lie.
 */
export const SHELL_USER = 'lm'

/**
 * The environment a command sees, built once for both callers.
 *
 * The versions `/proc/version` reports come from the filesystem context rather than from storage:
 * a storage estimate per command would be a cost with no benefit, and these facts are already in
 * hand from boot.
 */
export function shellEnv(): ShellEnv {
	const versions = filesystemContext().versions
	return {
		HOME,
		USER: SHELL_USER,
		TZ: localTimeZone(),
		LANG: Intl.DateTimeFormat().resolvedOptions().locale,
		KERNEL: SYSTEM_NAME,
		RELEASE: versions?.extension ?? 'unknown',
		MACHINE: versions?.platform ?? 'unknown',
	}
}

/**
 * The shell, bound to the stored tree.
 *
 * Three things happen here and nowhere else: the context is built (working directory, the
 * environment strings, the clock), the filesystem port is wired to the real tree as `lm`, and the
 * result is returned as-is. The commands stay pure, which is what lets them be tested without a
 * store — and keeps this file small enough that there is nothing in it to get wrong.
 *
 * `lm`, never `user`: what the model can read is the question the shell answers, and a terminal
 * that ran as root would show a tree the model cannot have. That is also why the terminal page
 * calls this same function rather than bending the access level for its own convenience.
 *
 * **The caller decides the directory.** With none, it is the open chat's — which is what the
 * `shell` tool means. The file explorer's terminal passes the folder it is showing, because a
 * terminal that cannot `cd` is only useful if its prompt is where the user was looking. It is a
 * per-call argument and never shell state: there is still no `cd`, so a command can never mean
 * something different from what the prompt above it said.
 */
export async function runShellCommand(command: string, cwd?: string): Promise<ShellResult> {
	const directory = cwd ?? defaultCwd()
	return runShell(command, {
		cwd: directory,
		env: shellEnv(),
		fs: {
			stat: (path) => statPath(path, LM_ACCESS, directory),
			list: (path) => listPath(path, LM_ACCESS, directory),
			read: (path) => readText(path, LM_ACCESS, directory),
		},
		now: new Date(),
		maxChars: MAX_TOOL_CHARS,
	})
}
