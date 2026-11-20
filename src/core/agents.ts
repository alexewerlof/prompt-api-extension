import { parseFrontmatter } from './fs/frontmatter'
import { enabledBuiltInTools } from './settings'
import type { AppSettings } from './types'

/**
 * Agents.
 *
 * An agent is a *narrowing of the harness*, not a personality: it appends one paragraph to the
 * shared system prompt and may restrict which built-in tools the model calls. The tool
 * restriction is the part that changes behaviour on a small model — "be a careful researcher"
 * does nothing to a 4B model, while removing `search_web` and keeping `shell` changes the loop it
 * can build.
 *
 * An agent may therefore only ever **subtract**: the effective set is the user's enabled tools
 * intersected with the agent's list, and a file that names no tools subtracts nothing. It cannot
 * turn a tool on that the user turned off, and it cannot touch approval policy, because both are
 * the user's decisions and an imported agent file is not trusted input.
 *
 * Every chat answers with an agent, so the catalogue always has one to fall back on: `ask` ships
 * as a built-in file like any other and is what a chat uses until it is pointed at something
 * narrower (`DEFAULT_AGENT_ID`). The shared part of the prompt is not an agent's
 * (`/usr/share/system.md`); an agent only ever appends to it.
 *
 * Built-in agents ship as markdown in `src/builtin/agents/`, globbed into the bundle at build
 * time (`src/builtin/index.ts`), so they are edited in the IDE like any other document. Custom
 * agents are files under `~/.agents/`.
 */

export interface AgentDefinition {
	/** The file's name without `.agent.md`; the one identifier a chat stores. */
	id: string
	name: string
	/** One line for the picker. Never sent to the model. */
	description: string
	/** The paragraph appended after the shared system prompt. */
	instructions: string
	/**
	 * Built-in tool ids the agent may use, intersected with the user's enabled set.
	 *
	 * Absent means "no restriction": the agent takes every tool the user turned on, including one
	 * a later build adds. An empty list is different and deliberate — it means the agent uses no
	 * built-in tool at all.
	 */
	tools?: readonly string[]
	/** A step cap of its own, always clamped to `settings.context.maxToolSteps`. */
	maxSteps?: number
	/** True for one that ships with the extension and is not editable in place. */
	builtIn?: boolean
	/**
	 * The file in the tree, e.g. `/home/user/.agents/scraper.agent.md`.
	 *
	 * A loaded agent always has one, because Settings links to it instead of rendering the
	 * instructions — the file is the thing the model is given, and a second rendering would be a
	 * second thing to keep true. A bare definition in a test may leave it out.
	 */
	path?: string
}

/** The suffix a custom agent's file carries, so an agent is distinguishable from a note. */
export const AGENT_FILE_SUFFIX = '.agent.md'

/**
 * The agent a chat answers with when it names none.
 *
 * It ships as `src/builtin/agents/ask.agent.md`, so the default is an ordinary member of the
 * catalogue — a file, a row in the picker and a paragraph of its own — and not a state the code
 * special-cases. A chat stores what it answers with; a chat that never chose, or one stored by a
 * build that had no such file, holds nothing and resolves here.
 */
export const DEFAULT_AGENT_ID = 'ask'

/** A description is shown in a menu, so a runaway one would push the list off the panel. */
const MAX_DESCRIPTION_CHARS = 140

/**
 * The id a path names: its file name without the suffix.
 *
 * The path is either a repo path (`src/builtin/agents/deep-research.agent.md`) or one from the
 * glob, which is always `/`-separated. A leading `./` from a custom directory is stripped so the
 * two sources produce the same id.
 */
export function agentIdFromPath(path: string): string {
	const name = path.split('/').pop() ?? path
	return name.endsWith(AGENT_FILE_SUFFIX) ? name.slice(0, -AGENT_FILE_SUFFIX.length) : name.replace(/\.md$/, '')
}

