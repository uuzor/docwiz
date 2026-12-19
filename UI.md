# docwiz — UI research and design guidance

Researched 2026-12-18. Purpose: ground docwiz's Confluence UI (macro, admin settings, space
dashboard) in Forge UI Kit capabilities and in what comparable Marketplace apps already do well.
This is research and direction, not a spec for code that exists yet.

---

## 1. Sources reviewed

### Forge platform documentation

| Source | What it told us |
| --- | --- |
| [UI Kit overview](https://developer.atlassian.com/platform/forge/ui-kit/overview/) | UI Kit is native `@forge/react` only: no raw DOM, no custom HTML/CSS, no portals. React 18 hooks work. Custom UI is iframe-based. Resolvers are invoked with `invoke()`. UI Kit supports images only for assets. |
| [UI Kit components](https://developer.atlassian.com/platform/forge/ui-kit/components/) | Full component catalogue: `DynamicTable`, `Tabs`, `Modal`, `SectionMessage`, `EmptyState`, `Lozenge`, `Tag`/`TagGroup`, `ProgressBar`, charts (`BarChart`, `DonutChart`, `PieChart`, `LineChart`), `InlineEdit`, `XCSS` tokens, `Frame`, and Preview components (`Router`, `Pagination`, `CommentEditor`, `Pressable`, `Tile`). |
| [Global full-page dashboard tutorial](https://developer.atlassian.com/platform/forge/build-a-dashboard-app-with-the-global-full-page-module-connected-to-confluence/) | `global:fullPage` layout pattern (`Box`/`Stack`/`Heading`/`Text`/`Inline`/`Button`/charts), loading/error states, `xcss` border tokens, `routePrefix` and URL format, CLI ≥ 12.7.1, `app.compatibility.confluence.required: true` for Confluence API use. |
| [DynamicTable docs](https://developer.atlassian.com/platform/forge/ui-kit/components/dynamic-table/) | Built-in pagination (`rowsPerPage`), sorting, loading overlay, `emptyView`, highlighted rows, column truncation/sortable flags, accessibility labelling. |
| [Highlighted-text context menu tutorial](https://developer.atlassian.com/platform/forge/create-confluence-contextmenu-module/) | `confluence:contextMenu` plus `useProductContext()` exposes `context.extension.selectedText` — the native way to act on text a user selected. |
| [Action component guidelines](https://developer.atlassian.com/platform/forge/action-components-guidelines/) | Verb + object action names (3–6 words), 1–2 line descriptions, input choice (radio for 2–3 options, select for 5+, checkboxes/multi-select for small sets), flat surfaces with no nested navigation, Atlassian Design System components only. |
| [Confluence example apps](https://developer.atlassian.com/platform/forge/example-apps-confluence/) | Page Approver uses `confluence:contentBylineItem` with `useEffect`/`useState` and content properties. Quiz uses `confluence:globalPage` with `Inline`/`Stack`/`Button`/`Heading`/`Image`. GIPHY macro uses `Text`, `Button`, `SectionMessage`, `Stack`, `Inline`, `Lozenge`, `Heading`, `Spinner`. |

### Comparable Marketplace apps

| App | Patterns worth adopting |
| --- | --- |
| [Evergreen AI: Content Audit for Confluence](https://marketplace.atlassian.com/apps/1195326431/evergreen-ai-content-audit-for-confluence) — closest analogue | Findings are "leads, not verdicts": each shows the quoted passage, why it was flagged, and a confidence score; contradictions show **both quotes side by side** with both pages. Per-finding actions: **confirm, dismiss (with reason, stays dismissed), or assign to the page owner**; never edits pages. Admins pick spaces; a **Scans table shows skipped and failed pages**; a **monthly token budget with visible usage**; “Scan now” vs incremental scheduled scans; light/dark dashboard. |
| [Page Approvals & Document Review for Confluence](https://marketplace.atlassian.com/apps/67407498/page-approvals-document-review-for-confluence) | **Status in the page byline** (“In review 1/2”, “Approved v5”); re-approval after edits with a **diff of what changed**; reports per space and site-wide for pending/overdue/due-soon/re-approval needed; audit log + CSV export; global workflow with space/label overrides. |
| [AI Labels+ for Confluence](https://marketplace.atlassian.com/apps/1227557) | **Select text → inline AI suggestions → user confirms**; nothing is applied without a human choosing it. |
| [AI Helper for Confluence](https://marketplace.atlassian.com/apps/1232629) | **Auto-updating recap macro**: macro output is expected to stay current after page edits rather than silently going stale. |

Marketplace pages checked 2026-12-18. App inventories are not exhaustive; these are the closest
patterns found for a document-intelligence / annotation product.

---

## 2. Recurring UX patterns to copy

1. **The finding card is the atom.** Quote (short), category/type, priority as a lozenge, status,
   confidence or reason, source/author, and explicit actions (Verify / Reject). Never a wall of
   undifferentiated text.
2. **Human-in-the-loop wording and flow.** “Needs review” is a first-class state; confirm, dismiss
   and assign are explicit clicks; AI never silently applies labels or edits.
3. **Stale must be loud.** The macro says when the page changed since analysis and offers
   re-analysis; dashboards count stale and unanalysed pages so totals stay honest.
4. **Admin surface shows operational truth.** Scan/crawl state, skipped and failed pages, last
   run, per-space status, LLM spend against budget, and a clear “not configured yet” empty state.
5. **Space/site overview beats page-by-page hunting.** A findings table with counts and filters;
   every row links back to its page/finding.
6. **Calm, native visual language.** Atlassian components and tokens — lozenges, section messages,
   empty states, progress bars, tables — no custom CSS frameworks or DOM hacks.

---

## 3. Forge UI Kit constraints and building blocks (practical rules)

- **Components only from `@forge/react`.** Never import React components from `react` or other
  packages; never use raw `div`, `span`, `strong`, `table`; `Table` does not exist — use
  `DynamicTable`. UI Kit has no DOM access, portals or custom HTML (use `Frame` only if truly
  needed; Custom UI is out of scope for docwiz).
- **Layout primitives:** `Box`, `Stack`, `Inline`, `XCSS` for token-based spacing/borders; `Bleed`
  is Preview. Use design tokens (`space.*`, `color.border`, `border.radius.*`), not hard-coded
  colours, so light/dark themes work.
- **Feedback:** `SectionMessage` (info/warning/error/success), `EmptyState`, `Spinner`,
  `ProgressBar`, `Lozenge`, `Badge`, `Tag`/`TagGroup`, `Tooltip`.
- **Navigation & overlays:** `Tabs`/`TabList`/`TabPanel` (one level; avoid nested navigation),
  `Modal` (+ header/body/footer/title/transition), `Popup` (Preview). `Router`/`Pagination` are
  Preview — prefer `DynamicTable` pagination and simple state until they are stable.
- **Data & input:** `DynamicTable` (pagination, sorting, loading, `emptyView`), `InlineEdit`
  (Preview), `Select` (5+ options), `Radio`/`RadioGroup` (2–3), `Checkbox` (small sets),
  `Textfield`/`TextArea`/`Toggle`, `DatePicker`/`TimePicker` (Preview), `UserPicker`.
- **Visualisation:** built-in charts are available (`BarChart`, `DonutChart`, `PieChart`,
  `LineChart`, `HorizontalBarChart`, `StackBarChart`). Use them only where they add insight;
  counts + tables are usually clearer and cheaper.
- **Context & data:** use `useProductContext()` for page/space/module context (e.g.
  `extension.selectedText` in a context-menu module); use `invoke()` to resolvers for app data
  (resolvers are the 25 s boundary; model work stays in queues); `requestConfluence` from
  `@forge/bridge` is available for frontend product calls.
- **MCP / Rovo surfaces are separate from UI** — see `README.md` §“Rovo agents and MCP”.

---

## 4. Concrete UI recommendations for docwiz

### A. Page macro (`confluence:macro`, W6) — the main trust surface

- **Header:** finding count, highest-severity lozenge, and a stale / needs-review badge — not just
  “docwiz — N findings”.
- **Grouping/filtering:** severity first (already implemented), then category tabs or filter chips
  (`Tabs`, `TagGroup`, `Select`) with counts (`3 risks · 2 deadlines`); a “needs review only”
  filter.
- **Finding card:**
  - priority `Lozenge` (keep existing colour mapping), category, status tag (`needs review`,
    `verified`, `rejected`, `resolved`);
  - quote excerpt, with **“Full quote” / “Show in text”** via `Modal` until W7 inline highlighting
    lands;
  - **author** (`User`), **owner** (when W1/W4 land, labelled with its source), **verifier**
    (`verified by <User> · date`) shown as distinct facts;
  - Verify / Reject buttons (already added), disabled while saving; the button for the current
    verdict is hidden; wording is append-only (“Verified by …”).
- **States:** `Spinner` while loading; `SectionMessage` for stale, error and restricted; an
  `EmptyState` for “nothing to flag” with an “Analyze this page” action; and a clear
  “not analyzed yet” state with the same action.
- **Layout:** single-column stacked cards — the macro lives in the page column, so do not put a
  `DynamicTable` inside it.
- **Copy:** findings are leads needing human confirmation, not verdicts; authorship comes from
  page history, never the model; show “unknown” rather than guessing.

### B. Space/site dashboard (W12)

- **Module choice:** `confluence:globalPage` is the simple site-level Confluence app page (matches
  `task.md` W12). `global:fullPage` gives a full-bleed app-like route with routing and requires
  CLI ≥ 12.7.1 plus `app.compatibility.confluence.required: true` when calling Confluence APIs.
  Start with `confluence:globalPage`.
- **Layout:**
  - **Header:** title + space selector (`Select`) + refresh/scan action.
  - **Summary strip:** counts/lozenges — critical/high, needs review, stale pages, unanalysed
    pages, conflicts (later) — coverage stats must be honest.
  - **Findings table** (`DynamicTable`): priority lozenge, category, page title/link, status,
    confidence/verifier, updated; sortable, paginated (`rowsPerPage` 10–20), `emptyView`; a row
    opens the page or a `Modal` with the full quote and evidence.
  - **Filters:** category/priority/status via `Select` (5+ options) or `TagGroup` for small sets.
  - **Charts:** optional `BarChart`/`Donut` for findings by priority/category if they add clarity.
- **Admin settings** (`confluence:globalSettings`, W11) already follows the right pattern: a
  per-space list with state lozenges, checkboxes, progress, stop/start, budget fields and a
  listing-error `SectionMessage`. Keep it flat (no nested tabs), show stored vs effective values,
  and report errors per section rather than in one global alert.

### C. Native Confluence integration ideas from research

- **Content byline badge** (`confluence:contentBylineItem`): a small byline summary such as
  “docwiz · 3 high · 1 stale” (Page Approvals uses this exact placement). Cheap, high-visibility,
  no new page real estate.
- **Context-menu entry on highlighted text** (`confluence:contextMenu` +
  `useProductContext().extension.selectedText`): later, an action like “Explain with docwiz” or
  “Check this paragraph”. Native feel without a shadow-clone for quick actions.
- **No page mutations:** docwiz keeps state in Forge SQL and stays read-only against page content.

### D. Do / do-not

- **Do** use `@forge/react` components only, `DynamicTable` (never `Table`), `xcss` tokens,
  `Inline`/`Stack` layout, `Modal`/`Popup`, `SectionMessage`, `EmptyState`, `Lozenge`,
  `ProgressBar`, `TagGroup`, `Tabs`, built-in charts.
- **Do** support light/dark via tokens; pair colour with text (severity lozenge includes the
  word); label tables for assistive tech.
- **Do** use `useProductContext()` for page/space/module context; keep heavy work behind resolvers
  and queues.
- **Do not** use raw DOM elements, standard React components from third-party packages, custom
  HTML/CSS in UI Kit, portals, nested navigation in config surfaces, or auto-apply model output
  without user confirmation.
- **Do not** hide uncertainty: show confidence/reason and “needs review” explicitly, as Evergreen
  and AI Labels do.

---

## 5. Suggested build order for the UI

1. **Macro polish (W6):** grouping/filter tabs, full-quote modal, author/owner/verifier row,
   verified/rejected state styling, honest empty/restricted/stale states.
2. **Dashboard (W12):** global page with summary counts and a `DynamicTable` of findings, reusing
   the permission-aware search backend.
3. **Byline badge (optional, small):** current finding summary in the page header.
4. **Context-menu action (later, if time):** highlighted-text “check with docwiz” using
   `confluence:contextMenu`.

This gives docwiz a native-looking, honest, human-in-the-loop UI matching what buyers of
Evergreen AI and Page Approvals already expect, while staying within Forge UI Kit constraints and
the read-only / no-invented-authorship guarantees.

---

## 6. As built — updates from the product review (2026-12-18)

The original 2026-12-17 section below is historical. Current behaviour differs in these ways:

- **Macro:** header now shows highest-priority and needs-review counts; status chips include
  Needs review / Needs re-verification (legacy `inferred` rows read as Needs review); stale copy
  no longer promises automatic analysis when budget/exclusions pause it.
- **Dashboard:** shows visible-page counts, coverage, drift, sensitivity, Inspect modal and Jira
  handoff; all totals and coverage are permission-filtered, with permission-hidden empty space
  and partial-coverage states. The original “not done” notes about severity/needs-review badges
  and sortable headers are superseded by the current implementation notes above.
- **Settings:** has per-space **Analyze** (one-click budget-aware analysis of unanalyzed/stale
  pages) alongside Index/Stop, plus Jira project/issue-type fields. The raw Teamwork Graph spike
  control is removed along with the unused graph scopes.
- **Jira handoff:** implemented in code with explicit click, `.asUser()`, ADF description,
  remote link back to the page, link + audit-event persistence; available in the Inspect modal and
  on verified finding cards in the macro. Live deploy/major-version consent is still pending.
- **Rovo/MCP visibility:** dashboard has a **This week** panel rendering the same digest payload
  as `attention-digest`; `ROVO_AGENT.md` provides a paste-able Rovo Studio agent instruction.
- **Evaluation:** `EVALUATION.md` publishes the golden-fixture precision/recall baseline and
  false-positive examples; `npm run eval:golden` reproduces it.

## 7. As built — original snapshot (2026-12-17, app 5.20.0)

Reviewed against the code, not against intentions. Anything below marked *not done* is absent
from the shipped surfaces; anything marked *cannot be done as written* is a line in §4 that the
Forge surface or the data model does not support, and the shipped substitute is named.

### Done

- **§4A macro:** header count, severity-first ordering, category and priority filter chips with
  counts, needs-review-only filter, finding cards (priority lozenge, category, status lozenge,
  excerpt, author as `User`, verifier as `User` with date), Verify/Reject with the current verdict
  hidden and buttons disabled while saving, and every state: spinner, stale warning, error,
  restricted, not-analyzed, empty.
- **§4A full quote:** the "Full quote" modal now fetches the untruncated span from Confluence
  (`getFullQuote` resolver → `readFullQuote`). One API call per opened finding, never on load. It
  says so when the page has moved on since analysis, and falls back to the stored excerpt when
  the offsets no longer line up.
- **§4A/§4D confidence:** the model's confidence is now carried through the view and shown as
  "N% confidence" on the card and in the modal.
- **§4B dashboard:** `confluence:globalPage`, header with space selector and refresh, summary
  strip with honest coverage, three filters, findings table (priority, category, page link,
  status, verifier, confidence, updated), paginated at 10, labelled, plus a "pages that need
  attention" table and all terminal states.
- **§4A/§4B sensitivity:** a chip on the macro header and a Sensitivity column in the dashboard
  findings table, both derived from Confluence page labels (`confidential`, `pii`, `legal`,
  `draft`) and never from the model. The Inspect modal names the label it came from, and an
  unlabelled page says it is not classified instead of guessing.
- **§4B what changed (drift):** a "What changed" table lists findings the latest analysis newly
  flagged, stopped flagging, or whose quoted sentence left the page, with the page, the excerpt and
  the priority, and a caption that spells out the difference between "quoted text removed" and "no
  longer flagged". The Inspect view explains the same distinction per finding, and the macro badges
  findings that are `added` so a reader scanning the page sees what is new.
- **§4B settings:** per-space list with state lozenges, include/exclude checkboxes, progress,
  start/stop, budget fields, listing-error and truncated-list messages, flat layout.
- **§4D constraints:** no raw DOM, no `Table`, no third-party React components, tokens
  throughout; enforced by `test/ui-kit-props.test.js` against `@atlaskit/forge-react-types`.

### Not done

- **§4A header severity lozenge and needs-review badge.** The header is still "docwiz — N
  findings" plus Refresh; severity is visible per card and needs-review is a filter, not a count.
  Cheap next step: add the highest-priority lozenge and `counts.needs_verification` beside the
  heading (the counts are already in the view).
- **§4A owner.** Waiting on W1/W4; no owner field exists to show.
- **§4A "Show in text".** Inline highlighting in the page is W7. The modal shows the full span
  instead, which is the closest honest substitute without page mutation.
- **§4A empty-state action placement.** "Nothing to flag" renders the analyze button below the
  `EmptyState` rather than inside it. Cosmetic.
- **§4B sortable table headers.** See *cannot be done as written*.
- **§4B `emptyView`.** Not used: the dashboard branches to `EmptyState` before the table renders,
  so the prop could never display. Same outcome, different mechanism.
- **§4B row → modal with the full quote.** Dashboard rows link to the page; the quote modal lives
  in the macro only. A dashboard copy would need the page id in the row DTO (it has `documentId`,
  so this is wiring, not design).
- **§4B charts.** Skipped, as §4B allows: counts and tables carry the same information.
- **§4B stored vs effective settings values.** Stored values are shown; *effective* values do not
  exist in the domain — nothing clamps or overrides a stored budget at read time, so there is
  nothing to compare against.
- **§4B permission-filtered summary counts.** The summary strip and coverage come from SQL and
  count the whole corpus, while the table only shows pages this reader can open. When the two
  disagree the empty state now says "no findings on pages you can open" instead of blaming
  filters, but the totals themselves are still corpus-wide.
- **§4C byline badge and context menu — corrected.** Both exist: `confluence:contentBylineItem`
  (`confluence-byline.jsx`, dynamic title via `byline-properties`) and `confluence:contextMenu`
  (`confluence-context-menu.jsx`, "Check with docwiz" over a selection). An earlier revision of
  this section wrongly recorded them as not started. What is missing is test coverage of the two
  frontends: they are exercised only by the shared UI helpers, not by their own assertions.
- **§4D model reason — closed, 6.2.0.** Prompt v4 asks for `reason` and `nextStep`, schema v015
  stores both (`annotations.reason`, `annotations.next_step`, each VARCHAR(140)), and the macro
  card, macro modal and dashboard details modal all render them under "Why it matters" and "Next".
  Findings written by v1-v3 have neither, so they say "not recorded" rather than showing an empty
  line; re-analysing the page fills them in. The prompt forbids adding a person, date, number,
  cause or consequence the quote does not contain, and the UI labels the pair as the model's words
  rather than page content.
- **§4D owner (W1) — still open.** "Who" is answered with who edited the page (version history) and
  who confirmed the finding (verdict events). Nobody is recorded as *responsible*: there is no
  `owner_account_id` column and no extractor yet, so the details modal shows no owner line at all
  rather than a placeholder that reads like a missing feature.

### Cannot be done as written

- **"Sortable" `DynamicTable`.** Forge's `DynamicTableProps` declares `sortKey`, `sortOrder`,
  `defaultSortKey` and `defaultSortOrder` but **no `onSort`**, so a sortable header has nowhere to
  write its state. Shipped substitute: three sort buttons above the table (Worst first / Newest /
  Page), sorted client-side over the returned page of rows.
- **"Show confidence/reason."** Confidence was dropped by the annotation view and has now been
  added; reason does not exist (above). The two halves of that sentence have different costs.
- **"Full quote" as a stored field.** Only `quote_excerpt` (280 chars) is stored; the span is
  stored as offsets into text that is never persisted. The quote is therefore re-read from
  Confluence on demand, which is why it can be unavailable or stale, and the UI says which.
