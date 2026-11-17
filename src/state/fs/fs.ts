import { FsError } from '../../core/fs/errors'
import { sortEntries } from '../../core/fs/listing'
import {
	canExecute,
	canRead,
	canWrite,
	LM_ACCESS,
	MODE_DIR,
	MODE_DIR_PRIVATE,
	MODE_DIR_SCRATCH,
	MODE_DIR_SHARED,
	MODE_FILE,
	MODE_LINK,
	USER_ACCESS,
	type FsAccess,
} from '../../core/fs/mode'
import {
	chatDirectory,
	chatSegment,
	CHAT_ROOT,
	findMount,
	HOME,
	isMountAncestor,
	MEMORY_DIR,
	MOUNTS,
	PAGE_LIBRARY,
	ROOT_MOUNT,
	SCRATCH,
	SKILLS_DIR,
	XDG_CONFIG,
	XDG_DATA,
	type Mount,
} from '../../core/fs/mounts'
import { basename, dirname, normalizePath, pathSegments, resolvePath } from '../../core/fs/path'
import { FS_GROUP, type Dent, type FsStat, type Inode, type ProviderEntry } from '../../core/fs/types'
import { createId, now } from '../../core/util'
import { filesystemContext, providerEntries } from './providers'
import * as store from './store'

/**
 * The filesystem.
 *
 * Everything above this layer — the file tools, the shell, the page capture path — goes through
 * these functions, so path resolution, the permission check and the POSIX error text exist once.
 * Reads consult a mount's provider first and the stored tree second, which is what lets a
 * rendered file (`transcript.md`, `/etc/providers.md`) sit in the same directory as real ones.
 */

/** The inode every walk starts from. Its id is fixed so the tree can be rebuilt from nothing. */
export const ROOT_INODE = 'ino_root'

/** A symlink chain longer than this is a loop, not a path. */
const MAX_SYMLINK_HOPS = 8

/** One file may not exceed this; a bigger one is not something a prompt can read anyway. */
export const MAX_FILE_CHARS = 2_000_000

/** The directory relative paths resolve against: the open chat, or the scratchpad before one exists. */
export function defaultCwd(): string {
	const id = filesystemContext().conversationId
	return id ? chatDirectory(id) : SCRATCH
}

/* --------------------------------------------------------------- resolution */

interface Target {
	path: string
	mount: Mount
}

async function resolveTarget(input: string, cwd: string): Promise<Target> {
	const path = resolvePath(input, cwd, HOME)
	const mount = findMount(path) ?? ROOT_MOUNT
	return { path, mount }
}

interface Lookup {
	inode: Inode
	dent?: Dent
}

/**
 * Walk the stored tree to the inode a path names, following symlinks.
 *
 * `x` is required on every directory on the way, which is what POSIX means by search
 * permission: a file without `r` can still be `stat`ed, but a directory without `x` cannot be
 * entered at all.
 */
async function lookupInode(path: string, access: FsAccess, hops = 0): Promise<Lookup> {
	await store.ensureLoaded()
	const segments = pathSegments(path)
	let inode = store.getInode(ROOT_INODE)
	if (!inode) throw new FsError('ENOENT', '/')

	let dent: Dent | undefined
	for (const [index, name] of segments.entries()) {
		if (inode.kind !== 'dir') throw new FsError('ENOTDIR', path)
		if (!canExecute(inode, access)) throw new FsError('EACCES', path)

		const next = store.getDent(inode.id, name)
		if (!next) throw new FsError('ENOENT', path)

		if (next.type === 'symlink') {
			if (hops >= MAX_SYMLINK_HOPS) throw new FsError('ELOOP', path)
			const target = next.target ?? ''
			const parentPath = `/${segments.slice(0, index).join('/')}`
			const base = target.startsWith('/') ? normalizePath(target) : normalizePath(`${parentPath}/${target}`)
			const rest = segments.slice(index + 1).join('/')
			return lookupInode(rest ? `${base}/${rest}` : base, access, hops + 1)
		}

		const child = store.getInode(next.inode)
		if (!child) throw new FsError('ENOENT', path)
		inode = child
		dent = next
	}
	return { inode, dent }
}

async function tryLookup(path: string, access: FsAccess): Promise<Lookup | undefined> {
	try {
		return await lookupInode(path, access)
	} catch {
		return undefined
	}
}

