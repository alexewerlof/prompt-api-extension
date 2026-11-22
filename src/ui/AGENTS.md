# `src/ui` — the component gallery

A page, `ui.html`, that renders **every shared component from the classes the app uses**, so a change to the kit can be
seen in a browser instead of in the built extension. It is deployed but unlinked: no manifest key, no button, and
nothing navigates to it. Reach it by URL — `/ui.html` in the dev server (`npm run dev`, with hot reload) or in the built
harness (`npm run serve`), `chrome-extension://<id>/ui.html` in the pack.

## What it is for

The visual loop it replaces was "build, reload the extension, screenshot, paste". The main reader is the agent changing
the component, so the page is built around **snapshots**: `npm run e2e -- 52` writes one image per component group into
`dev/e2e/artifacts`, and an image is exact when the thing it names fits one screen.

Two consequences shape everything else:

- **One section per view, chosen by the fragment** (`ui.html#controls`). Every section on one long page could not be
  photographed — the column was 13,000 px tall and a capture either clipped it or stitched wrong.
- **The snapshot unit is the group**, not the section: a group is one component, its caption and its sample, and it is
  the largest thing Chromium can photograph correctly. A capture of anything taller than the window comes back looking
  complete with a blank tail, which is worse than a small image. `52-ui-gallery` asserts every group is under one screen
  for exactly this reason.

It is also a **scoping test**: `main.tsx` imports all five surface stylesheets at once (`app`, `settings`, `files`,
`files/terminal`, `markdown-view`), so a rule that escapes its page shows up as damage here, whichever route it lands
on.

## The shell

A bar on top, a **section rail** beside a **column of samples** (`.ui__bar`, `.ui__layout`, `.ui__rail`, `.ui__body`),
the shape Settings uses.

What is load-bearing:

- **The page is the only scroller.** `.ui` is `.page page--scroll`; the bar and the rail stick (`top: 0` and
  `top: var(--ui-bar)`) and `--ui-bar` is the one number that keeps the rail under the bar, so the bar is a fixed 48 px
  and the hint is what goes when the window narrows. Nothing nests a scroller, which is what keeps an element capture of
  a sample reliable.
- **The route is the fragment.** A rail click writes `#controls`, `hashchange` renders that section, Back walks the
  sections, and an unknown or empty fragment is rewritten to the first one so the URL always names what is on screen.
  Only the current section is in the document; the rest are unmounted.
- **The rail is the rail**: `.nav-row nav-row--rail` rows, the current one marked `nav-row--selected` with
  `aria-current="page"`. Below 900 px it collapses to icons, as Settings' does.
- **The bar holds the two controls that change a component's shape**: the text size, then the `.segmented` theme switch
  (System / Light / Dark) at its end. Both go through the shared `applyAppearance`, so one click moves every sample.

## Snapshots

`npm run e2e -- 52` leaves `dev/e2e/artifacts/52-ui-gallery-<section>-<NN>-<slug>.png` — one per group, named after the
section and the component (`controls-05-checkbox.png`, `containers-01-panel-shell.png`) — plus `shell-light.png` and
`shell-dark.png`, which are the bar and the rail in both palettes.

The scenario forces `position: static` on the bar and the rail before the group shots: an element capture re-scrolls its
target into view, which would put the sticky bar over the component's first rows. The shell shots are taken first, while
both are still sticky, because that is the chrome they exist to show.

## The contract

- **A sample is drawn by the class the app uses.** No gallery-side styling of a component anywhere: `ui.css` may only
  touch `.ui__*` chrome, and `src/styles/kit.test.ts` fails if it repaints anything else. A catalogue that paints its
  own copy of a button is a catalogue that lies after the first change.
- **Real components where props are enough.** `MessageItem`, `ToolCallCard`, `StepsGroup`, `ContextMeter`, `PageCard`,
  `PagesMenu`, `MenuButton`/`Popover`, `PageAccessBox`, `Notice`, `Markdown`, `SettingsCard`, `ToolRow`,
  `Field`/`TextField`/`SelectField`/`SwitchField`/`SwitchRangeField` and `Checkbox` render directly, fed by
  `fixtures.ts`. The menu bar is the panel's real order — `Pages`, `Templates`, `Tools`, `Skills`, `Thinking` — so a new
  item is a change here too. The two names in the meta row are kit markup in the composer shell (`composer__agent`,
  `composer__model`), because their triggers are not bar items: the gallery shows the row the panel draws, and the
  pickers' bodies are the popover rows it already demonstrates.
- **Kit markup for store-bound containers.** `Composer`, `FileListing`, `FileTree` and `HistoryPanel` read module stores
  and, for the listing, IndexedDB; the gallery shows the shells they are built from rather than a fake chat. Their
  behaviour is guarded by the e2e scenarios, not by this page.
- **If the gallery shows it, it lives in `src/styles/kit/`.** A component that exists in one surface only does not
  belong here.
- **No state, no network, no `chrome.*`.** The page has no `bootstrap()` and no store connections; `fixtures.ts` is a
  handful of plain objects and `defaultSettings()`.

## Adding a sample

1. Add a `<Group title classes>` inside the right `<Section>` in `sections/`, with `classes` naming the CSS that draws
   it (that caption is what a reader greps for).
2. Keep it under one screen. A group taller than the window produces a truncated artifact, and the scenario fails on it
   rather than shipping a picture that lies — split it into two groups instead.
3. If it is a state (hover, focus, disabled), show it in the sample — `State`, `ui__hover` and `ui__focus` exist for
   exactly that, and a screenshot cannot hover.
4. If it needs a new section, add it to `SECTIONS` in `UiApp.tsx` **and** to the list asserted in
   `dev/e2e/scenarios/52-ui-gallery.mjs`.

## Files

| File             | What it holds                                                                        |
| ---------------- | ------------------------------------------------------------------------------------ |
| `main.tsx`       | The entry: every stylesheet, in the panel's order, then `ui.css` last.               |
| `UiApp.tsx`      | The shell and the routes: the bar, the rail, and which section the fragment selects. |
| `showcase.tsx`   | `Section`, `Group`, `Row`, `Col`, `Grid` — the caption-and-sample frame.             |
| `fixtures.ts`    | The sample props: a page, two messages, a tool call, a context snapshot.             |
| `sections/*.tsx` | One file per section, in reading order: tokens → atoms → compositions.               |
| `ui.css`         | The bar, the rail, the captions, the swatch grid, the state painters. Nothing else.  |
