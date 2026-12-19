# docwiz — document intelligence and review handoff for Confluence

Docwiz reads Confluence documents and turns prose into a reviewable record. It finds the
passages teams are expected to act on — decisions, risks, deadlines, requirements, financial
commitments, actions and open questions — explains why each matters and what should happen next,
anchors every finding to the exact text, and attaches real page-history metadata. A human
verifies or rejects each finding; actionable findings can then be handed off to Jira as tasks
with a link back.

It never edits page content, never lets the model invent an author or owner, and treats human
verification as an append-only audit event rather than a mutable flag.

**Document intelligence is the read side; handoff is the act side.** Docwiz does not try to be a
second tracker: Confluence remains the document of record, Jira remains the work tracker, and the
durable record here is who reviewed which finding, when, and against which page version. The
review-evidence ledger is the asset.

## How the pieces fit

| Layer | Owns |
| --- | --- |
| **Confluence** | The document: page content, version history, labels, space structure |
| **Docwiz** | Document intelligence and review evidence: findings with exact quotes, why/next, authorship from metadata, change/staleness, human verdicts, coverage and audit history |
| **Jira** | Work execution: tasks, assignees, status, sprints, boards and completion. Docwiz hands a finding off to Jira with a link back; it does not mirror Jira's task board |

## The problem

Important organisational knowledge lives in prose that drifts:

- a launch plan says a date slipped while a decision record says it did not;
- a policy page contains a requirement nobody has confirmed against the current version;
- a vendor summary hides a liability cap and a notice period in different paragraphs;
- an incident postmortem leaves actions with no visible owner;
- a handover document asks questions nobody can answer.

Teams pay for this by re-litigating decisions and missing obligations. Auditors pay for it by
asking who approved what, when, and against which version. Docwiz makes both visible while
leaving the page itself untouched.

## What it does

1. **Index (free, deterministic).** Crawls a selected Confluence space and stores paragraph
   blocks, extracted entities (money, dates, quarters, durations, percentages) and page links
   with exact offsets. An edit refreshes the page's corpus inside the analysis consumer, so the
   corpus does not wait for the nightly reconciliation sweep.
2. **Analyse (model at the edge).** Sends page text to the configured model and asks for quoted
   candidates across a controlled vocabulary: decision, requirement, risk, deadline, financial,
   action, question — each with priority, confidence, a why and a suggested next step. Existing
   pages are analysed in one click from settings: **Analyze** queues every indexed page that is
   unanalyzed or stale, deduped per version and bounded by the daily token budget.
3. **Verify quotes.** Every proposed quote must be found in the real document text with exact
   offsets; fabricated quotes are dropped. Authorship comes only from Confluence version
   metadata, never from the model.
4. **Calibrate.** Merge overlapping findings, apply a confidence floor, and cap findings per
   page. A finding that policy suppresses is retired with the reason
   `suppressed_by_calibration`, not `no_longer_present`. Thresholds are tunable in
   `app_config`, including per-space overrides.
5. **Human review.** Every model finding starts as **Needs review**; readers verify, reject or
   resolve findings. Each verdict appends an event (`annotation_events`) before projecting the
   status, so the audit trail survives a failed write. Re-analysis never erases a human decision:
   a verified finding carried into a new page version becomes **Needs re-verification**, with
   the original verdict kept in the old row's event history.
6. **Report.** A space dashboard shows coverage (analyzed, stale, not analyzed), counts by
   priority/category/status, the findings needing attention, what the last analysis changed and
   the pages needing the most attention. Every number, row and coverage statistic is limited to
   documents the reader can open; restricted pages contribute nothing to totals. Coverage is
   scanned over up to 500 readable pages and says so when that cap is reached.
7. **Mark sensitivity from labels.** `confidential`, `pii`, `legal` and `draft` page labels become
   a sensitivity chip on the finding, the dashboard row and the digest. The model is never asked:
   confidentiality is a security claim, so it is read from metadata a person set and the matched
   label is named wherever the chip appears.
