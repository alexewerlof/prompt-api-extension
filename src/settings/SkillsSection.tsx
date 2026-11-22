import { useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { builtInSkillText } from '../vfs/usr/share'
import { SKILLS_DIR, BUILTIN_SKILLS_DIR } from '../core/fs/locations'
import { skillBudgetReport, type SkillMeta } from '../core/skills'
import { USER_ACCESS } from '../core/fs/mode'
import { openFiles } from '../platform/chrome'
import { useStore } from '../app/useStore'
import { Notice } from '../app/components/Notice'
import { refreshSkills, skillsStore } from '../state/skills'
import { makeDirectory, readText, removePath, writeText } from '../state/fs/fs'
import { TextField } from './fields'
import { FileLink } from './FileLink'
import { SettingsCard } from './SettingsCard'

/**
 * Skills, as a list of files.
 *
 * Like an agent, a skill is a document in the tree — a directory with a `SKILL.md` — and this
 * page does not render it: each row names the skill, says what it is for and links to its file in
 * the explorer, where the frontmatter and the procedure are read as one thing.
 *
 * What is *not* delegated is the budget. `skillBudgetReport` runs on the file's text and its
 * findings appear on the row, because a skill that is too big is invisible in a document and
 * expensive in every request that enables it — and a user's skill needs the same guard the
 * shipped ones get in CI.
 *
 * Creating one stays here, because it is a write and the explorer does not write: the form asks
 * for the id and the one line the model sees, writes the file, and opens it so the user can see
 * where it landed.
 */
export function SkillsSection() {
	const skills = useStore(skillsStore)
	const builtIn = skills.filter((skill) => skill.builtIn)
	const custom = skills.filter((skill) => !skill.builtIn)
	const [adding, setAdding] = useState(false)
	const [draft, setDraft] = useState({ id: '', description: '' })
	const [error, setError] = useState<string | null>(null)

	const create = async () => {
		const id = draft.id.trim()
		if (!id) return
		setError(null)
		try {
			const dir = `${SKILLS_DIR}/${id}`
			await makeDirectory(dir, USER_ACCESS, undefined, { recursive: true })
			await writeText(`${dir}/SKILL.md`, renderSkillFile(id, draft.description), USER_ACCESS, undefined, {
				origin: 'skill',
			})
			setAdding(false)
			setDraft({ id: '', description: '' })
			await refreshSkills()
			// The new file is the point of the click: show it rather than a card repeating it.
			await openFiles(`${dir}/SKILL.md`)
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause))
		}
	}

	return (
		<div className="section">
			<p className="section__intro">
				A skill is a short procedure the model may follow: a directory with a{' '}
				<code className="inline-code">SKILL.md</code> and any references beside it. Only the one-line
				description is sent with every request — the body is read with the shell, a section at a time. Choose
				which skills a chat may use in the composer&apos;s Skills menu.
			</p>

			<SettingsCard
				title="Built-in skills"
				hint={
					<>
						Shipped with the extension at <code className="inline-code">{BUILTIN_SKILLS_DIR}</code>,
						read-only, and on by default in a new chat.
					</>
				}
			>
				<div className="rows">
					{builtIn.map((skill) => (
						<SkillRow key={skill.id} skill={skill} text={builtInSkillText(skill.id)} />
					))}
				</div>
			</SettingsCard>

			<SettingsCard
				title="Your skills"
				hint={
					<>
						One directory per skill in <code className="inline-code">{SKILLS_DIR}</code>. A skill of yours
						is off until you enable it in the composer.
					</>
				}
			>
				{/* The empty line is about the list, so it goes away once the form that fills it is
				    open: "no skills yet" above a form reads as a contradiction. */}
				{custom.length === 0 ? (
					!adding && (
						<p className="empty-text">
							No skills of your own yet. Create one below, or add a directory under{' '}
							<button type="button" className="link-button" onClick={() => void openFiles(SKILLS_DIR)}>
								{SKILLS_DIR}
							</button>
							.
						</p>
					)
				) : (
					<div className="rows">
						{custom.map((skill) => (
							<SkillRow key={skill.id} skill={skill} />
						))}
					</div>
				)}

				{adding ? (
					<div className="mcp-editor">
						<TextField
							label="Id"
							value={draft.id}
							onChange={(id) => setDraft({ ...draft, id })}
							hint="Lowercase letters, digits and hyphens. It is the directory name and what the model reads."
						/>
						<TextField
							label="Description"
							value={draft.description}
							onChange={(description) => setDraft({ ...draft, description })}
							hint="One line, sent with every request that enables this skill. Keep it under 120 characters."
						/>
						{error && <p className="field__error">{error}</p>}
						<div className="row" style={{ gap: 'var(--space-3)' }}>
							<button
								type="button"
								className="button button--primary"
								disabled={!draft.id.trim() || !draft.description.trim()}
								onClick={() => void create()}
							>
								Create and open
							</button>
							<button type="button" className="button button--ghost" onClick={() => setAdding(false)}>
								Cancel
							</button>
						</div>
					</div>
				) : (
					/* A card action row: the card's own density for a pill, so the button sits on the
					   same 20px as the fields above it instead of on the card's edge. */
					<div className="row">
						<button type="button" className="button button--ghost" onClick={() => setAdding(true)}>
							<Plus size={14} />
							New skill
						</button>
					</div>
				)}
			</SettingsCard>
		</div>
	)
}

