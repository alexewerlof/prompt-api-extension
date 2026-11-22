import type { FsIdentity } from '../core/fs/types'

/**
 * The mount table's vocabulary.
 *
 * A mount is one row: a prefix that decides a path's mode, what renders it and which store holds
 * its rows. The type lives apart from the table because a row (`<mount>/row.ts`) needs the type
 * without needing every other row.
 */

export type MountKind = 'real' | 'virtual'

/** The providers a mount can name. Each is implemented by one `src/state/fs/<mount>.ts`. */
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
	 * holds real chat directories and one virtual `index.md`, a file the system would otherwise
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
