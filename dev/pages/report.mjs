/**
 * The coverage report for one capture, or for all of them.
 *
 * This is the tool that answers "why did the model get almost nothing from this page": it
 * replays the capture through the real extractor and the real pipeline, compares what came
 * out with what the page actually showed, and lists the biggest subtrees that were thrown
 * away and why.
 *
 *   node dev/pages/report.mjs            # every capture
 *   node dev/pages/report.mjs amazon     # the one whose name contains "amazon"
 */
import { captureNames, loadCapture, replay, closeReplayBrowser } from './replay.mjs'
import { processInjection, representationTableOf } from './pipeline.mjs'

/** Tags whose text is never content, so their size is noise in a drop list. */
const NON_CONTENT_TAGS = new Set(['style', 'script', 'noscript', 'template'])

const words = (text) => (text?.match(/\S+/g) ?? []).length
const count = (value) => value.toLocaleString('en-US')
const percent = (value) => `${(value * 100).toFixed(value < 0.1 ? 2 : 1)}%`

/** Actionable copy for each drop reason, so the report says what to do about it. */
const REASON_HINT = {
	hidden: 'the browser reported it invisible',
	tag: 'a tag the extractor always removes',
	chrome: 'page chrome matched by role or by a banner-ish name',
}

/**
 * Check one capture against what its `expect` block says must be true.
 *
 * `expect` is written by hand and is the part that turns a capture into a test: a page we
 * keep because it once broke the extraction says which phrases must survive it and which
 * chrome must not come back. Everything is matched case-insensitively.
 */
function checkExpectations(capture, page, coverage) {
	const expect = capture.meta.expect ?? {}
	const problems = []
	const text = page.markdown.toLowerCase()

	if (typeof expect.minCoverage === 'number' && coverage < expect.minCoverage) {
		problems.push(`coverage ${percent(coverage)} is under the expected ${percent(expect.minCoverage)}`)
	}
	if (expect.representation && page.representation !== expect.representation) {
		problems.push(`representation is "${page.representation}", expected "${expect.representation}"`)
	}
	for (const phrase of expect.mustInclude ?? []) {
		if (!text.includes(phrase.toLowerCase())) problems.push(`missing: "${phrase}"`)
	}
	for (const phrase of expect.mustExclude ?? []) {
		if (text.includes(phrase.toLowerCase())) problems.push(`should not be there: "${phrase}"`)
	}

	// The outline is what the model actually reads: a capture can cover every word of a page
	// and still be useless if its outline is sixty navigation links. Coverage cannot see that,
	// so it is asserted on its own.
	const outline = page.outline.map((entry) => entry.text)
	const rules = expect.outline ?? {}
	for (const phrase of rules.contains ?? []) {
		if (!outline.some((entry) => entry.toLowerCase().includes(phrase.toLowerCase()))) {
			problems.push(`outline is missing "${phrase}"`)
		}
	}
	if (typeof rules.maxEntries === 'number' && outline.length > rules.maxEntries) {
		problems.push(`outline has ${outline.length} entries, expected at most ${rules.maxEntries}`)
	}
	if (typeof rules.first === 'string') {
		const first = outline[0] ?? ''
		if (!first.toLowerCase().includes(rules.first.toLowerCase())) {
			problems.push(`outline starts with "${first}", expected "${rules.first}"`)
		}
	}
	return problems
}

