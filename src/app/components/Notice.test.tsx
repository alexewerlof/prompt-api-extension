// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { Notice, type NoticeTone } from './Notice'

afterEach(cleanup)

/** Lucide names its own SVGs, so the glyph is identifiable without a test-only prop. */
const GLYPHS: Record<NoticeTone, string> = {
	info: 'lucide-info',
	good: 'lucide-circle-check',
	warn: 'lucide-triangle-alert',
	bad: 'lucide-circle-alert',
}

describe('Notice', () => {
	it('is an info notice with the info glyph unless told otherwise', () => {
		const { container } = render(<Notice>Nothing is wrong.</Notice>)

		const notice = container.querySelector('.notice')
		expect(notice?.className).toContain('notice--info')
		expect(notice?.querySelector('svg')?.getAttribute('class')).toContain(GLYPHS.info)
		// The sentence lives in the body, which is what takes the free space before the actions.
		expect(container.querySelector('.notice__body')?.textContent).toBe('Nothing is wrong.')
	})

	it('takes its glyph from the tone', () => {
		for (const tone of Object.keys(GLYPHS) as NoticeTone[]) {
			const { container } = render(<Notice tone={tone}>Sentence.</Notice>)

			expect(container.querySelector('.notice')?.className).toContain(`notice--${tone}`)
			expect(container.querySelector('svg')?.getAttribute('class')).toContain(GLYPHS[tone])
			cleanup()
		}
	})

	it('draws no glyph when the caller turns it off', () => {
		const { container } = render(
			<Notice icon={false} tone="warn">
				No glyph here.
			</Notice>,
		)

		expect(container.querySelector('svg')).toBeNull()
		expect(container.querySelector('.notice__body')?.textContent).toBe('No glyph here.')
	})

	it('adds the shape class it is given and none when it is a card row', () => {
		const plain = render(<Notice>Row.</Notice>)
		expect(plain.container.querySelector('.notice')?.className).toBe('notice notice--info')
		cleanup()

		const box = render(
			<Notice shape="box" tone="warn">
				Boxed.
			</Notice>,
		)
		expect(box.container.querySelector('.notice')?.className).toBe('notice notice--warn notice--box')
	})

	it('keeps the caller’s own class after the kit’s', () => {
		const { container } = render(
			<Notice shape="inline" className="markdown-view__notice">
				Cut short.
			</Notice>,
		)

		const notice = container.querySelector('.notice')
		expect(notice?.classList.contains('notice--inline')).toBe(true)
		expect(notice?.classList.contains('markdown-view__notice')).toBe(true)
	})

	it('draws the actions after the sentence and dismisses on the X', () => {
		const onDismiss = vi.fn()
		const { container } = render(
			<Notice
				shape="strip"
				tone="bad"
				role="alert"
				onDismiss={onDismiss}
				actions={<button type="button">Retry</button>}
			>
				The server refused the request.
			</Notice>,
		)

		const notice = container.querySelector('.notice')
		expect(notice?.getAttribute('role')).toBe('alert')

		const body = container.querySelector('.notice__body')
		const retry = [...(notice?.children ?? [])].find((child) => child.textContent === 'Retry')
		expect(body?.compareDocumentPosition(retry as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)

		const dismiss = container.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')
		expect(dismiss?.getAttribute('title')).toBe('Dismiss')
		if (dismiss) fireEvent.click(dismiss)
		expect(onDismiss).toHaveBeenCalledOnce()
	})

	it('names a dismiss whose notice is about one thing', () => {
		const { container } = render(
			<Notice tone="warn" onDismiss={() => {}} dismissLabel="Dismiss this warning">
				Heads up.
			</Notice>,
		)

		expect(container.querySelector('button[aria-label="Dismiss this warning"]')).not.toBeNull()
	})
})
