import { isWithinMount, pathSegments } from '../core/fs/path'
import { canWrite, LM_ACCESS, MODE_DIR } from '../core/fs/mode'
import { FS_GROUP } from '../core/fs/types'
import { AGENTS_DIR, HOME, PAGE_LIBRARY, SKILLS_DIR, XDG_CONFIG, XDG_DATA } from '../core/fs/locations'
import { binMount } from './bin/row'
import { etcMount } from './etc/row'
import { memoryMount } from './home/user/memory/row'
import { liveMount } from './live/row'
import { procMount } from './proc/row'
import { scratchMount } from './tmp/row'
import { systemMount } from './usr/share/row'
import { builtInAgentsMount } from './usr/share/agents/row'
import { builtInSkillsMount } from './usr/share/skills/row'
import { chatsMount } from './var/chats/row'
import { mountStorage, type Mount } from './types'

/**
 * The mount table.
 *
 * Mounts are data, not code: every capability the filesystem has is one row plus, for a mount that
 * renders files, one provider. That is what keeps "add a new capability" from meaning "add a new
 * tool" — a new mount point is a new place the model can look, and the same file tools already
 * reach it.
 *
 * A row with code lives beside that code, in `src/vfs/<mount>/row.ts`; a row that only names a
 * directory stays below, under "the rows without code". Either way **this file is the one list**,
 * and it is what the `mount` command prints, so the tree's map is a fact the code cannot lose.
 *
 * The roots encode what a model actually needs to know, which is *how long will this still be
 * here*:
 *
 *   /etc        who the accounts are
 *   /home/user  the user's durable data (~)
 *   /live       the open chat's pages as they are now, one file per handle
 *   /proc       live and revocable: the open tabs and the browser's own facts
 *   /tmp        scratch for this browser run, and nothing beyond it
 *   /var/chats  the stored chats, one directory per chat
 *
 * A mount's mode is the mode of the **mount point**. Everything below it carries its own mode on
 * its inode, which is where POSIX puts it — a chat directory is `drwxrwx---` because that is the
 * mode it was created with, not because its mount says so.
 *
 * The tree is the **system**, not an app installed into one, so no path carries a name of its own:
 * `/bin` holds *the* commands and `~/.local/share/pages` is simply where the pages are.
 */
export const MOUNTS: readonly Mount[] = [
	binMount,
	etcMount,
	{
		path: HOME,
		kind: 'real',
		owner: 'user',
		group: FS_GROUP,
		mode: MODE_DIR,
		denied: 'ask',
		note: 'Your home. Dot entries hold configuration and app data.',
	},
	{
		path: `${HOME}/Documents`,
		kind: 'real',
		owner: 'user',
		group: FS_GROUP,
		mode: MODE_DIR,
		denied: 'ask',
		note: 'Files that belong to no single chat.',
	},
	{
		path: XDG_CONFIG,
		kind: 'real',
		owner: 'user',
		group: FS_GROUP,
		mode: MODE_DIR,
		denied: 'ask',
		note: 'Your configuration. Hidden from ls ~, like every dot entry.',
	},
	{
		path: XDG_DATA,
		kind: 'real',
		owner: 'user',
		group: FS_GROUP,
		mode: MODE_DIR,
		denied: 'ask',
		note: 'Your data: the page library. Hidden from ls ~, like every dot entry.',
	},
	memoryMount,
	{
		path: SKILLS_DIR,
		kind: 'real',
		owner: 'user',
		group: FS_GROUP,
		mode: MODE_DIR,
		denied: 'ask',
		note: 'Your skills. One directory per skill, with SKILL.md inside.',
	},
	{
		path: AGENTS_DIR,
		kind: 'real',
		owner: 'user',
		group: FS_GROUP,
		mode: MODE_DIR,
		denied: 'ask',
		note: 'Your agents. One markdown file per agent.',
	},
	systemMount,
	builtInAgentsMount,
	builtInSkillsMount,
	{
		// The shared library: every chat's captures, listed by the same address the chat uses. It
		// renders the *chat's* documents, so its code lives with them — `var/chats/pages/` — and this
		// row only names the second place they are reachable from.
		path: PAGE_LIBRARY,
		kind: 'real',
		provider: 'pages',
		owner: 'user',
		group: FS_GROUP,
		mode: MODE_DIR,
		denied: 'ask',
		note: 'Captured pages shared by every chat.',
	},
	procMount,
	liveMount,
	scratchMount,
	chatsMount,
]

