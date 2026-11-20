/**
 * What a capture holds, and why each part is needed.
 *
 * A capture is the DOM of a page as a browser had it, plus the facts the in-page extractor
 * consults that the markup alone cannot answer. Replaying one needs **no network and no
 * extension**: `dev/pages/replay.mjs` renders it in Chromium, runs the real injector on it
 * and feeds the result through the real pipeline.
 *
 * - `html` — `documentElement.outerHTML` with `script`/`noscript` removed. Not the
 *   serialized source: what the page *is* once it has run, which is all extraction sees.
 * - `visibleText` — `document.body.innerText` at capture time. The baseline every coverage
 *   number is measured against: "the page said 2,765 words; we captured 40".
 * - `hidden` — for each element the browser's own `checkVisibility()` calls invisible, its
 *   path in the captured tree (`0.12.3`, child indices from `<html>`) and the computed
 *   `display`/`visibility` it had. This is the part a plain HTML dump cannot carry: without
 *   it, a replay has no stylesheets and every block looks visible, which changes
 *   the extractor's choice completely (measured on an Amazon product page: 7 words captured
 *   from a 4,301-word page, versus the real run's output). It is also how a
 *   `display: contents` wrapper keeps answering the way Chromium does. A path, not a
 *   document-order index: stripping `script` shifts indices, and a shifted record marked
 *   the whole of `<div id="a-page">` invisible.
 * - `expect` — what the capture is *for*: the phrases that must survive and the share of
 *   the page's words that must be kept. Written by hand, edited when the extractor
 *   deliberately gets better.
 */

/** Bumped when a field changes meaning; a capture with another version is refused. */
export const CAPTURE_VERSION = 1

/**
 * The minimum share of a page's visible words a capture may lose before it counts as a
 * failure, per capture in `expect.minCoverage`.
 */
export const DEFAULT_MIN_COVERAGE = 0.5