/** `search_web, read_page` → `['search_web', 'read_page']`. Blank entries are dropped. */
function parseToolList(value: string | undefined): string[] {
	if (!value) return []
	return value
		.split(',')
		.map((entry) => entry.trim())
		.filter(Boolean)
}

/** A step cap is a small positive integer or nothing: a bad value must not disable the agent. */
function parseMaxSteps(value: string | undefined): number | undefined {
	if (!value) return undefined
	const parsed = Number.parseInt(value, 10)
	if (!Number.isFinite(parsed) || parsed < 1) return undefined
	return Math.min(parsed, 20)
}

/**
 * One agent file, parsed.
 *
 * Frontmatter is the `key: value` subset `parseFrontmatter` reads — not YAML, deliberately — and
 * the body is the instructions. A file with no `name` falls back to its id, so a hand-written
 * agent still appears in the picker instead of vanishing.
 */
export function parseAgentFile(path: string, text: string): AgentDefinition {
	const id = agentIdFromPath(path)
	const parsed = parseFrontmatter(text)
	const data = parsed.data
	const name = data.name?.trim() || id
	const description = (data.description ?? '').trim().slice(0, MAX_DESCRIPTION_CHARS)
	// A missing key is "no restriction"; a present one — even an empty one — is the agent's list.
	const tools = data.tools === undefined ? undefined : parseToolList(data.tools)

	return {
		id,
		name,
		description,
		instructions: parsed.body.trim(),
		...(tools !== undefined ? { tools } : {}),
		...(parseMaxSteps(data['max-steps']) !== undefined ? { maxSteps: parseMaxSteps(data['max-steps']) } : {}),
	}
}

/**
 * The built-in tool ids this turn may offer.
 *
 * The user's enabled set, minus the memory tools when memory is off (`enabledBuiltInTools`), then
 * intersected with the agent's own list. Everything that asks "can the model act on a page?" has
 * to read this rather than `enabledBuiltInTools`, or the answer it gives is about a tool the
 * request does not carry.
 */
export function effectiveBuiltInTools(settings: AppSettings, agent?: AgentDefinition | null): string[] {
	const enabled = enabledBuiltInTools(settings)
	// An agent that names no tools narrows nothing. That is what lets the default agent take a
	// tool a later build adds without a new release of its file, and it is why absence and an
	// empty list have to stay different values.
	if (!agent || !agent.tools) return enabled
	const allowed = new Set(agent.tools)
	return enabled.filter((id) => allowed.has(id))
}

/**
 * The step cap for one run.
 *
 * An agent may ask for fewer steps, never more: `maxToolSteps` is the user's setting and the
 * agent file is a document the model can be handed, so it must not be able to raise the ceiling
 * that bounds a runaway loop.
 */
export function agentSteps(agent: AgentDefinition | null | undefined, cap: number): number {
	if (!agent?.maxSteps) return cap
	return Math.max(1, Math.min(agent.maxSteps, cap))
}

/** The agent a catalogue holds under `id`, or null when it holds none. Does not fall back. */
export function findAgent(agents: readonly AgentDefinition[], id: string | null | undefined): AgentDefinition | null {
	if (!id) return null
	return agents.find((agent) => agent.id === id) ?? null
}

/**
 * The agent a chat answers with: the one it names, else the default one.
 *
 * `null` is an honest "this chat never chose" — a new chat, or one stored before agents had a
 * file of their own — and it is not the absence of an agent: there is no answer without one, so
 * it resolves to `DEFAULT_AGENT_ID`. A named agent the catalogue no longer holds (its file was
 * deleted) lands on the default for the same reason.
 */
export function resolveAgent(
	agents: readonly AgentDefinition[],
	id: string | null | undefined,
): AgentDefinition | null {
	return findAgent(agents, id) ?? findAgent(agents, DEFAULT_AGENT_ID)
}

/**
 * The id a choice stores: the agent it resolves to, so a chat holds one representation of one
 * answer and never a `null` that means two different things.
 */
export function resolveAgentId(agents: readonly AgentDefinition[], id: string | null | undefined): string | null {
	return resolveAgent(agents, id)?.id ?? null
}
