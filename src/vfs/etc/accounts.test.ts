import { describe, expect, it } from 'vitest'
import {
	ACCOUNTS,
	accountOf,
	AGENTS_GID,
	GROUPS,
	GROUP_PATH,
	LM_UID,
	PASSWD_PATH,
	renderGroup,
	renderPasswd,
	USER_GID,
	USER_UID,
} from './accounts'
import { MOUNTS } from '../../vfs/mounts'

describe('the accounts', () => {
	it('writes passwd rows the way the file is read: seven fields, no password, no login', () => {
		const rows = renderPasswd().trimEnd().split('\n')
		expect(rows).toHaveLength(ACCOUNTS.length)
		for (const row of rows) {
			expect(row.split(':')).toHaveLength(7)
			expect(row).toMatch(/^[a-z]+:x:\d+:\d+:.*:\/[^:]+:\/usr\/sbin\/nologin$/)
		}
	})

	it('gives the panel and the agent one uid each, and neither of them root', () => {
		expect(accountOf('user')?.uid).toBe(USER_UID)
		expect(accountOf('lm')?.uid).toBe(LM_UID)
		expect(ACCOUNTS.map((account) => account.uid)).not.toContain(0)
		expect(new Set(ACCOUNTS.map((account) => account.uid)).size).toBe(ACCOUNTS.length)
	})

	it('says in the comment field that the agent is the default one', () => {
		expect(renderPasswd()).toContain('The default agent')
	})

	it('writes group rows with four fields, and the agent shares the agents group', () => {
		const rows = renderGroup().trimEnd().split('\n')
		for (const row of rows) expect(row.split(':')).toHaveLength(4)
		// A primary group is stated by the account's gid, never repeated as a member.
		expect(GROUPS.every((group) => group.members.length === 0)).toBe(true)
		expect(accountOf('lm')?.gid).toBe(AGENTS_GID)
		expect(GROUPS.map((group) => group.name)).toContain('agents')
	})

	it('names every owner and group the mount table uses', () => {
		const groups = new Set(GROUPS.map((group) => group.name))
		for (const mount of MOUNTS) {
			expect(accountOf(mount.owner), `${mount.path} is owned by ${mount.owner}`).toBeDefined()
			expect(groups.has(mount.group), `${mount.path} is in group ${mount.group}`).toBe(true)
		}
	})

	it('states a primary group that exists, so `ls -l` never names a gid', () => {
		const gids = new Set(GROUPS.map((group) => group.gid))
		for (const account of ACCOUNTS) expect(gids.has(account.gid), account.name).toBe(true)
		// The quarantine is `user:user`, which is why a group and an account share a name.
		expect(GROUPS.find((group) => group.name === 'user')?.gid).toBe(USER_GID)
	})

	it('sits at the paths the standard puts them at', () => {
		expect(PASSWD_PATH).toBe('/etc/passwd')
		expect(GROUP_PATH).toBe('/etc/group')
	})
})
