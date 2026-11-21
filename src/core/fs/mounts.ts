import { canWrite, LM_ACCESS, MODE_DIR, MODE_DIR_SCRATCH, MODE_DIR_SHARED } from './mode'
import { isWithinMount, pathSegments } from './path'
import { FS_GROUP, type FsIdentity } from './types'

/**
 * The mount table.
 *
 * Mounts are data, not code: every capability the filesystem has is one row here plus, for a
 * mount that renders files, one provider. That is what keeps "add a new capability" from
 * meaning "add a new tool" — a new mount point is a new place the model can look, and the same
 * five file tools already reach it.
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
 * The table is also what the `mount` command prints, so it is the model's map of the tree
 * rather than a fact only the code knows.
 *
 * A mount's mode is the mode of the **mount point**. Everything below it carries its own mode
 * on its inode, which is where POSIX puts it — a chat directory is `drwxrwx---` because that
 * is the mode it was created with, not because its mount says so.
 */

export type MountKind = 'real' | 'virtual'

/** The providers a mount can name. Each is implemented in the state layer. */
export type MountProviderId =
	'runtime' | 'chats' | 'accounts' | 'commands' | 'pages' | 'skills' | 'agents' | 'system' | 'live'

/**
 * Where a mount's rows are kept.
 *
 * `db` is the one IndexedDB, which is how long the user expects their own data to last. `session`
 * is `chrome.storage.session`, which the browser empties on restart and empties again on an
 * extension reload or update — the lifecycle of a scratch file, and the reason `/tmp` needs no
 * code to clear it.
 *
 * This is a mount's property the same way its mode is: a capability is a place, and how long a
 * place remembers something is part of what the place is.
 */
export type StorageBackend = 'db' | 'session'

export interface Mount {
	path: string
	kind: MountKind
	/**
	 * Which store holds this mount's rows. Defaults to `db`; `session` is what makes `/tmp` a
	 * scratchpad without anything having to empty it at boot.
	 */
	storage?: StorageBackend
	/**
	 * Renders read-only entries for this mount. A `real` mount may have one too: `/var/chats`
	 * holds real chat directories and one virtual `index.md`, a file the app would otherwise
	 * have to rewrite every time a chat is saved.
	 */
	provider?: MountProviderId
	owner: FsIdentity
	group: string
	mode: number
	/**
	 * What a denied write does: fail with `Permission denied`, or ask the user for a permanent
	 * grant. The mode decides *whether* the model may write; this only decides the wording of
	 * the refusal, which is why it cannot silently widen access.
	 */
	denied: 'fail' | 'ask'
	/** One line answering "what is this directory for"; the `mount` command prints it after the options. */
	note: string
	/**
	 * What `mount` reports as the filesystem type, when the derived one would be wrong.
	 *
	 * Derived by default: a mount whose contents are rendered is `render`, one that stores them in
	 * the database is `idb`, one that stores them for this browser run is `session`. `/proc` names
	 * itself instead, the way the kernel's own entries do, and `/var/chats` stays `idb` because it
	 * renders `index.md` *beside* real chat directories.
	 */
	fstype?: string
}

/** Which store holds a mount's rows. `db` for every row that does not say otherwise. */
export function mountStorage(mount: Mount): StorageBackend {
	return mount.storage ?? 'db'
}

export const HOME = '/home/user'

/**
 * The shell's commands as files.
 *
 * The one directory in this tree that is exactly what it would be on a Linux machine, because a
 * model's idea of "what can I run" is `ls /bin` — a listing it has read a million times, holding
 * the same names the tool description lists.
 */
export const BIN_DIR = '/bin'

/**
 * The XDG roots, which is where Linux puts exactly these things.
 *
 * `XDG_CONFIG_HOME` holds configuration a user changed; `XDG_DATA_HOME` holds the data that
 * belongs to the application. Both are dot-directories, so `ls ~` does not show them — that is
 * what POSIX does with a dot entry, and the model learns the paths from `mount` rather than
 * from a listing that would lie about the convention.
 */
export const XDG_CONFIG = `${HOME}/.config/local-browser-ai`
export const XDG_DATA = `${HOME}/.local/share/local-browser-ai`
export const PAGE_LIBRARY = `${XDG_DATA}/pages`

/**
 * The assistant's memory: a visible directory at a short path.
 *
 * It sits directly under home rather than inside the app's XDG data, because a note is a
 * document the user and the model both work with: `ls ~` shows it, `ls ~/memory` is the list of
 * what has been saved, and `grep "…" ~/memory` reads it with the shell that already exists.
 * There is no memory subsystem any more — a note is one `.md` file per fact, and `remember` is
 * the model's only write into the tree.
 */
export const MEMORY_DIR = `${HOME}/memory`

/**
 * The user's own instructions, appended after the shared system prompt.
 *
 * `0640 user:user` is the whole security story: the model writes notes to `~/memory` but has no
 * write bit on this file, so a page that talks it into one write cannot gain permanent
 * instruction authority over every future chat. `remember` takes no path, so it cannot reach
 * here either. Read once at the start of a run, never rendered or edited by Settings — Settings
 * links to it.
 */
