import { describe, expect, it } from 'vitest'
import {
	describeSkillsBlock,
	parseSkillFile,
	selectSkills,
	skillBudgetReport,
	skillsByOrigin,
	SKILL_BODY_MAX_CHARS,
	SKILL_DESCRIPTION_MAX_CHARS,
	SKILL_SECTION_MAX_CHARS,
	SKILLS_INLINE_MAX,
	type SkillMeta,
} from './skills'

function skill(id: string, description = `The ${id} skill.`, extra: Partial<SkillMeta> = {}): SkillMeta {
	return {
		id,
		name: id,
		description,
		path: `~/skills/${id}/SKILL.md`,
		dir: `~/skills/${id}`,
		builtIn: false,
		resourceCount: 0,
		...extra,
	}
}

describe('parseSkillFile', () => {
	it('reads the spec frontmatter and keeps the body separate', () => {
		const { skill: parsed, body } = parseSkillFile({
			id: 'long-document',
			path: '/usr/share/skills/long-document/SKILL.md',
			dir: '/usr/share/skills/long-document',
			builtIn: true,
			text: '---\nname: long-document\ndescription: Read it a section at a time.\n---\n\n# Steps\n\nRun `toc`.\n',
		})
		expect(parsed.name).toBe('long-document')
		expect(parsed.description).toBe('Read it a section at a time.')
		expect(parsed.builtIn).toBe(true)
		expect(body.trim().startsWith('# Steps')).toBe(true)
	})

	it('names a file with no frontmatter by its directory', () => {
		const { skill: parsed } = parseSkillFile({
			id: 'notes',
			path: '/x/notes/SKILL.md',
			dir: '/x/notes',
			builtIn: false,
			text: 'Just a procedure.',
		})
		expect(parsed.name).toBe('notes')
		expect(parsed.description).toBe('')
	})
})

describe('describeSkillsBlock', () => {
	it('is empty when nothing is enabled', () => {
		expect(describeSkillsBlock([]).text).toBe('')
	})

	it('states the rule once and gives every row a readable path', () => {
		const block = describeSkillsBlock([skill('long-document'), skill('search-results')])
		expect(block.text).toContain('## Skills')
		expect(block.text).toContain('`toc <path>`')
		expect(block.text).toContain('not data about the user')
		expect(block.text).toContain('long-document — The long-document skill.')
		expect(block.text).toContain('/skills/long-document/SKILL.md')
		expect(block.included).toHaveLength(2)
		expect(block.omitted).toBe(0)
	})

	it('sorts by id, so the block depends on the set and not on the listing order', () => {
		const a = describeSkillsBlock([skill('b'), skill('a')]).text
		const b = describeSkillsBlock([skill('a'), skill('b')]).text
		expect(a).toBe(b)
		expect(a.indexOf('- a ')).toBeLessThan(a.indexOf('- b '))
	})

	it('clips a long description rather than paying for it on every request', () => {
		const block = describeSkillsBlock([skill('wordy', 'x'.repeat(400))])
		expect(block.text).not.toContain('x'.repeat(SKILL_DESCRIPTION_MAX_CHARS + 1))
		expect(block.text).toContain('…')
	})

	it('stops at the row cap and says the list is partial', () => {
		const many = Array.from({ length: SKILLS_INLINE_MAX + 3 }, (_, index) =>
			skill(`s${String(index).padStart(2, '0')}`),
		)
		const block = describeSkillsBlock(many)
		expect(block.included).toHaveLength(SKILLS_INLINE_MAX)
		expect(block.omitted).toBe(3)
		expect(block.text).toContain('3 more not listed')
	})

	it('stops at the token budget even below the row cap', () => {
		const many = Array.from({ length: 6 }, (_, index) => skill(`s${index}`, 'y'.repeat(100)))
		const block = describeSkillsBlock(many, { maxTokens: 120 })
		expect(block.included.length).toBeLessThan(many.length)
		expect(block.tokens).toBeLessThanOrEqual(140)
	})
})

describe('skillBudgetReport', () => {
	it('passes a small skill', () => {
		const report = skillBudgetReport({
			description: 'A short description.',
			text: '---\nname: x\ndescription: A short description.\n---\n\n# Step\n\nDo the thing.\n',
		})
		expect(report.level).toBe('ok')
		expect(report.findings).toEqual([])
	})

	it('warns about a description that the block will clip', () => {
		const report = skillBudgetReport({
			description: 'd'.repeat(SKILL_DESCRIPTION_MAX_CHARS + 10),
			text: '# Step\n\nDo it.\n',
		})
		expect(report.level).toBe('warn')
		expect(report.findings[0]?.field).toBe('description')
	})

	it('fails a section that one `toc -s` read cannot return', () => {
		const report = skillBudgetReport({
			description: 'ok',
			text: `# Huge\n\n${'z'.repeat(SKILL_SECTION_MAX_CHARS + 100)}\n`,
		})
		expect(report.level).toBe('over')
		expect(report.findings[0]?.field).toBe('section')
		expect(report.findings[0]?.message).toContain('# Huge')
	})

	it('warns about a body that should have become references', () => {
		const body = Array.from({ length: 12 }, (_, index) => `## Part ${index}\n\n${'w'.repeat(700)}`).join('\n\n')
		const report = skillBudgetReport({ description: 'ok', text: `# Skill\n\n${body}\n` })
		expect(report.bodyChars).toBeGreaterThan(SKILL_BODY_MAX_CHARS)
		expect(report.findings.some((finding) => finding.field === 'body')).toBe(true)
	})
})

describe('selectSkills', () => {
	it('keeps the catalogue order and drops an id that no longer exists', () => {
		const available = [skill('a'), skill('b')]
		expect(selectSkills(available, ['b', 'gone', 'a'])).toEqual(available)
	})
})

describe('skillsByOrigin', () => {
	it('splits built-in from the user’s own', () => {
		const split = skillsByOrigin([skill('a', 'x', { builtIn: true }), skill('b')])
		expect(split.builtIn.map((entry) => entry.id)).toEqual(['a'])
		expect(split.custom.map((entry) => entry.id)).toEqual(['b'])
	})
})
