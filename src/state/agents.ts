import { builtInAgents } from '../vfs/usr/share'
import { AGENT_FILE_SUFFIX, parseAgentFile, resolveAgent, type AgentDefinition } from '../core/agents'
import { AGENTS_DIR } from '../core/fs/locations'
import { Store } from '../core/store'
import { USER_ACCESS } from '../core/fs/mode'
import { listPath, readText } from './fs/fs'
import { pendingAgentStore } from './composer'
import { watchDatabase } from './db/bus'

/**
 * The agent catalogue: the ones that ship with the extension, then the user's own.
 *
 * Built-ins are the bundle's (`src/vfs/usr/share/agents/`), so they follow the build and have no
 * stored copy to drift. A custom agent is one markdown file under `~/.agents/`, read here as the
 * user — the panel is the user's own
 * surface, and an agent is configuration rather than something the model needs to reach.
 *
 * A file that fails to read is skipped rather than failing the catalogue: a half-written agent
 * must not take the picker away, exactly as a malformed MCP entry does not reset settings.
 */
export const agentsStore = new Store<AgentDefinition[]>(builtInAgents)

/** True once the user's own directory has been read, so the picker can say it is loading. */
export const agentsLoadedStore = new Store(false)

/** The user's agents, read from their directory. Sorted by id so the menu is stable. */
async function readCustomAgents(): Promise<AgentDefinition[]> {
	let entries: Awaited<ReturnType<typeof listPath>>
	try {
		entries = await listPath(AGENTS_DIR, USER_ACCESS)
	} catch {
		// No directory yet is the normal first run, not an error worth a notice.
		return []
	}

	const files = entries.filter((entry) => entry.type === 'file' && entry.name.endsWith(AGENT_FILE_SUFFIX))
	const agents = await Promise.all(
		files.map(async (file): Promise<AgentDefinition | null> => {
			try {
				const path = `${AGENTS_DIR}/${file.name}`
				const text = await readText(path, USER_ACCESS)
				return { ...parseAgentFile(file.name, text), builtIn: false, path }
			} catch {
				return null
			}
		}),
	)
	return agents.filter((agent): agent is AgentDefinition => agent !== null).sort((a, b) => a.id.localeCompare(b.id))
}

/** Read the user's directory and publish the merged catalogue. */
export async function refreshAgents(): Promise<void> {
	const custom = await readCustomAgents()
	// A built-in id wins: the two are told apart in the picker, and letting a file shadow one
	// would make "the agent that ships" depend on what happened to be in a directory.
	const builtIn = new Set(builtInAgents.map((agent) => agent.id))
	agentsStore.set([...builtInAgents, ...custom.filter((agent) => !builtIn.has(agent.id))])
	agentsLoadedStore.set(true)
}

let watching = false

/**
 * Load the catalogue and follow the tree: a file added, edited or removed in the explorer
 * appears in the picker without a reload, which is what makes the agent editable in place.
 */
export async function initAgents(): Promise<void> {
	await refreshAgents()
	if (watching) return
	watching = true
	watchDatabase((scope) => {
		if (scope === 'fs') void refreshAgents()
	})
}

/**
 * The agent the composer would send with right now: a pending choice if the user made one,
 * otherwise the chat's own, otherwise the default agent — there is never no agent.
 *
 * The two gates that ask "can this turn read a file?" — a page add and a large paste — need this
 * rather than the stored agent, because the user may have picked one and not sent yet.
 */
export function composerAgent(conversation: { agent?: string | null }): AgentDefinition | null {
	const pending = pendingAgentStore.get()
	return resolveAgent(agentsStore.get(), pending !== undefined ? pending : conversation.agent)
}
