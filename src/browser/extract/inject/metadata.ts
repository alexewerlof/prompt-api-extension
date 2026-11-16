/**
 * Who the page is: its address, title, description, favicon and byline.
 *
 * Read from the live document, so it is also the only part of the result a `selection`
 * request needs — and it is what lets a viewer name a capture without looking at the tab.
 */

export type PageMetadata = {
	url: string
	baseUrl: string
	canonicalUrl: string
	title: string
	description: string
	lang: string
	faviconUrl: string
	byline: string
	publishedTime: string
	selection: string
}

/**
 * Resolve a page-relative URL against the document's own base.
 *
 * A capture is sent somewhere else to be read, so a `/next` link must arrive as
 * `https://example.com/next`. An unparseable value is returned untouched rather than
 * dropped: a link that reads oddly is still better than one that vanished.
 */
export function absoluteUrl(value: string, baseUrl: string): string {
	if (!value) return ''
	try {
		return new URL(value, baseUrl).toString()
	} catch {
		return value
	}
}

/** The text the user has selected, or `''` when there is none or the page refuses to say. */
function selectedText(doc: Document): string {
	try {
		return doc.defaultView?.getSelection()?.toString().trim() ?? ''
	} catch {
		return ''
	}
}

/** Everything that identifies the page, independent of what it says. */
export function readMetadata(doc: Document): PageMetadata {
	const meta = (selector: string): string => {
		const element = doc.querySelector<HTMLMetaElement>(selector)
		return element?.content?.trim() ?? ''
	}

	const canonical = doc.querySelector<HTMLLinkElement>('link[rel="canonical"]')
	const icon = doc.querySelector<HTMLLinkElement>('link[rel~="icon"]')
	const baseUrl = doc.baseURI

	return {
		url: doc.location?.href ?? baseUrl,
		baseUrl,
		canonicalUrl: absoluteUrl(canonical?.href ?? '', baseUrl),
		title: doc.title,
		description:
			meta('meta[name="description"]') ||
			meta('meta[property="og:description"]') ||
			meta('meta[name="twitter:description"]'),
		lang: doc.documentElement.lang || '',
		faviconUrl: absoluteUrl(icon?.href ?? '', baseUrl),
		byline: meta('meta[name="author"]') || meta('meta[property="article:author"]'),
		publishedTime: meta('meta[property="article:published_time"]') || meta('meta[name="date"]'),
		selection: selectedText(doc),
	}
}