8. **Hand off to Jira.** From a finding's Inspect view (or the `link-jira-issue` Rovo action), a
   reviewer can explicitly create one Jira task as themselves. It carries the quote, why it
   matters, the suggested next step, page link/version and finding id; Docwiz stores the
   `JIRA-…` link and a `linked` audit event. Jira remains the task tracker; Docwiz never syncs
   Jira status or assignee back.

## Surfaces

| Surface | Module | What it does |
| --- | --- | --- |
| **Page macro** | `macro` | The primary reader surface: finding cards with priority/category/status lozenges, the exact quote, **Why it matters** and **Next** (from prompt v4), confidence, editor and verifier, verify/reject/resolve, stale banner, restricted/empty/not-analyzed states, a full-quote modal (`getFullQuote` re-reads the page body on demand and flags if the page moved on), and **Create Jira task** with linked issue on verified findings. |
| **Space dashboard** | `confluence:globalPage` | Document-intelligence view of one space: coverage, counts, a **This week** panel rendering the same digest payload as Rovo/MCP, filterable findings table (why it matters + quote + sensitivity), pages needing attention, what changed, Inspect modal with full context (quote, why, who, what changed, source, urgency/sensitivity, next step, triage, full quote, **Jira task handoff** and linked issue) and excluded/empty/error states. |
| **Admin settings** | `confluence:globalSettings` | Select spaces, exclusions, confidence floor, per-page cap, daily token budget, Jira handoff project key and issue type; per-space state/counts/start/stop; **Index** for the free crawl and **Analyze** for one-click budget-aware analysis of unanalysed/stale pages; field-level validation; today's token usage. |
| **Page byline badge** | `confluence:contentBylineItem` | Dynamic byline title (`docwiz · 3 findings · Critical`) with a popup list of the page's findings. Restricted pages reveal nothing. |
| **Context menu** | `confluence:contextMenu` | Select text → “Check with docwiz” shows findings on that page whose quote overlaps the selection, with an Analyze action. |
| **Rovo actions & MCP** | `action`, `rovo:mcp` | MCP exposes the read-only `get-page-findings`, `search-findings` and `attention-digest` tools. Three mutating actions are declared — `request-analysis` (CREATE), `verify-annotation` (UPDATE), `link-jira-issue` (CREATE) — but no `rovo:agent` or `automation:actionProvider` module references them yet, so an agent cannot call them today; `forge lint` reports that as three warnings. See constraints below. |

## Trust, permissions and safety

- **Read-only against customer content.** The app never edits, moves or deletes Confluence pages
  and holds no `write:confluence-content` scope. Annotations live in Forge SQL and render through
  app UI. The only external write is creating a Jira task when a reviewer explicitly asks; the
  read-only promise is “read-only against Confluence content; writes only to Jira on explicit
  request”.
- **No invented authorship, and no invented owner.** Author is page-history metadata
  (`author_account_id`); anything the model says about people is discarded by construction. An
  unknown author renders as “not recorded”, never a guess. Docwiz has no owner field: the
  interface names the editor (version history) and the reviewer (the verdict log), both real, and
  says plainly that no owner is assigned. It does not read a name out of prose, and no Teamwork
  Graph scopes are requested while owner resolution is unshipped.
- **Exact spans.** A finding points at offsets in the real extracted text; the stored excerpt is
  the text at that span, not the model's rewrite.
- **Append-only verdicts and re-verification.** `annotation_events` is the source of truth for
  human decisions; the `status` column is a projection. Re-analysis supersedes or retires machine
  statuses only; a verified finding is carried into the new version as `needs_reverification` and
  the old row points at its replacement, so the decision neither disappears nor is silently
  treated as still valid on changed text.
