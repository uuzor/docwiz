# AGENTS.md — operating notes for docwiz

This file is memory for an AI agent working in this repository, not product documentation. Product,
architecture, evaluation and roadmap live in `DOCUMENTATION.md`; the front door is `README.md`.

Read `DOCUMENTATION.md` §2.1 before touching `src/`, and Part 8 before promising anything.

## Finance corpus (dev site)

`scripts/load-finance-space.js` creates the `FINOPS` space and loads five years of one company's
10-K filings from SEC EDGAR (public domain, verbatim), cut at paragraph boundaries into pages of at
least 4000 words. Loaded 2026-12-22: 51 pages, 215k words, Amazon.com FY2021-FY2025.

- The scoped tokens are split: `CONFLUENCE_API_TOKEN` reads (and cannot create), `CONFLUENCE_WRITE_TOKEN`
  creates pages (and cannot list). `api()` picks by method for that reason.
- `POST /wiki/api/v2/spaces` needs `description: {value, representation}`, not a nested `plain` object.
- Confluence re-serialises typographic characters as named entities (`&rsquo;`, `&mdash;`) in storage
  format. `storageToText` must decode them or the model reads the wire format; see the decoder tests.

## Hard rules

- **Read-only against Confluence content.** No `write:confluence-content` scope exists, so never
  propose code that needs it (page properties, labels, comments, trash, delete). The only write is
  a Jira task on explicit user request.
- **Never let the model supply a fact about a person, an owner, a date, an amount or a
  confidentiality level.** Authorship comes from version metadata; sensitivity from page labels;
  ownership does not exist yet. If a feature needs one of these, it needs a real source.
- **Quotes are verbatim spans.** `locateQuote` drops anything not found in the page text and the
  stored excerpt is sliced from the source. Do not "fix" a quote, do not paraphrase into it.
- **Verdicts are append-only events.** `annotation_events` first, `annotations.status` second.
  Never write a status without its event.
- **Adding a scope is a major version** and requires admin re-consent. Do not add one casually.
- **Never commit or push unless asked**, and never to `main` on a shared remote.

## Current state (2026-12-19)

