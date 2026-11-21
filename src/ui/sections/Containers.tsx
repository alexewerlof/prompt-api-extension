import {
	ChevronDown,
	ChevronRight,
	Copy,
	Folder,
	FolderOpen,
	FolderTree,
	MessageCircleMore,
	Plus,
	RefreshCw,
	Search,
	Send,
	Settings,
	Square,
	Trash2,
} from 'lucide-react'
import { SettingsCard } from '../../settings/SettingsCard'
import { Notice } from '../../app/components/Notice'
import { Col, Grid, Group, Section } from '../showcase'

/**
 * The containers a surface is laid out of, and the four shells themselves.
 *
 * Each shell below is the real one — `.page.app`, `.page--settings .settings`, `.page.files`,
 * `.page--scroll .markdown-view` — at a frame size, with kit rows inside it. A shell change that
 * breaks a page shows up here first, and because all four share one document here, a rule that
 * escapes its page shows up too.
 */
export function Containers() {
	return (
		<Section
			id="containers"
			title="Containers and shells"
			note={
				<>
					Every surface is a <code className="inline-code">.page</code> that fills the viewport and owns its
					scrolling, and a card is a stack of rows divided by hairlines.{' '}
					<code className="inline-code">.section</code> → <code className="inline-code">.group</code> →{' '}
					<code className="inline-code">.card</code> is the Settings column.
				</>
			}
		>
			<Group title="Panel shell" classes=".page .app · .header · .transcript · .composer">
				<div className="ui__frame ui__frame--panel">
					<div className="page app">
						<header className="header">
							<span className="header__title">Example Pricing</span>
							<button
								type="button"
								className="button button--ghost button--icon button--sm"
								aria-label="New chat"
							>
								<Plus size={14} />
							</button>
							<button
								type="button"
								className="button button--ghost button--icon button--sm"
								aria-label="Chats"
							>
								<MessageCircleMore size={14} />
							</button>
							<button
								type="button"
								className="button button--ghost button--icon button--sm"
								aria-label="Settings"
							>
								<Settings size={14} />
							</button>
						</header>
						<div className="transcript">
							<div className="empty">
								<div className="empty__mark">
									<MessageCircleMore size={20} />
								</div>
								<span className="empty__title">Ask about the page you are reading</span>
								<span className="empty__subtitle">
									Add a page from the toolbar, or right-click one.
								</span>
							</div>
						</div>
						<div className="composer">
							<div
								className="separator separator--row separator--bold composer__resizer"
								aria-hidden="true"
							/>
							<div className="composer__editor">
								<div className="menubar composer__menubar">
									<button type="button" className="menu-item">
										<span className="menu-item__label">Pages</span>
										<span className="menu-item__count">2</span>
									</button>
									<button type="button" className="menu-item">
										<span className="menu-item__label">Templates</span>
									</button>
									<button type="button" className="menu-item">
										<span className="menu-item__label">Tools</span>
										<span className="menu-item__count">6</span>
									</button>
									<button type="button" className="menu-item">
										<span className="menu-item__label">Skills</span>
										<span className="menu-item__count">3</span>
									</button>
								</div>
								<div className="composer__box">
									<textarea className="composer__input" placeholder="Ask about this page…" rows={2} />
								</div>
								<div className="composer__meta">
									{/* Who answers: the agent, then the model. Both are names that open their
									    picker, and both give way before the meter — the figures are short
									    and finite while a name is neither. */}
									<span className="popover-anchor">
										<button type="button" className="menu-item composer__agent">
											<span className="menu-item__value">Deep research</span>
										</button>
									</span>
									<span className="composer__meta-sep faint" aria-hidden="true">
										·
									</span>
									<span className="popover-anchor">
										<button
											type="button"
											className="menu-item composer__model"
											title="Qwen3.6-27B-MTP-UD-Q4_K_XL-131072-instruct"
										>
											<span className="menu-item__value">
												Qwen3.6-27B-MTP-UD-Q4_K_XL-131072-instruct
											</span>
										</button>
									</span>
									<span className="popover-anchor">
										<span className="meter">
											<span className="meter__bar" aria-hidden="true">
												<span
													className="meter__segment"
													style={{ width: '18%', background: 'var(--accent)' }}
												/>
												<span
													className="meter__segment"
													style={{ width: '44%', background: 'var(--success)' }}
												/>
											</span>
											<span className="meter__label">6.1k / 32k</span>
										</span>
									</span>
									<span
										className="button button--primary button--icon composer__submit"
										aria-hidden="true"
									>
										<Send size={14} />
									</span>
								</div>
							</div>
						</div>
					</div>
				</div>
			</Group>

			<Group title="Settings shell" classes=".page .page--settings .settings · __nav · __content">
				<div className="ui__frame ui__frame--settings">
					<div className="page page--settings settings">
						<nav className="settings__nav" aria-label="Sample settings sections">
							<div className="settings__brand">
								<img
									className="settings__brand-icon"
									src="./images/icon-32.png"
									alt=""
									width={24}
									height={24}
								/>
								<span className="settings__brand-label">Local Browser AI</span>
							</div>
							<span className="nav-row nav-row--rail settings__nav-item">
								<Settings size={20} />
								<span className="settings__nav-label">General</span>
							</span>
							<span className="nav-row nav-row--rail settings__nav-item nav-row--selected">
								<RefreshCw size={20} />
								<span className="settings__nav-label">Appearance</span>
							</span>
							<span className="nav-row nav-row--rail settings__nav-item">
								<Square size={20} />
								<span className="settings__nav-label">Model Providers</span>
							</span>
						</nav>
						<main className="settings__content">
							<div className="settings__column">
								<div className="section">
									<p className="section__intro">The look of the panel, and what a keystroke does.</p>
									<SettingsCard title="Appearance" actions={<span className="badge">sample</span>}>
										<div className="field">
											<span className="field__text">
												<span className="field__label">Theme</span>
											</span>
											<span className="select-wrap">
												<select className="select" aria-label="Theme" defaultValue="system">
													<option value="system">System</option>
													<option value="light">Light</option>
													<option value="dark">Dark</option>
												</select>
											</span>
										</div>
										<div className="row-item">
											<div className="row-item__text">
												<span className="row-item__title">Auto-approve reads</span>
												<span className="row-item__desc">
													A read-only tool runs without asking.
												</span>
											</div>
											<span className="row-item__control">
												<button
													type="button"
													role="switch"
													aria-checked={true}
													className="switch"
													aria-label="Auto-approve reads"
												>
													<span className="switch__knob" />
												</button>
											</span>
										</div>
									</SettingsCard>
								</div>
							</div>
						</main>
					</div>
				</div>
			</Group>

			<Group title="Card" classes=".card · .card__note · .rows · .row-item">
				<div className="card">
					<SettingsCard title="Built-in tools" hint="The set every chat starts with.">
						<p className="card__note">A note row explains something the rows below do not.</p>
						<div className="field">
							<span className="field__text">
								<span className="field__label">Working directory</span>
								<span className="field__hint">Where a relative path resolves from.</span>
							</span>
							<input className="input" defaultValue="/home/user" aria-label="Working directory" />
						</div>
						<div className="rows">
							<div className="row-item row-item--tool">
								<div className="row-item__main">
									<input
										type="checkbox"
										className="checkbox"
										aria-label="Enable read_page"
										defaultChecked
									/>
									<div className="row-item__text">
										<span className="row-item__title">
											read_page <span className="badge">read-only</span>
										</span>
										<span className="row-item__desc">
											Read a page in this chat, by handle or URL.
										</span>
									</div>
								</div>
								<span className="row-item__control" title="Run without asking">
									<span className="row-item__caption">Auto-approve</span>
									<button
										type="button"
										role="switch"
										aria-checked={true}
										className="switch"
										aria-label="Run read_page without asking"
									>
										<span className="switch__knob" />
									</button>
								</span>
							</div>
							<div className="row-item row-item--tool">
								<div className="row-item__main">
									<input type="checkbox" className="checkbox" aria-label="Enable search_web" />
									<div className="row-item__text">
										<span className="row-item__title">
											search_web <span className="badge">actions</span>
										</span>
										<span className="row-item__desc">Search the web and read the results.</span>
									</div>
								</div>
								<span className="row-item__control" title="Run without asking">
									<span className="row-item__caption">Auto-approve</span>
									<button
										type="button"
										role="switch"
										aria-checked={false}
										className="switch"
										aria-label="Run search_web without asking"
										disabled
									>
										<span className="switch__knob" />
									</button>
								</span>
							</div>
						</div>
						<div className="row">
							<button type="button" className="button button--sm">
								Reset to the shipped set
							</button>
						</div>
					</SettingsCard>
				</div>
			</Group>

			<Group
				title="File explorer shell"
				classes=".page .files · __bar · __panes · __separator · .separator · .path-crumbs · .tree · .terminal"
			>
				<div className="ui__frame">
					<div
						className="page files"
						style={{ height: 520, '--files-terminal-height': '150px' } as React.CSSProperties}
					>
						<header className="files__bar">
							<div className="files__brand">
								<FolderTree size={16} />
								<span>Files</span>
							</div>
							<div className="files__actions">
								<button type="button" className="button button--ghost button--sm">
									<RefreshCw size={14} />
									Refresh
								</button>
								<div className="files__search" role="search">
									<Search size={14} className="files__search-icon" aria-hidden="true" />
									<input
										className="input input--compact files__search-input"
										type="search"
										placeholder="Search in user"
										aria-label="Search in user"
									/>
								</div>
							</div>
						</header>
						<div className="files__panes">
							<section className="files__pane files__pane--tree">
								<div
									className="files__separator files__separator--tree separator separator--column"
									aria-hidden="true"
								/>

								<ul className="tree">
									<li>
										<div className="nav-row nav-row--tree tree__row">
											<button
												type="button"
												className="tree__toggle"
												aria-label="Collapse /home/user"
												aria-expanded={true}
											>
												<ChevronDown size={14} />
											</button>
											<button type="button" className="tree__label">
												<FolderOpen size={15} />
												<span>/home/user</span>
											</button>
										</div>
										<ul className="tree__children">
											<li>
												<div
													className="nav-row nav-row--tree tree__row nav-row--selected"
													style={{ paddingInlineStart: 24 }}
												>
													<button
														type="button"
														className="tree__toggle"
														aria-label="Expand Documents"
														aria-expanded={false}
													>
														<ChevronRight size={14} />
													</button>
													<button type="button" className="tree__label">
														<Folder size={15} />
														<span>Documents</span>
													</button>
												</div>
											</li>
										</ul>
									</li>
								</ul>
							</section>
							<section className="files__pane files__pane--listing">
								<div className="files__pane-head files__pane-head--path">
									<nav className="path-crumbs" aria-label="Sample directory">
										<span className="path-crumbs__sep">/</span>
										<button type="button" className="path-crumbs__link">
											home
										</button>
										<span className="path-crumbs__sep">/</span>
										<span className="path-crumbs__current" aria-current="page">
											user
										</span>
									</nav>
								</div>
								<p className="empty-text">This directory is empty.</p>
							</section>
							<section className="files__pane files__pane--contents">
								<div
									className="files__separator files__separator--contents separator separator--column"
									aria-hidden="true"
								/>
								{/* The heading is the open file's name, with its copy action on the
								    trailing edge; the full path is the tooltip. */}
								<p
									className="files__pane-head files__pane-head--split"
									title="/home/user/Documents/notes.md"
								>
									<span className="files__pane-head__path">notes.md</span>
									<button
										type="button"
										className="button button--ghost button--sm files__pane-head__action"
									>
										<Copy size={14} />
										Copy
									</button>
								</p>
								<div className="content">
									<pre className="code-block code-block--fill code-block--small">
										# Notes{'\n'}A line of a file, as the pane prints it.
									</pre>
								</div>
							</section>
							<section className="files__pane files__pane--terminal terminal">
								<div
									className="files__separator files__separator--terminal separator separator--row"
									aria-hidden="true"
								/>
								<div className="files__pane-head terminal__head">
									<span className="terminal__path">/home/user</span>
									<button
										type="button"
										className="button button--ghost button--icon terminal__toggle"
										aria-label="Collapse terminal"
									>
										<ChevronDown size={14} />
									</button>
								</div>
								<div className="terminal__scroll" role="log" aria-label="Sample shell transcript">
									<div className="terminal__entry">
										<p className="terminal__command">ls -l</p>
										<pre className="terminal__output">
											drwxr-x--- 1 user agents 0 2026-11-18 19:00 Documents
										</pre>
									</div>
								</div>
								<div className="terminal__form">
									<span className="terminal__prompt">
										<span className="terminal__user">lm</span>
										<span className="terminal__where">:/home/user</span>
										<span className="terminal__sign">$</span>
									</span>
									<input
										className="terminal__input"
										placeholder="help"
										aria-label="Command"
										readOnly
									/>
								</div>
							</section>
						</div>
					</div>
				</div>
			</Group>

			<Group title="Server form" classes=".mcp-editor · __head · .mcp-headers · .mcp-header · __error">
				<div className="card">
					<div className="mcp-editor">
						<div className="mcp-editor__head">Edit Deepseek</div>
						<div className="field">
							<span className="field__text">
								<span className="field__label">Label</span>
								<span className="field__hint">What the tool names prefix themselves with.</span>
							</span>
							<input className="input" defaultValue="Deepseek" aria-label="Label" />
						</div>
						<div className="field">
							<span className="field__text">
								<span className="field__label">Server URL</span>
							</span>
							<input
								className="input"
								defaultValue="https://mcp.example.com/mcp"
								aria-label="Server URL"
							/>
						</div>
						<div className="field field--stacked">
							<span className="field__text">
								<span className="field__label">Headers</span>
								<span className="field__hint">Sent with every request to this server.</span>
							</span>
							<div className="mcp-headers">
								<div className="mcp-header">
									<input className="input" defaultValue="Authorization" aria-label="Header 1 name" />
									<input className="input" defaultValue="Bearer …" aria-label="Header 1 value" />
									<button
										type="button"
										className="button button--ghost button--icon button--sm"
										aria-label="Remove header 1"
									>
										<Trash2 size={13} />
									</button>
								</div>
								<div className="mcp-header">
									<input
										className="input"
										defaultValue="X-Env"
										aria-invalid="true"
										aria-label="Header 2 name"
									/>
									<input className="input" defaultValue="test" aria-label="Header 2 value" />
									<button
										type="button"
										className="button button--ghost button--icon button--sm"
										aria-label="Remove header 2"
									>
										<Trash2 size={13} />
									</button>
									<span className="mcp-header__error">This name is already used by row 1.</span>
								</div>
								<button type="button" className="button button--sm">
									<Plus size={13} />
									Add header
								</button>
							</div>
						</div>
						<Notice tone="good">Connected. The server offers 4 tools.</Notice>
						<div className="row">
							<button type="button" className="button button--sm">
								Save server
							</button>
							<button type="button" className="button button--ghost button--sm">
								Cancel
							</button>
						</div>
					</div>
				</div>
			</Group>

			<Group title="Document view shell" classes=".page .page--scroll .markdown-view · __bar · __content">
				<div className="ui__frame" style={{ maxWidth: 660 }}>
					<div className="page page--scroll markdown-view" style={{ height: 300, minHeight: 0 }}>
						<header className="markdown-view__bar">
							<div className="markdown-view__identity">
								<span className="markdown-view__title">Example Pricing</span>
								<span className="markdown-view__summary">1,204 words · 9 sections · article</span>
							</div>
							<div className="markdown-view__actions">
								<span className="segmented" role="group" aria-label="View">
									<button type="button" className="segmented__item" aria-pressed={true}>
										Rendered
									</button>
									<button type="button" className="segmented__item" aria-pressed={false}>
										Raw
									</button>
								</span>
								<button type="button" className="button button--ghost button--sm">
									Copy Markdown
								</button>
								<button type="button" className="button button--ghost button--sm">
									Print
								</button>
							</div>
						</header>
						<div className="markdown-view__content">
							<div className="markdown">
								<p>
									The reading measure is <code className="inline-code">74ch</code>, so a document on a
									wide window keeps a column instead of running the full width.
								</p>
							</div>
						</div>
					</div>
				</div>
			</Group>

			<Grid>
				<Group title="Divider" classes=".divider">
					<Col>
						<span>Above the rule</span>
						<hr className="divider" />
						<span>Below the rule</span>
					</Col>
				</Group>
			</Grid>
		</Section>
	)
}