- **Permissions are re-checked at read time.** The app indexes as the app identity, so its
  SQL store may contain findings for pages a reader cannot open. `getAnnotations`,
  `search-findings`, the dashboard, byline and context menu all call Forge's Authorize API and
  fall back to an as-user page probe; failures fail closed. Each resolver/action invocation uses
  one memoised checker: repeated document checks return the cached result and, once the Authorize
  API proves unavailable in that runtime, later pages use the user probe without retrying it.
  Restricted views leak no title, count or finding.
- **Space exclusions** (`excluded_spaces` in `app_config`) block automatic analysis and return
  empty search results; a manual Analyze click is an explicit user request.
- **Token budget ledger.** Every analysis call is recorded in `llm_usage`; a per-space daily
  token budget gates automatic model calls while free indexing continues. The settings screen
  shows today's usage against the budget.
- **Runs on Atlassian.** Production uses Forge-hosted models through `@forge/llm`; no external
  egress or API keys are required by the deployed app. The local `HttpLlm` adapter exists only
  for pre-deploy development and measurement.

## Rovo and MCP — capabilities and constraints

| Action | Verb | What it does | Exposed over MCP |
| --- | --- | --- | --- |
| `get-page-findings` | GET | Findings for one page id — the same payload as the macro resolver | yes |
| `search-findings` | GET | Findings across one space, optional `category`, `priority`, `limit` | yes |
| `attention-digest` | GET | "What needs attention this week": unresolved findings grouped by page and ordered by priority, plus the findings that changed inside the window (default seven days) | yes |
| `request-analysis` | CREATE | Queues a fresh analysis of one page (spends model budget) | no |
| `verify-annotation` | UPDATE | Records a human verdict (`verified`, `rejected`, `resolved`) as an append-only event | no |
| `link-jira-issue` | CREATE | Creates one Jira task for a finding as the calling user and records the link/audit event; only on explicit instruction | no |

Constraints:

- Agents cannot create or delete annotations or edit page content. The two mutations are
  `verify-annotation`, which records a human verdict through the same append-only `recordVerdict`
  path as the macro, and `link-jira-issue`, which creates a Jira task on explicit instruction
  through the same use case as the dashboard button. Actor identity comes from Forge context,
  never model input; both are kept out of MCP so external tools stay read-only.
- One space per `search-findings` call; full-text quote search and owner filters are not built.
- `attention-digest` is composed from the dashboard, so it inherits its permission filter and its
  caps: at most ten pages, five findings per page and twenty changelog rows, each flagged in
  `truncated` rather than silently cut.
- Actions never call the model directly; `request-analysis` only enqueues work.
- Identity comes from Forge context; model-supplied identity fields are ignored.
- MCP external exposure is disabled per site by an admin and carries `app.rovo` discovery
  metadata (mandatory for `rovo:mcp` from 5 January 2027).

## Handoff to Jira (deployed; the click is not yet exercised on the site)

Docwiz does not duplicate Jira. The handoff is one-way, explicit and human-triggered:

- A reviewer clicks **Create Jira task** on a finding's Inspect view (or invokes the
  `link-jira-issue` Rovo action on explicit instruction); it is never automatic on analysis.
- The task carries the stored quote, why it matters, the suggested next step, page link and
  version, category/priority and finding id. A Jira remote link attaches the Confluence page to
  the issue as well (when `siteUrl` is supplied — the dashboard does — or derived from the created
  Jira issue origin). The returned `JIRA-…` key is stored against the finding (`annotation_links`,
  relation `tracked_by`, target type `jira_issue`) with a `linked` audit event, so reopening the
  finding shows the linked task. The `link-jira-issue` Rovo action accepts an optional `siteUrl`
  input; without it, the issue description omits the URL but still gets the remote link.
- Requests run `.asUser()` with the reviewer's own Jira permissions. If a Jira link already
  exists for the finding it is returned instead of creating a duplicate task; the link id is
  deterministic so a retried write converges.
- Jira owns assignee, workflow status, sprint and completion. Docwiz owns the evidence and the
  review record; it does not mirror Jira boards or issue statuses.
- Configure the target **Jira project key** and **issue type** (default `Task`) in global
  settings. Leaving the project key empty keeps handoff off.
