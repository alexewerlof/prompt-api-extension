import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * One definition per concept, mechanically.
 *
 * The kit exists because the same component had been written two or three times; a test is what
 * keeps it that way. Three rules, each about a different kind of drift:
 *
 * 1. **One home per definition.** A class's *own* rule — the selector that names it and nothing
 *    else, `.card { … }` — may live in one file. A container positioning a child
 *    (`.card > .row`, `.composer__meta > .popover-anchor`) is not a second definition, so only
 *    standalone selectors count here.
 * 2. **Surfaces position, they do not paint.** A surface file may set flow, size and spacing on a
 *    kit atom; colour, edge and elevation belong to the kit.
 * 3. **The gallery has no look of its own.** `src/ui/ui.css` may style `.ui__*` chrome and
 *    nothing else — a sample is drawn by the class the app uses, which is the page's whole point.
 */

const ROOT = fileURLToPath(new URL('../..', import.meta.url))

const ALL = [
	'src/styles/base.css',
	'src/styles/kit/layout.css',
	'src/styles/kit/controls.css',
	'src/styles/kit/fields.css',
	'src/styles/kit/navigation.css',
	'src/styles/kit/menus.css',
	'src/styles/kit/feedback.css',
	'src/styles/kit/data.css',
	'src/styles/markdown.css',
	'src/app/app.css',
	'src/settings/settings.css',
	'src/files/files.css',
	'src/markdown-view/markdown-view.css',
	'src/files/terminal.css',
	'src/app/tailwind.css',
	'src/ui/ui.css',
]

const SURFACES = [
	'src/app/app.css',
	'src/settings/settings.css',
	'src/files/files.css',
	'src/files/terminal.css',
	'src/markdown-view/markdown-view.css',
]

/** Atoms a surface may position but not repaint. */
const ATOMS = [
	'button',
	'input',
	'select',
	'textarea',
	'checkbox',
	'switch',
	'badge',
	'notice',
	'card',
	'table',
	'menu-item',
	'popover',
	'nav-row',
	'separator',
]

function stripComments(css: string): string {
	return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** Close index of the block opened by the `{` at `open`. */
function matchBrace(css: string, open: number): number {
	let depth = 0
	for (let index = open; index < css.length; index += 1) {
		if (css[index] === '{') depth += 1
		else if (css[index] === '}') {
			depth -= 1
			if (depth === 0) return index
		}
	}
	return css.length
}

interface Rule {
	selector: string
	/** The class each selector in the list targets, or null when it targets something else. */
	subjects: string[]
	/** True when a selector names that class alone (`.x`, `.x:hover`), not as an ancestor. */
	standalone: string[]
	body: string
}

function rules(css: string): Rule[] {
	const found: Rule[] = []
	let index = 0
	let prelude = ''
	while (index < css.length) {
		const character = css[index]
		if (character !== '{') {
			prelude += character
			index += 1
			continue
		}
		const close = matchBrace(css, index)
		const head = prelude.trim()
		const body = css.slice(index + 1, close)
		if (head.startsWith('@')) {
			if (/^@(media|supports|layer|container)\b/.test(head)) found.push(...rules(body))
		} else if (head) {
			const compounds = head.split(',').map((one) =>
				one
					.trim()
					.split(/\s*[>+~]\s*|\s+/)
					.filter(Boolean),
			)
			const subjects = [...new Set(compounds.flatMap((parts) => classesOf(parts.at(-1) ?? '')))]
			// A definition names its class alone: one compound, whose class part is that one class
			// (a state suffix like `:hover` or `[aria-checked]` is still the same definition).
			const standalone = compounds
				.filter((parts) => parts.length === 1)
				.flatMap((parts) => classesOf((parts[0] ?? '').match(/^\.(-?[_a-zA-Z][\w-]*)/)?.[1] ?? ''))
			found.push({ selector: head, subjects, standalone, body })
		}
		prelude = ''
		index = close + 1
	}
	return found
}

function classesOf(compound: string): string[] {
	// Strip a state suffix so `.switch[aria-checked='true'] .switch__knob` keeps both names it
	// really styles, while `.switch` alone stays one.
	return [...compound.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)]
		.map((match) => match[1])
		.filter((name): name is string => Boolean(name))
}

function read(relativePath: string): Rule[] {
	return rules(stripComments(readFileSync(`${ROOT}${relativePath}`, 'utf8')))
}

describe('the component kit', () => {
	it('defines each class in one file', () => {
		const owners = new Map<string, Set<string>>()
		for (const file of ALL) {
			for (const rule of read(file)) {
				for (const name of rule.standalone) {
					const files = owners.get(name) ?? new Set<string>()
					files.add(file)
					owners.set(name, files)
				}
			}
		}

		const duplicates = [...owners]
			.filter(([, files]) => files.size > 1)
			.map(([name, files]) => `.${name} in ${[...files].join(', ')}`)

		expect(duplicates, 'a class has its own rule in two stylesheets').toEqual([])
	})

	it('keeps every surface to layout', () => {
		// Position, size and flow are a surface's business; colour, edge and elevation are the
		// kit's. A surface that paints an atom is a second definition of it.
		const paint = /\b(background(-color)?|box-shadow|border-radius|color|border(-color)?)\s*:/
		const offenders: string[] = []
		for (const file of SURFACES) {
			for (const rule of read(file)) {
				const atom = rule.subjects.find(
					(name) => ATOMS.includes(name) || ATOMS.some((known) => name.startsWith(`${known}--`)),
				)
				if (!atom) continue
				if (paint.test(rule.body)) offenders.push(`${file}: ${rule.selector} repaints .${atom}`)
			}
		}
		expect(offenders, 'a surface file restyles a kit atom').toEqual([])
	})

	it('gives the gallery no look of its own', () => {
		// The gallery frames a shell at a fixed size, which is layout; it may not repaint one.
		const paint = /\b(background(-color)?|box-shadow|border-radius|color|border(-color)?)\s*:/
		const offenders = read('src/ui/ui.css')
			.filter((rule) => rule.subjects.some((name) => !name.startsWith('ui')) && paint.test(rule.body))
			.map((rule) => `.ui.css paints ${rule.selector}`)
		expect(offenders, 'src/ui/ui.css may only style .ui__* chrome').toEqual([])
	})
})
