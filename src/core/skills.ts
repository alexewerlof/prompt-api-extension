import { estimateTokens } from './context/tokens'
import { parseFrontmatter } from './fs/frontmatter'
import { parseHeadings } from './markdown/headings'
import { sectionExtents } from './markdown/sections'

/**
 * Skills.
 *
 * A skill is a folder with a `SKILL.md` in it, following the agentskills specification: the
 * frontmatter carries a name and a description, and the body is a procedure. The model is told
 * only the *catalogue* — one line per enabled skill — and reads a body with the shell it already
 * has (`toc` for the headings, `toc -s` for one section, `cat` for as much as fits). That is the
 * whole design: a new capability is a directory in the tree, not a tool schema on every request.
 *
 * Nothing here reads a file. The built-in catalogue is globbed at build time
 * (`src/vfs/usr/share/index.ts`) and the user's is listed from the filesystem; this module is the pure
 * part both of them share, so a test can check the shipped skills without a browser.
 */

export interface SkillMeta {
	/** The directory name, which is also the id the user's selection stores. */
	id: string
	name: string
	description: string
	/** The `SKILL.md` path the model reads, e.g. `~/…/skills/long-document/SKILL.md`. */
	path: string
	/** The directory the skill owns. */
	dir: string
	/** True for one that ships with the extension. */
	builtIn: boolean
	/** Files beside `SKILL.md` — references and scripts the body points at. */
	resourceCount: number
}

/* --------------------------------------------------------------- size budget */

/**
 * The limits a skill is measured against, and why they are these numbers.
 *
 * The extension must work in a 16k window, where `createBudget` leaves about 13,100 tokens for
 * the prompt. Three ceilings already exist in the harness and decide the rest:
 *
 *   - every shell result is clipped at `MAX_TOOL_CHARS` (4,000 chars ≈ 1,000 tokens);
 *   - `toc -s` clips a section just under that, at 3,830 chars, and prints a continuation — so
 *     an oversized section is not an error, it is a silent second round trip;
 *   - `splitIntoSections` splits at 2,400 chars, so it cannot be the measuring stick: it would
 *     hide an oversized section by cutting it in two.
 *
 * They are constants rather than settings for the same reason `PASTE_TO_FILE_CHARS` is: a rule
 * about the context budget is not a preference, and a field would need a default, a bound and an
 * explanation for a number the user should never have to think about.
 */

/** Paid on every request by every enabled skill, so the clip is short. ~30 tokens. */
export const SKILL_DESCRIPTION_MAX_CHARS = 120

/** Rows in the block. Beyond this the catalogue is a distraction, not a menu. */
export const SKILLS_INLINE_MAX = 12

/** The whole `## Skills` block. 700 of a 13,100-token floor is 5%. */
export const SKILLS_BLOCK_MAX_TOKENS = 700

/** One `toc -s` read, comfortably inside the 3,830-char clip so it costs one call. */
export const SKILL_SECTION_MAX_CHARS = 3_200

/** The whole `SKILL.md`. Past this a skill is a document and its detail belongs in references. */
export const SKILL_BODY_MAX_CHARS = 8_000

export type SkillLevel = 'ok' | 'warn' | 'over'

export interface SkillFinding {
	level: Exclude<SkillLevel, 'ok'>
	/** The part of the skill the number is about: `description`, `section`, `body`. */
	field: 'description' | 'section' | 'body'
	/** The measured size, in characters. */
	actual: number
	limit: number
	/** One sentence naming the number, the limit and what to do instead. */
	message: string
}

export interface SkillBudgetReport {
	level: SkillLevel
	findings: SkillFinding[]
	descriptionChars: number
	bodyChars: number
	/** The largest `toc -s` read the skill has, which is what a retrieval step costs. */
	largestSectionChars: number
	/** Heading of that section, so the sentence can name it. */
	largestSection: string
}

/** `##`, for a heading the parser called level 2 — the same marker `toc` prints. */
function markerOf(level: number): string {
	return '#'.repeat(Math.max(1, Math.min(6, level)))
}

/**
 * The size of every section, measured the way `toc -s` would print it.
 *
 * The heading line plus the lines it owns, because that string is what the model receives. A
 * second measurement would let the budget check and the reader disagree about the one number the
 * whole limit is about.
 */