/** The entry a mount renders for `path`, if it renders one. */
async function providerEntry(mount: Mount, path: string): Promise<ProviderEntry | undefined> {
	if (!mount.provider || path === '/') return undefined
	const entries = await providerEntries(mount.provider, dirname(path))
	return entries.find((entry) => entry.name === basename(path))
}

/* --------------------------------------------------------------- statistics */

function statOfInode(path: string, inode: Inode, dent?: Dent): FsStat {
	return {
		path,
		name: basename(path),
		inode: inode.id,
		type: dent?.type ?? (inode.kind === 'dir' ? 'dir' : 'file'),
		mode: inode.mode,
		owner: inode.owner,
		group: inode.group,
		size: inode.size,
		mtime: inode.updatedAt,
		nlink: store.dentCount(inode.id),
	}
}

/** A symlink is a name, not a stored file: its size is its target and its mode is always 0777. */
function statOfSymlink(path: string, dent: Dent): FsStat {
	return {
		path,
		name: basename(path),
		inode: dent.inode,
		type: 'symlink',
		mode: MODE_LINK,
		owner: 'user',
		group: FS_GROUP,
		size: dent.target?.length ?? 0,
		mtime: 0,
		nlink: 1,
		target: dent.target,
	}
}

function statOfProvider(mount: Mount, path: string, entry: ProviderEntry): FsStat {
	return {
		path,
		name: basename(path),
		inode: `virtual:${path}`,
		type: entry.kind,
		mode: entry.mode ?? mount.mode,
		owner: mount.owner,
		group: mount.group,
		size: entry.text?.length ?? 0,
		// The entry's own time, never the moment of the read: a rendered file that is stamped
		// with `now()` on every listing reports a change that did not happen, and two files
		// rendered in one listing would claim to have changed at the same instant.
		mtime: entry.at ?? 0,
		nlink: 1,
	}
}

/* -------------------------------------------------------------------- reads */

export async function statPath(input: string, access: FsAccess = LM_ACCESS, cwd = defaultCwd()): Promise<FsStat> {
	const { path, mount } = await resolveTarget(input, cwd)
	await store.ensureLoaded()

	if (path === '/') {
		const root = store.getInode(ROOT_INODE)
		if (!root) throw new FsError('ENOENT', path)
		return statOfInode(path, root)
	}

	const rendered = await providerEntry(mount, path)
	if (rendered) return statOfProvider(mount, path, rendered)
	if (mount.kind === 'virtual' && !mount.provider) throw new FsError('ENOENT', path)

	const { inode, dent } = await lookupInode(path, access)
	return statOfInode(path, inode, dent)
}

export async function pathExists(input: string, access: FsAccess = LM_ACCESS, cwd = defaultCwd()): Promise<boolean> {
	try {
		await statPath(input, access, cwd)
		return true
	} catch {
		return false
	}
}

export interface ListOptions {
	/**
	 * Include dot entries. A tool never wants them — they are the app's own bookkeeping — but
	 * the file explorer is a diagnostic view and has to show `.incoming`.
	 */
	hidden?: boolean
}

/**
 * The entries of a directory: what the mount renders, plus what is stored.
 *
 * A rendered entry wins on a name collision, so a virtual file can never be shadowed by a stale
 * row. Dot entries are hidden, which is what keeps the capture quarantine out of a tool's
 * listing while leaving it visible to the explorer that has to show it.
 */
export async function listPath(
	input: string,
	access: FsAccess = LM_ACCESS,
	cwd = defaultCwd(),
	options: ListOptions = {},
): Promise<FsStat[]> {
	const { path, mount } = await resolveTarget(input, cwd)
	await store.ensureLoaded()

	const target = await statPath(path, access, cwd)
	if (target.type !== 'dir') throw new FsError('ENOTDIR', path)
	if (!canRead(target, access)) throw new FsError('EACCES', path)

	const entries = new Map<string, FsStat>()
	const found = await tryLookup(path, access)
	if (found) {
		for (const dent of store.childrenOf(found.inode.id)) {
			const childPath = path === '/' ? `/${dent.name}` : `${path}/${dent.name}`
			if (dent.type === 'symlink') {
				entries.set(dent.name, statOfSymlink(childPath, dent))
				continue
			}
			const inode = store.getInode(dent.inode)
			if (inode) entries.set(dent.name, statOfInode(childPath, inode, dent))
		}
	}

	if (mount.provider) {
		for (const entry of await providerEntries(mount.provider, path)) {
			const childPath = path === '/' ? `/${entry.name}` : `${path}/${entry.name}`
			entries.set(entry.name, statOfProvider(mount, childPath, entry))
		}
	}

	return sortEntries([...entries.values()].filter((entry) => options.hidden || !entry.name.startsWith('.')))
}

