import { describe, expect, it } from 'vitest'
import { noInput, noStdin, readInputs, STDIN_NAME } from './input'
import { testContext } from '../../../vfs/bin/testing-context'

/**
 * The rule every reader shares, tested once.
 *
 * These are the sentences a model acts on, so the test states them literally: "no input" tells it
 * to pass a path or add a `|`, and "no stdin" tells it the `-` it wrote has nothing behind it.
 */

const tree = {
	'/home/user/a.md': 'alpha\n',
	'/home/user/b.md': 'beta\n',
	'/home/user/dir': { kind: 'dir' as const },
}

describe('readInputs', () => {
	it('reads the operands in the order they were given', async () => {
		const result = await readInputs('cat', ['a.md', 'b.md'], testContext(tree))
		expect(result).toEqual({
			ok: true,
			entries: [
				{ kind: 'text', input: { name: 'a.md', text: 'alpha\n', from: 'file' } },
				{ kind: 'text', input: { name: 'b.md', text: 'beta\n', from: 'file' } },
			],
		})
	})

	it('reads the pipe when no operand is given', async () => {
		const result = await readInputs('cat', [], testContext(tree, { stdin: 'piped\n' }))
		expect(result).toEqual({
			ok: true,
			entries: [{ kind: 'text', input: { name: STDIN_NAME, text: 'piped\n', from: 'stdin' } }],
		})
	})

	it('treats an empty pipe as input that happens to be empty', async () => {
		// `grep zzz x | wc -l` must count zero lines, not refuse for want of input.
		const result = await readInputs('cat', [], testContext(tree, { stdin: '' }))
		expect(result.ok && result.entries[0]).toEqual({
			kind: 'text',
			input: { name: STDIN_NAME, text: '', from: 'stdin' },
		})
	})

	it('puts the pipe wherever - appears', async () => {
		const result = await readInputs('cat', ['a.md', '-', 'b.md'], testContext(tree, { stdin: 'middle\n' }))
		expect(result.ok && result.entries.map((entry) => entry.kind === 'text' && entry.input.name)).toEqual([
			'a.md',
			STDIN_NAME,
			'b.md',
		])
	})

	it('keeps going after a path it could not read', async () => {
		const result = await readInputs('cat', ['nope', 'a.md', 'dir'], testContext(tree))
		expect(result.ok && result.entries.map((entry) => entry.kind)).toEqual(['error', 'text', 'error'])
	})

	it('refuses when there is neither a path nor a pipe', async () => {
		expect(await readInputs('cat', [], testContext(tree))).toEqual({ ok: false, text: noInput('cat') })
	})

	it('refuses - when nothing is piped in', async () => {
		expect(await readInputs('cat', ['-'], testContext(tree))).toEqual({ ok: false, text: noStdin('cat') })
	})

	it('names the command in both sentences, so the model knows which one to fix', () => {
		expect(noInput('wc')).toBe('wc: no input; pass a file name, or put this command after a |')
		expect(noStdin('wc')).toBe('wc: no stdin; - means the output of the command before the |')
	})
})
