import { builtInSkills } from '../vfs/usr/share'
import { SKILLS_DIR } from '../core/fs/locations'
import { parseSkillFile, type SkillMeta } from '../core/skills'
import { Store } from '../core/store'
import { USER_ACCESS } from '../core/fs/mode'
import { listPath, readText } from './fs/fs'
import { watchDatabase } from './db/bus'

/**
 * The skill catalogue: the ones that ship with the extension, then the user's own.
 *
 * A skill is a directory with a `SKILL.md` in it, so the user's are read from the tree exactly
 * as the explorer shows them — there is no second store and no import step. That is what makes
 * "edit the skill in the file explorer" work: the panel reads the file it is looking at.
 *
 * Built-ins are the bundle's (`src/vfs/usr/share/skills/`), and their paths point at
 * `/usr/share/skills`, the read-only mount that renders the same text.
 */
export const skillsStore = new Store<SkillMeta[]>(builtInSkills)

/** True once the user's directory has been read. */
export const skillsLoadedStore = new Store(false)

/** The `SKILL.md` path inside one skill directory. */
const SKILL_FILE = 'SKILL.md'

/**
 * The user's skills, read from their directory.
 *
 * A directory with no `SKILL.md` is skipped: it is not a skill, and guessing one from a folder
 * name would put a row in the menu that the model cannot open. Files beside it are counted so
 * the Settings card can say a skill carries references.
 */
async function readCustomSkills(): Promise<SkillMeta[]> {
	let entries: Awaited<ReturnType<typeof listPath>>
	try {
		entries = await listPath(SKILLS_DIR, USER_ACCESS)
	} catch {
		return []
	}

	const directories = entries.filter((entry) => entry.type === 'dir')
	const skills = await Promise.all(
		directories.map(async (directory) => {
			const dir = `${SKILLS_DIR}/${directory.name}`
			try {
				const [text, files] = await Promise.all([
					readText(`${dir}/${SKILL_FILE}`, USER_ACCESS),
					listPath(dir, USER_ACCESS),
				])
				const { skill } = parseSkillFile({
					id: directory.name,
					path: `${dir}/${SKILL_FILE}`,
					dir,
					builtIn: false,
					resourceCount: files.filter((file) => file.name !== SKILL_FILE).length,
					text,
				})
				return skill
			} catch {
				return null
			}
		}),
	)
	return skills.filter((skill): skill is SkillMeta => skill !== null).sort((a, b) => a.id.localeCompare(b.id))
}

/** Read the user's directory and publish the merged catalogue. */
export async function refreshSkills(): Promise<void> {
	const custom = await readCustomSkills()
	// A built-in id wins, so the path a stored selection names always resolves to the skill the
	// model was told about.
	const builtIn = new Set(builtInSkills.map((skill) => skill.id))
	skillsStore.set([...builtInSkills, ...custom.filter((skill) => !builtIn.has(skill.id))])
	skillsLoadedStore.set(true)
}

let watching = false

/** Load the catalogue and follow the tree, so an edit in the explorer reaches the menu. */
export async function initSkills(): Promise<void> {
	await refreshSkills()
	if (watching) return
	watching = true
	watchDatabase((scope) => {
		if (scope === 'fs') void refreshSkills()
	})
}

/**
 * The skills a chat uses when the user has never chosen.
 *
 * The built-in set, because a shipped skill that is off until discovered is a feature nobody
 * finds. A user's own skill is off until they tick it — it was just imported, and enabling it is
 * a deliberate act — which is also what keeps an imported skill from changing every request
 * the moment it lands.
 */
export function defaultEnabledSkills(): string[] {
	return builtInSkills.map((skill) => skill.id)
}