/** The most specific mount covering a path, or the root mount when no row names it. */
export function findMount(path: string): Mount | undefined {
	let best: Mount | undefined
	for (const mount of MOUNTS) {
		if (!isWithinMount(path, mount.path)) continue
		if (!best || pathSegments(mount.path).length > pathSegments(best.path).length) best = mount
	}
	return best ?? ROOT_MOUNT
}

/**
 * The mount that covers everything no other row names.
 *
 * The tree has directories above the mounts — `/home`, `/var`, `/usr`, `/etc` — and a path has to
 * resolve through them. Their contents are reachable only through the mounts below, so this row
 * is read-only and renders nothing: it exists so `/home` is a real answer rather than a hole.
 */
export const ROOT_MOUNT: Mount = {
	path: '/',
	kind: 'real',
	owner: 'user',
	group: FS_GROUP,
	mode: 0o550,
	denied: 'fail',
	note: 'The root of the filesystem.',
}

/**
 * Whether a path is an ancestor of a mount point, and so must not be removed.
 *
 * `/home` holds `/home/user` and `/var` holds the chats: deleting one would take the mounts with
 * it, and the tree would be rebuilt on the next boot with none of the user's data.
 */
export function isMountAncestor(path: string): boolean {
	return MOUNTS.some((mount) => mount.path !== path && isWithinMount(mount.path, path))
}

/** The directories that are mount points, in table order. */
export function mountRoots(): string[] {
	return MOUNTS.map((mount) => mount.path)
}

/**
 * The device column.
 *
 * One backend serves every mount, so there is one device name — the same shape `mount` prints on
 * a real machine (`/dev/sda1 on / type ext4 (rw)`), which is what makes the output readable to a
 * model that has seen the command before. A filesystem label, not a path: it names the machine's
 * own storage and takes the short spelling the omnibox keyword uses.
 */
export const MOUNT_DEVICE = 'lbai'

/**
 * The type column: `render` for contents produced on read, `idb` for the one that stores them,
 * `session` for the one the browser forgets.
 *
 * `/proc` overrides it in the table, so `mount` reports the kernel filesystem by name rather than
 * inventing a third kind; `/var/chats` stays `idb` because it renders `index.md` *beside* real
 * chat directories. `session` is its own type rather than a flag, because how long a place
 * remembers something is the first thing a reader wants from this column.
 */
export function mountFstype(mount: Mount): string {
	if (mount.fstype) return mount.fstype
	if (mount.kind === 'virtual') return 'render'
	return mountStorage(mount) === 'session' ? 'session' : 'idb'
}

/**
 * What the mount's contents are like, after `rw`/`ro`.
 *
 * Only the two facts a reader needs beyond the mode: a stored mount is reachable from every
 * surface, and one scratch directory is emptied when the browser session ends. Both are
 * properties of the row, not of the moment, so they belong beside the table rather than in the
 * command that prints it.
 */
export function mountFlags(mount: Mount): string[] {
	const flags: string[] = []
	const type = mountFstype(mount)
	if (type === 'idb' || type === 'session') flags.push('shared')
	if (mountStorage(mount) === 'session') flags.push('cleared-on-start')
	return flags
}

/**
 * Whether the model may write at a mount point.
 *
 * Only answers for the mount itself: a directory below it carries its own mode on its inode (a
 * chat directory is `drwxrwx---` because it was created that way), so a caller asking about a
 * deeper path must `stat` it instead.
 */
export function isWritableMountPoint(path: string): boolean {
	const mount = findMount(path)
	return mount !== undefined && canWrite(mount, LM_ACCESS)
}
