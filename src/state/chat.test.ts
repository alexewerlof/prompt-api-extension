// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage, Conversation, PageSnapshot } from '../core/types'
import { freezePage } from '../core/context/page-block'
import { defaultSettings } from '../core/settings'
import { createId } from '../core/util'
import {
	appendPage,
	commit,
	compactNow,
	conversationStore,
	createConversation,
	dismissInterrupted,
	ensureChatId,
	flushPersistence,
	interruptedStore,
	newChat,
	PENDING_CHAT_ID,
	openConversation,
	queuePausedStore,
	restoreLastConversation,
	resumeQueue,
	runLimitStore,
	runStore,
	takeOverChat,
} from './chat'
import {
	clearConversations,
	deleteConversation,
	listChatFootprints,
	listConversations,
	loadPages,
	savePage,
} from './database'
import { loadChatHeader, writeChatLog } from './db/chats'
import { readRun, writeRun } from './db/runs'
import { chatLockStore } from './chat-claim'
import { clearOpenChatId, readOpenChatId, writeOpenChatId } from './panel-state'
import { bindPages, pagesStore } from './pages'
import { bindPageAccessDismiss } from './browser'
import { bindQueue, enqueuePrompt, queueStore, removeQueuedPrompt } from './queue'
import { settingsStore } from './settings'
import { statPath } from './fs/fs'
import { chatDirectory } from '../core/fs/locations'
import { USER_ACCESS } from '../core/fs/mode'

function message(text: string, createdAt: number): ChatMessage {
	return {
		id: createId('msg'),
		role: 'user',
		parts: [{ type: 'text', text }],
		createdAt,
		status: 'complete',
	}
}

function savedChat(title: string, messages: ChatMessage[], updatedAt?: number): Conversation {
	const conversation = createConversation(null, createId('chat'))
	conversation.title = title
	conversation.messages = messages
	if (updatedAt !== undefined) conversation.updatedAt = updatedAt
	return conversation
}

describe('a chat switch', () => {
	beforeEach(async () => {
		await flushPersistence()
		await clearConversations()
		commit(createConversation(null, createId('chat')))
	})

	afterEach(() => {
		// The binding outlives a test, so leave a no-op rather than a spy that keeps counting.
		bindPageAccessDismiss(async () => {})
	})

	it('withdraws a page-access question, which names a page of the chat that was on screen', async () => {
		// "This page is already in this chat as p1. Replace it or add a copy?" is a question about
		// one chat: after New chat, p1 names a page nobody can see, and Continue would add the page
		// to the wrong conversation. Left open it is a dialog the user has to dismiss by hand.
		const dismiss = vi.fn(async () => {})
		bindPageAccessDismiss(dismiss)

		await newChat()

		expect(dismiss).toHaveBeenCalledTimes(1)
	})

	it('withdraws it when an older chat is opened too', async () => {
		const stored = savedChat('Earlier chat', [message('hello', 1_000)])
		await writeChatLog(stored)
		const dismiss = vi.fn(async () => {})
		bindPageAccessDismiss(dismiss)

		await openConversation(stored.id)

		expect(dismiss).toHaveBeenCalledTimes(1)
	})
})

describe('openConversation', () => {
	beforeEach(async () => {
		await flushPersistence()
		await clearConversations()
		commit(createConversation(null, createId('chat')))
	})
	it('loads the saved transcript into the panel', async () => {
		const stored = savedChat('Earlier chat', [message('hello', 1_000)])
		await writeChatLog(stored)

		await openConversation(stored.id)

		expect(conversationStore.get().id).toBe(stored.id)
		expect(conversationStore.get().title).toBe('Earlier chat')
		expect(conversationStore.get().messages).toHaveLength(1)
	})

	it('keeps the chat that was open in history', async () => {
		const stored = savedChat('Earlier chat', [message('hello', 1_000)])
		await writeChatLog(stored)

		const live = savedChat('Live chat', [message('still here', 2_000)])
		// A conversation reaches history through its log; nothing saves a whole one any more.
		await writeChatLog(live)
		commit(live)

		await openConversation(stored.id)

		expect(conversationStore.get().id).toBe(stored.id)
		const ids = (await listConversations()).map((entry) => entry.id)
		expect(ids).toContain(live.id)
	})

	it('does nothing when the id is unknown', async () => {
		const live = savedChat('Live chat', [message('still here', 2_000)])
		commit(live)

		await openConversation('chat-missing')

		expect(conversationStore.get().id).toBe(live.id)
	})
})

