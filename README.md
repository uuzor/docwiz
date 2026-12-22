# docwiz — document intelligence and review handoff for Confluence

> docwiz turns a Confluence page into decision-ready context at the moment you need it. Every
> commitment the page makes — decision, risk, deadline, amount, open question — is quoted from the
> sentence that makes it, attributed to the page's real version history, and marked with whether a
> person has checked it since the page last changed. When the page is edited, those checks go stale
> instead of silently staying green.

Docwiz reads Confluence documents and turns prose into a reviewable record. It finds the passages
teams are expected to act on — decisions, risks, deadlines, requirements, financial commitments,
actions and open questions — explains why each matters and what should happen next, anchors every
finding to the exact text, and attaches real page-history metadata. A human verifies or rejects
each finding; an actionable one can then be handed off to Jira as a task with a link back.

It never edits page content, never lets the model invent an author or owner, and treats human
verification as an append-only audit event rather than a mutable flag.

**Document intelligence is the read side; handoff is the act side.** Confluence stays the document
of record, Jira stays the work tracker, and the durable asset here is the review evidence: who
reviewed which finding, when, and against which page version.

| Layer | Owns |
| --- | --- |
| **Confluence** | The document: page content, version history, labels, space structure |
| **Docwiz** | Document intelligence and review evidence: findings with exact quotes, why/next, the page's last editor carried from version history (never inferred), claim-level change and staleness, human verdicts, coverage, review audit history |
| **Jira** | Work execution: tasks, assignees, status, sprints, boards, completion. Docwiz hands a finding over and links back; it never mirrors Jira's board |

## What it does

1. **Index — free and deterministic.** Crawl a space, store paragraph blocks, extracted entities
   (money, dates, quarters, durations, percentages) and page links with exact offsets. An edit
   refreshes that page's corpus, so freshness does not wait for the nightly sweep.
2. **Analyse — model at the edge.** One budgeted call per page asks for quoted candidates across a
   closed vocabulary, each with priority, confidence, a why and a suggested next step.
3. **Ground every quote.** A quote that is not found verbatim in the page text is dropped before it
   can become a finding, so a published quote is always a span of the real document. Authorship
   comes only from Confluence version metadata.
4. **Calibrate, then let a human decide.** Merge overlaps, apply a confidence floor, cap per page.
   Every finding starts as **Needs review**; verdicts append events; a verified finding carried into
   a new version becomes **Needs re-verification** instead of silently staying valid.
5. **Report and hand off.** A permission-filtered dashboard shows coverage, what needs attention and
   what the last analysis changed. On explicit instruction, a reviewer creates one Jira task from a
   finding; Docwiz records the link and an audit event.

## Surfaces

| Surface | Module | What it does |
| --- | --- | --- |
| **Page macro** | `macro` | Finding cards with the exact quote, **Why it matters**, **Next**, priority/status lozenges, the editor of the analysed version (`· v12`) and the verifier, verify/reject/resolve, full-quote modal, **Create Jira task**; a counted review state for the page (`4 verified · 2 need re-verification`), never a model-guessed confidence score |
| **Space dashboard** | `confluence:globalPage` | Coverage, counts, **This week** panel (same payload as Rovo/MCP), filterable findings, pages needing attention, what changed, Inspect modal |
| **Admin settings** | `confluence:globalSettings` | Spaces and exclusions, confidence floor, per-page cap, daily token budget, Jira project/issue type, **Index** and **Analyze**, today's token usage |
| **Byline badge** | `confluence:contentBylineItem` | `docwiz · 3 findings · Critical`, with the page's findings in a popup |
| **Context menu** | `confluence:contextMenu` | Select text → **Check with docwiz** |
| **Rovo / MCP** | `action`, `rovo:mcp`, `rovo:agent` | Three read-only MCP tools (`get-page-findings`, `search-findings`, `attention-digest`), plus the app's own Rovo agent (`docwiz-agent`), which can also call the three mutating actions on an explicit request |