export async function readText(input: string, access: FsAccess = LM_ACCESS, cwd = defaultCwd()): Promise<string> {
	const { path, mount } = await resolveTarget(input, cwd)
	await store.ensureLoaded()

	const rendered = await providerEntry(mount, path)
	if (rendered) {
		if (rendered.kind === 'dir') throw new FsError('EISDIR', path)
		if (!canRead(statOfProvider(mount, path, rendered), access)) throw new FsError('EACCES', path)
		return rendered.text ?? ''
	}

	const { inode } = await lookupInode(path, access)
	if (inode.kind === 'dir') throw new FsError('EISDIR', path)
	if (!canRead(inode, access)) throw new FsError('EACCES', path)
	return inode.text ?? ''
}

/* ------------------------------------------------------------------- writes */

export interface WriteOptions {
	/** Defaults to 0640, the mode of a document this app writes. */
	mode?: number
	/** Where the content came from, for display: `capture`, `memory`, `model`. */
	origin?: string
}

/**
 * A write is allowed only in a stored mount, and never onto a rendered path.
 *
 * A provider does not make its whole mount read-only: `/var/chats` renders `index.md` and still
 * holds real chat directories, so the check is per path, not per mount.
 */
async function assertWritable(mount: Mount, path: string): Promise<void> {
	if (mount.kind !== 'real') throw new FsError('EACCES', path)
	if (await providerEntry(mount, path)) throw new FsError('EACCES', path)
}

async function rewrite(inode: Inode, text: string, access: FsAccess): Promise<Inode> {
	const next: Inode = { ...inode, text, size: text.length, updatedAt: now(), revision: inode.revision + 1 }
	await store.appendRevision(inode.id, text, access.identity, next.revision)
	await store.putInode(next)
	return next
}

export async function writeText(
	input: string,
	text: string,
	access: FsAccess = LM_ACCESS,
	cwd = defaultCwd(),
	options: WriteOptions = {},
): Promise<FsStat> {
	if (text.length > MAX_FILE_CHARS) throw new FsError('ENOSPC', input)
	const { path, mount } = await resolveTarget(input, cwd)
	await assertWritable(mount, path)
	await store.ensureLoaded()

	const existing = await tryLookup(path, access)
	if (existing) {
		if (existing.inode.kind === 'dir') throw new FsError('EISDIR', path)
		if (!canWrite(existing.inode, access)) throw new FsError('EACCES', path)
		const next = await rewrite(existing.inode, text, access)
		return statOfInode(path, next, existing.dent)
	}

	const parent = await lookupInode(dirname(path), access)
	if (parent.inode.kind !== 'dir') throw new FsError('ENOTDIR', path)
	if (!canWrite(parent.inode, access)) throw new FsError('EACCES', path)

	const name = basename(path)
	const inode: Inode = {
		id: createId('ino'),
		kind: 'file',
		owner: access.identity,
		group: mount.group,
		mode: options.mode ?? MODE_FILE,
		createdAt: now(),
		updatedAt: now(),
		size: text.length,
		text,
		origin: options.origin,
		revision: 1,
	}
	await store.appendRevision(inode.id, text, access.identity, 1)
	await store.putInode(inode)
	const dent: Dent = { parent: parent.inode.id, name, inode: inode.id, type: 'file' }
	await store.putDent(dent)
	return statOfInode(path, inode, dent)
}

export interface DirectoryOptions {
	mode?: number
	group?: string
	owner?: 'user' | 'lm'
	recursive?: boolean
}