describe('listConversations', () => {
	beforeEach(async () => {
		await flushPersistence()
		await clearConversations()
		commit(createConversation(null, createId('chat')))
	})

	it('sorts by the timestamp of the last message, newest first', async () => {
		// Touched later, but its newest message is older than the other chat's.
		const touched = savedChat('Touched later', [message('old', 1_000)], 9_000)
		const recent = savedChat('Recent', [message('new', 5_000)], 5_000)
		await writeChatLog(touched)
		await writeChatLog(recent)

		const titles = (await listConversations()).map((entry) => entry.title)

		expect(titles).toEqual(['Recent', 'Touched later'])
	})

	it('hides empty chats', async () => {
		await writeChatLog(savedChat('Has messages', [message('hi', 1_000)]))

		const titles = (await listConversations()).map((entry) => entry.title)

		expect(titles).toEqual(['Has messages'])
	})
})

function page(conversationId: string, handle: string, url: string, capturedAt: number): PageSnapshot {
	return freezePage(
		{
			id: createId('page'),
			url,
			title: url,
			markdown: '# Title\n\nSome text.',
			outline: [{ id: 'h0', level: 1, text: 'Title', line: 0 }],
			chunks: [{ id: createId('chunk'), heading: 'Title', text: 'Some text.', line: 0 }],
			capturedAt,
			truncated: false,
			totalChars: 20,
		},
		conversationId,
		handle,
	)
}

describe('pages', () => {
	beforeEach(async () => {
		await flushPersistence()
		await clearConversations()
		commit(createConversation(null, createId('chat')))
		bindPages([])
	})

	it('stores a page against its chat and loads it back in order', async () => {
		const conversation = conversationStore.get()
		const first = page(conversation.id, 'p1', 'https://example.com/a', 1_000)
		const second = page(conversation.id, 'p2', 'https://example.com/b', 2_000)
		await savePage(second)
		await savePage(first)

		const loaded = await loadPages(conversation.id)

		expect(loaded.map((entry) => entry.handle)).toEqual(['p1', 'p2'])
		expect(loaded[0]?.block).toContain('## Page p1')
	})

	it('keeps the pages of another chat apart', async () => {
		const mine = conversationStore.get()
		await savePage(page(mine.id, 'p1', 'https://example.com/a', 1_000))
		await savePage(page('chat_other', 'p1', 'https://example.com/b', 1_000))

		expect(await loadPages(mine.id)).toHaveLength(1)
		expect((await loadPages(mine.id))[0]?.url).toBe('https://example.com/a')
	})

	it('restores the pages when a chat is reopened', async () => {
		const stored = savedChat('With a page', [message('hello', 1_000)])
		await writeChatLog(stored)
		await savePage(page(stored.id, 'p1', 'https://example.com/a', 1_000))

		await openConversation(stored.id)

		expect(pagesStore.get().map((entry) => entry.handle)).toEqual(['p1'])
	})

	it('appends a page to the store without touching the conversation', async () => {
		const conversation = conversationStore.get()
		const entry = page(conversation.id, 'p1', 'https://example.com/a', 1_000)

		await appendPage(entry)

		expect(pagesStore.get().map((pageEntry) => pageEntry.id)).toEqual([entry.id])
		// A page waits for the next turn, so it carries no message id yet.
		expect(pagesStore.get()[0]?.messageId).toBeUndefined()
	})

	it('deletes the pages with their chat', async () => {
		const conversation = conversationStore.get()
		await writeChatLog(conversation)
		await savePage(page(conversation.id, 'p1', 'https://example.com/a', 1_000))

		await deleteConversation(conversation.id)

		expect(await loadPages(conversation.id)).toEqual([])
	})
})

