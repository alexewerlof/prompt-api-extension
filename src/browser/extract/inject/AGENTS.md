# `src/browser/extract/inject` — the injected extraction

`extractPageInPageContext` runs **inside the tab**. `chrome.scripting.executeScript({ func })` serializes a function
with `Function.prototype.toString()` and builds it in the page, so nothing from module scope travels with it: a call to
an imported helper arrives as a `ReferenceError`. That is why this folder exists in this shape.

## How it works

The parts are ordinary modules, each importable and unit-tested. At build time `scripts/extract-source.js` bundles this
folder with rolldown into **one IIFE** and puts it _inside_ a single function body:

```js
function extractPageInPageContext(request) {
	var __lbaiExtract = (function (exports) {
		/* …every module… */
	})({})
	return __lbaiExtract.extractPageInPageContext(request)
}
```

That function is what the worker receives — through the Vite virtual module `virtual:lbai-extractor` in
`vite.sw.config.ts`, declared for TypeScript in `src/types/extractor.d.ts`. So:

- `import` between files here is fine, and is how the parts compose;
- a call from the injected function to anything **outside** this folder is not, because the bundler would have to inline
  it too and it would drag the app in with it;
- no module may read module-scope mutable state at call time. Pass it in, or create it inside the exported function,
  because the injected function can be called many times in one page and each call must start clean.

## The parts

| File               | Concern                                                                     |
| ------------------ | --------------------------------------------------------------------------- |
| `types.ts`         | The request and the result. Types vanish at build, so anything goes here.   |
| `metadata.ts`      | Who the page is: address, title, description, byline, icon, selection.      |
| `visibility.ts`    | Whether a node is on screen. The one judgement markup alone cannot make.    |
| `boilerplate.ts`   | What is not content: tags that never carry prose, and banner-shaped blocks. |
| `clean-markup.ts`  | The live DOM → cleaned markup, via a clone that follows shadow roots.       |
| `accessibility.ts` | The role/name/state skeleton, plus the control count.                       |
| `dropped.ts`       | The development-only record of what went, for `npm run pages`.              |
| `index.ts`         | Composition: the injected function itself, and its failure path.            |

Dependency direction runs one way — `index` → the parts, `clean-markup`/`accessibility` →
`visibility`/`boilerplate`/`metadata`, and `dropped` on its own. Keep it that way: a cycle would still bundle, but it
would also mean two concerns have been merged.

## Rules

- **One concern per file, with its own test.** Each module has a sibling `*.test.ts`; add cases there rather than in
  `index.test.ts`, which only covers what composing them decides.
- **Take the document, not the globals.** `readMetadata(doc)`, `cleanMarkup(root, options)`,
  `buildAccessibilitySkeleton(root, options)` — a module that reaches for `document` cannot be pointed at a fixture, and
  both production and tests get the same code.
- **A DOM type is the only thing that may be assumed.** No `innerText` in jsdom, for instance: a test that needs it
  stubs it, and the module reads it defensively (`?? ''`).
- **`index.ts` is the only file with a `try` around everything.** The page is hostile and a throw there becomes
  "injection failed" rather than "this page could not be read".
- **Do not add a `debug` field to a module's output.** Dropping is reported through the `record` callback, so a capture
  that is not debugging pays nothing.
- `assembly.test.ts` runs the **assembled** source, in a child process, and compares it with the modules. It is the
  guard for this whole arrangement: if a helper stops being inlined, every other test still passes and only this one
  fails.
- **Measure before and after with `npm run pages`.** The captures in `dev/pages/` print coverage per page; a change to
  what is dropped should move those numbers deliberately, and a page that loses coverage without a reason is the bug
  this suite exists to catch.

See `../AGENTS.md` for the extraction as a whole and `../../AGENTS.md` for the architecture.
