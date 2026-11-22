import { HOME } from '../../core/fs/locations'
import { FS_GROUP } from '../../core/fs/types'

/**
 * The accounts and the groups, in the shape `/etc/passwd` and `/etc/group` have.
 *
 * A mode names an owner and a group, and `ls -l` prints those names on every row, so the tree
 * needs the two standard files that say what the names are — otherwise a model reads `lm:agents`
 * and has to guess. The files are the answer to "who else can reach this", which is exactly the
 * question a permission column cannot answer on its own.
 *
 * Nothing here grants anything: the modes do that. And no uid 0 row is written, because `user` is
 * not root in the Unix sense — it is the browser's own surface, which is never checked against a
 * mode at all. Writing `root:x:0:0` would claim a privilege the sandbox does not have.
 *
 * The gids are distinct from the uids on purpose: every account's primary group is a group of
 * its own, as on a distro. `user`'s is the group the quarantine belongs to, and `agents` is the
 * one every agent shares, so a mode can say "the agents, and nobody else".
 */

/** One `/etc/passwd` row, before it is written in seven colon-separated fields. */
export interface Account {
	name: string
	/** The comment field: who the account really is, in words. */
	gecos: string
	uid: number
	gid: number
	home: string
	shell: string
}

/** One `/etc/group` row. */
export interface GroupAccount {
	name: string
	gid: number
	/** Supplementary members. A primary group is stated by the account's gid, never here. */
	members: readonly string[]
}

export const USER_UID = 1000
export const LM_UID = 1001
export const AGENTS_GID = 1000
export const USER_GID = 1001

/**
 * Both accounts, by the names the owner column uses.
 *
 * `~` resolves to `/home/user` for every reader, so `lm`'s home is stated as the same path
 * rather than a second convention the model would have to learn.
 */
export const ACCOUNTS: readonly Account[] = [
	{
		name: 'user',
		gecos: 'The user of this browser',
		uid: USER_UID,
		gid: USER_GID,
		home: HOME,
		shell: '/usr/sbin/nologin',
	},
	{
		name: 'lm',
		gecos: 'The default agent (a local model)',
		uid: LM_UID,
		gid: AGENTS_GID,
		home: HOME,
		shell: '/usr/sbin/nologin',
	},
]

/**
 * The groups the mount table names.
 *
 * `agents` is the shared group of every agent — one today, more later — and `user` exists because
 * the capture quarantine is `user:user`. Neither lists a member: a primary group is stated by the
 * account's own gid, and repeating it here is not what the file means.
 */
export const GROUPS: readonly GroupAccount[] = [
	{ name: FS_GROUP, gid: AGENTS_GID, members: [] },
	{ name: 'user', gid: USER_GID, members: [] },
]

/** The account with this name, for tests and for anything that has to name a uid. */
export function accountOf(name: string): Account | undefined {
	return ACCOUNTS.find((account) => account.name === name)
}

/** `name:x:uid:gid:comment:home:shell` per line. `x` is the password, which is never set. */
export function renderPasswd(accounts: readonly Account[] = ACCOUNTS): string {
	const rows = accounts.map((account) =>
		[account.name, 'x', account.uid, account.gid, account.gecos, account.home, account.shell].join(':'),
	)
	return `${rows.join('\n')}\n`
}

/** `name:x:gid:members` per line. */
export function renderGroup(groups: readonly GroupAccount[] = GROUPS): string {
	const rows = groups.map((group) => [group.name, 'x', group.gid, group.members.join(',')].join(':'))
	return `${rows.join('\n')}\n`
}

/** Where the two files live. `/etc` is the mount that renders them. */
export const PASSWD_PATH = '/etc/passwd'
export const GROUP_PATH = '/etc/group'