describe('listChatFootprints', () => {
	beforeEach(async () => {
		await flushPersistence()
		await clearConversations()
		commit(createConversation(null, createId('chat')))
		bindPages([])
	})

	it('adds the summary and every attachment to the log, and counts no rendered file', async () => {
		const stored = savedChat('With pages', [message('hello', 1_000)])
		// A summary is a string on the header, so it is freed by the same delete and counted here.
		stored.summary = { text: 'x'.repeat(100), throughMessageId: 'm1', createdAt: 1_000, tokenEstimate: 40 }
		await writeChatLog(stored)
		await savePage(page(stored.id, 'p1', 'https://example.com/a', 1_000))
		await savePage({ ...page(stored.id, 'p2', 'https://example.com/b', 2_000), kind: 'paste' })
		const header = await loadChatHeader(stored.id)

		const [row] = await listChatFootprints()

		// The two pages carry 20 characters each, the summary 100, and nothing stands in for
		// `transcript.md`, which is a fold of the log the header already sized.
		expect(row?.footprint).toEqual({
			messages: 1,
			pages: 1,
			pastes: 1,
			chars: (header?.bytes ?? 0) + 100 + 40,
		})
	})

	it('counts only the log when the chat holds nothing else', async () => {
		const stored = savedChat('Plain', [message('hi', 1_000)])
		await writeChatLog(stored)
		const header = await loadChatHeader(stored.id)

		const [row] = await listChatFootprints()

		expect(row?.footprint).toEqual({ messages: 1, pages: 0, pastes: 0, chars: header?.bytes })
	})

	it('leaves an empty chat out, exactly as the drawer does', async () => {
		await writeChatLog(savedChat('Has messages', [message('hi', 1_000)]))
		commit(createConversation(null, createId('chat')))

		expect((await listChatFootprints()).map((row) => row.title)).toEqual(['Has messages'])
	})
})

describe('restoreLastConversation', () => {
	beforeEach(async () => {
		await flushPersistence()
		await clearConversations()
		// jsdom has no `chrome.storage`, so the key lands in localStorage.
		localStorage.clear()
		commit(createConversation(null, createId('chat')))
		bindPages([])
		bindQueue(conversationStore.get().id)
		// Every test starts from "the panel has never been closed".
		await clearOpenChatId()
	})

	// One test needs providers; the shared store is module-scoped, so put the defaults back.
	afterEach(() => settingsStore.set(defaultSettings()))

	it('reopens the chat that was on screen, with its transcript and pages', async () => {
		const stored = savedChat('Earlier chat', [message('hello', 1_000)])
		await writeChatLog(stored)
		const entry = page(stored.id, 'p1', 'https://example.com/a', 1_000)
		await savePage({ ...entry, messageId: 'msg-1' })
		await writeOpenChatId(stored.id)

		await restoreLastConversation()

		expect(conversationStore.get().id).toBe(stored.id)
		expect(conversationStore.get().title).toBe('Earlier chat')
		expect(conversationStore.get().messages).toHaveLength(1)
		expect(pagesStore.get().map((restored) => restored.handle)).toEqual(['p1'])
		// A page that already reached a turn stays claimed, so no later turn carries it again.
		expect(pagesStore.get()[0]?.messageId).toBe('msg-1')
	})

	it('starts a new chat when the remembered chat is gone', async () => {
		const fresh = conversationStore.get().id
		await writeOpenChatId('chat-missing')

		await restoreLastConversation()

		expect(conversationStore.get().id).toBe(fresh)
		expect(await readOpenChatId()).toBeNull()
	})

	it('moves a chat off a model its provider no longer offers', async () => {
		// The failure this guards: a chat whose header and last answer name the same model — the
		// normal case — returned before the offered-check, so an id unticked in Settings (or
		// edited in the dev sandbox's `.env`) stayed pinned and every prompt failed with the
		// server's own `model not found`.
		const offered = { providerId: 'local', modelId: 'gemma-4-E4B-it' }
		const gone = { providerId: 'local', modelId: 'fake-model' }
		const settings = defaultSettings()
		settings.providers = [
			{ id: 'local', label: 'Local', baseURL: 'http://127.0.0.1:8080/v1', apiKey: '', models: [offered.modelId] },
		]
		settings.defaultModel = offered
		settingsStore.set(settings)

		const stored = savedChat('Pinned chat', [message('hello', 1_000)])
		stored.messages = [...stored.messages, { ...message('hi', 2_000), role: 'assistant', model: gone }]
		stored.model = gone
		await writeChatLog(stored)
		await writeOpenChatId(stored.id)

		await restoreLastConversation()

		// The header names a model the provider still serves, so the composer and the request agree.
		expect(conversationStore.get().model).toEqual(offered)
		// And the user is told once, instead of meeting the server's 400 on the next prompt.
		expect(runStore.get().error?.message).toMatch(/fake-model.*no longer available/)
	})

	it('does nothing when the chat is already on screen', async () => {
		const current = conversationStore.get()
		// A stored copy that would be visible if the chat were reloaded from the database.
		await writeChatLog({ ...current, title: 'Saved copy' })
		await writeOpenChatId(current.id)

		await restoreLastConversation()

		expect(conversationStore.get().title).toBe('New chat')
	})

	it('parks a restored queue instead of running it', async () => {
		const stored = savedChat('Queued chat', [message('hello', 1_000)])
		await writeChatLog(stored)
		await bindQueue(stored.id)
		await enqueuePrompt(stored.id, 'run me later')
		await writeOpenChatId(stored.id)

		await restoreLastConversation()

		expect(queueStore.get().map((item) => item.text)).toEqual(['run me later'])
		// Opening the panel must never spend a request on its own: Continue is the decision.
		expect(queuePausedStore.get()).toBe(true)

		// With nothing left to run, Continue only clears the pause.
		await removeQueuedPrompt(stored.id, queueStore.get()[0]?.id ?? '')
		resumeQueue()
		expect(queuePausedStore.get()).toBe(false)
	})

	it('leaves the queue running when the restored chat has nothing queued', async () => {
		const stored = savedChat('Quiet chat', [message('hello', 1_000)])
		await writeChatLog(stored)
		await writeOpenChatId(stored.id)

		await restoreLastConversation()

		expect(queuePausedStore.get()).toBe(false)
	})
})

