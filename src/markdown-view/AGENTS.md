# `src/markdown-view` — agent guide

The Markdown view: one captured page, shown as a document in a tab of its own. `markdown-view.html` is the entry point
(`window.location.search` names the tab) and it appears in the context menu as **Convert to Markdown**.

Vocabulary lives in `ontology.yml` under `page` (`markdown-view`, `extraction`, `representation`) and `ui`.

Local rules:

- **The look is the kit's.** This file adds the document chrome only: the bar, the measure (`--viewer-measure`), the
  status column and the print sheet. The view switch is `.segmented`, the source view is `.code-block` and the
  truncation notice is `.notice`, all from `src/styles/kit/` and all shown in `ui.html` (`#containers`).
- **Read-only.** Nothing here adds a page to a chat, touches a conversation or writes storage. It opens, converts and
  shows; every edit belongs to the panel or to Settings.
- **The conversion is the chat's own.** `getTabInfo` → `extractTab` → `processExtraction` is the same three calls
  `extractPage` in `src/state/browser.ts` makes, minus the panel's state. Never write a second markdown pipeline, and
  never move the conversion into the worker: it has no `DOMParser` and no Readability.
- **The look is shared, the chrome is not.** The rendered view reuses `src/app/components/Markdown.tsx` and the
  `.markdown` rules from `src/styles/markdown.css`. This folder owns only the bar, the reading measure
  (`--viewer-measure`) and the print sheet. A future "paper" theme is a change to `markdown-view.css` alone.
- **One theme, from Settings.** `initSettings()` writes `data-theme` and `--text-scale` on `<html>`, exactly as the
  panel and Settings do, so Appearance needs no code here. The print block forces the light palette because paper is not
  a screen, and it has to match `tokens.css`'s specificity (`:root[data-theme]`, `:root:not([data-theme='light'])`) or
  the dark rules win.
- **Raw means raw.** The Raw view and **Copy Markdown** hand over `page.markdown` verbatim — the text the model would
  receive. Do not prettify, re-render or re-wrap it.
- The bar's words are fixed: **Rendered**, **Raw**, **Copy Markdown**, **Print**, and **Copied** for a moment after a
  copy. `50-markdown-view` is the promise as a test, and `npm run e2e:ext` proves the real extractor feeds it.

See `../AGENTS.md` for architecture and `../../ontology.yml` for names.