/**
 * One skill: its name, the line the model sees, its budget report and the way to its file.
 *
 * The report is the one exception to "link, do not render" — it is a measurement of the file,
 * not a copy of it, and it is the only place a user's own skill is checked against the limits the
 * built-ins are tested against in CI. It is read from the file once per row rather than stored.
 */
function SkillRow({ skill, text }: { skill: SkillMeta; text?: string }) {
	const [loaded, setLoaded] = useState<string | undefined>(text)
	const [error, setError] = useState<string | null>(null)

	useEffect(() => {
		if (loaded !== undefined) return
		void readText(`${skill.dir}/SKILL.md`, USER_ACCESS)
			.then(setLoaded)
			.catch(() => setLoaded(''))
	}, [loaded, skill.dir])

	const report = loaded === undefined ? null : skillBudgetReport({ description: skill.description, text: loaded })

	const remove = async () => {
		setError(null)
		try {
			await removePath(skill.dir, USER_ACCESS, undefined, { recursive: true })
			await refreshSkills()
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause))
		}
	}

	return (
		<div className="row-item">
			<div className="row-item__text">
				<div className="row-item__title">
					{skill.name}
					<span className="badge">{skill.builtIn ? 'built-in' : 'yours'}</span>
					{skill.resourceCount > 0 && <span className="badge">{skill.resourceCount} references</span>}
				</div>
				<span className="row-item__desc">{skill.description}</span>
				{report?.findings.map((finding) => (
					<Notice key={finding.field} shape="inline" tone="warn">
						{finding.message}
					</Notice>
				))}
				{error && <p className="field__error">{error}</p>}
			</div>
			<div className="stack" style={{ gap: 'var(--space-2)' }}>
				<FileLink path={skill.path} />
				{!skill.builtIn && (
					<button
						type="button"
						className="button button--ghost button--icon button--sm"
						title="Delete skill"
						aria-label="Delete skill"
						onClick={() => void remove()}
					>
						<Trash2 size={13} />
					</button>
				)}
			</div>
		</div>
	)
}

/**
 * The file a new skill is written as: the specification's frontmatter, then a heading to start
 * from. The procedure is written in the file — the explorer is where it lives, and a textarea
 * here would be a second copy of it.
 */
function renderSkillFile(id: string, description: string): string {
	return `---\nname: ${id}\ndescription: ${description.trim()}\n---\n\n# ${id}\n\nDescribe the steps here, one heading per section.\n`
}
