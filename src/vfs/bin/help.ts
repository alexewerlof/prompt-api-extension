import { describeCommand, describeCommandList } from './describe'
import { failure, output } from '../../core/fs/shell/output'
import type { CommandEntry } from '../../core/fs/shell/types'

const USAGE = 'help [command]'

/**
 * `help` — the command list, on demand.
 *
 * The tool description already carries this list, so a model that read the request once has it.
 * This exists for the two cases where that is not enough: the list was clipped out of an earlier
 * result in a long conversation, and the model wants one command's exact shape instead of all of
 * them. It costs one line of description and one call when it is used.
 *
 * The registry arrives as a getter rather than an import, because `help` is *in* the registry:
 * importing it would be a cycle, and a lazy read is the smallest way out of one.
 */
export function createHelpCommand(commands: () => Readonly<Record<string, CommandEntry>>): CommandEntry {
	return {
		usage: USAGE,
		summary: 'list the commands, or one of them',
		run: (argv) => {
			const [name] = argv.slice(1)
			const registry = commands()

			if (name === undefined) return output(describeCommandList(registry))

			const entry = registry[name]
			if (!entry) {
				return failure(`help: no such command: ${name} (commands: ${Object.keys(registry).join(' ')})`)
			}
			return output(describeCommand(entry))
		},
	}
}
