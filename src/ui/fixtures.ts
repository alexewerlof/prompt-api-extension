import { defaultSettings } from '../core/settings'
import type { ContextSnapshot } from '../state/chat'
import type { AppSettings, ChatMessage, PageSnapshot, ToolCallPart } from '../core/types'

/**
 * Sample data for the gallery only.
 *
 * It is deliberately small and generic: the page exists to show shapes, so a message with two
 * paragraphs and one tool call is enough, and nothing here is loaded from storage or the
 * network. `defaultSettings()` is the real default document, so the samples carry the same
 * tool names the app ships.
 */
export const gallerySettings: AppSettings = defaultSettings()

const MINUTE = 60_000
const now = Date.UTC(2026, 10, 16, 12, 40, 7)

export const galleryPage: PageSnapshot = {
	id: 'page_p1',
	conversationId: 'chat_gallery',
	handle: 'p1',
	url: 'https://example.com/pricing',
	title: 'Example Pricing',
	faviconUrl: '',
	markdown: '# Example Pricing\n\nThree plans, one bill.',
	representation: 'article',
	lang: 'en',
	outline: [
		{ id: 'h0', level: 1, text: 'Example Pricing', line: 0 },
		{ id: 'h1', level: 2, text: 'Teams', line: 4 },
	],
	chunks: [],
	capturedAt: now - 8 * MINUTE,
	truncated: false,
	totalChars: 7_104,
	block: '## Page p1 — Example Pricing',
	messageId: 'msg_user_1',
	source: 'user',
}

export const secondPage: PageSnapshot = {
	...galleryPage,
	id: 'page_p2',
	handle: 'p2',
	url: 'https://example.com/changelog',
	title: 'Example changelog',
	capturedAt: now - 26 * 60 * MINUTE,
	totalChars: 1_204,
}

export const toolCall: ToolCallPart = {
	type: 'tool-call',
	toolCallId: 'call_1',
	toolName: 'read_page',
	input: { page: 'p1', mode: 'find', query: 'teams' },
	state: 'complete',
	output: { found: 2, sections: ['Teams', 'Teams — annual'] },
}

export const userMessage: ChatMessage = {
	id: 'msg_user_1',
	role: 'user',
	parts: [
		{ type: 'page-ref', pageId: galleryPage.id },
		{ type: 'text', text: 'Which plan fits a team of six?' },
	],
	createdAt: now - 8 * MINUTE,
	status: 'complete',
}

export const assistantMessage: ChatMessage = {
	id: 'msg_assistant_1',
	role: 'assistant',
	parts: [
		{
			type: 'reasoning',
			text: 'The pricing page lists three plans; the middle one covers six seats.',
			durationMs: 1_800,
		},
		toolCall,
		{
			type: 'text',
			text: 'The **Teams** plan covers six seats. It is the middle of the three, and the only one that includes shared billing.\n\n- 10 seats included\n- Shared billing and invoices\n- $8 per seat, per month',
		},
	],
	createdAt: now - 7 * MINUTE,
	status: 'complete',
	steps: 2,
	durationMs: 12_400,
	usage: { inputTokens: 1_842, outputTokens: 216, exact: true },
}

export const streamingMessage: ChatMessage = {
	...assistantMessage,
	id: 'msg_assistant_2',
	parts: [{ type: 'text', text: 'Checking the page you added…' }],
	status: 'streaming',
	steps: undefined,
	durationMs: undefined,
}

/** What the context meter shows: the parts of one assembled prompt. */
export const contextSnapshot: ContextSnapshot = {
	usedTokens: 6_120,
	contextWindow: 32_768,
	compactionAt: 24_576,
	ratio: 0.19,
	budget: null,
	parts: [
		{ id: 'system', label: 'System prompt', tokens: 640, detail: 'The prompt every request starts with' },
		{ id: 'tools', label: 'Tool definitions', tokens: 780, detail: 'The tools offered this turn' },
		{ id: 'environment', label: 'Language', tokens: 48, detail: 'The page language note' },
		{ id: 'tab', label: 'Open tab', tokens: 96, detail: 'The tab beside the panel' },
		{ id: 'memory', label: 'Memory', tokens: 210, detail: 'Memories injected this turn' },
		{ id: 'history', label: 'Chat history', tokens: 4_346, detail: 'Every earlier turn' },
	],
}

export const markdownSample = `## Teams

Three plans, one bill. Every plan includes the API and the export tools.

| Plan | Seats | Price |
| ---- | ----: | ----: |
| Free | 1 | $0 |
| Teams | 10 | $8 |
| Business | 50 | $14 |

The \`teams\` plan is the one that includes **shared billing**.

> Prices are monthly and exclude tax.

1. Choose a plan on the pricing page.
2. Invite the team from Settings → Members.
3. Enable shared billing.

\`\`\`ts
const plan = await api.plans.get('teams')
console.log(plan.seats) // 10
\`\`\`

Display math is rendered by KaTeX. Single-dollar inline math is off on purpose, because it
fights currency amounts.

$$
\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}
$$

- [x] Read the pricing page
- [ ] Ask finance about annual billing

See [the docs](https://example.com/docs) for the full list.
`
