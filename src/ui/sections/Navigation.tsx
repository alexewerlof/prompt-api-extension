import { useState } from 'react'
import {
	Brain,
	ChevronDown,
	ChevronRight,
	FileText,
	Folder,
	FolderOpen,
	MemoryStick,
	Plus,
	Settings,
	Star,
	Trash2,
	Wrench,
} from 'lucide-react'
import { MenuButton } from '../../app/components/MenuButton'
import { Popover } from '../../app/components/Popover'
import { Col, Group, Row, Section } from '../showcase'

/**
 * Navigation and the two menu layers: the column of rows (a settings rail, a tree), the
 * menu-bar item, and the panel it opens.
 *
 * The menu bar here is live — each item is the trigger of a real `Popover` — because a menu's
 * geometry only exists once it is on screen against its trigger.
 */
export function Navigation() {
	const [open, setOpen] = useState<string | null>(null)
	const close = () => setOpen(null)
	const toggle = (id: string) => setOpen((current) => (current === id ? null : id))

	return (
		<Section
			id="navigation"
			title="Navigation and menus"
			note={
				<>
					One column of rows at two densities — <code className="inline-code">.nav-row--rail</code> for a
					menu, <code className="inline-code">.nav-row--tree</code> for a hierarchy — and one popover for
					every menu in the panel. The menu bar above is live: click an item.
				</>
			}
		>
			<Group title="Rail row" classes=".nav-row .nav-row--rail · .nav-row--selected">
				<Col>
					<span className="nav-row nav-row--rail">
						<Settings size={20} />
						<span>General</span>
					</span>
					<span className="nav-row nav-row--rail ui__hover">
						<Wrench size={20} />
						<span>Tools (painted hover)</span>
					</span>
					<span className="nav-row nav-row--rail nav-row--selected">
						<MemoryStick size={20} />
						<span>Memory (selected)</span>
					</span>
					<span className="nav-row nav-row--rail ui__focus">
						<Brain size={20} />
						<span>Context (focus ring)</span>
					</span>
				</Col>
			</Group>

			<Group title="Tree row" classes=".nav-row .nav-row--tree · .tree__toggle · .tree__label">
				<Col>
					<span className="nav-row nav-row--tree">
						<button
							type="button"
							className="tree__toggle"
							aria-label="Collapse example"
							aria-expanded={true}
						>
							<ChevronDown size={14} />
						</button>
						<button type="button" className="tree__label">
							<FolderOpen size={15} />
							<span>/home/user</span>
						</button>
					</span>
					<span className="nav-row nav-row--tree nav-row--selected" style={{ paddingInlineStart: 24 }}>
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
					</span>
					<span className="nav-row nav-row--tree" style={{ paddingInlineStart: 44 }}>
						<span className="tree__toggle" aria-hidden="true" />
						<button type="button" className="tree__label">
							<Folder size={15} />
							<span>project</span>
						</button>
					</span>
				</Col>
			</Group>

			<Group title="Menu bar (live)" classes=".menu-item · __label · __count · __value · .popover--flush" menu>
				<div className="menubar">
					<Popover
						open={open === 'pages'}
						onClose={close}
						flush
						width={300}
						trigger={
							<MenuButton
								block="pages-menu__trigger"
								label="Pages"
								count={2}
								expanded={open === 'pages'}
								onClick={() => toggle('pages')}
							/>
						}
					>
						<div className="popover__header">
							<span className="popover__group-label">Pages in this chat</span>
							<button
								type="button"
								className="button button--ghost button--icon button--sm"
								aria-label="Add page to chat"
							>
								<Plus size={14} />
							</button>
						</div>
						<div className="popover__list">
							<ul className="pages-menu__list">
								<li className="pages-menu__item">
									<button type="button" className="page-chip page-chip--list">
										<FileText size={13} className="page-chip__icon" />
										<span className="page-chip__title">Example Pricing</span>
										<span className="page-chip__stamp">12:40:07</span>
										<span className="page-chip__host">example.com</span>
									</button>
								</li>
								<li className="pages-menu__item pages-menu__item--pending">
									<button type="button" className="page-chip page-chip--list">
										<FileText size={13} className="page-chip__icon" />
										<span className="page-chip__title">Example changelog</span>
										<span className="page-chip__stamp">Nov 15, 09:12:44</span>
										<span className="page-chip__host">example.com</span>
									</button>
									<button
										type="button"
										className="pages-menu__remove"
										aria-label="Remove from this chat"
									>
										<Trash2 size={13} />
									</button>
								</li>
							</ul>
						</div>
					</Popover>

					<Popover
						open={open === 'templates'}
						onClose={close}
						flush
						width={280}
						trigger={
							<MenuButton
								block="templates-menu__trigger"
								label="Templates"
								expanded={open === 'templates'}
								onClick={() => toggle('templates')}
							/>
						}
					>
						<p className="popover__empty">No templates match.</p>
					</Popover>

					<Popover
						open={open === 'tools'}
						onClose={close}
						flush
						width={320}
						trigger={
							<MenuButton
								block="tools-menu__trigger"
								label="Tools"
								count={6}
								countBusy
								expanded={open === 'tools'}
								onClick={() => toggle('tools')}
							/>
						}
					>
						<div className="popover__header">
							<span className="popover__group-label">Tool sets</span>
							<button
								type="button"
								className="button button--ghost button--icon button--sm"
								aria-label="Tool settings"
							>
								<Settings size={14} />
							</button>
						</div>
						<div className="popover__list">
							<ul className="set-tree">
								<li>
									<div className="set-tree__head">
										<input
											type="checkbox"
											className="checkbox"
											aria-label="Enable built-in tools"
											defaultChecked
										/>
										<button type="button" className="set-tree__toggle">
											<ChevronDown size={13} />
											<span className="set-tree__label">Built-in</span>
										</button>
										<span className="set-tree__meta">6</span>
									</div>
									<ul className="set-tree__items">
										<li className="set-tree__row">
											<input
												type="checkbox"
												className="checkbox"
												aria-label="Enable read_page"
												defaultChecked
											/>
											<span className="set-tree__text">
												<span className="popover__item-main">read_page</span>
												<span className="popover__item-sub">Read a page in this chat</span>
											</span>
										</li>
										<li className="set-tree__row">
											<input
												type="checkbox"
												className="checkbox"
												aria-label="Enable remember"
												defaultChecked
											/>
											<span className="set-tree__text">
												<span className="popover__item-main">remember</span>
												<span className="popover__item-sub">Save a memory</span>
											</span>
										</li>
									</ul>
								</li>
								<li>
									<div className="set-tree__head">
										<input type="checkbox" className="checkbox" aria-label="Enable Deepseek" />
										<button type="button" className="set-tree__toggle">
											<ChevronRight size={13} />
											<span className="set-tree__label">Deepseek</span>
										</button>
										<span className="set-tree__meta">off</span>
									</div>
								</li>
							</ul>
							<p className="set-tree__hint">
								A server that is switched off keeps its tools out of the prompt.
							</p>
						</div>
					</Popover>

					<Popover
						open={open === 'skills'}
						onClose={close}
						flush
						width={320}
						trigger={
							<MenuButton
								block="skills-menu__trigger"
								label="Skills"
								count={2}
								expanded={open === 'skills'}
								onClick={() => toggle('skills')}
							/>
						}
					>
						<div className="popover__header">
							<span className="popover__group-label">Skills</span>
							<button
								type="button"
								className="button button--ghost button--icon button--sm"
								aria-label="Manage skills"
							>
								<Settings size={14} />
							</button>
						</div>
						<div className="popover__list">
							<ul className="set-tree">
								<li className="set-tree__group">
									<div className="set-tree__head">
										<input
											type="checkbox"
											className="checkbox"
											aria-label="Enable every built-in skill"
											defaultChecked
										/>
										<button type="button" className="set-tree__toggle">
											<ChevronDown size={13} />
											<span className="set-tree__label">Built-in</span>
										</button>
										<span className="set-tree__meta">3</span>
									</div>
									<ul className="set-tree__items">
										<li>
											<label className="set-tree__row">
												<input
													type="checkbox"
													className="checkbox"
													aria-label="Enable long-document"
													defaultChecked
												/>
												<span className="set-tree__text">
													<span className="popover__item-main">long-document</span>
													<span className="popover__item-sub">
														Read a long page one section at a time, and cite the heading.
													</span>
												</span>
											</label>
										</li>
										<li>
											<label className="set-tree__row">
												<input
													type="checkbox"
													className="checkbox"
													aria-label="Enable search-results"
													defaultChecked
												/>
												<span className="set-tree__text">
													<span className="popover__item-main">search-results</span>
													<span className="popover__item-sub">
														Answer from the pages behind a results page, not the snippets.
													</span>
												</span>
											</label>
										</li>
									</ul>
								</li>
								<li className="set-tree__group">
									<div className="set-tree__head">
										<input
											type="checkbox"
											className="checkbox"
											aria-label="Enable every skill of yours"
										/>
										<button type="button" className="set-tree__toggle">
											<ChevronRight size={13} />
											<span className="set-tree__label">Yours</span>
										</button>
										<span className="set-tree__meta">1</span>
									</div>
								</li>
							</ul>
							<p className="set-tree__hint">
								Each skill adds one line to every request. The model reads a skill&apos;s body with the
								shell when it needs it.
							</p>
						</div>
					</Popover>

					<MenuButton
						block="thinking-menu__trigger"
						label="Thinking"
						muted
						expanded={false}
						onClick={() => undefined}
					/>
					<MenuButton
						block="sample-menu__trigger"
						label="Disabled"
						expanded={false}
						disabled
						onClick={() => undefined}
					/>
				</div>
			</Group>

			<Group
				title="Popover body"
				classes=".popover__list · __group · __item · __item--selected · __empty · __footer"
			>
				<div className="popover-anchor ui__inline-popover">
					<div className="popover">
						<div className="popover__list">
							<div className="popover__group">
								<div className="popover__group-label">Group label</div>
								<button type="button" className="popover__item">
									<FileText size={13} />
									<span className="popover__item-main">An item</span>
									<ChevronRight size={13} className="popover__item-arrow" />
								</button>
								<button type="button" className="popover__item popover__item--selected">
									<span className="popover__item-main">A selected item</span>
									<span className="popover__item-muted">current</span>
								</button>
								<button type="button" className="popover__item popover__item--stacked">
									<span className="popover__item-main">A two-line item</span>
									<span className="popover__item-sub">with a quieter second line under it</span>
								</button>
							</div>
							<div className="popover__group">
								<p className="popover__empty">Nothing to show here.</p>
							</div>
							{/* A model row is a kit row, not a bar item: the panel's model menu hangs from
							    the name in the meta row, so the gallery keeps the row itself here. */}
							<div className="popover__group">
								<div className="popover__group-label">Model row</div>
								<div className="popover__model popover__model--selected">
									<button type="button" className="popover__item popover__item--model">
										<span className="popover__item-row">
											<span className="popover__item-main">fake-model</span>
										</span>
										<span className="popover__item-facts">
											<span className="popover__item-token">32k ctx</span>
											<span className="popover__item-token">·</span>
											<span className="popover__item-token">8k out</span>
											<span className="popover__item-modalities">
												<span className="popover__item-modality">
													<FileText size={12} />
												</span>
											</span>
											<span className="popover__item-reasoning">
												<Brain size={12} />
											</span>
										</span>
									</button>
									<span className="popover__item-star popover__item-star--on" title="Default model">
										<Star size={13} fill="currentColor" />
									</span>
								</div>
							</div>
						</div>
						<div className="popover__footer">
							<span className="faint">A footer</span>
							<span className="spacer" />
							<button type="button" className="button button--sm">
								Action
							</button>
						</div>
					</div>
				</div>
			</Group>

			<Group title="Path crumbs" classes=".path-crumbs · __sep · __link · __current">
				<Row>
					<nav className="path-crumbs" aria-label="Sample directory">
						<span className="path-crumbs__sep">/</span>
						<button type="button" className="path-crumbs__link">
							home
						</button>
						<span className="path-crumbs__sep">/</span>
						<button type="button" className="path-crumbs__link">
							user
						</button>
						<span className="path-crumbs__sep">/</span>
						<span className="path-crumbs__current" aria-current="page">
							Documents
						</span>
					</nav>
				</Row>
			</Group>
		</Section>
	)
}
