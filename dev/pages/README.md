# Captured pages — extraction fixtures

A capture is one page, frozen: the DOM as a browser rendered it, plus the visibility facts that usually live in
stylesheets. `npm run pages` replays every capture through the **real** in-page extractor and the **real** pipeline,
prints what a chat would receive, and exits non-zero if a capture falls outside what it expects.

That is the point: extraction bugs are reported from real pages ("this shop's page gave me one review"), and without a
capture the only way to see one again is to reopen the page and run the extension. A capture needs no network, no
extension and no login — and it does not change under you between runs.

The extractor that is replayed is not a copy: `scripts/extract-source.js` assembles `src/browser/extract/inject/` into
the same single function the worker injects, and a replay evaluates exactly that text.

```console
$ npm run pages                     # every capture, with a coverage report
$ npm run pages -- amazon            # just the ones whose name contains "amazon"
$ npm run pages -- --markdown 800    # …and print the markdown it produced
$ npm run pages -- --variants        # …and what the other representations would say
```

The report is written for whoever is debugging the extraction, human or agent:

```text
local/amazon-product
  capture   1,445,819 chars of HTML · 6,965 elements · 3,178 recorded invisible
  page      16,597 chars / 2,760 words visible
  extracted 115,057 chars of cleaned HTML · 25,183 chars of skeleton · 16,399 chars of text
  pipeline  text · 57,255 chars / 2,407 words · 30 headings · 87.2% of the page
  dropped
     23,427  <div#a-popover-pricingFeedback-modal-content class="a-popover-prelo…>  hidden — the browser reported it invisible
      2,081  <div role="navigation">  chrome — page chrome matched by role or by a banner-ish name
  headings
    # TP-Link LS105G 5-Port Gigabit Network Switch …
    # About this item
```

`coverage` is markdown words ÷ the page's own word count, so a page that silently loses most of itself is visible at a
glance. `dropped` is the extractor's own report (`InjectRequest.debug`, development only) of the biggest subtrees it
removed and why: `hidden` (the browser said so), `tag` (a tag the extractor always removes) or `chrome` (a role or a
banner-ish name).

## Adding a capture

**From the page you are looking at**, which is the useful case — a shop, a search engine and anything behind a login
cannot be fetched by a bot:

```console
# Chrome started with --remote-debugging-port=9222, on the page you want
$ npm run capture -- --cdp http://localhost:9222 --name my-shop-product
```

**From a public URL**, when a plain fetch is enough:

```console
$ npm run capture -- https://example.com/article --name example-article
```

Add `--local` to write under `dev/pages/local/` instead, which is git-ignored: a capture of somebody else's page should
not be committed. `dev/pages/local/` is replayed by exactly the same command, so a personal fixture still protects this
machine's extraction.

A committed capture is three things in one directory:

- `page.html` — `documentElement.outerHTML` with `script`/`noscript` removed.
- `page.json` — the URL, the page's own text, the visibility record, and `expect` (below).
- `expect` inside `page.json` — what must stay true:

```json
{
	"minCoverage": 0.9,
	"representation": "text",
	"mustInclude": ["Eight gigabit ports, plug and play"],
	"mustExclude": ["Autumn sale"],
	"why": "A product page: Readability used to keep only the longest review."
}
```

`why` is not decorative — it is the only thing that stops the next person from deleting a fixture whose failure they do
not understand.

## Why the record carries visibility

`checkVisibility()` can only be asked of a live node, and a replay has no stylesheets (every request is aborted, so
nothing can be fetched). Left to the markup alone, every hidden block looks visible — measured on the Amazon capture,
that changed the pipeline from 2,407 words to 7 words, because Readability scores a completely different set of blocks.
So the capture records, for each element the browser calls invisible, its path in the captured tree and the computed
`display`/`visibility` that explained the verdict; the replay puts those back and stubs the API with the recorded
answers.

A path (`0.12.3`, child indices from `<html>`), not a document-order index: stripping `script` shifts indices, and an
earlier version of this harness silently marked the whole of `<div id="a-page">` invisible because of it.

## Limits worth knowing

- **Shadow content is not captured.** `outerHTML` serializes the light tree, so a page built from web components
  captures empty. The extractor does follow open shadow roots; that difference is a limit of the fixture, and
  `npm run e2e:ext` is where shadow DOM is covered.
- **A hand-written fixture has no recorded text**, so the replay measures the page it rendered instead (`page.json`'s
  `visibleText` is `""`). That is honest for inline styles, which is all a fixture uses.
- **Captures do not test the pipeline's DOM assumptions.** They run the extractor in real Chromium and the pipeline on
  jsdom, which is the same split as production, but nothing here covers tabs, permissions or the service worker — that
  is `npm run e2e` and `npm run e2e:ext`.
