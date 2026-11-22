import { AGENT_FILE_SUFFIX, agentIdFromPath, parseAgentFile, type AgentDefinition } from '../../../core/agents'
import { BUILTIN_AGENTS_DIR, BUILTIN_SKILLS_DIR } from '../../../core/fs/locations'
import { parseSkillFile, type SkillMeta } from '../../../core/skills'

/**
 * The built-in agents, skills and shared system prompt, as files in this repository.
 *
 * All three are markdown documents, and all three are globbed into the bundle at build time with
 * `?raw` — so the text in the shipped extension is byte-for-byte the text in `src/vfs/usr/share/`, and
 * editing one is editing a file in the IDE rather than changing code. That is deliberate: an
 * agent's instructions, a skill's procedure and the harness contract are content the user should
 * be able to read and tune without a rebuild of the logic around them.
 *
 * This is the **only** module that knows the files exist. Everything downstream takes an
 * `AgentDefinition`, a `SkillMeta` or the prompt string, so the parsers are unit-tested against
 * plain strings and the glob never leaks into the domain.
 *
 * All three are also given a **real path in the tree** — `/usr/share/.agents/<id>.agent.md`,
 * `/usr/share/skills/<id>/SKILL.md` and `/usr/share/system.md` — because a user who wants to see
 * what an agent is told, what a skill says or what every request starts with should read the file
 * the model is given rather than a rendering of it. Settings links there; a second copy would be
 * a second thing to keep true.
 */

/** Vite resolves this at build time; the key is the repo path, the value the file's text. */
const agentSources = import.meta.glob<string>('./agents/*.agent.md', {
	query: '?raw',
	import: 'default',
	eager: true,
})

/** `./skills/<id>/SKILL.md`, and any reference beside it, so a resource count is real. */
const skillSources = import.meta.glob<string>('./skills/**/*.md', {
	query: '?raw',
	import: 'default',
	eager: true,
})

/** The one document every request starts with, before the agent that answers says anything. */
const systemSources = import.meta.glob<string>('./system.md', {
	query: '?raw',
	import: 'default',
	eager: true,
})

/**
 * The shared part of every request: the harness contract, rendered at `/usr/share/system.md`.
 *
 * It is not a setting and not an agent's paragraph. An agent appends to it and no agent may
 * replace a line of it, because it states what the code expects the model to do with the tools it
 * was given — "a page is a file, read it with `toc`" — and an agent that could delete those rules
 * would break every page question. The trailing newline is trimmed: a file's final newline is
 * layout, not prompt text.
 */
export const builtInSystemPrompt = Object.values(systemSources)[0]?.trim() ?? ''

/** The directory a glob key names: `./skills/long-document/SKILL.md` → `long-document`. */
function skillIdOf(key: string): string | undefined {
	const match = /^\.\/skills\/([^/]+)\/SKILL\.md$/.exec(key)
	return match?.[1]
}

/** Every built-in agent, sorted by id so a menu and a test see one order. */
export const builtInAgents: AgentDefinition[] = Object.entries(agentSources)
	.map(([path, text]) => {
		const id = agentIdFromPath(path)
		return {
			...parseAgentFile(path, text),
			builtIn: true,
			path: `${BUILTIN_AGENTS_DIR}/${id}${AGENT_FILE_SUFFIX}`,
		}
	})
	.sort((a, b) => a.id.localeCompare(b.id))

/** One built-in agent's file, as the `/usr/share/.agents` mount renders it. */
export interface BuiltInAgentFile {
	name: string
	text: string
}

/**
 * Every built-in agent as a file, so the mount renders the directory from the bundle.
 *
 * The name carries the suffix, because that is what the catalogue's path ends in and therefore
 * what the file browser has to show for the link to land on it.
 */
export const builtInAgentFiles: BuiltInAgentFile[] = Object.entries(agentSources)
	.map(([path, text]) => ({ name: `${agentIdFromPath(path)}${AGENT_FILE_SUFFIX}`, text }))
	.sort((a, b) => a.name.localeCompare(b.name))

/** How many files each built-in skill directory holds besides its `SKILL.md`. */
function resourceCounts(): Map<string, number> {
	const counts = new Map<string, number>()
	for (const key of Object.keys(skillSources)) {
		const match = /^\.\/skills\/([^/]+)\/(.+)$/.exec(key)
		if (!match?.[1] || !match[2] || match[2] === 'SKILL.md') continue
		counts.set(match[1], (counts.get(match[1]) ?? 0) + 1)
	}
	return counts
}

/** Every built-in skill, sorted by id. */
export const builtInSkills: SkillMeta[] = (() => {
	const resources = resourceCounts()
	const skills: SkillMeta[] = []
	for (const [key, text] of Object.entries(skillSources)) {
		const id = skillIdOf(key)
		if (!id) continue
		const { skill } = parseSkillFile({
			id,
			path: `${BUILTIN_SKILLS_DIR}/${id}/SKILL.md`,
			dir: `${BUILTIN_SKILLS_DIR}/${id}`,
			builtIn: true,
			resourceCount: resources.get(id) ?? 0,
			text,
		})
		skills.push(skill)
	}
	return skills.sort((a, b) => a.id.localeCompare(b.id))
})()

/** The text of one built-in skill's `SKILL.md`, for the budget report and the Settings card. */
export function builtInSkillText(id: string): string | undefined {
	return skillSources[`./skills/${id}/SKILL.md`]
}

/** One file below a skill's directory, named relative to it (`SKILL.md`, `references/api.md`). */
export interface BuiltInSkillFile {
	skillId: string
	name: string
	text: string
}

/**
 * Every file of every built-in skill, so the `/usr/share` mount can render the directories.
 *
 * The mount is a projection, not a copy: these strings come from the bundle, and nothing is
 * written to the stored tree. That is why a built-in skill and the panel can never disagree.
 */
export const builtInSkillFiles: BuiltInSkillFile[] = Object.entries(skillSources)
	.map(([key, text]) => {
		const match = /^\.\/skills\/([^/]+)\/(.+)$/.exec(key)
		if (!match?.[1] || !match[2]) return null
		return { skillId: match[1], name: match[2], text }
	})
	.filter((file): file is BuiltInSkillFile => file !== null)

