import { describe, expect, it } from 'vitest'
import { toolDefinitionTokens } from './tools'
import { BUILT_IN_TOOL_IDS } from '../core/settings'

/**
 * The cost of the tool definitions.
 *
 * A tool's description and argument schema are sent on every request, so the context meter has to
 * count them or it describes a smaller prompt than the one that goes out (and the pre-flight
 * compaction check, which reads the same figure, fires too late). The count is taken from the
 * same shapes `buildTools` builds from, which is the point: one definition per tool.
 */
describe('toolDefinitionTokens', () => {
	it('charges nothing for a turn with no tools', () => {
		expect(toolDefinitionTokens([])).toBe(0)
	})

	it('charges for each tool that is offered', () => {
		const shell = toolDefinitionTokens(['shell'])
		const both = toolDefinitionTokens(['shell', 'read_page'])
		expect(shell).toBeGreaterThan(0)
		expect(both).toBeGreaterThan(shell)
	})

	it('counts every built-in tool, so a new one cannot be invisible to the meter', () => {
		// A tool missing from `TOOL_SHAPES` contributes nothing, which would make this fail.
		for (const id of BUILT_IN_TOOL_IDS) {
			expect(toolDefinitionTokens([id]), `no shape counted for ${id}`).toBeGreaterThan(0)
		}
	})

	it('ignores an id that is not a built-in tool', () => {
		expect(toolDefinitionTokens(['mcp_server_tool'])).toBe(0)
	})

	it('is a meaningful share of a small window, which is why it is counted', () => {
		// Six tools on a 32k window: a figure a budget can ignore only by being wrong.
		expect(toolDefinitionTokens(BUILT_IN_TOOL_IDS)).toBeGreaterThan(500)
	})
})