| Fact | Value |
| --- | --- |
| App version | **8.9.0**, deployed to `development`; both installs (Confluence, Jira) up to date |
| Site / space | `one-atlas-magy.atlassian.net`, cloudId `3abc5886-5353-41ec-a597-2a9208e6ebc0`, space `solenym`, homepage `4063482` |
| Tests | 591 unit (`npm test`), 42 integration (need `DOCWIZ_SQL_URL`) |
| Lint | `forge lint`: 0 errors, 0 warnings (the `rovo:agent` module references the three previously-unreferenced actions) |
| Evaluation | 88.5% precision / 86.3% recall strict on the 14 sample pages; 97.4% / 95.0% claim-level (`npm run eval:library`) |
| Forge CLI | use `scripts/forge.sh` — it installs `@forge/cli` into `~/forgecli` on first run, sets `usage-analytics false`, and loads `.env` (global install is EACCES-blocked and the container's `$HOME` is wiped between sessions). Never name the install dir with a leading dot: `npm init -y` rejects `.forgecli` as an invalid package name |

## Recorded deployments

| Version | Environment | Date | What changed | Install state |
| --- | --- | --- | --- | --- |
| 8.9.0 | development | 2026-12-22 | Per-page review state line in the macro and byline popup (`verificationSummary`), counted from verdicts; README and pitch reframed around decision-ready context | applied automatically |
| 8.8.0 | development | 2026-12-21 | Agent prompt: rule 2a (not analysed is not "no findings"), rule 5 extended, rule 7 (no polling); starters drop the homepage id; MCP server renamed `docwiz findings` | applied automatically |
| 8.7.0 | development | 2026-12-21 | `rovo:agent` module (`docwiz-agent`) listing all six actions; clears the three lint warnings. Also ships the `· vN` editor label | applied automatically (`install --upgrade` reported the site already current) |
| 8.6.0 | development | 2026-12-19 | Clean build: budget smoke-test probe removed; `page-events` error log reads the top-level event payload | applied automatically, both installs up to date |
| 8.5.0 – 8.3.0 | development | 2026-12-19 | Temporary probe builds, reverted in 8.6.0 | superseded |
| 8.2.0 | development | 2026-12-19 | Caption moved to `findingsCaption` — fixes a null-dereference on the dashboard's first render | applied automatically |
| 8.1.0 | development | 2026-12-19 | Signal-first view (critical/high with Show all N) on macro and dashboard; ownership note | applied automatically |
| 8.0.0 | development | 2026-12-19 | Major: `write:jira-work` (Jira handoff), dashboard split into modules, one style module (`styles.js`) | both products upgraded and re-consented |
| 7.0.0 | development | — | Pre-Jira build | superseded |
| — | production | 2026-12-18 | older build, no scope change | **no installation**; judges cannot install it yet |

## Verified platform gotchas

Facts that cost time, each verified on the deployed app. Full context in `DOCUMENTATION.md` §6.7.

- **Handler paths in `manifest.yml` are relative to `src/`** (`handlers/consumers/x.handler` →
  `src/handlers/consumers/x.js`). Function handlers resolve against `src/`, not `src/resolvers/`, so
  every resolver keeps a one-line re-export at `src/<name>.js`.
- **Migrations are not a manifest path.** Enqueue DDL with `migrationRunner.enqueue(name, ddl).run()`.
  Operation names are permanent; exactly one `migrationRunner` chain per app. A deploy can add a
  column before the table has it, so every read path wraps its use case in `withSchemaRetry`.
- **Forge SQL returns `DECIMAL`, `BIGINT` and all date types as strings.** Convert in the mapper.
  No foreign keys, no transactions, one statement per query, no `ON DUPLICATE KEY UPDATE`.
  `QUERY_TIMED_OUT` does not mean the write failed — every write is an idempotent full-row upsert.
- **`ignoreSelf` is Jira-only.** Confluence events reject it in lint, so self-generated events are
  dropped in `core/page-event.js` using `selfGenerated`.
- **The product event payload is the handler argument itself, not `event.body`.** `parsePageEvent`
  copes with both; anything reading `event.body.content` silently gets `null`.
- **`avi:confluence:deleted:page` and `trashed:page` need `write:confluence-content`.** Deletion is
  inferred from a complete, successful, non-empty listing instead.
- **Trigger functions cannot declare `timeoutSeconds`**, and a trigger key may not equal its
  function key (`page-events` triggers `page-events-handler`).
- **There is no `forge invoke`.** Resolvers are only reachable through the UI, consumers through
  queues, plus web triggers.
- **`DynamicTable` has no `onSort`**, so header-click sorting cannot work; sort client-side.
- **Forge SQL accepts the budget query** (per-space `JOIN` + `COALESCE(SUM(...))`), verified
  2026-12-19: `sumError: null`, and with `analysis.daily_token_budget:solenym = 0` a page edit logs
  `indexOnly:true, reason:'budget_exceeded', usedTokens:3518, budgetTokens:0`.

## Commands

```bash
npm test                       # unit tests (node --test)
npm run test:integration       # needs DOCWIZ_SQL_URL
npm run analyze:live -- path   # real model on a text file, nothing persisted
npm run eval:golden            # 5 golden fixtures
npm run eval:library           # 14 labelled sample pages
node --env-file-if-exists=.env scripts/seed-sample-pages.js   # idempotent seeding
forge deploy -e development && forge logs -e development --since 15m
```

## Where things live

| Question | Answer |
| --- | --- |
| How is a finding produced? | `DOCUMENTATION.md` §2.5 |
| What are the tables? | §2.3 |
| What does the manifest expose? | §2.9, and `manifest.yml` itself |
| Why is the number what it is? | Part 4, plus `evaluation/*.json` |
| What is designed but not built? | §8.4 — do not describe those as shipped |
| What is the next most valuable work? | §8.5 |
| UI Kit rules (xcss, DynamicTable, no raw HTML) | §3.1 |

## Open live checks

1. **The Jira click.** Set a project key and issue type in settings, open a finding's Inspect view,
   press **Create Jira task**, confirm the issue and its remote link, and record the result in the
   table above. This is the only check that the Confluence-installed app can reach Jira on the site.
2. **Review fixes on the seeded library.** Index then Analyze from settings; confirm dashboard
   totals only count readable pages; edit a page with a verified finding and confirm it returns as
   **Needs re-verification**.
3. **Distribution.** `forge deploy -e production`, install there, then the privacy statement, install
   link and Marketplace listing.

## Leftovers in the dev environment

- `app_config` row `probe.budget_phase = '3'` is inert (nothing reads it); the budget key itself was
  deleted. Remove the row next time SQL access is to hand.
- The page `6488065` ("docwiz budget probe (temporary)") is trashed.
- "Operations Handover — Q4" (`5734402`) is at v2 because of a no-op smoke-test edit; content is
  unchanged.
