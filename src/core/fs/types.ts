/**
 * The filesystem's own vocabulary.
 *
 * Nothing here knows about IndexedDB, the browser or the model: these are the shapes a
 * POSIX-ish tree is made of. Names and content are separate rows on purpose — a `Dent` is
 * one name for one `Inode`, which is what makes a hard link (one file, several names) and a
 * shared page (one capture, several chats) expressible without a new concept.
 */

/** Who is asking. `user` is the panel and Settings; `lm` is the model. */
export type FsIdentity = 'user' | 'lm'

/**
 * The one group. Sub-agents will be more identities inside it, never a second group, so a
 * mode written today keeps meaning "every agent in this browser" tomorrow.
 */
export const FS_GROUP = 'agents'

export type InodeKind = 'file' | 'dir'

/** What a name points at. A symlink is its own kind of name, holding a target path. */
export type DentType = 'file' | 'dir' | 'symlink'

/** Anything a permission check needs: the bits and the two columns that decide the triad. */
export interface Permitted {
	owner: FsIdentity
	group: string
	mode: number
}

/** The row that owns content and permissions. */
export interface Inode extends Permitted {
	id: string
	kind: InodeKind
	createdAt: number
	updatedAt: number
	/** Size in bytes of `text`. A directory has no content, so 0. */
	size: number
	/** File content. Directories hold nothing. */
	text?: string
	/** Where the content came from (`capture`, `memory`, `model`). Display only. */
	origin?: string
	/** Newest revision number stored for this inode; 0 until it has been written twice. */
	revision: number
}

/**
 * One name for one inode, keyed by `(parent, name)`.
 *
 * `parent` is the inode id of the directory, not a path: renaming a directory then costs one
 * row instead of one per descendant.
 */
export interface Dent {
	parent: string
	name: string
	inode: string
	type: DentType
	/** Absolute path a `symlink` resolves to. Never set for the other kinds. */
	target?: string
}

/** One entry of `ls -l`, and the answer to `stat`. */
export interface FsStat extends Permitted {
	path: string
	name: string
	/** The inode, or a `virtual:` id for a path a provider renders. */
	inode: string
	type: DentType
	size: number
	mtime: number
	/** How many names point at this inode. A page shared with two chats has 3. */
	nlink: number
	/** Where a symlink points, already absolute. */
	target?: string
}

/** A file a mount provider renders on read, so nothing has to be stored for it. */
export interface ProviderEntry {
	name: string
	kind: InodeKind
	/** Content for `kind: 'file'`, when producing it costs less than deferring it. */
	text?: string
	/**
	 * Produce the content when someone reads the file.
	 *
	 * A projection that has to fold a chat's whole log, or render a page's markdown, is not worth
	 * doing for a *listing*: `ls` needs a name, a mode and a date, and the body may be megabytes.
	 * So a large rendered file states its size and defers its text, and the directory it lives in
	 * costs the same whether it holds one file or fifty.
	 */
	read?: () => Promise<string>
	/**
	 * Size in bytes for `ls -l`, when it is known without rendering.
	 *
	 * The log's own counter is exact (the writer counts the lines). A file that could only be
	 * sized by producing it reports `0`, which is what `/proc` reports for its own files: the
	 * column then says "not counted" rather than a wrong number.
	 */
	size?: number
	/** Overrides the mount's mode when a single file is stricter than its directory. */
	mode?: number
	/**
	 * When this file really last changed, for `ls -l` and `stat`.
	 *
	 * A rendered file has a modification time like any other — `/proc/version` changed when this
	 * build arrived, a chat's `transcript.md` when the chat did — so it is stated here rather than
	 * invented by the reader. Omitted (or `0`) means the file has no time to report, and the
	 * timestamp column says so instead of showing the moment it was read.
	 */
	at?: number
}

/**
 * One write to one inode.
 *
 * Append-only and separate from page versions on purpose: a page capture is a *document* the
 * user can see (two captures are two files), while this is undo history for a file the model
 * edited (`draft.md` v1 to v20) and the basis for a `diff` later.
 */
export interface FsRevision {
	inode: string
	/** 1 for the first write, counting up. */
	revision: number
	text: string
	size: number
	at: number
	by: FsIdentity
}