- The manifest requests only `write:jira-work`; project/issue type are typed in settings, so no
  `read:jira-work` project picker scope is requested. Adding a scope is a major version change
  and every site admin must re-consent.
- **Not yet verified live:** the sandbox could not run `forge lint`/deploy (not logged in), and
  the Confluence-installed app's ability to call Jira on the site (product install /
  compatibility requirements) still needs one deployed click/spike.

## What exists today

Working and covered by tests (581 unit + 42 integration at the time of writing):

- **Ingestion and corpus:** v2 Confluence source, deterministic block/entity/link extraction,
  resumable space crawl with claim tokens, stop flag, daily reconciliation sweep, tombstoning of
  vanished pages, retention of the last three versions' block/link rows. Settings **Analyze** then
  queues unanalyzed/stale pages for model analysis in one action, bounded by budget and deduped
  per version.
- **Analysis:** prompt v4 with `reason` and `nextStep`, quote validation, calibration (merge →
  floor → cap), every model finding starts in `needs_verification`, append-only verdicts,
  verified findings carried forward as `needs_reverification` after edits, full-quote on-demand
  resolver, `llm_usage` ledger and daily token budget gate.
- **Read paths:** permission-checked macro/action/dashboard views; `search-findings` pages through
  candidates and filters through per-document authorization rather than letting hidden pages fill
  the cap; dashboard counts/coverage/rollup/drift aggregate only over readable documents; excluded
  spaces return empty.
- **UI:** macro cards (quote, why it matters, next step, author/verifier), dashboard with
  Inspect modal, triage and Jira handoff, settings (Analyze, Jira project/issue type), byline
  item and context menu — all built with UI Kit components and validated against generated prop
  lists. Both the macro and the dashboard open on **critical and high**, count the medium and low
  findings they are holding back, and offer **Show all N**; an explicit filter always wins, and a
  page with nothing high-signal shows everything rather than an empty list
  (`main-ui-kit/priority-view.js`, shared by both surfaces).
- **Jira handoff:** configured project/issue type, user-scoped Jira v3 issue creation, ADF
  description, Jira remote link back to the Confluence page, stored link + `linked` audit event,
  idempotent repeat clicks, dashboard linked-issue display and the `link-jira-issue` Rovo action
  (with optional `siteUrl`); covered by unit tests (and the SQL link methods by integration tests).
  The same explicit handoff is available on verified cards in the page macro.
- **Rovo/MCP:** `rovo:mcp` read-only tool set (three tools), `app.rovo` discovery metadata, a copy-paste Rovo agent in `ROVO_AGENT.md`, and the dashboard's **This week** panel rendering the same digest payload. Three mutating action modules are declared (`actionVerb` CREATE/UPDATE) but nothing references them, so they are **not callable from an agent today** — that is what `forge lint`'s three `valid-module-required` warnings mean, and `ROVO_AGENT.md` says so rather than promising an agent that can act.
- **Evaluation:** `EVALUATION.md` publishes two measurements. The labelled run over the 14-page
  sample library scores **88.5% precision / 86.3% recall** (strict category+quote matching) and
  **97.4% / 95.0%** when the category boundary is set aside, with zero attribution-policy
  violations across two runs; the 5-fixture golden baseline scores 51.9% / 70.0%. Method,
  false-positive lists, the repeat-run variance and the one reproducible weakness (money used as
  an approval threshold) are in `EVALUATION.md`; `npm run eval:library` and `npm run eval:golden`
  reproduce them.
- **Operational:** deleted pages (404) are tombstoned and their analysis job closed without retry.
- **Sample library:** 14 realistic pages seeded in the `solenym` dev space under
  “Docwiz Sample Library” (parent page `5079054`) using `scripts/seed-sample-pages.js`.

Known gaps (see `task.md` for the working plan):