## Trust, permissions and safety

- **Read-only against Confluence content.** No `write:confluence-content` scope is requested, so the
  app cannot edit a page. Findings live in Forge SQL and render through app UI.
- **The only external write is a Jira task, on explicit request**, created as the reviewer with
  their own permissions.
- **No invented authorship and no invented owner.** Author is page-history metadata; anything the
  model says about people is discarded by construction. Confluence already shows who edited each
  version, and Docwiz does not claim to: what it adds is the review record for a specific claim —
  who verified it, when, against which version. There is no owner field, and the UI says so
  rather than letting the editor pass for the owner.
- **Exact spans, append-only verdicts.** A finding points at offsets in the real text; the stored
  excerpt is the text at that span. `annotation_events` is the source of truth for who decided what.
- **Permissions are re-checked at read time**, and restricted pages leak no title, count or finding.
- **Sensitivity comes from page labels**, never from the model: a confidentiality guess would be a
  security claim.
- **Runs on Atlassian.** Production uses Forge-hosted models; no external egress or API keys.

## What works today

Deployed to `development` as 8.9.0, lint-clean (0 errors, 0 warnings), 591 unit tests
passing, 42 integration tests against a real MySQL/TiDB server. Measured on the 14 sample pages a
reviewer can open: **88.5% precision / 86.3% recall** under strict category-and-quote matching,
**97.4% / 95.0%** when the category boundary is set aside, with zero attribution-policy violations
across two runs. Those runs used the development model; the Forge-hosted model the app ships with
has not been re-measured on the same corpus.

What is not done yet, in one line each: no owner resolution, the Jira click is deployed but never
pressed on a real finding, no contradiction detection or audit browser, priority agreement is 51%,
and the app is not distributed (no production install, install link or Marketplace listing).
Part 8 of the documentation has the full list, the decisions behind it and the backlog.

## Quickstart

```bash
npm install
npm test                       # 584 unit tests, no network, no database, no model
npm run eval:library           # live model on the 14 labelled sample pages (needs .env)
```

Deploying (Forge CLI, logged in as a site admin):

```bash
forge deploy -e development
forge install --upgrade -e development --site <site> --product confluence
forge logs -e development --since 15m
```

Seed the 14-page sample library into a dev space (idempotent, matches by title):

```bash
node --env-file-if-exists=.env scripts/seed-sample-pages.js
```

## Documentation

| File | Contents |
| --- | --- |
| **`DOCUMENTATION.md`** | The reference. Part 1 product and trust model · Part 2 architecture, data model, queues, analysis, corpus, review, budget, API, permissions · Part 3 surfaces and UI Kit constraints · Part 4 evaluation · Part 5 who it is for · Part 6 Forge platform constraints · Part 7 Rovo agent · Part 8 status, gaps, decisions, designed-not-shipped, backlog · Part 9 development |
| `AGENTS.md` | Operating notes for AI agents working in this repo: hard rules, verified platform gotchas, deployment record |
| `manifest.yml` | Modules, scopes, functions and resources — commented, and the source of truth for the surface |
| `evaluation/` | Saved evaluation reports (golden baseline, sample library, two runs) |
| `demo/script.md` | Demo package: 5-minute script and shot list, pre-flight checklist, written pitch, and the claims not to make on camera |

## Project layout

```
src/
  core/           pure logic: taxonomy, spans, prompt, calibration, priority, corpus, drift,
                  verdicts, evaluation, and the use cases
  ports/          repository/source/LLM interfaces
  infrastructure/ Confluence source, authorization, Jira client, LLM adapters, SQL repositories
  handlers/       triggers (page events, install), consumers (analysis, crawl, schema), actions,
                  schedules, byline properties
  resolvers/      macro, dashboard, global settings
  frontend/       UI Kit screens: macro, dashboard, settings, byline, context menu, shared helpers
test/             unit, fixtures (golden + 14-page sample library), integration
scripts/          live model runs, A/B harness, evaluation, sample-page seeding
```
