import { Markdown } from '../../app/components/Markdown'
import { markdownSample } from '../fixtures'
import { Col, Group, Section } from '../showcase'

/**
 * The rendered document, and the source view of it.
 *
 * `.markdown` is Streamdown's markup plus `src/styles/markdown.css`; it is shared by the
 * transcript and the Markdown view, so the same answer reads the same in both.
 */
export function MarkdownSection() {
	return (
		<Section
			id="markdown"
			title="Markdown"
			note={
				<>
					One stylesheet (<code className="inline-code">src/styles/markdown.css</code>) for the transcript and
					the Markdown view. Code highlighting is lowlight over seven grammars; math is KaTeX, loaded on
					demand. Raw HTML in an answer stays inert text — <code className="inline-code">rehype-raw</code> is
					deliberately absent.
				</>
			}
		>
			<Group title="Rendered answer" classes=".markdown">
				<div style={{ maxWidth: 640 }}>
					<Markdown text={markdownSample} />
				</div>
			</Group>

			<Group title="Raw HTML stays text" classes=".markdown (no rehype-raw)">
				<div style={{ maxWidth: 640 }}>
					<Markdown text={'A tag in an answer is text: <button onclick="alert(1)">click</button>'} />
				</div>
			</Group>

			<Group title="Source view" classes=".code-block">
				<Col>
					<pre className="code-block">{markdownSample}</pre>
				</Col>
			</Group>
		</Section>
	)
}
