import type { CommandEntry } from '../../core/fs/shell/types'
import { COMMANDS } from './registry'

/**
 * `/bin` — the shell's commands, as one file each.
 *
 * A command is a verb the model can run, so the tree that exists to answer "what can I read here
 * and may I write it" also answers "what can I run". That is the same trade the mount table
 * makes everywhere else: a capability is a place, not a second schema, and `ls -l /bin` is one
 * listing rather than another tool to learn.
 *
 * The list is **generated from the registry**, exactly as the tool description and `help` are, so
 * a command cannot exist without a file here and a file cannot name a command that is gone. There
 * is no hand-written list of names in this file or in the provider that serves it.
 *
 * A file is a *record*, not a program. Nothing in this app reads it back or executes it, which is
 * why it is text a reader can use — the summary, the usage line, and where the command really
 * lives — rather than bytes pretending to be an ELF binary. There is deliberately no `#!/bin/sh`:
 * inventing an interpreter that does not exist here would be a lie in the first line.
 */
export const EXECUTABLE_MODE = 0o755

/** One file of `/bin`: the command's name, what it says, and the mode `ls -l` prints for it. */
export interface ExecutableFile {
	name: string
	text: string
	mode: number
}

/**
 * What `cat /bin/ls` prints.
 *
 * Three lines, because that is what a model needs to retry a call it mistyped: what the command
 * is for, its exact shape, and the one fact that keeps it from treating the file as a script.
 */
export function renderExecutable(name: string, entry: CommandEntry): string {
	return [
		`# ${name} — ${entry.summary}`,
		`# usage: ${entry.usage}`,
		"# Built into the shell's command line, run as `lm`. Not a separate program.",
	].join('\n')
}

/** Every command as a file, in the registry's order — which is why `ls /bin` is already sorted. */
export function executableFiles(): ExecutableFile[] {
	return Object.entries(COMMANDS).map(([name, entry]) => ({
		name,
		text: renderExecutable(name, entry),
		mode: EXECUTABLE_MODE,
	}))
}