describe('the model a chat sends with', () => {
	afterEach(() => settingsStore.set(defaultSettings()))

	it('is refused, by name, when the provider no longer offers it', async () => {
		// The backstop behind `adoptLastModel`: a chat can name a model in the same tick a settings
		// change lands, and the alternative to this sentence is a request that can only come back
		// as the server's own `model not found`.
		const settings = defaultSettings()
		settings.providers = [
			{
				id: 'local',
				label: 'Local',
				baseURL: 'http://127.0.0.1:8080/v1',
				apiKey: '',
				models: ['gemma-4-E4B-it'],
			},
		]
		settings.defaultModel = { providerId: 'local', modelId: 'gemma-4-E4B-it' }
		settingsStore.set(settings)
		commit({ ...createConversation(null, createId('chat')), model: { providerId: 'local', modelId: 'fake-model' } })

		await compactNow()

		expect(runStore.get().error?.message).toMatch(/fake-model.*no longer offered/)
	})
})

describe('open chat memory', () => {
	beforeEach(async () => {
		await flushPersistence()
		await clearConversations()
		localStorage.clear()
		commit(createConversation(null, createId('chat')))
		await clearOpenChatId()
	})

	it('remembers the chat that is on screen', async () => {
		const chat = savedChat('Remembered', [message('hi', 1_000)])

		commit(chat)

		expect(await readOpenChatId()).toBe(chat.id)
	})

	it('follows a chat switch', async () => {
		const first = savedChat('First', [message('one', 1_000)])
		const second = savedChat('Second', [message('two', 2_000)])
		commit(first)

		commit(second)

		expect(await readOpenChatId()).toBe(second.id)
	})
})

describe('chat ids', () => {
	beforeEach(async () => {
		await flushPersistence()
		await clearConversations()
	})

	it('names each new chat with the next number', async () => {
		await newChat()
		const first = conversationStore.get().id
		await newChat()

		expect(first).toMatch(/^\d+$/)
		expect(conversationStore.get().id).toMatch(/^\d+$/)
		expect(conversationStore.get().id).not.toBe(first)
	})

	it('names the chat the panel opened on, and leaves a named one alone', async () => {
		commit(createConversation(null, PENDING_CHAT_ID))
		await ensureChatId()

		const named = conversationStore.get().id
		expect(named).toMatch(/^\d+$/)

		await ensureChatId()
		expect(conversationStore.get().id).toBe(named)
	})

	/**
	 * A chat's number is also the name of its directory, and that directory is the shell's working
	 * directory. Boot reconciles the chats that were already stored, which says nothing about the
	 * one created a moment ago — and without it `ls -l .` answers "No such file or directory",
	 * which a model reads as "the directory is empty".
	 */
	async function directoryOf(id: string) {
		return statPath(chatDirectory(id), USER_ACCESS)
	}

	it('gives a new chat the directory the shell works in', async () => {
		await newChat()

		const stat = await directoryOf(conversationStore.get().id)
		expect(stat.type).toBe('dir')
	})

	it('gives the chat the panel opened on the same directory', async () => {
		commit(createConversation(null, PENDING_CHAT_ID))
		await ensureChatId()

		const stat = await directoryOf(conversationStore.get().id)
		expect(stat.type).toBe('dir')
	})
})

