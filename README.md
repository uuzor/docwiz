# docwiz — decision-ready context for finance and accounting operations in Confluence

> docwiz reads the finance space in Confluence and tells you, page by page, what the team has
> committed to: the approval threshold, the renewal date, the decision, the risk, the question
> nobody answered. Every commitment is quoted from the sentence that makes it, attributed to the
> page's real version history, and marked with whether a person has checked it since the page last
> changed. When the page is edited, those checks go back to **needs re-verification** instead of
> silently staying green.

## Who this is for

**You own the finance and accounting space in Confluence** — the controller, the finance manager,
the finance business partner who keeps the operating pages: purchase approval policy, procurement
and renewal tracker, close and reconciliation runbooks, audit evidence, vendor summaries, and the
minutes where a decision was taken.

Those pages are the ones people cite. "Finance approved it" is a paragraph on a page, and the
questions you actually get asked are not "find the page":

- What is our approval threshold today, and has anyone confirmed it since the policy was edited?
- Which renewals fall due this quarter, and who signed off on each one?
- The audit action from last quarter — is it closed, or does the page only say it is?
- What did we decide about the billing platform, and does the decision record still match the plan?

Search answers none of those. A summary answers them confidently and cannot be checked. docwiz
answers with the sentence, the page version and whether a human has verified it — and when the page
changes, that verification lapses rather than lingering.

### The renewal you nearly missed

It is 08:40, the close meeting is at 09:00, and the procurement tracker says the Northwind
agreement renews on the 30th. The page was edited last Tuesday by someone in legal. docwiz shows
the renewal as a **deadline** finding with the sentence that states it, the version that sentence
came from, and a **needs re-verification** state because the page moved after the last review. You
re-read one quote instead of a forty-page tracker, verify it, and hand the follow-up to Jira with
one click — as yourself, with your own Jira permissions.

### Why finance operations, and not a specialised vertical

Finance and accounting operations hold all five assumptions the pipeline is built on: the documents
are Confluence pages, authorship is per version, findings anchor to exact spans in a body, a few
hundred pages fit the budget, and a bounded retention window is acceptable. Part 5 of
`DOCUMENTATION.md` tests every team type against those assumptions.

The verticals that would pay most — legal, healthcare, manufacturing — fail the first one. Their
evidence lives in attachments: an MSA, a clinical protocol, a spec sheet. A page-only crawl indexes
a page that says "see attached", and per-passage authorship does not exist in a PDF. That is a
different product, and Part 5 says so instead of listing it as a roadmap item.

## The problem, in the words of the people who used it

The first honest review of this app came from a finance-operations reader who opened a dashboard
built from five years of filings and said what was wrong with it, in order. Those complaints are
the design brief, so they are recorded here rather than in a closed issue.

> "If you do one thing, replace the 'why it matters' boilerplate with the extracted amount, date
> and consequence."

| The complaint | What it forced | Where it stands |
| --- | --- | --- |
| Every finding said *"Flagged as Risk at critical priority with 70% confidence"* — the same sentence 83 times, repeating the badge | The model's own `reason` and `nextStep` were being dropped by the JSON parser, so the screen fell back to a category gloss | Fixed. Findings carry the sentence the model wrote, labelled as a model explanation, with the gloss only as a fallback |
| No amount and no date on screen, though the quotes said *"$2.7 billion by Q4 2025"* and *"expires in Q1 2024"* | Money and dates belong to the reader's decision, not the model's summary | Fixed. Read deterministically from the quote: an Amount · date column, a countdown, and a **Soonest first** order |
| A deadline that passed two years ago was still shown as **critical** | A label that does not age is a label that lies | Fixed. Countdown and "overdue N days"; a past date is called overdue only when the sentence asks for one |
| Renewal alerts counted from the renewal date | The renewal date is already too late — the last day notice works is the date that gets missed | Fixed. A stated notice period is counted back: *notice by 15 Jan, 29 days left* |
| Money written in words was misread: `$2.7 billion` recorded as `2.7` | The pattern only knew `k`, `m`, `bn`; filings spell the scale out | Fixed |
| *"Twenty-three criticals will cause alert fatigue. Reserve critical for rare cases with a concrete amount or date."* | Priority inflation makes every list useless | **Open.** The rule is agreed; the scoring change only affects newly analysed pages, and the tenant's model quota is spent |
| *"'Edited by: visualise crypto' is the page editor, not the person responsible."* | An ownership column that shows the crawler's API user is worse than no column | **Open.** The label is honest in the modal ("Docwiz does not guess an owner"); assigning a real owner needs the data model decision |
| *"The banner says 83 findings and 23 critical, while the digest says 15 critical."* | Two totals on one screen read as a contradiction | **Open.** The digest is capped at ten pages and says "at least"; the labels need to say unresolved versus total |
| *"Your 70% may not mean much."* | Models do not return calibrated per-field confidence | Partly. The number is now labelled a model estimate rather than a probability. Calibration needs verdicts accumulating first |
| The demo corpus was public 10-Ks | Item 1A risk factors are legally boilerplate; a finance space has budgets, close calendars and vendor contracts | **Open.** A finance-operations demo space, with Renewal, Approval and Amount, is the honest test |
| Confluence page links were built two ways — `/spaces/…` in the dashboard, `/wiki/spaces/…` in the Jira task | One of them 404s, and only a click reveals which | Fixed. One builder, tolerant of a site URL with or without `/wiki` |

What the list makes clear is how narrow the claim has to be. docwiz is not a summariser and not a
search box. It answers four questions about a sentence someone wrote down: **what does it commit,
how much, by when, and has a person checked it since the page changed** — and it answers with a
quote, a page version and a review record that a reader can check in one click.

## What it does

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

## How a page becomes a finding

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
| **Space dashboard** | `confluence:globalPage` | Coverage, counts, **This week** panel (same payload as Rovo/MCP), filterable findings, pages needing attention, what changed, Inspect modal, and **Index space** for the free crawl of the space on screen (the paid Analyze stays on settings) |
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

Deployed to `development` as 8.11.0, lint-clean (0 errors, 0 warnings), 595 unit tests
passing, 42 integration tests against a real MySQL/TiDB server. Measured on the 14 sample pages a
reviewer can open: **88.5% precision / 86.3% recall** under strict category-and-quote matching,
**97.4% / 95.0%** when the category boundary is set aside, with zero attribution-policy violations
across two runs. Those runs used the development model; the Forge-hosted model the app ships with
has not been re-measured on the same corpus.

What is not done yet, in one line each: no owner resolution, the Jira click is deployed but never
pressed on a real finding, no contradiction detection or audit browser, priority agreement is 51%,
and the app is not on a production version: the install link points at the development environment
(see `SUBMISSION.md`), and no production deploy has been approved. Part 8 of the documentation has
the full list, the decisions behind it and the backlog.

## Quickstart

```bash
npm install
npm test                       # 616 unit tests, no network, no database, no model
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

Load a real finance corpus — five years of one company's 10-K filings from SEC EDGAR, cut into
pages of at least 4000 words each (public domain, verbatim):

```bash
node --env-file-if-exists=.env scripts/load-finance-space.js --dry-run   # plan and word counts
node --env-file-if-exists=.env scripts/load-finance-space.js             # create the space and pages
```

The space key (`FINOPS`), the company (`DOCWIZ_FINANCE_CIK`, default Amazon.com) and the word floor
(`DOCWIZ_FINANCE_MIN_WORDS`) are environment variables. This is the corpus to index when you want to
see what the product does on documents that were not written for it.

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
