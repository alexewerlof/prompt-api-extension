import { BUILTIN_SKILLS_DIR } from '../../../../core/fs/locations'
import { FS_GROUP } from '../../../../core/fs/types'
import type { Mount } from '../../../types'

/**
 * `/usr/share/skills` — the skills that ship with the build.
 *
 * A built-in skill has to be readable by the model, because a catalogue line names its path and
 * the shell opens it, so it cannot live in the user's own directory. Rendered from this folder;
 * a reference beside a `SKILL.md` lists at the same depth it does in `~/skills`.
 */
export const builtInSkillsMount: Mount = {
	path: BUILTIN_SKILLS_DIR,
	kind: 'virtual',
	provider: 'skills',
	owner: 'user',
	group: FS_GROUP,
	// Readable by everyone and writable by no one: the files are the build's, and the mount renders
	// them on every read, so there is nothing to write anyway.
	mode: 0o555,
	denied: 'fail',
	note: 'Skills that ship with the build. Read-only; copy one to your own skills to change it.',
}