describe('a run whose host died', () => {
	beforeEach(async () => {
		await flushPersistence()
		await clearConversations()
		localStorage.clear()
		commit(createConversation(null, createId('chat')))
		bindPages([])
		bindQueue(conversationStore.get().id)
		await clearOpenChatId()
		interruptedStore.set(null)
		runLimitStore.set(null)
	})

	/** A chat whose log ends mid-answer, exactly as a killed panel leaves it. */
	async function halfAnswered(): Promise<Conversation> {
		const stored = savedChat('Half an answer', [message('hello', 1_000)])
		stored.messages = [
			...stored.messages,
			{
				id: 'msg-answer',
				role: 'assistant',
				parts: [{ type: 'text', text: 'half a sentence' }],
				createdAt: 2_000,
				status: 'streaming',
			},
		]
		await writeChatLog(stored)
		await writeOpenChatId(stored.id)
		return stored
	}

	it('offers to continue an answer that was still streaming', async () => {
		const stored = await halfAnswered()
		await writeRun({ conversationId: stored.id, status: 'running', messageId: 'msg-answer', updatedAt: 3_000 })

		await restoreLastConversation()

		// The row is the question, so it outlives the panel that asked it and says which answer
		// to pick up. Without it the offer pointed at nothing and the only way back was Regenerate.
		expect(interruptedStore.get()).toEqual({ messageId: 'msg-answer' })
		// The fold says `interrupted`, not `aborted`: the user never pressed Stop, so Continue is
		// a legitimate offer (`core/run-pause.ts`).
		expect(conversationStore.get().messages.at(-1)?.status).toBe('interrupted')
		expect(await readRun(stored.id)).toBeTruthy()
	})

	it('names the question the run was waiting on when it died', async () => {
		const stored = await halfAnswered()
		await writeRun({
			conversationId: stored.id,
			status: 'paused',
			messageId: 'msg-answer',
			pause: { kind: 'approval', toolCallId: 'call_1', toolName: 'read_page' },
			updatedAt: 3_000,
		})

		await restoreLastConversation()

		expect(interruptedStore.get()).toEqual({
			messageId: 'msg-answer',
			pause: { kind: 'approval', toolCallId: 'call_1', toolName: 'read_page' },
		})
	})

	it('brings a bound back as the same question, not as an interruption', async () => {
		const stored = await halfAnswered()
		await writeRun({
			conversationId: stored.id,
			status: 'paused',
			messageId: 'msg-answer',
			pause: { kind: 'run-limit', limit: { kind: 'steps', limit: 2 } },
			updatedAt: 3_000,
		})

		await restoreLastConversation()

		expect(runLimitStore.get()).toEqual({ kind: 'steps', limit: 2 })
		expect(interruptedStore.get()).toBeNull()
	})

	it('spends the row when the offer is dismissed, and drops one with nothing to continue', async () => {
		const stored = await halfAnswered()
		await writeRun({ conversationId: stored.id, status: 'running', messageId: 'msg-answer', updatedAt: 3_000 })
		await restoreLastConversation()
		expect(interruptedStore.get()).not.toBeNull()

		dismissInterrupted()
		expect(interruptedStore.get()).toBeNull()
		expect(await readRun(stored.id)).toBeUndefined()

		// A row naming a message the transcript does not hold is dropped rather than offered: a
		// Continue that points at nothing is a button that does nothing.
		await writeRun({ conversationId: stored.id, status: 'running', messageId: 'msg-gone', updatedAt: 4_000 })
		// A second boot is a fresh document on a fresh chat, which is when the row is read.
		// `commit` remembers the chat it is given, so the remembered id is put back afterwards.
		commit(createConversation(null, createId('chat')))
		await writeOpenChatId(stored.id)
		await restoreLastConversation()
		expect(interruptedStore.get()).toBeNull()
		expect(await readRun(stored.id)).toBeUndefined()
	})
})

