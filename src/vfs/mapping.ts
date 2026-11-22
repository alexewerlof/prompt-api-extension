import type { MountProviderId } from './types'

/**
 * Which folder renders which mount.
 *
 * The point of `src/vfs/` is that a path is one search away from its code, and this table is what
 * makes that checkable rather than aspirational: every provider id the mount table can name has a
 * folder here, and `mapping.test.ts` fails when the two disagree.
 *
 * A provider whose documents belong to another mount maps to *that* mount's folder. `pages` is the
 * one such case: the shared library at `~/.local/share/pages` lists the same records a chat keeps
 * under `/var/chats/<id>/pages`, and the document is rendered where its original path is — so its
 * code is `var/chats/pages` and the library borrows it. Writing it twice would be a second naming
 * rule to keep true.
 *
 * A mount that only names a directory — `/home/user`, `~/.config`, `~/skills`, `~/.agents` — has no
 * folder, because there is no code to put in one. It is still a row in `mounts.ts`.
 */
export const VFS_SOURCES: Readonly<Record<MountProviderId, string>> = {
	commands: 'bin',
	accounts: 'etc',
	system: 'usr/share',
	agents: 'usr/share/agents',
	skills: 'usr/share/skills',
	runtime: 'proc',
	live: 'live',
	chats: 'var/chats',
	pages: 'var/chats/pages',
}