export const USER_SYSTEM_PROMPT_FILE = 'system.md'
export const USER_SYSTEM_PROMPT_PATH = `${HOME}/${USER_SYSTEM_PROMPT_FILE}`

/**
 * The user's own agents and skills.
 *
 * Both sit directly under home rather than deep inside an app directory, because both are
 * *documents the user writes*: `.agents/<name>.agent.md` for an agent, `skills/<name>/SKILL.md`
 * for a skill. A short path is one the user can type into the file browser or an editor, and it
 * is the path the Settings page links to instead of rendering the file itself.
 *
 * `.agents` is a dot-directory and `skills` is not, deliberately: an agent is configuration that
 * changes what the model is, so `ls ~` should not be a list of them; a skill is content the model
 * reads, and it is the one of the two a user is likely to look at often.
 */
export const AGENTS_DIR = `${HOME}/.agents`
export const SKILLS_DIR = `${HOME}/skills`

/**
 * What the assistant is, and the agents and skills that ship with the extension: read-only.
 *
 * All three have to be *files the model can read* — the shared prompt is what every agent appends
 * to, an agent's instructions and a skill's procedure are content the user may want to check, and
 * a skill's catalogue names a path the shell opens — so they are rendered from the bundle at the
 * path a Linux package would use, not hidden inside the app. The mount being rendered is what
 * refuses a write, rather than a mode the model could be granted.
 */
export const SYSTEM_SHARE = '/usr/share'
export const BUILTIN_AGENTS_DIR = `${SYSTEM_SHARE}/.agents`
export const BUILTIN_SKILLS_DIR = `${SYSTEM_SHARE}/skills`

/**
 * The shared system prompt, at the path a Linux package puts documentation.
 *
 * One file rather than a setting: it is a contract with the code (a page is a file, read it with
 * `toc`), so it follows the build exactly as the agents and skills do, and the user reads it
 * instead of a rendering of it. Settings → Context links here.
 */
export const SYSTEM_PROMPT_FILE = 'system.md'
export const SYSTEM_PROMPT_PATH = `${SYSTEM_SHARE}/${SYSTEM_PROMPT_FILE}`

export const CHAT_ROOT = '/var/chats'
export const SCRATCH = '/tmp'

/**
 * The open chat's pages, as they are right now.
 *
 * A page block is frozen at capture, because a past turn is never rewritten — so the page as
 * it is *today* needs a place of its own, or a user has to add the same page again to ask a
 * question about the version on screen. One file per handle, rendered on read from the tab:
 * `p1` is `/live/p1.md`, and the shell reads it exactly as it reads a capture.
 *
 * It is a mount rather than a tool because reading a document already has a reader. The model
 * learns the path from the open-tab note and from `mount`, and pays nothing for it.
 */
export const LIVE_DIR = '/live'

/**
 * How much scratch may hold, in bytes, across every file in it.
 *
 * `chrome.storage.session` is 10 MB and is shared with the page handoff and the omnibox prompt,
 * so a scratch file cannot be allowed to spend the area a running turn depends on. Two million
 * characters is about four times the biggest message a chat window can hold, which is more
 * scratch than a session's work needs, and a write past it is refused with `ENOSPC` — the
 * answer a full disk gives, which is the one a model already knows how to react to.
 */
export const SCRATCH_MAX_BYTES = 2_000_000

