import { describe, expect, it } from 'vitest'
import { COMMAND_NAMES, COMMANDS } from './registry'
import { EXECUTABLE_MODE, executableFiles, renderExecutable } from './executables'

describe('/bin', () => {
	it('holds one file per command, named after it and in the registry’s order', () => {
		// The generated list is the only list: a command cannot be added without a file, and no
		// file can name a command the shell does not have.
		const files = executableFiles()
		expect(files.map((file) => file.name)).toEqual([...COMMAND_NAMES])
		expect(files).toHaveLength(Object.keys(COMMANDS).length)
	})

	it('is executable and readable by everyone, and writable by no one', () => {
		// `-rwxr-xr-x`, the mode a system binary has: the files exist to be read and run, and
		// nothing in this app writes them.
		for (const file of executableFiles()) expect(file.mode, file.name).toBe(EXECUTABLE_MODE)
		expect(EXECUTABLE_MODE).toBe(0o755)
	})

	it('says what the command is, its exact usage, and that it is not a program', () => {
		const ls = executableFiles().find((file) => file.name === 'ls')
		expect(ls?.text.split('\n')).toEqual([
			`# ls — ${COMMANDS.ls?.summary}`,
			'# usage: ls [-l] [path ...]',
			"# Built into the shell's command line, run as `lm`. Not a separate program.",
		])
	})

	it('carries the registry’s own strings, so a summary can never drift from the description', () => {
		for (const [name, entry] of Object.entries(COMMANDS)) {
			const text = renderExecutable(name, entry)
			expect(text).toContain(entry.usage)
			expect(text).toContain(entry.summary)
		}
	})

	it('has no shebang, because there is no interpreter here to name', () => {
		expect(executableFiles().every((file) => !file.text.startsWith('#!'))).toBe(true)
	})
})