export async function makeDirectory(
	input: string,
	access: FsAccess = LM_ACCESS,
	cwd = defaultCwd(),
	options: DirectoryOptions = {},
): Promise<FsStat> {
	const { path, mount } = await resolveTarget(input, cwd)
	await assertWritable(mount, path)
	await store.ensureLoaded()

	const existing = await tryLookup(path, access)
	if (existing) {
		if (existing.inode.kind !== 'dir') throw new FsError('EEXIST', path)
		return statOfInode(path, existing.inode, existing.dent)
	}

	const parentPath = dirname(path)
	if (options.recursive && !(await pathExists(parentPath, access, cwd))) {
		await makeDirectory(parentPath, access, cwd, { ...options, recursive: true })
	}
	const parent = await lookupInode(parentPath, access)
	if (parent.inode.kind !== 'dir') throw new FsError('ENOTDIR', path)
	if (!canWrite(parent.inode, access)) throw new FsError('EACCES', path)

	const inode: Inode = {
		id: createId('ino'),
		kind: 'dir',
		owner: options.owner ?? access.identity,
		group: options.group ?? mount.group,
		mode: options.mode ?? MODE_DIR,
		createdAt: now(),
		updatedAt: now(),
		size: 0,
		revision: 0,
	}
	await store.putInode(inode)
	const dent: Dent = { parent: parent.inode.id, name: basename(path), inode: inode.id, type: 'dir' }
	await store.putDent(dent)
	return statOfInode(path, inode, dent)
}

/** A symlink is a dent with a target, not a file: it costs no content and follows on read. */
export async function createSymlink(
	input: string,
	target: string,
	access: FsAccess = LM_ACCESS,
	cwd = defaultCwd(),
): Promise<FsStat> {
	const { path, mount } = await resolveTarget(input, cwd)
	await assertWritable(mount, path)
	await store.ensureLoaded()
	if (await pathExists(path, access, cwd)) throw new FsError('EEXIST', path)

	const parent = await lookupInode(dirname(path), access)
	if (parent.inode.kind !== 'dir') throw new FsError('ENOTDIR', path)
	if (!canWrite(parent.inode, access)) throw new FsError('EACCES', path)

	const dent: Dent = {
		parent: parent.inode.id,
		name: basename(path),
		inode: createId('link'),
		type: 'symlink',
		target,
	}
	await store.putDent(dent)
	return statOfSymlink(path, dent)
}

/**
 * Another name for an existing file.
 *
 * The same inode under a second dent, which is what makes a page shared by several chats one
 * file rather than several copies: an edit through either name is visible through both, and the
 * link count in `ls -l` says how many names there are.
 */
export async function createHardLink(
	input: string,
	existing: string,
	access: FsAccess = LM_ACCESS,
	cwd = defaultCwd(),
): Promise<FsStat> {
	await store.ensureLoaded()
	const source = await resolveTarget(existing, cwd)
	const { inode } = await lookupInode(source.path, access)
	if (inode.kind === 'dir') throw new FsError('EACCES', source.path)

	const { path, mount } = await resolveTarget(input, cwd)
	await assertWritable(mount, path)
	if (await pathExists(path, access, cwd)) throw new FsError('EEXIST', path)

	const parent = await lookupInode(dirname(path), access)
	if (parent.inode.kind !== 'dir') throw new FsError('ENOTDIR', path)
	if (!canWrite(parent.inode, access)) throw new FsError('EACCES', path)

	const dent: Dent = { parent: parent.inode.id, name: basename(path), inode: inode.id, type: 'file' }
	await store.putDent(dent)
	return statOfInode(path, inode, dent)
}

export async function removePath(
	input: string,
	access: FsAccess = LM_ACCESS,
	cwd = defaultCwd(),
	options: { recursive?: boolean } = {},
): Promise<void> {
	const { path, mount } = await resolveTarget(input, cwd)
	await assertWritable(mount, path)
	if (path === mount.path) throw new FsError('EACCES', path)
	// A directory above a mount point is the tree's spine: removing it would take the mounts with
	// it, and the next boot would rebuild it empty.
	if (isMountAncestor(path)) throw new FsError('EACCES', path)
	await store.ensureLoaded()

	const parent = await lookupInode(dirname(path), access)
	if (parent.inode.kind !== 'dir') throw new FsError('ENOTDIR', path)
	if (!canWrite(parent.inode, access)) throw new FsError('EACCES', path)

	/**
	 * Resolve the name, not the thing it points at.
	 *
	 * `removePath` is `unlink`, and `unlink` removes the link: following it first would delete the
	 * library file behind a page handle and leave the handle dangling, which is the opposite of
	 * what "remove this page from the chat" means.
	 */
	const dent = store.getDent(parent.inode.id, basename(path))
	if (!dent) throw new FsError('ENOENT', path)

	if (dent.type === 'symlink') {
		await store.removeDent(parent.inode.id, dent.name)
		return
	}

	const inode = store.getInode(dent.inode)
	if (!inode) throw new FsError('ENOENT', path)

	if (inode.kind === 'dir') {
		const children = store.childrenOf(inode.id)
		if (children.length > 0 && !options.recursive) throw new FsError('ENOTEMPTY', path)
		for (const child of children) {
			await removePath(`${path}/${child.name}`, access, cwd, options)
		}
	}

	if (dent) await store.removeDent(parent.inode.id, dent.name)
	if (store.dentCount(inode.id) === 0) await store.removeInode(inode.id)
}

