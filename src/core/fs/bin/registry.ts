import type { CommandEntry } from '../shell/types'
import { cat } from './cat'
import { date } from './date'
import { shellDescription } from './describe'
import { find } from './find'
import { grep } from './grep'
import { head } from './head'
import { createHelpCommand } from './help'
import { ls } from './ls'
import { mount } from './mount'
import { pwd } from './pwd'
import { sort } from './sort'
import { tail } from './tail'
import { uname } from './uname'
import { uniq } from './uniq'
import { wc } from './wc'
import { whoami } from './whoami'

/**
 * The registry, and the only list of what this shell can do.
 *
 * The tool description is built from it, `help` prints it, the "command not found" line lists it
 * and the terminal dispatches through it — so a command cannot exist without being discoverable,
 * and a command cannot be advertised without existing. That is the answer to "how does the model
 * know what commands there are": it is told in the tool description, and it can ask again.
 *
 * `help` is added after the rest because it needs the finished registry to read. It gets a getter
 * rather than the object so the reference resolves when it is called, not when the module loads.
 */
const builtIns: Readonly<Record<string, CommandEntry>> = {
	cat,
	date,
	find,
	grep,
	head,
	ls,
	mount,
	pwd,
	sort,
	tail,
	uname,
	uniq,
	wc,
	whoami,
}

/**
 * The registry, sorted by name.
 *
 * Sorted rather than declaration-ordered so the list the model reads is stable and `help` is not
 * stuck at the end: one rule for every command, and a diff that adds a command touches one line.
 */
const registry: Record<string, CommandEntry> = {
	...builtIns,
	help: createHelpCommand(() => COMMANDS),
}

export const COMMANDS: Readonly<Record<string, CommandEntry>> = Object.fromEntries(
	Object.entries(registry).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
)

/** The names, in registry order: what a refusal and the terminal both print. */
export const COMMAND_NAMES: readonly string[] = Object.keys(COMMANDS)

/** The `shell` tool's description, generated from `COMMANDS` so the two cannot disagree. */
export const SHELL_TOOL_DESCRIPTION = shellDescription(COMMANDS)
