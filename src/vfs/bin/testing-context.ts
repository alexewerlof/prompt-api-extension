import { MAX_TOOL_CHARS } from '../../core/tool-text'
import type { ShellContext, ShellEnv } from '../../core/fs/shell/types'
import { testFs, type TestFsOptions, type TreeEntry } from './testing'

/**
 * A context for a command test.
 *
 * Test-only, like `testFs`. Everything a command can see is stated here, so a command that
 * reaches for anything else fails to compile.
 */

export const TEST_HOME = '/home/user'

export function testEnv(overrides: Partial<ShellEnv> = {}): ShellEnv {
	return {
		HOME: TEST_HOME,
		USER: 'lm',
		TZ: 'Europe/Amsterdam',
		LANG: 'en-GB',
		KERNEL: 'Local Browser AI',
		RELEASE: '3.0.0',
		MACHINE: 'Linux',
		...overrides,
	}
}

export interface TestContextOptions extends Partial<TestFsOptions> {
	cwd?: string
	now?: Date
	maxChars?: number
	env?: Partial<ShellEnv>
	/** What a `|` would have handed this command. `undefined` means nothing is piped in. */
	stdin?: string
}

export function testContext(tree: Record<string, TreeEntry | string>, options: TestContextOptions = {}): ShellContext {
	const cwd = options.cwd ?? TEST_HOME
	const home = options.home ?? TEST_HOME
	return {
		cwd,
		env: testEnv(options.env),
		fs: testFs(tree, { cwd, home, access: options.access }),
		now: options.now ?? new Date('2026-11-17T13:05:31.123Z'),
		maxChars: options.maxChars ?? MAX_TOOL_CHARS,
		stdin: options.stdin,
	}
}