/* -------------------------------------------------------------- bootstrap */

interface TreeEntry {
	path: string
	mode?: number
	group?: string
}

/**
 * The tree every install has, created once.
 *
 * Mount points are created as real directories even when a provider renders their contents:
 * they need an inode to hold children, and an empty directory plus a rendered file is exactly
 * what `/usr/share` and `/etc/local-browser-ai` are.
 *
 * The user's data follows XDG: configuration under `.config`, app data under `.local/share`.
 * Both are dot-directories, so `ls ~` does not show them — that is the convention, and
 * `/proc/mounts` is where the model learns the full paths.
 */
const STANDARD_TREE: readonly TreeEntry[] = [
	{ path: '/etc', mode: 0o550 },
	{ path: '/etc/local-browser-ai', mode: 0o550 },
	{ path: '/home', mode: 0o550 },
	{ path: HOME },
	{ path: `${HOME}/Documents` },
	{ path: `${HOME}/.config`, mode: MODE_DIR },
	{ path: XDG_CONFIG, mode: MODE_DIR },
	{ path: `${HOME}/.local`, mode: MODE_DIR },
	{ path: `${HOME}/.local/share`, mode: MODE_DIR },
	{ path: XDG_DATA, mode: MODE_DIR },
	{ path: MEMORY_DIR, mode: MODE_DIR_SHARED },
	{ path: SKILLS_DIR },
	{ path: PAGE_LIBRARY },
	{ path: `${PAGE_LIBRARY}/.incoming`, mode: MODE_DIR_PRIVATE, group: 'user' },
	{ path: '/proc', mode: 0o550 },
	{ path: '/usr', mode: 0o550 },
	{ path: '/usr/share', mode: 0o550 },
	{ path: '/usr/share/doc', mode: 0o550 },
	{ path: '/usr/share/doc/local-browser-ai', mode: 0o550 },
	{ path: SCRATCH, mode: MODE_DIR_SCRATCH },
	{ path: '/var', mode: 0o550 },
	{ path: '/var/chats', mode: 0o550 },
]

/** Create a directory and any missing parents, owned by the user. Idempotent. */
async function ensureDirectory(entry: TreeEntry): Promise<void> {
	await store.ensureLoaded()
	let parent = store.getInode(ROOT_INODE)
	if (!parent) throw new FsError('ENOENT', '/')

	const segments = pathSegments(entry.path)
	for (const [index, name] of segments.entries()) {
		const existing = store.getDent(parent.id, name)
		if (existing) {
			const inode = store.getInode(existing.inode)
			if (!inode || inode.kind !== 'dir') throw new FsError('ENOTDIR', entry.path)
			parent = inode
			continue
		}
		const last = index === segments.length - 1
		const inode: Inode = {
			id: createId('ino'),
			kind: 'dir',
			owner: 'user',
			group: last ? (entry.group ?? FS_GROUP) : FS_GROUP,
			mode: last ? (entry.mode ?? MODE_DIR) : MODE_DIR,
			createdAt: now(),
			updatedAt: now(),
			size: 0,
			revision: 0,
		}
		await store.putInode(inode)
		await store.putDent({ parent: parent.id, name, inode: inode.id, type: 'dir' })
		parent = inode
	}
}

