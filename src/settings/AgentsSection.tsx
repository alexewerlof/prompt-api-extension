import { useStore } from '../app/useStore'
import { DEFAULT_AGENT_ID } from '../core/agents'
import { AGENTS_DIR, BUILTIN_AGENTS_DIR } from '../core/fs/locations'
import { openFiles } from '../platform/chrome'
import { agentsStore } from '../state/agents'
import { FileLink } from './FileLink'
import { SettingsCard } from './SettingsCard'

/**
 * Agents, as a list of files.
 *
 * An agent *is* the markdown file it was written as, so nothing is rendered here: the section
 * names the two directories and gives every agent a link into the file explorer, where its
 * frontmatter and its instructions are read in one place. Printing the prompt and turning the
 * frontmatter into fields would be a second rendering of a document that already has a home, and
 * the two would drift.
 */
export function AgentsSection() {
	const agents = useStore(agentsStore)
	const builtIn = agents.filter((agent) => agent.builtIn)
	const custom = agents.filter((agent) => !agent.builtIn)

	return (
		<div className="section">
			<p className="section__intro">
				An agent decides the tail of the system prompt and which built-in tools the model may use. The chat
				always answers with one: <strong>Ask</strong> until you pick another. Choosing one from its name under
				the prompt only takes effect when you send the next prompt, so you can change your mind.
			</p>

			<SettingsCard
				title="Built-in agents"
				hint={
					<>
						Shipped with the extension at <code className="inline-code">{BUILTIN_AGENTS_DIR}</code> and
						read-only. Open one to read what it is told.
					</>
				}
			>
				<div className="rows">
					{builtIn.map((agent) => (
						<AgentRow key={agent.id} agent={agent} />
					))}
				</div>
			</SettingsCard>

			<SettingsCard
				title="Your agents"
				hint={
					<>
						One markdown file per agent in <code className="inline-code">{AGENTS_DIR}</code>, with
						frontmatter for <code className="inline-code">name</code>,{' '}
						<code className="inline-code">description</code>, <code className="inline-code">tools</code> and{' '}
						<code className="inline-code">max-steps</code>. Omit <code className="inline-code">tools</code>{' '}
						to allow every tool you have turned on. The body is the instructions.
					</>
				}
			>
				{custom.length === 0 ? (
					<p className="empty-text">
						No agents of your own yet. Add a <code className="inline-code">.agent.md</code> file to{' '}
						<button type="button" className="link-button" onClick={() => void openFiles(AGENTS_DIR)}>
							{AGENTS_DIR}
						</button>{' '}
						and it appears here.
					</p>
				) : (
					<div className="rows">
						{custom.map((agent) => (
							<AgentRow key={agent.id} agent={agent} />
						))}
					</div>
				)}
			</SettingsCard>
		</div>
	)
}

/**
 * One agent: what it is called, the one line the picker shows, and the way to its file.
 *
 * The description is repeated from the picker on purpose — it is the answer to "which one is
 * this" — while the instructions are not: they are in the file, one click away, and the tools the
 * agent allows are on its first screen there. `default` marks the one a new chat answers with.
 */
function AgentRow({ agent }: { agent: ReturnType<typeof agentsStore.get>[number] }) {
	return (
		<div className="row-item">
			<div className="row-item__text">
				<div className="row-item__title">
					{agent.name}
					<span className="badge">{agent.builtIn ? 'built-in' : 'yours'}</span>
					{agent.id === DEFAULT_AGENT_ID && <span className="badge">default</span>}
				</div>
				{agent.description && <span className="row-item__desc">{agent.description}</span>}
			</div>
			{agent.path && <FileLink path={agent.path} />}
		</div>
	)
}
