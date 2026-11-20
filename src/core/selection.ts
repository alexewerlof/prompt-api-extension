/**
 * The two rules every pickable set shares.
 *
 * A tool set, an MCP server and the skill catalogue are all "some of these things are on", and
 * all three ask the same two questions: what does the group's checkbox show, and what does one
 * row's click do to the list. They live here rather than in `tool-selection` so a skill can use
 * them without importing a module about tools — the same mistake the block rename fixed on the
 * CSS side.
 */

/** A checkbox that can be empty, full, or partial (VS Code's toolbar shows the same three). */
export type SelectionState = 'all' | 'some' | 'none'

export function selectionState(selected: number, total: number): SelectionState {
	if (total <= 0 || selected <= 0) return 'none'
	return selected >= total ? 'all' : 'some'
}

/** Toggle one id in a list of ids, keeping the list's own order. */
export function setIdInList(ids: readonly string[], id: string, selected: boolean): string[] {
	if (selected) return ids.includes(id) ? [...ids] : [...ids, id]
	return ids.filter((entry) => entry !== id)
}