/**
 * Empty a directory, keeping the directory itself.
 *
 * Used for `/tmp`, whose whole contract is that nothing in it survives a start: a scratch file
 * that outlived a browser restart would be worse than one that vanished, because the model and
 * the user would both assume it was kept on purpose.
 */
async function clearDirectory(path: string): Promise<void> {
	await store.ensureLoaded()
	const found = await tryLookup(path, USER_ACCESS)
	if (!found) return
	for (const dent of store.childrenOf(found.inode.id)) {
		try {
			await removePath(`${path}/${dent.name}`, USER_ACCESS, path, { recursive: true })
		} catch {
			// One stubborn entry must not stop the rest from being cleared.
		}
	}
}

/**
 * Directories a previous version created and this one does not.
 *
 * A retired directory left behind would read as a mount point that exists and holds nothing, so
 * it is removed — but only when it is empty, and never recursively: if the user put something
 * there, it is theirs.
 */
const RETIRED_TREE: readonly string[] = ['/proc/tab']

/** Remove a directory this app created and no longer uses. A failure is not worth reporting. */
async function retireDirectory(path: string): Promise<void> {
	try {
		if (!(await pathExists(path, USER_ACCESS))) return
		if ((await listPath(path, USER_ACCESS)).length > 0) return
		await removePath(path, USER_ACCESS)
	} catch {
		// Leftovers are cosmetic; a failed cleanup must not stop the boot.
	}
}

/**
 * Rename chat directories that were created while their name was the raw id.
 *
 * A chat directory is named by the id's path segment, which drops the `chat_` prefix, so an
 * existing `/var/chats/chat_abc` has to become `/var/chats/abc` or the same chat would answer to
 * two paths. A rename is one dent replaced by another pointing at the same inode, so the
 * contents move with it and nothing is copied.
 */
async function adoptLegacyChatDirectories(): Promise<void> {
	await store.ensureLoaded()
	const chatRoot = await tryLookup(CHAT_ROOT, USER_ACCESS)
	if (!chatRoot) return

	for (const dent of store.childrenOf(chatRoot.inode.id)) {
		if (dent.type !== 'dir' || !dent.name.startsWith('chat_')) continue
		const clean = chatSegment(dent.name)
		// A chat already at its clean name keeps it; the prefixed row is then a second chat,
		// which cannot happen from `createId` but must not be merged if it did.
		if (clean === dent.name || store.getDent(chatRoot.inode.id, clean)) continue
		try {
			await store.putDent({ parent: chatRoot.inode.id, name: clean, inode: dent.inode, type: 'dir' })
			await store.removeDent(chatRoot.inode.id, dent.name)
		} catch {
			// Leave the old name in place rather than half-moving a chat.
		}
	}
}

/**
 * Prepare the filesystem for use. Runs on every boot and is idempotent: the root inode is
 * created once, and every directory that should exist is created if it is missing.
 */
export async function initFilesystem(): Promise<void> {
	await store.ensureLoaded()
	if (!store.getInode(ROOT_INODE)) {
		await store.putInode({
			id: ROOT_INODE,
			kind: 'dir',
			owner: 'user',
			group: FS_GROUP,
			mode: MODE_DIR,
			createdAt: now(),
			updatedAt: now(),
			size: 0,
			revision: 0,
		})
	}
	for (const entry of STANDARD_TREE) await ensureDirectory(entry)
	for (const path of RETIRED_TREE) await retireDirectory(path)
	await adoptLegacyChatDirectories()
	// The start of a browser session is this app's boot: scratch does not survive it.
	await clearDirectory(SCRATCH)
}

/**
 * Create one chat's directory: `pages/` for its page handles and `memory/` for its own layer.
 *
 * Called when a chat is opened, because a chat that is never opened needs no directory and a
 * deleted chat should take its files with it.
 */
export async function ensureChatDirectory(conversationId: string): Promise<string> {
	await initFilesystem()
	const dir = chatDirectory(conversationId)
	await ensureDirectory({ path: dir, mode: MODE_DIR_SHARED })
	await ensureDirectory({ path: `${dir}/pages` })
	await ensureDirectory({ path: `${dir}/memory`, mode: MODE_DIR_SHARED })
	return dir
}

/* ------------------------------------------------------------------- housekeeping */

/** Every mount point, for a caller that wants to show the layout. */
export function mountPaths(): string[] {
	return MOUNTS.map((mount) => mount.path)
}
