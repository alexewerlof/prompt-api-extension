// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { buildAccessibilitySkeleton, countControls } from './accessibility'

/**
 * `baseUrl` is the document's own base, exactly as `index.ts` passes it: `shortHref` compares
 * an anchor's origin with the page it was found on, and jsdom's test document has its own.
 */
function describePage(html: string, options: { maxLines?: number; maxChars?: number } = {}): string {
	document.documentElement.innerHTML = `<head></head><body>${html}</body>`
	return buildAccessibilitySkeleton(document.body, { baseUrl: document.baseURI, ...options })
}

afterEach(() => {
	document.body.innerHTML = ''
	Reflect.deleteProperty(Element.prototype, 'checkVisibility')
})

describe('buildAccessibilitySkeleton', () => {
	it('keeps headings as markdown so the page still has sections', () => {
		const aria = describePage(
			'<main><h1>Workspace settings</h1><p>Manage your workspace here.</p><h2>Members</h2></main>',
		)
		expect(aria).toContain('# Workspace settings')
		expect(aria).toContain('## Members')
	})

	it('names controls and reports their state', () => {
		const aria = describePage(`
			<main>
				<button>Save changes</button>
				<input type="checkbox" checked aria-label="Audit logging">
				<button disabled>Delete workspace</button>
			</main>
		`)
		expect(aria).toContain('- button "Save changes"')
		expect(aria).toContain('- checkbox "Audit logging" [checked]')
		expect(aria).toMatch(/button "Delete workspace" \[disabled\]/)
	})

	it('marks text fields and their labels', () => {
		expect(describePage('<main><input type="text" aria-label="Workspace name"></main>')).toContain(
			'- textbox "Workspace name"',
		)
	})

	it('names a field through aria-labelledby', () => {
		const aria = describePage('<main><span id="n">Project name</span><input aria-labelledby="n"></main>')
		expect(aria).toContain('textbox "Project name"')
	})

	it('names a control through the label wrapped around it', () => {
		// A checkbox has no text of its own, so the wrapping `<label>` is the only thing that
		// says what it toggles — without it the skeleton lists a row of anonymous checkboxes.
		const aria = describePage(
			'<main><label><input type="checkbox" checked> Auto-deploy on merge</label><label><input type="checkbox"> Notify on failure</label></main>',
		)
		expect(aria).toContain('- checkbox "Auto-deploy on merge" [checked]')
		expect(aria).toContain('- checkbox "Notify on failure"')
	})

	it('keeps same-origin link targets but drops externals', () => {
		const aria = describePage(
			'<main><a href="/billing">Billing</a><a href="https://other.example/x">Elsewhere</a></main>',
		)
		expect(aria).toContain('link "Billing" → /billing')
		expect(aria).toContain('link "Elsewhere"')
		expect(aria).not.toContain('other.example')
	})

	it('drops a link target too long to be worth the tokens', () => {
		const aria = describePage(`<main><a href="/x?token=${'a'.repeat(80)}">Long</a></main>`)
		expect(aria).toContain('link "Long"')
		expect(aria).not.toContain('token=')
	})

	it('keeps list structure without the list item wrappers', () => {
		const aria = describePage('<main><ul aria-label="Plans"><li>Starter</li><li>Teams</li></ul></main>')
		expect(aria).toContain('- list "Plans"')
		expect(aria).not.toContain('listitem')
		expect(aria).toContain('Starter')
	})

	it('keeps table structure', () => {
		const aria = describePage(
			'<main><table aria-label="Prices"><tbody><tr><th>Plan</th><td>Starter</td></tr></tbody></table></main>',
		)
		expect(aria).toContain('table "Prices"')
		expect(aria).toContain('row')
		expect(aria).toContain('Plan')
	})

	it('treats unnamed wrappers as transparent', () => {
		const aria = describePage('<main><div><div><span>Deep text</span></div></div></main>')
		expect(aria).toContain('- Deep text')
		expect(aria).not.toContain('div')
	})

	it('drops the site banner and footer', () => {
		const aria = describePage(`
			<header role="banner"><a href="/">Site home</a></header>
			<main><p>Real content</p></main>
			<footer role="contentinfo">Built with something</footer>
		`)
		expect(aria).toContain('Real content')
		expect(aria).not.toContain('Site home')
		expect(aria).not.toContain('Built with something')
	})

	it('walks through a presentation wrapper instead of describing it', () => {
		const aria = describePage('<main><div role="presentation"><h2>Inside</h2></div></main>')
		expect(aria).toContain('## Inside')
		expect(aria).not.toContain('presentation')
	})

	it('skips a hidden subtree', () => {
		const aria = describePage('<main><p>Kept</p><div style="display: none"><p>Gone</p></div></main>')
		expect(aria).toContain('Kept')
		expect(aria).not.toContain('Gone')
	})

	it('indents by depth', () => {
		const aria = describePage('<main><ul><li><a href="/a">One</a></li></ul></main>')
		// list at the root, the item inside it, the link inside that.
		expect(aria).toContain('    - link "One" → /a')
	})

	it('stops at the line cap', () => {
		const many = Array.from({ length: 40 }, (_, index) => `<p>Paragraph ${index}</p>`).join('')
		const aria = describePage(`<main>${many}</main>`, { maxLines: 5 })
		expect(aria.split('\n').length).toBe(5)
	})

	it('stops at the character cap', () => {
		const many = Array.from({ length: 40 }, (_, index) => `<p>Paragraph ${index}</p>`).join('')
		const aria = describePage(`<main>${many}</main>`, { maxChars: 60 })
		// A line is emitted whole, so the cap is honoured within one line of it.
		expect(aria.length).toBeLessThan(200)
		expect(aria.split('\n').length).toBeLessThan(10)
	})

	it('reports an empty skeleton for a page with nothing to say', () => {
		expect(describePage('<main></main>')).toBe('')
	})
})

describe('countControls', () => {
	it('counts the interactive elements', () => {
		document.documentElement.innerHTML =
			'<head></head><body><main><button>One</button><a href="/two">Two</a><input type="text"></main></body>'
		expect(countControls(document)).toBeGreaterThanOrEqual(3)
	})

	it('does not count a link with no href, because it does nothing', () => {
		document.documentElement.innerHTML = '<head></head><body><main><a>Not a link</a></main></body>'
		expect(countControls(document)).toBe(0)
	})
})