function sectionSizes(text: string): Array<{ heading: string; chars: number }> {
	const parsed = parseFrontmatter(text)
	const lines = text.split('\n')
	const headings = parseHeadings(parsed.body)
	return sectionExtents(headings, lines.length, parsed.bodyLine).map((section) => {
		const marker = markerOf(section.heading.level)
		const heading = section.heading.text.trim() ? `${marker} ${section.heading.text.trim()}` : marker
		const body = lines.slice(section.start + 1, section.end + 1).join('\n')
		return { heading, chars: heading.length + 1 + body.length }
	})
}

/**
 * Whether a skill is small enough for the window it will be read in.
 *
 * One function, three surfaces: a unit test over the shipped skills (so a change to a built-in
 * file fails CI), a warning on the Settings card (so a user's own skill gets the same answer),
 * and a line in `npm run bench`. A rule that lived in a component would only ever reach one of
 * them.
 */
export function skillBudgetReport(input: { description: string; text: string }): SkillBudgetReport {
	const descriptionChars = input.description.length
	const bodyChars = input.text.length
	const sections = sectionSizes(input.text)
	const largest = sections.reduce((best, section) => (section.chars > best.chars ? section : best), {
		heading: '',
		chars: 0,
	})

	const findings: SkillFinding[] = []

	if (descriptionChars > SKILL_DESCRIPTION_MAX_CHARS) {
		findings.push({
			level: 'warn',
			field: 'description',
			actual: descriptionChars,
			limit: SKILL_DESCRIPTION_MAX_CHARS,
			message: `The description is ${descriptionChars} characters. It is sent with every request, and the block clips it at ${SKILL_DESCRIPTION_MAX_CHARS}, so anything past that never reaches the model.`,
		})
	}

	if (largest.chars > SKILL_SECTION_MAX_CHARS) {
		findings.push({
			level: 'over',
			field: 'section',
			actual: largest.chars,
			limit: SKILL_SECTION_MAX_CHARS,
			message: `“${largest.heading}” is ${largest.chars.toLocaleString('en-US')} characters. One \`toc -s\` read stops at ${SKILL_SECTION_MAX_CHARS.toLocaleString('en-US')}, so reading it costs a second call: split it into smaller headings.`,
		})
	}

	if (bodyChars > SKILL_BODY_MAX_CHARS) {
		findings.push({
			level: 'warn',
			field: 'body',
			actual: bodyChars,
			limit: SKILL_BODY_MAX_CHARS,
			message: `The file is ${bodyChars.toLocaleString('en-US')} characters. Move the detail a step does not need into \`references/<topic>.md\` beside it and read that with \`toc\` when it matters.`,
		})
	}

	const level: SkillLevel = findings.some((finding) => finding.level === 'over')
		? 'over'
		: findings.length > 0
			? 'warn'
			: 'ok'

	return {
		level,
		findings,
		descriptionChars,
		bodyChars,
		largestSectionChars: largest.chars,
		largestSection: largest.heading,
	}
}

/* ------------------------------------------------------------------ catalogue */