- No owner. Author is page-level (the last editor of the analysed version), not sentence-level,
  and there is no owner field: the Inspect view says so in words rather than letting the editor
  pass for the owner. Teamwork Graph scopes and the raw spike control are removed until owner
  resolution ships.
- **Jira handoff is deployed but not yet exercised:** 8.0.0 shipped `write:jira-work` and both
  installations were upgraded and re-consented, but nobody has pressed **Create Jira task** on a
  real finding. That click is the only check that the Confluence-installed app can reach Jira on
  the site (product install/compatibility).
- No contradiction/conflict detection or full finding-history/audit browser yet; the latest
  analysis drift is shown per space and verified findings trigger re-verification.
- The labelled measurement covers the 14 sample pages with 82 labels from a single reviewer and
  one model over two runs. Priority agreement among matched findings is 51%, and the category
  boundary between `financial`/`requirement`/`decision` costs about three points of strict recall
  on money-as-threshold sentences; a second adjudicator and a prose-heavy corpus are the next
  steps.
- No notifications, saved views or audit CSV export yet.
- **Deployed and lint-clean, not yet distributed.** `forge lint` reports 0 errors (3
  `valid-module-required` warnings for the unreferenced actions, explained above) and **8.2.0** is
  deployed to `development` with the
  Confluence and Jira installations both upgraded and re-consented for `write:jira-work`. What is
  still missing is distribution: the `production` environment holds an older build with no
  installation, and there is no install link, Marketplace listing or privacy statement yet.
  Dashboard permission checks are bounded to a 500-document scan; larger spaces are labelled
  partial.

## Repository docs

Read in this order:

| File | Contents |
| --- | --- |
| `Architecture.md` | Backend architecture, data model, runtime constraints, Rovo/TWG design, delivery phases |
| `pipeline.md` | Install/onboarding flow, scopes, provisioning state machine, admin copy |
| `team-profiles.md` | Which team types the pipeline serves and what breaks first |
| `UI.md` | UI research (Forge examples + Marketplace apps) and concrete design guidance |
| `ROVO_AGENT.md` | Copy-paste Rovo Studio agent instruction and demo sequence |
| `EVALUATION.md` | Published precision/recall baseline, method, false-positive examples and limits |
| `task.md` | Current workstreams, priorities, decisions, definition of done |
| `AGENTS.md` | Verified Forge runtime lessons, SQL/TiDB quirks, model measurements, runtime contracts |

## Development

```bash
npm test                       # unit tests (node --test)
npm run test:integration       # requires DOCWIZ_SQL_URL pointing at MySQL/TiDB
npm run analyze:live -- path   # run the real model on a text file (nothing persisted)
npm run persist:demo           # real model + in-memory repositories, prints the macro view
npm run eval:golden            # real model on 5 golden fixtures; precision/recall report
npm run eval:library           # real model on the 14 labelled sample pages; precision/recall report
```

Environment for local model calls lives in `.env` (git-ignored; see `.env.example`).
`npm run analyze:live` and `persist:demo` load it with `--env-file-if-exists`.

Seed (idempotently) the sample pages into the dev space:

```bash
node --env-file-if-exists=.env scripts/seed-sample-pages.js
```

The script reads `CONFLUENCE_API_TOKEN` for listing and `CONFLUENCE_WRITE_TOKEN` for creating
pages through the `api.atlassian.com` Confluence gateway; it matches by title and never
overwrites existing pages.

## Project layout

```
src/
  core/           pure logic: taxonomy, spans, prompt, extract, priority, calibrate, analysis use cases
  ports/          repository/source/LLM interfaces
  infrastructure/ Confluence source, authorization, Forge/HTTP LLM adapters, SQL/KVS repositories
  handlers/       triggers (page events, install), consumers (analysis, crawl, schema), actions, byline properties
  resolvers/      macro, dashboard, global settings
  frontend/       UI Kit screens: macro, dashboard, settings, byline, context menu, shared helpers
test/             unit, fixtures, golden expectations, integration suites
scripts/          live model runs, A/B harness, sample-page seeding
```
