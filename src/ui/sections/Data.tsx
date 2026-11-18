import { useState } from 'react'
import {
	ChevronDown,
	CircleCheck,
	FileText,
	Folder,
	ListSortAscending,
	ListSortDescending,
	Star,
	Trash2,
} from 'lucide-react'
import { Col, Group, Row, Section } from '../showcase'

/**
 * Tables and source listings: the file explorer's `ls -l`, the provider's model table and a
 * captured page's own table share one frame, two modifiers and three cell classes.
 */
export function Data() {
	// The listing's head is live, so a click shows the arrow it moves and the state it names.
	const [sorted, setSorted] = useState<{ key: string; descending: boolean }>({ key: 'name', descending: false })
	const sortBy = (key: string) =>
		setSorted((current) =>
			current.key === key ? { key, descending: !current.descending } : { key, descending: false },
		)
	const head = (key: string, label: string, numeric = false) => {
		const active = sorted.key === key
		const Mark = active && sorted.descending ? ListSortDescending : ListSortAscending
		return (
			<th
				scope="col"
				className={numeric ? 'table__num' : undefined}
				aria-sort={active ? (sorted.descending ? 'descending' : 'ascending') : 'none'}
			>
				<button type="button" className="table__sort" onClick={() => sortBy(key)}>
					{label}
					<Mark
						size={12}
						className="table__sort-mark"
						aria-hidden="true"
						data-direction={active ? (sorted.descending ? 'descending' : 'ascending') : 'none'}
					/>
				</button>
			</th>
		)
	}

	return (
		<Section
			id="data"
			title="Data"
			note={
				<>
					One table for every table. <code className="inline-code">.table</code> carries the frame,{' '}
					<code className="inline-code">--sticky</code> pins the head to a scrolling pane and{' '}
					<code className="inline-code">--fixed</code> keeps a column from eating the rest.
				</>
			}
		>
			<Group
				title="Listing"
				classes=".table .table--sticky · __sort · __sort-mark · __num · __muted · __mono · __row--selected"
			>
				<div className="listing__scroll">
					<table className="table table--sticky">
						<thead>
							<tr>
								{head('name', 'Name')}
								{head('mode', 'Mode')}
								{head('owner', 'Owner')}
								{head('size', 'Size', true)}
								{head('mtime', 'Modified')}
								<th scope="col">
									<span className="sr-only">Delete</span>
								</th>
							</tr>
						</thead>
						<tbody>
							<tr>
								<td>
									<button type="button" className="listing__name listing__name--dir">
										<Folder size={14} />
										<span>Documents</span>
									</button>
								</td>
								<td>
									<code className="table__mono">drwxr-x---</code>
								</td>
								<td className="table__muted">user:user</td>
								<td className="table__num">4.0K</td>
								<td className="table__muted">2026-11-16 12:40</td>
								<td className="listing__actions" />
							</tr>
							<tr className="table__row--selected">
								<td>
									<button type="button" className="listing__name">
										<FileText size={14} />
										<span>notes.md</span>
									</button>
								</td>
								<td>
									<code className="table__mono">-rw-r--r--</code>
								</td>
								<td className="table__muted">user:user</td>
								<td className="table__num">1.2K</td>
								<td className="table__muted">2026-11-16 11:02</td>
								<td className="listing__actions">
									<button
										type="button"
										className="button button--ghost button--icon button--sm hover-action"
										aria-label="Delete notes.md"
										style={{ opacity: 1 }}
									>
										<Trash2 size={14} />
									</button>
								</td>
							</tr>
							<tr>
								<td>
									<button type="button" className="listing__name">
										<FileText size={14} />
										<span>p1 → pages/example-com-example-pricing-20261116T124007.md</span>
									</button>
								</td>
								<td>
									<code className="table__mono">lrwxrwxrwx</code>
								</td>
								<td className="table__muted">user:user</td>
								<td className="table__num">—</td>
								<td className="table__muted">—</td>
								<td className="listing__actions" />
							</tr>
						</tbody>
					</table>
				</div>
			</Group>

			<Group title="Model table" classes=".table .table--fixed · __col-* · __model-line">
				<div className="models__scroll">
					<table className="table table--fixed models-table">
						<thead>
							<tr>
								<th className="models-table__col-use">
									<span className="sr-only">Use</span>
								</th>
								<th>Model</th>
								<th className="models-table__col-modality">input</th>
								<th className="models-table__col-modality">output</th>
								<th className="models-table__col-num">Context</th>
								<th className="models-table__col-num">Max output</th>
								<th className="models-table__col-reasoning">Reasoning</th>
							</tr>
						</thead>
						<tbody>
							<tr>
								<td className="models-table__col-use">
									<button
										type="button"
										role="switch"
										aria-checked={true}
										className="switch"
										aria-label="Use fake-model"
									>
										<span className="switch__knob" />
									</button>
								</td>
								<td className="models-table__model">
									<div className="models-table__model-line">
										<span className="models-table__name" title="fake-model">
											fake-model
										</span>
										<span className="models-table__loaded" title="Loaded in the server">
											<CircleCheck size={13} />
										</span>
										<span
											className="models-table__default models-table__default--on"
											title="Default model"
										>
											<Star size={13} fill="currentColor" />
										</span>
									</div>
								</td>
								<td className="models-table__cell-modality">
									<span className="models-table__modalities">
										<span className="models-table__modality">
											<FileText size={12} />
										</span>
									</span>
								</td>
								<td className="models-table__cell-modality">
									<span className="models-table__modalities">
										<span className="models-table__modality">
											<FileText size={12} />
										</span>
									</span>
								</td>
								<td className="table__num">32k</td>
								<td className="table__num">~8k</td>
								<td className="models-table__reasoning">
									<span className="select-wrap">
										<select
											className="select"
											aria-label="Reasoning effort for fake-model"
											defaultValue=""
										>
											<option value="">Default</option>
											<option value="low">Low</option>
										</select>
										<ChevronDown className="select__chevron" size={14} />
									</span>
								</td>
							</tr>
							<tr>
								<td className="models-table__col-use">
									<button
										type="button"
										role="switch"
										aria-checked={false}
										className="switch"
										aria-label="Use small-model"
									>
										<span className="switch__knob" />
									</button>
								</td>
								<td className="models-table__model">
									<div className="models-table__model-line">
										<span className="models-table__name">small-model</span>
										<button
											type="button"
											className="button button--ghost button--icon button--sm models-table__default hover-action"
											aria-label="Make small-model the default model"
											style={{ opacity: 1 }}
										>
											<Star size={13} />
										</button>
									</div>
								</td>
								<td className="models-table__cell-modality">
									<span className="table__muted">—</span>
								</td>
								<td className="models-table__cell-modality">
									<span className="table__muted">—</span>
								</td>
								<td className="table__num">8k</td>
								<td className="table__num">~2k</td>
								<td className="models-table__reasoning">
									<span className="table__muted" title="This model has no reasoning control">
										—
									</span>
								</td>
							</tr>
						</tbody>
					</table>
				</div>
			</Group>

			<Group title="Source listing" classes=".code-block · --fill · --small · .inline-code">
				<Col>
					<pre className="code-block code-block--small">{`dr-xr-x---    2 user agents 4096 2026-11-16 12:40 /etc
drwxrwx---    3 user agents 4096 2026-11-16 12:40 /var/chats/chat_a1b2c3
-rw-r--r--    1 lm   agents 1204 2026-11-16 12:40 /home/user/Documents/notes.md`}</pre>
					<Row>
						<code className="inline-code">drwxrwx---</code>
						<span className="hint">A mode string, inline in prose.</span>
					</Row>
				</Col>
			</Group>
		</Section>
	)
}
