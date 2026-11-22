import { BUILTIN_AGENTS_DIR, BUILTIN_SKILLS_DIR, SYSTEM_PROMPT_FILE, SYSTEM_SHARE } from '../../core/fs/locations'
import type { ProviderEntry } from '../../core/fs/types'
import { treeEntries } from '../../vfs/tree'
import { builtInAgentFiles, builtInSkillFiles, builtInSystemPrompt } from '../../vfs/usr/share'
import { filesystemContext } from './context'

/**
 * `/usr/share` and the two folders under it: what the build ships.
 *
 * All three are rendered from the bundle rather than stored, so nothing is written and the tree
 * and the panel cannot disagree about what a prompt, an agent or a skill says. All three are
 * dated by the build, like `/bin` — they ship with the extension and no user action changes one.
 */

/**
 * The shared system prompt, as one file at `/usr/share`.
 *
 * It is the text every request starts with, so the user can read exactly what the model is told
 * before any agent says a word — Settings → Context links here instead of printing it on a card.
 */
export function systemEntries(dir: string): ProviderEntry[] {
	if (dir !== SYSTEM_SHARE) return []
	return [
		{
			name: SYSTEM_PROMPT_FILE,
			kind: 'file',
			text: builtInSystemPrompt,
			mode: 0o444,
			at: filesystemContext().installedAt ?? 0,
			size: builtInSystemPrompt.length,
		},
	]
}

/**
 * The agents that ship with the extension, as one markdown file each.
 *
 * Rendered at `/usr/share/.agents`, which is where a user looks for them and what Settings links
 * to: an agent's instructions are content, so the page that lists an agent opens its file rather
 * than printing the paragraph a second time.
 */
export function agentsEntries(dir: string): ProviderEntry[] {
	if (dir !== BUILTIN_AGENTS_DIR) return []
	const at = filesystemContext().installedAt ?? 0
	return builtInAgentFiles.map((file) => ({
		name: file.name,
		kind: 'file',
		text: file.text,
		mode: 0o444,
		at,
		size: file.text.length,
	}))
}

/**
 * The skills that ship with the extension, as the files the catalogue names.
 *
 * A built-in skill has to be readable by the model — the catalogue prints a path and the shell
 * opens it — so it cannot live in the user's own data directory. A reference beside a `SKILL.md`
 * lists at the same depth it does in `~/skills`, so `ls -l` reads the same in both.
 */
export function skillsEntries(dir: string): ProviderEntry[] {
	if (dir !== BUILTIN_SKILLS_DIR && !dir.startsWith(`${BUILTIN_SKILLS_DIR}/`)) return []
	const at = filesystemContext().installedAt ?? 0
	const files = builtInSkillFiles.map((file) => ({
		segments: [file.skillId, ...file.name.split('/')],
		file: { text: file.text, mode: 0o444, at, size: file.text.length },
	}))
	return treeEntries(files, dir.slice(BUILTIN_SKILLS_DIR.length).split('/').filter(Boolean))
}
