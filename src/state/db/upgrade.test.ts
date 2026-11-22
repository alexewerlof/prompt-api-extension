// @vitest-environment node

import { describe, expect, it } from 'vitest'
import { applyUpgrade, type SchemaHost } from './open'

/**
 * The upgrade decision, which is the difference between a new build and a lost provider.
 *
 * The reported bug: after an update the user's configured model provider was gone, and adding it
 * back in Settings did not help the side panel. The first half was this — a version bump deleted
 * every store, settings included, because the "no migration" rule rebuilt the database for *any*
 * change. A new store is additive and keeps what is there; only a declared breaking version may
 * throw rows away.
 *
 * These tests use a fake of the three members the upgrade touches, so they run in the same node
 * environment as the rest of the suite and do not need a real IndexedDB.
 */

/** A stand-in for an upgrade transaction that records what happens to it. */
function fakeDatabase(existing: string[]): SchemaHost & { deleted: string[]; created: string[] } {
	const stores = new Set(existing)
	const deleted: string[] = []
	const created: string[] = []
	const handle = {
		objectStoreNames: {
			get length() {
				return stores.size
			},
			contains(name: string) {
				return stores.has(name)
			},
			[Symbol.iterator]: () => stores[Symbol.iterator](),
		},
		createObjectStore(name: string) {
			created.push(name)
			stores.add(name)
			return { createIndex: () => ({}) }
		},
		deleteObjectStore(name: string) {
			deleted.push(name)
			stores.delete(name)
		},
		deleted,
		created,
	}
	return handle as unknown as SchemaHost & { deleted: string[]; created: string[] }
}

/** The stores a build before the `runs` store had. */
const BEFORE_RUNS = ['chats', 'events', 'settings', 'queues', 'pages', 'inodes', 'dents', 'revisions', 'meta']

describe('the database upgrade', () => {
	it('adds a new store to an older database without deleting anything', () => {
		const db = fakeDatabase(BEFORE_RUNS)
		applyUpgrade(db, 11)
		expect(db.deleted).toEqual([])
		expect(db.created).toEqual(['runs'])
		expect(db.objectStoreNames.contains('settings')).toBe(true)
	})

	it('leaves a database that already has every store completely alone', () => {
		const db = fakeDatabase([...BEFORE_RUNS, 'runs'])
		applyUpgrade(db, 12)
		expect(db.deleted).toEqual([])
		expect(db.created).toEqual([])
	})

	it('creates every store on a brand-new database', () => {
		const db = fakeDatabase([])
		applyUpgrade(db, 0)
		expect(db.deleted).toEqual([])
		expect(new Set(db.created)).toEqual(new Set([...BEFORE_RUNS, 'runs']))
	})
})