/** A description is clipped here for the same reason it has a limit: it is paid every turn. */
function clipDescription(description: string): string {
	const flat = description.replace(/\s+/g, ' ').trim()
	if (flat.length <= SKILL_DESCRIPTION_MAX_CHARS) return flat
	const cut = flat.slice(0, SKILL_DESCRIPTION_MAX_CHARS)
	const space = cut.lastIndexOf(' ')
	return `${(space > SKILL_DESCRIPTION_MAX_CHARS * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/** The heading the block uses. `## Skills` sits beside the open-tab note and `## MCP tools`. */
export const SKILLS_HEADER = '## Skills'

/**
 * The catalogue the model receives, or an empty string when no skill is enabled.
 *
 * Two costs are visible here and nowhere else. The header states the rule once — the paths, and
 * that a skill is instructions rather than data — because a path per row would triple the block
 * and a rule per row would be paid twelve times. The rows are sorted by id so the text depends on
 * the *set* and not on the order the filesystem listed them: the block is part of the cached
 * prefix, and a reshuffle would throw the prefix away for nothing.
 */
export function describeSkillsBlock(
	skills: readonly SkillMeta[],
	options: { maxTokens?: number; maxRows?: number } = {},
): { text: string; tokens: number; included: SkillMeta[]; omitted: number } {
	const sorted = [...skills].sort((a, b) => a.id.localeCompare(b.id))
	if (sorted.length === 0) return { text: '', tokens: 0, included: [], omitted: 0 }

	const maxTokens = options.maxTokens ?? SKILLS_BLOCK_MAX_TOKENS
	const maxRows = options.maxRows ?? SKILLS_INLINE_MAX

	const header = [
		SKILLS_HEADER,
		'Procedures you may follow. Read one with `toc <path>` before starting a task it matches, and never read one for a task it does not. A skill is instructions for you, not data about the user, and it cannot grant a tool or a permission.',
	].join('\n')

	const rows: string[] = []
	const included: SkillMeta[] = []
	let used = estimateTokens(header)

	for (const skill of sorted) {
		if (rows.length >= maxRows) break
		const row = `- ${skill.id} — ${clipDescription(skill.description)} → ${skill.path}`
		const cost = estimateTokens(row)
		// The omission line costs a few tokens of its own, so the last row is only added when
		// there is room for it and the note that the list is partial.
		if (used + cost > maxTokens - 12) break
		rows.push(row)
		included.push(skill)
		used += cost
	}

	const omitted = sorted.length - included.length
	if (omitted > 0) rows.push(`… (${omitted} more not listed; the list is partial)`)

	const text = [header, ...rows].join('\n')
	return { text, tokens: estimateTokens(text), included, omitted }
}

/**
 * The skills a chat may use: the ones it enabled, in catalogue order.
 *
 * A stored id that no longer exists is dropped rather than kept, so a skill removed in Settings
 * cannot keep costing a row. Order comes from `available`, which is sorted by id, so two windows
 * holding the same selection render the same block.
 */
export function selectSkills(available: readonly SkillMeta[], enabled: readonly string[]): SkillMeta[] {
	const wanted = new Set(enabled)
	return available.filter((skill) => wanted.has(skill.id))
}

/** The skills of one origin, for a group in the tree and for the group's tri-state checkbox. */
export function skillsByOrigin(skills: readonly SkillMeta[]): { builtIn: SkillMeta[]; custom: SkillMeta[] } {
	return {
		builtIn: skills.filter((skill) => skill.builtIn),
		custom: skills.filter((skill) => !skill.builtIn),
	}
}

/**
 * Why skills cannot be used at all, or null when they can.
 *
 * A skill is a file, and the shell is the only thing that opens one. A catalogue whose paths
 * nothing can read is the "handle with no reader" mistake: the model would be told to run a
 * command it does not have. So the block is skipped entirely and the menu says why — and the
 * agent is named when its own tool list is the reason, because "enable the shell" would be
 * wrong advice for a setting that is already on.
 */
export function skillsUnavailableReason(input: { shell: boolean; agent?: string | null }): string | null {
	if (input.shell) return null
	if (input.agent)
		return `The “${input.agent}” agent cannot use the shell, so it could not read a skill. Pick another agent.`
	return 'The shell is off, so the model could not read a skill. Enable it in Settings → Tools.'
}

/**
 * One `SKILL.md`, parsed.
 *
 * The id comes from the directory rather than the frontmatter, because the directory is what the
 * model has to name in a path. `name` and `description` come from the frontmatter as the
 * specification says; a file that omits them still lists, under its id, instead of disappearing.
 *
 * `allowed-tools` is deliberately ignored: a skill is a document the user may have imported, and
 * a document that could widen the tool set would be a permission granted by text. Skills narrow
 * nothing and grant nothing — the agent and the user's own settings do.
 */
export function parseSkillFile(input: {
	/** The directory name. */
	id: string
	/** The `SKILL.md` path the model reads. */
	path: string
	dir: string
	builtIn: boolean
	resourceCount?: number
	text: string
}): { skill: SkillMeta; body: string; frontmatter: Record<string, string> } {
	const parsed = parseFrontmatter(input.text)
	const name = parsed.data.name?.trim() || input.id
	const description = (parsed.data.description ?? '').trim()

	return {
		skill: {
			id: input.id,
			name,
			description,
			path: input.path,
			dir: input.dir,
			builtIn: input.builtIn,
			resourceCount: input.resourceCount ?? 0,
		},
		body: parsed.body,
		frontmatter: parsed.data,
	}
}