export const MOUNTS: readonly Mount[] = [
	{
		path: BIN_DIR,
		kind: 'virtual',
		provider: 'commands',
		owner: 'user',
		group: FS_GROUP,
		// `drwxr-xr-x` and `-rwxr-xr-x` on the files: the shell's commands exist to be read and
		// run, and nothing in this app writes them. The mode is what `ls -l` should say, which is
		// why it is not the 0750 the user's own directories carry.
		mode: 0o755,
		denied: 'fail',
		note: 'The shell commands you can run. One file per command.',
	},
	{
		path: '/etc',
		kind: 'virtual',
		provider: 'accounts',
		owner: 'user',
		group: FS_GROUP,
		mode: 0o550,
		denied: 'fail',
		note: 'Who the accounts and groups in the mode column are.',
	},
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
		note: 'Your configuration for this extension.',
	},
	{
		path: XDG_DATA,
		kind: 'real',
		owner: 'user',
		group: FS_GROUP,
		mode: MODE_DIR,
		denied: 'ask',
		note: 'This extension’s data: the page library.',
	},
	{
		// Stored, not rendered: a note is a file the model writes and the user prunes. It sits under
		// home rather than in the app's data because a note is a document, the same way `skills` is.
		path: MEMORY_DIR,
		kind: 'real',
		owner: 'user',
		group: FS_GROUP,
		// `drwxrwx--- user:agents`: the model writes here, and the user owns it.
		mode: MODE_DIR_SHARED,
		denied: 'fail',
		note: 'Your notes, shared by every chat. One file per note; the model writes one with remember.',
	},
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
	{
		path: SYSTEM_SHARE,
		kind: 'virtual',
		provider: 'system',
		owner: 'user',
		group: FS_GROUP,
		mode: 0o550,
		denied: 'fail',
		note: 'The system prompt every agent appends to. Read-only; it ships with the build.',
	},
	{
		path: BUILTIN_AGENTS_DIR,
		kind: 'virtual',
		provider: 'agents',
		owner: 'user',
		group: FS_GROUP,
		mode: 0o555,
		denied: 'fail',
		note: 'Agents that ship with the extension. Read-only; copy one to your own agents to change it.',
	},
	{
		path: BUILTIN_SKILLS_DIR,
		kind: 'virtual',
		provider: 'skills',
		owner: 'user',
		group: FS_GROUP,
		// Readable by everyone and writable by no one: the files are the extension's, and the
		// mount renders them on every read, so there is nothing to write anyway.
		mode: 0o555,
		denied: 'fail',
		note: 'Skills that ship with the extension. Read-only; copy one to your own skills to change it.',
	},
	{
		path: PAGE_LIBRARY,
		kind: 'real',
		provider: 'pages',
		owner: 'user',
		group: FS_GROUP,
		mode: MODE_DIR,
		denied: 'ask',
		note: 'Captured pages shared by every chat.',
	},
	{
		path: '/proc',
		kind: 'real',
		provider: 'runtime',
		owner: 'user',
		group: FS_GROUP,
		mode: 0o550,
		denied: 'fail',
		note: 'Live browser state: tabs, version, cpuinfo. Gone when the browser closes.',
		fstype: 'proc',
	},
	{
		path: LIVE_DIR,
		kind: 'virtual',
		provider: 'live',
		owner: 'user',
		group: FS_GROUP,
		// Read-only by construction: a page is read from its tab, and nothing here is stored.
		mode: 0o550,
		denied: 'fail',
		note: 'This chat’s pages as they are now, and tab.md for the page on screen. `live: false` means it could not be read.',
	},
	{
		path: SCRATCH,
		kind: 'real',
		// Session storage, not the database: scratch is cleared by the browser when it restarts
		// and when the extension is reloaded or updated, so nothing here has to empty it — and
		// reopening the panel cannot lose a file a chat just wrote.
		storage: 'session',
		owner: 'user',
		group: FS_GROUP,
		mode: MODE_DIR_SCRATCH,
		denied: 'fail',
		note: 'Scratch. Gone when the browser restarts or the extension is reloaded.',
	},
	{
		path: CHAT_ROOT,
		kind: 'real',
		provider: 'chats',
		owner: 'user',
		group: FS_GROUP,
		mode: MODE_DIR,
		denied: 'fail',
		note: 'Stored chats. The open one is your working directory.',
	},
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

/**
 * The directory name for one chat.
 *
 * A chat's id is a number (`allocateChatId`), which is what a path segment should be: the path
 * is in the working-directory echo of every shell result, so every character there is paid for
 * on every command. A `chat_` prefix is dropped rather than kept, because `/var/chats/` already
 * says what it would. That is also what lets a chat stored by an earlier build — whose id was
 * `chat_<uuid>` — keep a path of exactly the same shape.
 *
 * Anything outside the character set a path segment can hold is replaced, so a stored id can
 * never introduce a separator or a traversal.
 */
export function chatSegment(conversationId: string): string {
	const bare = conversationId.replace(/^chat_/, '').replace(/[^A-Za-z0-9._-]/g, '-')
	return bare === '' || bare === '.' || bare === '..' ? '_' : bare
}

/** The directory of one chat. Everything below it is that chat's alone. */
export function chatDirectory(conversationId: string): string {
	return `${CHAT_ROOT}/${chatSegment(conversationId)}`
}

/**
 * The directory a chat keeps its captured pages in.
 *
 * Inside the chat, one directory per host and one per path segment, so a capture is named by the
 * address it came from: `cat pages/example.com/pricing-…md`. It is a projection of the chat's page
 * records exactly as `pastes/` is, so no file is written at capture time.
 */
export const PAGE_DIR = 'pages'

/**
 * The directory a chat keeps its pasted texts in.
 *
 * Inside the chat rather than in the shared page library: a captured page can belong to several
 * chats, while a paste was typed into one, so there is nothing to share and no symlink to keep.
 * The relative name (`pastes/<file>.md`) is what a block prints and what the shell resolves
 * against the chat directory, which is the model's working directory.
 */
export const PASTE_DIR = 'pastes'

/** The directories that are mount points, in table order. */
export function mountRoots(): string[] {
	return MOUNTS.map((mount) => mount.path)
}

/**
 * The device column.
 *
 * One backend serves every mount, so there is one device name — the same shape `mount` prints on
 * a real machine (`/dev/sda1 on / type ext4 (rw)`), which is what makes the output readable to a
 * model that has seen the command before.
 */
export const MOUNT_DEVICE = 'local-browser-ai'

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
 * Only answers for the mount itself: a directory below it carries its own mode on its inode
 * (a chat directory is `drwxrwx---` because it was created that way), so a caller asking about
 * a deeper path must `stat` it instead.
 */
export function isWritableMountPoint(path: string): boolean {
	const mount = findMount(path)
	return mount !== undefined && canWrite(mount, LM_ACCESS)
}