function reportOne(name, capture, { injection, recorded, page, visibleText }) {
	const visible = visibleText
	const visibleWords = words(visible)
	const markdownWords = words(page.markdown)
	const coverage = visibleWords === 0 ? 1 : markdownWords / visibleWords

	const drops = [...(injection.debug ?? [])]
		.filter((entry) => entry.chars > 0 && !NON_CONTENT_TAGS.has(entry.tag))
		.sort((left, right) => right.chars - left.chars)
		.slice(0, 8)

	return {
		name,
		lines: [
			`${name}`,
			`  capture   ${count(capture.html.length)} chars of HTML · ${count(capture.meta.counts.elements)} elements · ${count(recorded)} recorded invisible`,
			`  page      ${count(visible.length)} chars / ${count(visibleWords)} words visible`,
			`  extracted ${count(injection.html.length)} chars of cleaned HTML · ${count(injection.aria.length)} chars of skeleton · ${count(injection.text.length)} chars of text`,
			`  pipeline  ${page.representation} · ${count(page.markdown.length)} chars / ${count(markdownWords)} words · ${page.outline.length} headings · ${percent(coverage)} of the page`,
			...(markdownWords < visibleWords * 0.5
				? [`  WARNING   the chat would receive ${percent(coverage)} of what the page shows`]
				: []),
			...(injection.truncated ? ['  WARNING   the capture hit the size cap'] : []),
			...(drops.length
				? [
						'  dropped',
						...drops.map(
							(entry) =>
								`    ${count(entry.chars).padStart(7)}  ${`<${entry.tag}${entry.id ? `#${entry.id}` : ''}${entry.role ? ` role="${entry.role}"` : ''}${entry.className ? ` class="${entry.className}"` : ''}>`.slice(0, 78)}  ${entry.reason} — ${REASON_HINT[entry.reason] ?? entry.reason}`,
						),
					]
				: []),
			...(page.outline.length
				? [
						'  headings',
						...page.outline.slice(0, 6).map((entry) => `    ${'#'.repeat(entry.level)} ${entry.text}`),
					]
				: []),
		],
		coverage,
		problems: checkExpectations(capture, page, coverage),
	}
}

async function main() {
	const argv = process.argv.slice(2)
	const showMarkdown = argv.includes('--markdown')
	const showVariants = argv.includes('--variants')
	const limitIndex = argv.indexOf('--markdown')
	const limit = limitIndex >= 0 && Number(argv[limitIndex + 1]) > 0 ? Number(argv[limitIndex + 1]) : 1200
	const filter = argv.find((value) => !value.startsWith('-') && !Number(value))
	const names = captureNames().filter((name) => !filter || name.includes(filter))
	if (names.length === 0) {
		console.error(
			filter
				? `No capture matches "${filter}".`
				: 'No captures yet. Run `node dev/pages/capture.mjs <url> --name <slug>` from the page you want to keep.',
		)
		process.exitCode = 1
		return
	}

	const failures = []
	for (const name of names) {
		const capture = loadCapture(name)
		const { injection, recorded, replayedText } = await replay(capture, { debug: true })
		const page = await processInjection(injection)
		const visibleText = capture.meta.visibleText || replayedText
		const result = reportOne(name, capture, { injection, recorded, page, visibleText })
		console.log(result.lines.join('\n'))
		for (const problem of result.problems) console.log(`  FAIL      ${problem}`)
		if (showMarkdown) console.log(`  markdown\n${indent(page.markdown.slice(0, limit))}`)
		if (showVariants) {
			// What every candidate said, which is the question that comes up whenever a capture
			// looks wrong: was the choice made badly, or was there nothing better to choose?
			const rows = await representationTableOf(injection)
			const width = Math.max(...rows.map((row) => row.name.length), 4)
			console.log('  candidates')
			for (const row of rows) {
				console.log(
					`    ${row.name.padEnd(width)} ${row.chosen ? '*' : ' '} ${count(row.words).padStart(6)} words · ${count(row.headings).padStart(3)} headings · ${count(row.links).padStart(4)} links${row.selector ? ` · ${row.selector}` : ''}`,
				)
			}
			console.log(`    * = what this capture kept (${page.representation})`)
		}
		console.log('')
		if (result.problems.length) failures.push(name)
	}
	await closeReplayBrowser()

	if (failures.length) {
		console.log(`Failing captures: ${failures.join(', ')}`)
		process.exitCode = 1
	}
}

function indent(text) {
	return text
		.split('\n')
		.map((line) => `    | ${line}`)
		.join('\n')
}

await main()
