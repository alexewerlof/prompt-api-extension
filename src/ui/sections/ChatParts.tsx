import { useEffect } from 'react'
import { BookMarked, Check, Copy, FileText, MemoryStick, RefreshCw } from 'lucide-react'
import { MessageItem } from '../../app/components/MessageItem'
import { PageCard } from '../../app/components/PageCard'
import { StepsGroup } from '../../app/components/StepsGroup'
import { ToolCallCard } from '../../app/components/ToolCallCard'
import { stepParts } from '../../core/steps'
import { approvalsStore } from '../../state/browser'
import type { ChatMessage, ToolCallPart } from '../../core/types'
import { assistantMessage, galleryPage, gallerySettings, secondPage, streamingMessage, userMessage } from '../fixtures'
import { Col, Group, Row, Section } from '../showcase'

/**
 * The chat parts: a user turn, an answer, and the steps an answer is made of.
 *
 * These are the real components with sample data, because their geometry is the whole point —
 * a tool row and a steps rail only exist relative to the message around them.
 */

const errorCall: ToolCallPart = {
	type: 'tool-call',
	toolCallId: 'call_2',
	toolName: 'read_page',
	input: { url: 'https://example.com/private' },
	state: 'error',
	error: 'EACCES: the site access request was denied',
}

const runningCall: ToolCallPart = {
	type: 'tool-call',
	toolCallId: 'call_3',
	toolName: 'search_web',
	input: { query: 'example pricing teams plan' },
	state: 'running',
}

const mcpCall: ToolCallPart = {
	type: 'tool-call',
	toolCallId: 'call_4',
	toolName: 'mcp_deepseek_list_models',
	label: 'list_models',
	input: {},
	state: 'complete',
	output: { models: ['fake-model', 'small-model'] },
	server: 'Deepseek',
}

/** The approval row only exists while a request is parked, so it is seeded from its store. */
function ApprovalDemo() {
	useEffect(() => {
		approvalsStore.set([
			{
				id: 'call_approval',
				toolName: 'read_page',
				input: { url: 'https://example.com/pricing' },
				resolve: () => undefined,
			},
		])
		return () => approvalsStore.set([])
	}, [])

	return (
		<ToolCallCard part={{ ...runningCall, toolCallId: 'call_approval', toolName: 'read_page', state: 'pending' }} />
	)
}

/** A folded steps group: the shape an answer wears once the run is over. */
function foldedMessage(): ChatMessage {
	return {
		...assistantMessage,
		id: 'msg_folded',
		parts: [
			{ type: 'reasoning', text: 'Two sections mention teams.', durationMs: 1_200 },
			{ ...errorCall, state: 'complete', error: undefined },
			{ type: 'text', text: 'The Teams plan is the middle of the three.' },
		],
		steps: 2,
	}
}

export function ChatParts() {
	const folded = foldedMessage()

	return (
		<Section
			id="chat"
			title="Chat parts"
			note={
				<>
					A user turn, an answer, and the steps an answer is made of. The steps are one flow — reasoning and
					tool calls on a rail — that folds into a single line when the run ends.
				</>
			}
		>
			<Group title="User turn" classes=".message--user · .message__bubble · .page-card">
				<div style={{ maxWidth: 420 }}>
					<MessageItem
						message={userMessage}
						settings={gallerySettings}
						conversationId="chat_gallery"
						pages={[galleryPage, secondPage]}
						isLast={false}
						canRegenerate={false}
						onRegenerate={() => undefined}
						onOpenPage={() => undefined}
					/>
				</div>
			</Group>

			<Group title="Answer" classes=".message · .message__body · __footer · __actions">
				<div style={{ maxWidth: 520 }}>
					<MessageItem
						message={assistantMessage}
						settings={gallerySettings}
						conversationId="chat_gallery"
						pages={[galleryPage]}
						isLast={true}
						canRegenerate={true}
						onRegenerate={() => undefined}
						onOpenPage={() => undefined}
					/>
				</div>
			</Group>

			<Group title="Streaming" classes=".message · .typing">
				<div style={{ maxWidth: 520 }}>
					<MessageItem
						message={streamingMessage}
						settings={gallerySettings}
						conversationId="chat_gallery"
						pages={[]}
						isLast={true}
						canRegenerate={false}
						onRegenerate={() => undefined}
						onOpenPage={() => undefined}
					/>
				</div>
			</Group>

			<Group title="Steps, folded" classes=".steps · __summary · __list · __item">
				<div style={{ maxWidth: 520 }}>
					<StepsGroup message={folded} parts={stepParts(folded.parts)} streaming={false} isLast={false} />
				</div>
			</Group>

			<Group
				title="Tool call states"
				classes=".tool · --complete · --error · --running · __head · __arg · __body"
			>
				<Col>
					<div style={{ maxWidth: 520 }}>
						<ToolCallCard
							part={{
								type: 'tool-call',
								toolCallId: 'c1',
								toolName: 'read_page',
								input: { page: 'p1', mode: 'all' },
								state: 'complete',
								output: { words: 1204 },
							}}
						/>
					</div>
					<div style={{ maxWidth: 520 }}>
						<ToolCallCard part={errorCall} />
					</div>
					<div style={{ maxWidth: 520 }}>
						<ToolCallCard part={runningCall} />
					</div>
					<div style={{ maxWidth: 520 }}>
						<ToolCallCard part={mcpCall} />
					</div>
					<div style={{ maxWidth: 520 }}>
						<ApprovalDemo />
					</div>
				</Col>
			</Group>

			<Group title="Message footer" classes=".message__footer · .message__actions">
				<Row>
					<button
						type="button"
						className="button button--ghost button--icon button--sm"
						aria-label="Copy answer"
					>
						<Copy size={13} />
					</button>
					<button
						type="button"
						className="button button--ghost button--icon button--sm"
						aria-label="Generate this answer again"
					>
						<RefreshCw size={13} />
					</button>
					<button
						type="button"
						className="button button--ghost button--icon button--sm message__memory"
						aria-label="Save to memory"
					>
						<MemoryStick size={13} />
					</button>
					<span className="badge">stopped</span>
					<span className="faint">ttft 0.4 s · 18.2 tok/s</span>
				</Row>
			</Group>

			<Group title="Page card and chips" classes=".page-card · .page-chip · __stamp · __host">
				<Col>
					<div style={{ maxWidth: 320 }}>
						<PageCard page={galleryPage} onOpen={() => undefined} />
					</div>
					<Row>
						<button type="button" className="page-chip">
							<FileText size={12} className="page-chip__icon" />
							<span className="page-chip__title">Example Pricing</span>
						</button>
						<button type="button" className="page-chip page-chip--list" style={{ maxWidth: 280 }}>
							<FileText size={12} className="page-chip__icon" />
							<span className="page-chip__title">Example Pricing</span>
							<span className="page-chip__stamp">12:40:07</span>
							<span className="page-chip__host">example.com</span>
						</button>
					</Row>
				</Col>
			</Group>

			<Group title="Template badge" classes=".message__template">
				<Row>
					<span className="message__template">
						<BookMarked size={12} />
						Summarise a page
					</span>
					<span className="badge badge--accent">
						<Check size={12} />
						changed
					</span>
				</Row>
			</Group>
		</Section>
	)
}