describe('taking over a chat another window was running', () => {
	beforeEach(async () => {
		await flushPersistence()
		await clearConversations()
		localStorage.clear()
		commit(createConversation(null, createId('chat')))
		bindPages([])
		bindQueue(conversationStore.get().id)
		await clearOpenChatId()
		interruptedStore.set(null)
		runLimitStore.set(null)
	})

	/**
	 * A chat whose log has moved on while this window was holding a copy of it.
	 *
	 * That is what a lost claim leaves behind: the in-memory conversation is a snapshot from before
	 * the other window wrote anything, and the log is the truth.
	 */
	async function diverged(): Promise<Conversation> {
		const stored = savedChat('Shared chat', [message('hello', 1_000)])
		await writeChatLog(stored)
		// This window holds the old copy: one user turn, no answer.
		commit(savedChat('Shared chat', [message('hello', 1_000)]))
		// The other window regenerated: the log now has a user turn and an unfinished answer.
		const answer: ChatMessage = {
			id: 'msg-new',
			role: 'assistant',
			parts: [{ type: 'text', text: 'three steps in' }],
			createdAt: 2_000,
			status: 'interrupted',
		}
		await writeChatLog({ ...stored, messages: [...stored.messages, answer] })
		return stored
	}

	it('re-reads the log instead of showing its own stale copy', async () => {
		const stored = await diverged()
		chatLockStore.set({ conversationId: stored.id, title: 'Shared chat', lost: true })

		await takeOverChat()

		// The whole point: the id was already on screen, and the old shortcut kept the stale copy —
		// the log said three steps while the screen said one, and neither looked wrong.
		expect(conversationStore.get().messages).toHaveLength(2)
		expect(conversationStore.get().messages[1]?.parts).toEqual([{ type: 'text', text: 'three steps in' }])
		expect(chatLockStore.get()).toBeNull()
	})

	it('offers Continue for an answer the handover left unfinished', async () => {
		const stored = await diverged()
		chatLockStore.set({ conversationId: stored.id, title: 'Shared chat', lost: true })

		await takeOverChat()

		// No `runs` row: the other window cleared it when its run was stopped. The fold is the
		// authority on "this answer never finished", so the offer needs no row to exist.
		expect(interruptedStore.get()).toEqual({ messageId: 'msg-new' })
	})

	it('keeps a dismissed offer dismissed', async () => {
		const stored = await diverged()
		chatLockStore.set({ conversationId: stored.id, title: 'Shared chat', lost: true })
		await takeOverChat()
		expect(interruptedStore.get()).not.toBeNull()

		dismissInterrupted()
		expect(interruptedStore.get()).toBeNull()

		// A reload is a fresh document on a fresh chat, so the restore really reads the chat back.
		// (It short-circuits when the chat is already open, which would hide the answer.)
		await flushPersistence()
		commit(createConversation(null, createId('chat')))
		await writeOpenChatId(stored.id)
		await restoreLastConversation()

		// The message stays `interrupted` in the fold for ever — it is a fact — so the dismissal is
		// recorded, or every reload would ask the same question again. It also means the record, not
		// the transcript, is what makes "answered" true, which is far from obvious.
		expect(conversationStore.get().messages.at(-1)?.status).toBe('interrupted')
		expect(interruptedStore.get()).toBeNull()
	})

	it('does not offer Continue for an answer the user stopped', async () => {
		const stored = savedChat('Stopped chat', [message('hello', 1_000)])
		const stopped: ChatMessage = {
			id: 'msg-stopped',
			role: 'assistant',
			parts: [{ type: 'text', text: 'as far as it got' }],
			createdAt: 2_000,
			status: 'aborted',
		}
		await writeChatLog({ ...stored, messages: [...stored.messages, stopped] })
		commit(savedChat('Stopped chat', [message('hello', 1_000)]))
		chatLockStore.set({ conversationId: stored.id, title: 'Stopped chat', lost: true })

		await takeOverChat()

		// `aborted` is the user's own Stop: there is nothing to offer, and `continueRun` refuses it.
		expect(interruptedStore.get()).toBeNull()
	})
})
