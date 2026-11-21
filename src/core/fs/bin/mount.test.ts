import { describe, expect, it } from 'vitest'
import { MOUNTS, isWritableMountPoint, mountFstype } from '../mounts'
import { mount } from './mount'
import { testContext } from './testing-context'

const ctx = testContext({})

/** The row for one mount point, so a test can read a single line. */
function row(lines: string[], path: string): string {
	const found = lines.find((line) => line.startsWith(`local-browser-ai on ${path} `))
	if (found === undefined) throw new Error(`no row for ${path} in:\n${lines.join('\n')}`)
	return found
}

describe('mount', () => {
	it('prints one row per mount, in table order and in mount’s own shape', async () => {
		const result = await mount.run(['mount'], ctx)
		const lines = result.text.split('\n')
		expect(result.status).toBe(0)
		expect(lines).toHaveLength(MOUNTS.length)
		expect(lines.map((line) => line.split(' ')[2])).toEqual(MOUNTS.map((entry) => entry.path))

		// device on mount-point type fstype (options) — what the directory holds
		expect(row(lines, '/etc')).toMatch(
			/^local-browser-ai on \/etc type render \((ro|ro,shared)\) — Who the accounts/,
		)
		// The shell's own commands are a place, not a second schema: `ls /bin` is the listing.
		expect(row(lines, '/bin')).toBe(
			'local-browser-ai on /bin type render (ro) — The shell commands you can run. One file per command.',
		)
	})

	it('reports what the model may do, not what the filesystem is', async () => {
		const lines = (await mount.run(['mount'], ctx)).text.split('\n')

		// Read-only without a write bit for group agents: the accounts, the browser state, the chats.
		for (const path of ['/etc', '/proc', '/var/chats', '/home/user']) {
			expect(row(lines, path), path).toContain('(ro')
		}

		// Memory and the scratchpad are the two places a write needs no grant. Memory stores its
		// notes in the database, so it says `idb` where `/tmp` says `session`.
		expect(row(lines, '/home/user/memory')).toBe(
			'local-browser-ai on /home/user/memory type idb (rw,shared) — Your notes, shared by every chat. One file per note; the model writes one with remember.',
		)
		expect(isWritableMountPoint('/home/user/memory')).toBe(true)
	})

	it('says which mounts share one store and which the browser forgets', async () => {
		const lines = (await mount.run(['mount'], ctx)).text.split('\n')
		// `session` is its own type: how long a place remembers something is the first thing
		// this column is read for, and `/tmp` is the row where that answer is not `idb`.
		expect(row(lines, '/tmp')).toBe(
			'local-browser-ai on /tmp type session (rw,shared,cleared-on-start) — Scratch. Gone when the browser restarts or the extension is reloaded.',
		)
		// `/proc` is a kernel filesystem by name and renders everything it lists.
		expect(row(lines, '/proc')).toContain(' type proc (ro) ')
		expect(mountFstype(MOUNTS.find((entry) => entry.path === '/proc')!)).toBe('proc')
	})

	it('keeps each row’s note, because the note is the only description of a directory left', async () => {
		const lines = (await mount.run(['mount'], ctx)).text.split('\n')
		for (const entry of MOUNTS) expect(row(lines, entry.path)).toContain(entry.note)
	})

	it('refuses an argument, since the listing is the whole command', async () => {
		const result = await mount.run(['mount', '-l'], ctx)
		expect(result.status).toBe(2)
		expect(result.text).toContain('takes no arguments')
		expect(result.text).toContain('usage: mount')
	})
})
