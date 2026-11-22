import { describe, expect, it } from 'vitest'
import { COMMAND_NAMES, COMMANDS, SHELL_TOOL_DESCRIPTION } from './registry'
import { describeCommand, describeCommandList, shellDescription } from './describe'
import { createHelpCommand } from './help'
import { testContext } from './testing-context'
import { estimateTokens } from '../../core/context/tokens'

describe('describeCommand', () => {
	it('writes one command as its usage line and its summary', () => {
		expect(
			describeCommand({
				usage: 'head [-n N] [file ...]',
				summary: 'print the first lines',
				run: () => ({ text: '' }),
			}),
		).toBe('head [-n N] [file ...] — print the first lines')
	})

	it('writes the list one command per line', () => {
		const list = describeCommandList({
			ls: { usage: 'ls [-l]', summary: 'list', run: () => ({ text: '' }) },
			cat: { usage: 'cat file', summary: 'print', run: () => ({ text: '' }) },
		})
		expect(list.split('\n')).toEqual(['ls [-l] — list', 'cat file — print'])
	})
})

describe('SHELL_TOOL_DESCRIPTION', () => {
	it('describes every command the registry has, from its own usage line', () => {
		for (const [name, entry] of Object.entries(COMMANDS)) {
			expect(entry.usage.startsWith(name)).toBe(true)
			expect(SHELL_TOOL_DESCRIPTION).toContain(entry.usage)
			expect(SHELL_TOOL_DESCRIPTION).toContain(entry.summary)
		}
	})

	it('describes nothing the registry does not have', () => {
		// A description is generated, so there is no way to advertise a command that is missing —
		// this is the guard that says so if someone writes the list by hand again.
		const listed = SHELL_TOOL_DESCRIPTION.split('\n').filter((line) => line.includes(' — '))
		expect(listed).toHaveLength(COMMAND_NAMES.length)
	})

	it('names the features it does not have, so the model does not try them', () => {
		expect(SHELL_TOOL_DESCRIPTION).toContain('redirection')
		expect(SHELL_TOOL_DESCRIPTION).toContain('variables')
		expect(SHELL_TOOL_DESCRIPTION).toContain('network')
	})

	it('says that a pipe joins commands and that a command with no path reads it', () => {
		// The one sentence that makes `find … | grep …` writable: the grammar, and where the input
		// comes from when nothing is named.
		expect(SHELL_TOOL_DESCRIPTION).toContain('| (a pipe)')
		expect(SHELL_TOOL_DESCRIPTION).toContain('A command given no path reads the pipe above it')
		expect(SHELL_TOOL_DESCRIPTION).not.toContain('no pipes')
	})

	it('says where the wildcards do and do not work', () => {
		// `*` is literal everywhere except `find -name`, and the model must not infer a glob from
		// `ls` either way: the sentence names both halves.
		expect(SHELL_TOOL_DESCRIPTION).toContain('`*` and `?` are ordinary characters')
		expect(SHELL_TOOL_DESCRIPTION).toContain('in `find -name`')
	})

	it('says that grep matches literal text', () => {
		expect(SHELL_TOOL_DESCRIPTION).toContain('literal text, not patterns')
	})

	it('says help prints the list again, so the model can re-read it mid-run', () => {
		expect(SHELL_TOOL_DESCRIPTION).toContain('`help` prints this list again')
	})

	it('carries no per-turn fact, so the prompt prefix cannot change with the chat', () => {
		// No working directory, no file count, no page handle: every one of those would rewrite
		// the prefix of the request on the next turn and throw away the provider's cache.
		expect(SHELL_TOOL_DESCRIPTION).not.toContain('/var/chats')
		expect(SHELL_TOOL_DESCRIPTION).not.toContain('/home/user')
		expect(SHELL_TOOL_DESCRIPTION).not.toMatch(/\bp\d\b/)
	})

	it('lists the commands in the same order as the registry', () => {
		const positions = COMMAND_NAMES.map((name) => SHELL_TOOL_DESCRIPTION.indexOf(COMMANDS[name]?.usage ?? name))
		expect(positions.every((position) => position >= 0)).toBe(true)
		expect([...positions].sort((a, b) => a - b)).toEqual(positions)
	})

	it('is exactly what the shell would print for help, plus the standing rules', () => {
		// `help` and the description share one formatter, so the list cannot drift between them.
		expect(shellDescription(COMMANDS)).toContain(describeCommandList(COMMANDS))
	})

	it('stays inside the tokens a description may spend on every request', () => {
		// This text is paid for on every turn of every chat, so the budget is a real constraint and
		// not a style note: a command that pushes past it has to earn the space (`help` is what makes
		// a shorter list affordable, which is why `help` exists).
		expect(estimateTokens(SHELL_TOOL_DESCRIPTION)).toBeLessThan(450)
	})
})

describe('help', () => {
	/** The registry's own help command: same construction, so the test cannot drift from it. */
	const runHelp = (line: string) => createHelpCommand(() => COMMANDS).run(line.split(' '), testContext({}))

	it('prints the command list', async () => {
		const result = await runHelp('help')
		expect(result.text).toBe(describeCommandList(COMMANDS))
		expect(result.status).toBe(0)
	})

	it('prints one command when it is named', async () => {
		const grepLine = describeCommandList(COMMANDS)
			.split('\n')
			.find((line) => line.startsWith('grep '))
		expect((await runHelp('help grep')).text).toBe(grepLine)
	})

	it('names the commands it has when asked about one it does not', async () => {
		const result = await runHelp('help curl')
		expect(result.status).toBe(1)
		expect(result.text).toBe(`help: no such command: curl (commands: ${COMMAND_NAMES.join(' ')})`)
	})
})
