# `src/settings` — agent guide

The Settings page: a rail of sections, each built from `SettingsCard` + `.field` rows. The page is called **Settings**
everywhere — UI, docs and code alike (`settings.html`, this directory, `SettingsApp`, `openSettings`). The only survivor
of the old name is Chrome's manifest key `options_ui`, which the platform defines and nothing can rename.

Vocabulary for this area lives in `ontology.yml` under `settings` (settings, settings-section, settings-card,
settings-field, switch, checkbox) plus the setting entries in their domain groups: `context`, `models`, `tools`
(tool-set, auto-approve), `prompt-templates`, `errors`.

Local rules:

- **The look is the kit's.** `settings.css` here is the rail, the content column and the four cards whose content is
  peculiar to this page (a provider, its model table, an MCP server's form, an agent and a skill). The rail rows
  (`.nav-row--rail`), cards, fields, notices, tables and switches are `src/styles/kit/` and all appear in `ui.html`
  (`#controls`, `#containers`, `#data`); `src/styles/kit.test.ts` fails if this file repaints one.
- **A card's description goes in its header, not inside it.** `SettingsCard` already takes `hint`, which renders
  `.group__hint` under the title, outside the card — that is where "shipped with the extension" and "one file per agent"
  belong. A bare element as a card child draws no padding of its own: `.card` only pads what it knows (`.field`, `.row`,
  `.rows` children, `.section__intro`, `.empty-text`, `.mcp-editor`), so a `<p>` there sits flush against the edge with
  a hairline above it. The other two slots are `.card__note` for an explanation that is not a control, and
  `.section__intro` for a paragraph inside a card. **A description never goes in a bare `<p>` inside a card**, and the
  fix is always to use the slot, never to add padding here.
- A row's own line is `.row-item__desc` (`<span>`, `--text-md`, muted), its title `.row-item__title`, and the row itself
  `.row-item` — inside `.rows`, which draws the hairlines. `.hint` is for the label-to-control hint of a `.field`, and
  there is no `.row-item__sub`: a class the kit does not define renders as body text and looks almost right, which is
  why it is easy to ship.
- Providers is one kind of endpoint: a local OpenAI-compatible server. "Add provider" opens the editor directly (there
  is no preset chooser), the editor's Base URL asks for the host grant on save, and every configured provider can be
  removed. A store with no provider is normal — the panel then shows "No model is configured yet" and points here.
- Rail order is fixed: General, Appearance, Model Providers, Templates, Agents, Tools, Skills, Context, Site access.
  General is the landing section. A new section is a new rail item and a new ontology entry for each card title it adds.
  The order lives in `SETTINGS_SECTIONS` (`src/core/settings-routes.ts`); the rail renders it and `SECTION_ICONS` maps
  each id to its icon. There is deliberately **no Models section**: the model list, its facts and its reasoning select
  all live in the provider editor. An unknown fragment (a hand-typed URL, a stale bookmark) lands on General — the
  router matches the ten ids and nothing else.
- **Site access lists grants and only ever gives one up.** The rows are `chrome.permissions.getAll()` minus the
  `host_permissions` the manifest requires — `optionalOrigins` in `src/core/host-access.ts` is that filter, and it drops
  a required host because Chrome refuses to remove one, so offering the button would be a button that cannot work. There
  is no way to add a grant here on purpose: the prompt that asks for a site belongs to the thing that needs it (a
  provider's Save, a page joining a chat), so a missing site is answered by saving the server or adding the page, and a
  button here would ask for a host the user was not trying to use. Each row shows the pattern a removal takes as the
  page's own text — not `.inline-code`, because a list of addresses is not a document, and Chrome renders its rows the
  same way — and a second line naming the configured server that reaches it (`describeOriginUse`, from `originUsesFrom`)
  — a grant nothing explains has no second line rather than a guessed source. The resting action is an icon-only
  `button--ghost button--icon button--sm` whose `title`/`aria-label` carry the site, the way templates and the model
  table already delete one row; a `Remove` label repeated down the list is what made this section look unlike the rest
  of Settings. Removing asks **in the row**, the way the file explorer's delete does, and the answer's two buttons are
  the row's own; the copy for every state is `HOST_ACCESS_COPY`, never a sentence written in the component.
  `onHostAccessChanged` re-reads on both `onAdded` and `onRemoved`, so a grant made in another window or revoked in
  Chrome's site settings changes the list with no click here. The list is the browser's answer and nothing is stored: a
  read that fails is `{ state: 'failed' }` rather than an empty list, because "no sites have been granted" is a claim
  about the user's choices. Outside the extension there is no `chrome.permissions` at all, so the section says so
  (`HOST_ACCESS_COPY.unavailable`) instead of drawing an empty card.
- **Agents and Skills list files; they never render them.** An agent's instructions and a skill's body are documents in
  the tree (`/usr/share/.agents`, `~/.agents`, `/usr/share/skills`, `~/skills`), and the model is given the file, so a
  card that printed the prompt or turned the frontmatter into fields would be a second copy to keep true. Each row
  carries a `FileLink` — `openFiles(path)`, which moves the one explorer tab to that entry — and the document is read
  there. The one thing kept on the page is the **budget**: `skillBudgetReport`'s findings render as
  `.notice--inline --warn` on the row, because a skill that is too big is invisible in a document and paid for on every
  request; it is the same function the unit test runs over the built-ins. `SkillsSection` owns exactly one write —
  creating a skill, which writes the file and opens it — because the explorer does not write yet. Deleting a skill is a
  row action, not a rendering.
- Ownership follows the domain, not the page a card happened to start on. General keeps the **run limits** — the step
  and time bounds, one `SwitchRangeField` each (the switch on the name's line, the slider and its hint below, so a bound
  costs two lines rather than four rows) and the `warn` notice `describeRunLimitWarning` returns when one is off — plus
  Data and About; Appearance owns everything about how the app looks and renders (theme, submit key, font size, Math,
  Code highlighting); Context owns the assembled prompt's parts and the compaction that keeps them inside the window.
  The system prompt card sits above Compaction, since it is the first thing the budget is spent on — but it **links** to
  `/usr/share/system.md` (`FileLink`) instead of editing it: the prompt is a shipped file and a contract with the code
  that acts on it, so the card names the file and the section renders no copy of it.
- A rail row is flush with the window edge: `.settings__nav` has no inline-start padding and the rows carry the inset
  themselves (`padding-inline-start: var(--space-7)`, `border-radius: 0 var(--radius-pill) var(--radius-pill) 0`). That
  is what makes a hovered or selected row's fill reach the edge, the way Chrome's own rails behave. Never re-add the
  rail's inline-start padding; it clips the fill.
- The open section is the URL fragment: General is the bare page and every other section is `#<id>`
  (`settings.html#templates`) — no slash, because Chrome's extension loader opens a URL path verbatim as a file, so a
  path segment cannot exist and the slash would only be decoration. The page reads the fragment on mount, normalises an
  unknown or hand-typed one with `replaceState` (through a `URL`, since an empty hash must remove the fragment), syncs
  on `hashchange`/`popstate` (Back and Forward work) and pushes a new entry per rail click. `openSettings(section)` in
  `src/platform/chrome.ts` opens Settings at that fragment: it focuses the window, then activates the one Settings tab
  and moves it to the section (`tabs.update`), creating the tab only when none is open. That reuse is why the manifest
  requests `tabs`; never open a second Settings tab.
- A menu that points at a section uses `SettingsButton` (icon-only gear, `title` + `aria-label` such as "Manage
  templates"), not a sentence. The Tools menu has **one** gear for its one destination, Settings → Tools (`#tools`).
- The rail actions that are not sections come last, after `.settings__divider`: `Files`, `Platform Settings…` and
  `Privacy and security…` have no entry in `SETTINGS_SECTIONS` and no hash, so they are direct children of
  `.settings__nav` styled with `.settings__nav-action` rather than `.settings__nav-item`. There is no footer wrapper —
  the rows really are the last items of the menu — and the divider is a hairline in `var(--separator)`, the token the
  cards already use. **Only the rows that leave the extension are links**: `Platform Settings…` and
  `Privacy and security…` open Chrome's own pages through `tabs.create` (`openPlatformSettings`,
  `openExtensionSiteDetails`), because a `chrome://` URL cannot be an `<a href>` (a renderer-initiated navigation to a
  privileged scheme is blocked); `Files` calls `openFiles` and stays inside, which is why the trailing glyph is a
  `leaves` flag rather than something every action row draws. Outside an extension there is no id to name, so a row with
  no URL renders disabled with `RAIL_LINK_UNAVAILABLE` as the tooltip.
- A rail link that leaves carries **two** icons, and unlike a section row it keeps its own: the leading icon (`Puzzle`
  for Platform Settings, `Shield` for Privacy and security) and a **trailing** `SquareArrowOutUpRight` after the label,
  which is how Chrome marks its own Extensions row. The label fills the row (`flex: 1 1 auto`) so the trailing glyph
  sits on the far edge; below 900px the label and that glyph both disappear and the leading icon centers, exactly like a
  section row. Their labels are ellipsised (`Platform Settings…`, `Privacy and security…`) and there is deliberately no
  hint paragraph: the row `title` carries the whole explanation.
- Card title is sentence case (`Built-in tools`, `System prompt`); the rail label alone is title case (`Tools`). An MCP
  server's card title is its label, not a section name.
- **Tools is one section, and a tool set is the unit.** The built-in tools are the first card, then one card per MCP
  server, all built from `ToolRow` — so a built-in tool and an MCP tool have the same checkbox, badges, description and
  auto-approve switch. Availability is a **checkbox** (`Checkbox` in `src/app/components/Checkbox.tsx`, shared with the
  composer tree); auto-approve is the `Switch` on the trailing edge with the caption `Auto` and the tooltip
  `Run without asking`; a whole set is a tri-state checkbox (`indeterminate`), never a switch.
- All selection maths lives in `src/core/tool-selection.ts` — `builtInSelection`, `setBuiltInEnabled`,
  `mcpServerSelection`, `setMcpServerEnabled`, `setMcpToolAutoApprove` and friends. Do not re-derive a group state in a
  component; the composer tree renders the same rules and the two must not drift.
- A real setting row must not be a `<label>` wrapping a button (a click would toggle twice); `ToolRow` keeps the
  checkbox outside the text column for that reason.
- One control per `.field`, label first, hint second. Reuse `Switch`, `SwitchField`, `RangeField`, `SwitchRangeField`
  and `SelectField` from `fields.tsx` rather than new controls. `SwitchField` is the label + switch row (`Field` cannot
  hold a switch: it renders a `<label>`, and a button inside a label toggles twice). `SwitchRangeField` is the one
  deliberate exception to one control per row: a value that only means something while its switch is on puts the switch
  on the label's line and the slider under it, with the hint under the label on the same two-row grid (`.field--split`).
- Editing a list item happens **in place**, not in a second card under the list: `ToolsSection` replaces that server's
  card with `McpServerEditor` and appends the editor for a new one, so the form is a `.mcp-editor` child of the card.
  Prefer this for any future list editor; `PromptTemplatesSection` and `AgentsSection` still open a separate card.
- A provider's models are a **table** (`ProviderModelTable`), not a textarea: one row per id with a **Use** switch,
  `input` and `output` modality glyphs (`ModalityIcon`, shared with the model picker), context, max output and a
  per-model **Reasoning** select. A row is named `Label (id)` when the server reported a label and the bare id otherwise
  (`modelTitle` in `src/core/settings.ts`, the same rule the picker's rows draw), so the label is the friendly name and
  the id stays the fact. `Refresh` writes `models` (the chat ids the pickers offer) and `modelDetails` (what the server
  reported); a model with Use switched off stays in the table but out of the pickers. A `~` marks a catalog estimate
  rather than the server's own figure. Only an id the user typed by hand gets a Remove button (on hover) — the server's
  own models cannot be deleted from here, which is what the Use switch is for. A loaded preset shows a green check with
  the tooltip `Loaded in the server`, never a word. Per-model reasoning lives in `ProviderSettings.modelThinking` and
  falls back to `DEFAULT_THINKING` (`auto`) through `thinkingForModel`; the composer's Thinking menu writes that entry,
  so there is no global reasoning setting. Nothing in the table is inferred from an id: `Refresh` only seeds `models`
  while that list is still empty, and afterwards the ticks are the user's.
- **The default model is a star in that table**, not a separate selector: filled `Star` (`--accent`, `role="img"`,
  `aria-label="Default model"`) on the default row, a ghost button `Make {id} the default model` on every other.
  Starring also switches **Use** on, because only a model in use reaches the pickers, and switching Use off or removing
  the starred row clears the local star. The star is draft state in `ProviderEditor` (`defaultModelId`), so it only
  moves `settings.defaultModel` on Save — Cancel leaves it alone. Every write goes through
  `resolveDefaultModel(providers, current, requested)` in `src/core/settings.ts`, which keeps the current default unless
  it is no longer offered, so removing a provider or an id re-defaults instead of leaving a reference that would fail
  every run. The composer's model picker is **per chat** and never writes the default.
- **Site access belongs to the Base URL, not to the model list.** The Base URL row is a stacked `.field` holding
  `.url-row` (input + `Check access`) and, underneath, the answer (`Host access granted.` or
  `Chrome has not granted access to {host}.`). The row is a plain `<div>`, not `Field`, because a button inside that
  `<label>` would fire twice. **One press is the whole exchange**: `permissions.request()` resolves `true` without a
  prompt for an origin already granted and raises Chrome's own dialog for one that is not, so the button asks rather
  than checks and there is no second control in the answer — the same button is the retry. `Refresh` and `Save` make the
  same request, which is why their refusal mentions no button. The tick also appears **passively**, from a silent
  `contains` on open and whenever the address changes, but only ever reports a grant: a negative belongs to an explicit
  press, or typing a hostname would paint a refusal the user never made. The passive answer is keyed to the origin
  pattern, so another port on the same host keeps the tick while another host loses it. Copy is `HOST_GRANT_COPY`
  (`Check access`, `Host access granted.`, `Chrome has not granted access to {host}.`), never a sentence written in the
  component. **Nothing is granted at install time, so a `localhost` server is asked for like any other host** — the
  loopback exemption in the warning below is about the _transport_, never about permission, and
  `src/platform/permissions.ts` no longer short-circuits it. The hint above the field says so, because a user who
  expects a free local server reads the prompt as a mistake.
- **A plain-HTTP address is a privacy warning, not a validation error.** Directly under `.url-row` (above the host
  answer, so it shows before Chrome has been asked for anything) `.url-warning` names the host and says that every
  device in between can read the prompt and any page attached to it, and that an https address, a VPN or a trusted
  network is what makes it safe. The test is `insecureEndpoint(baseURL)` in `src/core/endpoint.ts` — http to a host off
  this machine; loopback (`localhost`, `*.localhost`, 127/8, `::1`) is exempt because that traffic never leaves the
  machine, so the ordinary local setup carries no badge. The copy lives in that module, never in the component; the
  model picker renders the same warning as a glyph on the provider's heading.
- The MCP server's headers are `Name`/`Value` rows (`HeaderRow` + `headersToRows`/`rowsToHeaders` in `src/core/mcp.ts`),
  not a textarea: one row per pair with a trash button, and an "Add header" button below. The helpers own validation (a
  fully blank row is dropped; a name without a value, an invalid name and a repeated name are row errors) so the
  component only renders `headerErrors`. **Those rows are the credential**, so `Test` and `Save` both grant the host
  first and `refreshMcpServer` probes the endpoint without them before connecting; a remote plain-HTTP server that does
  not answer therefore reports that it was skipped and the headers were not sent, rather than a bare "could not
  connect".
- Card titles and control labels are quoted verbatim in the ontology. Never invent a second word for a setting that
  already has an entry.

See `../AGENTS.md` for architecture and `../../ontology.yml` for names.
