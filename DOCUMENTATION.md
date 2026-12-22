# docwiz — technical documentation

This is the reference. `README.md` is the front door (what it is, how to run it, how to demo it);
everything that needs a heading, a table or an explanation of a trade-off lives here.

Two conventions run through the whole document:

- **Shipped** means the code is in `src/`, wired in `manifest.yml` and covered by a test. Every
  claim about behaviour in Parts 1–4 is of that kind.
- **Designed** means it is written down and argued for, but not built. Designed material is
  collected in Part 8.4 and labelled there, because a document that mixes the two is how a plan
  becomes a false claim.

Last updated 2026-12-22, app 8.9.0.

## Contents

| Part | What it answers |
| --- | --- |
| [1. The product](#part-1--the-product) | What problem, what promise, what vocabulary |
| [2. Architecture](#part-2--architecture) | How it is built: layers, data model, queues, analysis, corpus, review, budget, API, permissions |
| [3. Surfaces](#part-3--surfaces) | The five UI surfaces and the Forge UI Kit rules that shaped them |
| [4. Evaluation](#part-4--evaluation) | How good the analysis is, measured, including what it misses |
| [5. Who this is for](#part-5--who-this-is-for) | Which team types the design serves, and what breaks first for the rest |
| [6. Forge platform constraints](#part-6--forge-platform-constraints) | Verified runtime facts, and the ones that cost us time |
| [7. Rovo agent](#part-7--rovo-agent) | The copy-paste agent instruction and demo sequence |
| [8. Status and roadmap](#part-8--status-and-roadmap) | What ships, what is missing, decisions, designed-not-shipped, backlog |
| [9. Development](#part-9--development) | Commands, environment, testing, deploying, repo map |

---

# Part 1 — The product

## 1.1 The problem

Important organisational knowledge lives in prose that drifts:

- a launch plan says a date slipped while a decision record says it did not;
- a policy page contains a requirement nobody has confirmed against the current version;
- a vendor summary hides a liability cap and a notice period in different paragraphs;
- an incident postmortem leaves actions with no visible owner;
- a handover document asks questions nobody can answer.

Teams pay for this by re-litigating decisions and missing obligations. Auditors pay for it by
asking who approved what, when, and against which version.

Search does not help: it finds the page, not the sentence, and it cannot tell a reader which
sentences carry an obligation. A chatbot summarising the page helps until it paraphrases, and then
nobody can check it. The gap is a **reviewable record of what a document commits its readers to,
anchored to the text that says so**.

## 1.2 What docwiz does

Docwiz reads Confluence documents and turns prose into a reviewable record.

1. **Index (free, deterministic).** Crawls a space and stores paragraph blocks, extracted entities
   (money, dates, quarters, durations, percentages) and page links with exact offsets. An edit
   refreshes that page's corpus inside the analysis consumer, so freshness does not wait for the
   nightly reconciliation sweep.
2. **Analyse (model at the edge).** Sends page text to the configured model and asks for quoted
   candidates across a controlled vocabulary, each with priority, confidence, a why and a
   suggested next step.
3. **Ground the quotes.** Every proposed quote must be found verbatim in the real document text;
   the stored excerpt is sliced out of the page text at that span. A quote the page does not
   contain is dropped before it can become a finding.
4. **Calibrate.** Merge overlapping findings, apply a confidence floor and cap findings per page.
   A finding that policy suppresses is retired with `suppressed_by_calibration`, never with
   `no_longer_present`.
5. **Human review.** Every model finding starts as **Needs review**. Readers verify, reject or
   resolve. Each verdict appends an event before projecting a status, and re-analysis never erases
   a human decision: a verified finding carried into a new version becomes **Needs re-verification**.
6. **Report.** A space dashboard shows coverage, counts, what needs attention and what the last
   analysis changed — permission-filtered, so restricted pages contribute nothing to totals.
7. **Hand off.** On explicit instruction, a reviewer creates one Jira task from a finding. Docwiz
   stores the link and an audit event; Jira owns the work.

**Document intelligence is the read side; handoff is the act side.** Confluence remains the
document of record, Jira remains the work tracker, and the durable asset here is the review
evidence: who reviewed which finding, when, and against which page version.

## 1.3 The seven categories, and priority

The vocabulary is closed and lives in `src/core/taxonomy.js`:

| Category | What it means | Example trigger |
| --- | --- | --- |
| `decision` | A choice that has been made and constrains later work | "we will standardise on X" |
| `requirement` | Something a reader must do or comply with | "all changes require sign-off" |
| `risk` | A threat, exposure or unresolved hazard | "single point of failure" |
| `deadline` | A date or window that binds someone | "must close before Q3" |
| `financial` | A money commitment, cap or threshold | "$40,000 contingency" |
| `action` | Work assigned to someone, with or without a name | "Dana to update the handbook" |
| `question` | An open question the document leaves unanswered | "who owns reconciliation?" |

Priority (`critical`, `high`, `medium`, `low`) is **deterministic**, not model-chosen:
`src/core/priority.js` scores category weight, deadline proximity, money magnitude and obligation
language, then blends the model's own priority as a signal. Two runs over the same text therefore
rank the same findings the same way, which matters more than ranking them cleverly. The model's
priority is recorded separately so the blend can be measured (Part 4).

## 1.4 The trust model

Five rules, each enforced in code rather than promised in copy:

1. **Read-only against Confluence content.** No `write:confluence-content` scope is requested, so
   the app *cannot* edit a page. Annotations live in Forge SQL and render through app UI.
2. **No invented authorship, no invented owner.** Author is page-history metadata
   (`author_account_id` + `author_source`); anything the model says about people is discarded by
   construction. This is deliberately *not* a feature claim: Confluence's own version history
   already names the editor of every version, and inline comments already attach an author to a
   remark on a text span. What Docwiz adds is the structured verdict — who verified *this claim*,
   when, against which version — and the fact that it survives re-analysis as
   `needs_reverification` instead of becoming a comment nobody can count. There is no owner field, and the UI says "no owner assigned" rather than letting
   the editor pass for the owner. No Teamwork Graph scopes are requested while owner resolution
   is unshipped.
3. **Exact spans.** A finding points at offsets in the real extracted text; the stored excerpt is
   the text at that span, capped at 280 characters. The full quote is re-read from the page on
   demand (`readFullQuote`) rather than stored.
4. **Append-only human decisions.** `annotation_events` is the source of truth for verdicts; the
   `status` column is a projection that can be rebuilt.
5. **Sensitivity is metadata, never a model guess.** Confidentiality comes from page labels
   (`pii`, `confidential`, `legal`, `draft` and their aliases) and the matched label is named
   wherever the chip appears. A model guess at confidentiality would be a security claim.

The one write outside the app's own storage is creating a Jira task, and only on explicit
instruction (§2.7).

## 1.5 Vocabulary

| Term | Meaning |
| --- | --- |
| **Document** | A Confluence page the app has indexed. Keyed by Confluence page id. |
| **Corpus** | The stored blocks, entities and links for one document version (`document_blocks`, `document_links`). |
| **Finding** / **annotation** | One reviewed claim: category, priority, quote span, excerpt, reason, next step, author, status. "Finding" is the product word; `annotations` is the table. |
| **Evidence** | Structured support attached to a finding (`annotation_evidence`): the entity, label or metadata that justified it. |
| **Verdict** | A human decision: `verified`, `rejected`, `resolved`. Append-only, in `annotation_events`. |
| **Needs re-verification** | A verified finding whose page changed underneath it. The old verdict survives on the old row. |
| **Drift** | What the latest analysis changed: `added`, `carried`, `removed`, `unflagged`. |
| **Link** | A recorded relationship from a finding to something outside it: currently a Jira issue (`tracked_by`). |
| **Budget** | A per-space daily token allowance that gates automatic analysis (`llm_usage` + `analysis.daily_token_budget`). |

---

# Part 2 — Architecture

## 2.1 The dependency rule, and the real layout

Dependencies point inward, and the domain layer imports nothing from Forge:

```
handlers, resolvers      Forge entrypoints: parse, authorize, call one use case, map a DTO
        | depends on
core                     pure logic + use cases: taxonomy, spans, prompt, calibration, priority
        ^ implemented by
ports  <-  infrastructure the only place that knows Confluence, Jira, LLM, SQL or KVS
```

The rules that decide what counts as a risk, what a decision is and how priorities rank are the
actual IP of the product, so they must be testable without a network, a database or a model.
`test/architecture.test.js` enforces the boundary: `src/core` and `src/ports` never import
`@forge/*`.

The shipped layout, which is what `manifest.yml` points at:

```
manifest.yml
src/
  core/                     pure logic + use cases; no @forge imports, no I/O
    taxonomy.js  analyze.js  prompt.js  calibrate.js  priority.js  spans.js
    blocks.js  entities.js  links.js  quote.js  corpus.js  drift.js  verdicts.js
    sensitivity.js  budget.js  analysis-settings.js  jira-settings.js  page-event.js
    evaluate.js             the scoring used by the evaluation harness (Part 4)
    use-cases/              analyze-document, index-document, index-space, enqueue-analysis,
                            enqueue-crawl, start-space-analysis, request-analysis,
                            read-annotation-view, read-full-quote, space-dashboard,
                            attention-digest, search-findings, verify-annotation,
                            create-jira-issue, admin-settings
  ports/                    interfaces: content, document/annotation/corpus/config/llm-usage
                            repositories, LLM, clock, logger, Jira
  infrastructure/           Confluence source + fixture source, authorization, Jira client,
                            Forge/HTTP LLM adapters, SQL repositories, memory repositories
  handlers/
    triggers/               page-events, app-installed
    consumers/              analyze-document, crawl-space, schema-migration
    schedules/              index-spaces
    actions/                the six Rovo actions
    byline/                 dynamic byline properties
  resolvers/                macro, dashboard, global settings
  frontend/main-ui-kit/     UI Kit screens: macro, dashboard (+ dashboard/ modules),
                            settings, byline, context menu, shared helpers
test/                       unit, fixtures (golden + 14-page sample library), integration
scripts/                    live model runs, A/B harness, evaluation, sample-page seeding
```

Two layout facts that are not obvious and have cost time:

- **Handler paths in `manifest.yml` are relative to `src/`.** `handlers/consumers/x.handler`
  resolves to `src/handlers/consumers/x.js`; writing `src/...` fails `forge lint`.
- **Function handlers resolve against `src/`, not `src/resolvers/`.** Every resolver therefore has
  a one-line re-export at `src/<name>.js` (`confluence-macro.js`, `confluence-dashboard.js`, ...).

## 2.2 Layer contracts

**Handlers** parse, validate, authorize, call exactly one use case and map the result to a DTO.
No business rules, no multi-step orchestration. Every handler emits the same DTO shapes so the
macro, the dashboard and the Rovo tools share one contract.

**Core** is pure and deterministic: a document snapshot plus configuration in, findings with
spans and priorities out. No clock, no randomness, no I/O — both are injected. Use cases
orchestrate (fetch -> pure functions -> persist through a port -> enqueue follow-ups) and own
idempotency, because Forge SQL has no transactions: each write must be independently retryable.

**Ports** are interfaces only. **Infrastructure** implements them and is the only folder that
knows about Forge APIs, SQL or model providers, so a reviewer can audit every side effect by
reading one folder.

## 2.3 Data model

Fifteen tables, no foreign keys, no transactions, one statement per query (Forge SQL constraints,
§6.3). Grouped by what they are for:

**Configuration**

| Table | Holds | Notes |
| --- | --- | --- |
| `app_config` | Key/value settings: excluded spaces, confidence floor, per-page cap, daily token budget, Jira project/issue type, installation metadata | Space-scoped overrides use `key:spacekey` |
| `spaces` | One row per indexed space: state, crawl cursor, counters, last error | `cursor_document_id` makes the crawl resumable |
| `team_resolutions` | Team ARI to space keys, with an expiry | Cache; empty while Teamwork Graph is unshipped |

**Documents and corpus**

| Table | Holds | Notes |
| --- | --- | --- |
| `documents` | Page identity, space, title, `current_version`, `analyzed_version`, `content_hash`, `index_state`, tombstone flags | The join point for everything else |
| `document_versions` | Per-version metadata: author, timestamps | Attribution source |
| `document_blocks` | Paragraph blocks with offsets, text and fingerprint | Last three versions retained |
| `document_links` | Page-to-page links found in the text | Basis for reference features |

**Findings and review**

| Table | Holds | Notes |
| --- | --- | --- |
| `annotations` | Category, priority, status, confidence, `anchor_type`, block id, span, `quote_hash`, `quote_excerpt` (280 chars), `author_account_id`, `author_source`, `superseded_by` | One row per finding per version |
| `annotation_events` | Append-only verdict/audit events: `event_type`, actor, `payload_json` | Source of truth for "who decided what" |
| `annotation_evidence` | Structured support: kind, source id/version, span, detail JSON | Why the finding is allowed to exist |
| `annotation_links` | Finding to external target (`relation`, `target_type`, `target_id`) | Currently `tracked_by` / `jira_issue` |

**Work and cost**

| Table | Holds | Notes |
| --- | --- | --- |
| `jobs` | Job id, kind, document, state, attempts, error code, requester | Primary key on `uuid(documentId:version)` is the only atomic gate available |
| `llm_usage` | Per-call ledger: hour window, model, document, tokens in/out, credits, outcome | Backs the daily budget gate |
| `subject_cache` | Resolved subject metadata with expiry | Cache for identity lookups |

Invariants worth stating because breaking them breaks the product:

- **`annotations.id` is deterministic** from document, version, category, quote hash and span
  start, so a re-run converges instead of duplicating.
- **`quote_hash` is the anchor, not the offsets.** A quote is identified by normalised text, so an
  annotation can be re-anchored after an edit that shifts every character.
- **No row is deleted for product reasons.** Superseded findings point at their replacement;
  rejected and resolved ones stay. Only retention and tombstoning remove content.

## 2.4 The async layer

Three queues, three consumers, all declared in `manifest.yml`:

| Queue | Producer | Consumer | Timeout | Job kind |
| --- | --- | --- | --- | --- |
| `schema` | install handler, first read after a deploy | `schema-migration` | 900 s | DDL |
| `crawl` | settings **Index**, daily schedule | `crawl-space` | 900 s | space enumeration |
| `analysis` | page events, settings **Analyze**, Rovo action | `analyze-document` | 900 s | one page |

The crawl queue is a fan-out stage, not an analysis stage: it enumerates a chunk of a space,
writes document rows and pushes one analysis event per page. Analysis never runs inside the
crawler, so one slow page cannot stall an index.

**Job lifecycle.** A producer computes a dedupe key (`pageId:version`), checks whether the stored
`analyzed_version` already covers it, inserts a `jobs` row and pushes one event carrying the job
id. The consumer marks `running`, does the work, marks `done` or `failed` with an error code. On a
transient failure it throws `InvocationError` with `retryAfter`; Forge retries, and the job row
records the attempt.

**Idempotency.** Product events arrive late and sometimes twice. The dedupe key plus the
`analyzed_version` check makes reprocessing a no-op, and the deterministic annotation id means a
duplicate write converges. There is no concurrency option on consumer modules, so per-page
serialisation is ours: the `jobs` primary key is the only atomic gate.

**Depth discipline.** Event path: `analysis` only (the corpus refresh happens inside the analysis
consumer, which already holds the body). Index path: `crawl` -> `analysis`. Nothing deeper.

**Rate budget.** Forge allows 50 events per request, 500 events per minute, 200 KB combined
payload, 100 egress requests per runtime minute and 62.5 s of SQL query time per minute. The
crawler batches events, each event carries ids and hashes rather than content, and the number of
cross-document fetches per analysis is capped. Practical throughput on the demo site: a 1,000-page space
indexes in roughly 30-60 minutes, bounded by queue concurrency and Confluence response times
rather than by Forge quotas.

## 2.5 The analysis pipeline

One page in, findings out. Every step is either pure or an injected port, which is why the whole
pipeline runs in tests with a fixture source and a scripted model.

1. **Segmentation** (`core/blocks.js`). The stored corpus is split into paragraph blocks with
   offsets. Segments are the unit the model sees and the unit a quote must fall inside, which
   keeps a finding from straddling two unrelated paragraphs.
2. **Prompting** (`core/prompt.js`). Four prompt versions are kept side by side (`v1`–`v4`);
   `DEFAULT_PROMPT_VERSION` is `v4`, which adds the two fields the UI shows beside every quote:
   `reason` ("why it matters") and `nextStep` ("what to do next"). Both are capped at 140
   characters and labelled in the UI as the model's words. The prompt forbids adding a person,
   date, number, cause or consequence the quote does not contain.
3. **Candidate parsing.** The model returns a JSON array of candidates: category, quote, priority,
   confidence, reason, next step. Anything outside the closed category list is dropped
   (`unknown_category`).
4. **Grounding** (`core/analyze.js`, `core/quote.js`, `core/spans.js`). `locateQuote` searches the
   real page text from the start of the segment. A quote that is not found is dropped
   (`quote_not_found`); a quote that runs past the end of its segment is dropped
   (`quote_outside_segment`). The stored excerpt is `text.slice(spanStart, spanEnd)`, so **a
   published quote is always a verbatim span of the page** — fabrication is impossible by
   construction, not by prompt discipline. The quote hash is over normalised text, so the
   annotation survives an edit that shifts offsets.
5. **Attribution** (`author` argument only). The author comes from the version metadata passed in;
   the model's output has no field that can become an author. `authorSource` records where it came
   from (`version_history` today — the last editor of the analysed version).
6. **Calibration** (`core/calibrate.js`). Merge overlapping findings of the same category, drop
   anything below the confidence floor (default **0.7**), then cap per page (default **12**,
   keeping the highest severity and then the most confident). Both numbers are tunable in `app_config`
   (`analysis.confidence_floor`, `analysis.max_findings_per_page`) with optional per-space
   overrides (`key:spacekey`), because a policy space and a marketing space do not deserve the same
   threshold. Invalid values fall back to the default: a bad setting must never stop analysis.
7. **Status and drift.** Every model finding is written as `needs_verification`. `core/drift.js`
   compares the new set with the previous version's and stamps `changeKind` (`added`, `carried`,
   `removed`, `unflagged`) plus `changedAtVersion` on both the new row and the row it replaces.
   `null` means nothing was compared — a first analysis or a re-run at the same version — which is
   a different answer from `carried`.
8. **Persistence.** Findings, evidence and job state are written through ports. Each write is an
   idempotent upsert, because Forge SQL has no transactions and `QUERY_TIMED_OUT` does not mean the
   write failed.

**What the model is never allowed to decide:** authorship, ownership, confidentiality, whether a
finding is verified, and whether a page is in scope. Those are metadata, human actions or policy.

## 2.6 The corpus

The corpus is what makes the product cheap to re-run and honest about where a finding came from.

- **Blocks** (`document_blocks`): paragraph text with offsets and a fingerprint. Last three
  versions retained, so drift and re-verification can compare against the version a reviewer saw.
- **Entities** (`core/entities.js`): money, dates, quarters, durations and percentages extracted
  deterministically. They are what the evaluation labels and the contradiction design key on, and
  they cost nothing.
- **Links** (`document_links`): page-to-page references found in the text.
- **Index states** (`INDEX_STATES` in `src/ports/document-repository.js`): `pending` →
  `indexing` → `indexed`, plus `stale` when the page moved on and `trashed` for pages that
  vanished. A page that cannot be read records the failure on the job instead of inventing a
  state.
- **Freshness:** an edit refreshes that page's corpus inside the analysis consumer, which already
  holds the body. The daily scheduled sweep (`index-spaces`) is a safety net for what events
  cannot do: backfill pages that existed before install, notice a page deleted while nothing was
  listening, and recover a dropped delivery. It skips unchanged pages by version without fetching
  them, so a settled space costs a listing and nothing else.
- **Resumability:** `spaces.cursor_document_id` saves the crawl position, so a 900-second
  invocation cap becomes a series of chunks rather than a hard ceiling.
- **Deletions are inferred, not announced.** `avi:confluence:deleted:page` and `trashed:page`
  require `write:confluence-content`, which would break the read-only promise. So a page that no
  longer appears in a complete, successful, non-empty listing is marked `trashed`: rows stay (they
  are history, and a restore is re-indexed), but nothing downstream can cite the page. The
  inference runs only when the listing was complete, had no page failures and was not empty —
  otherwise a resumed run or a broken listing would soft-delete most of a space.

## 2.7 Review: verdicts, re-verification, evidence, handoff

**Verdicts are events.** `verifyAnnotation` writes an `annotation_events` row first, then projects
`annotations.status`. `resolveVerdicts` (`core/verdicts.js`) is the single rule for "who signed
this off": the latest event of the annotation's own status wins, and the macro and the dashboard
both call it, so the two surfaces cannot disagree.

**Re-analysis never erases a decision.** When a verified finding is carried into a new page
version it becomes `needs_reverification`; the old row is superseded and keeps its event history,
and the new row points back at what it replaced. A machine status may be replaced freely; a human
verdict may only be superseded by another human verdict.

**Full quotes are re-read, not stored.** `quote_excerpt` is capped at 280 characters; the rest
exists only as offsets into text the index does not keep. `readFullQuote` re-reads the page through
`ConfluenceSource` and slices the span, reporting `pageChanged` when the live version differs and
`spanFound: false` when the offsets no longer land.

**Jira handoff** (`core/use-cases/create-jira-issue.js`):

- One direction, explicit, human-triggered. Never automatic on analysis.
- The task carries the quote, why it matters, the suggested next step, page link and version,
  category/priority and finding id, as an ADF description; a remote link attaches the Confluence
  page (URL supplied by the dashboard, or derived from the created issue).
- Runs `.asUser()`, so it uses the reviewer's own Jira permissions. If a link already exists it is
  returned instead of creating a duplicate; the link id is deterministic so a retried write
  converges.
- Only `write:jira-work` is requested. Project key and issue type are typed in settings (default
  `Task`), so no `read:jira-work` picker scope is needed. Empty project key = handoff off.
- Jira owns assignee, status, sprint and completion. Docwiz does not mirror them back.

## 2.8 The budget gate

Every model call writes a row to `llm_usage` (hour window, model, document, tokens in/out, credits,
outcome). `core/budget.js` sums today's tokens for the space and compares against
`analysis.daily_token_budget` (or `analysis.daily_token_budget:<spacekey>`):

| Setting | Behaviour |
| --- | --- |
| unset | unlimited — no gate |
| `0` | automatic analysis stops; indexing continues |
| any number | gate once today's spend reaches it |

Null is deliberately not a number: null means "do not gate", 0 means "a configured budget that
stops everything". When the gate refuses, the event still queues an **index-only** job
(`indexOnly: true`, `reason: 'budget_exceeded'`), so the corpus stays current at zero model cost
and the settings screen can show usage against the budget. The macro's manual **Analyze** bypasses
the gate by design (it is an explicit user request) but its spend is still ledgered; a spaceless
event fails open rather than throwing against the ledger.

The gate is verified in the deployed runtime, not just locally — see §6.7.

## 2.9 The API surface

Everything the app exposes, as declared in `manifest.yml`:

| Kind | Key | Purpose | Ceiling |
| --- | --- | --- | --- |
| Resolver | `confluence-macro` | Findings for one page, as the reader | 25 s |
| Resolver | `confluence-dashboard` | Space dashboard: coverage, counts, findings, drift, digest | 25 s |
| Resolver | `confluence-global-settings` | Admin settings, per-space state, Index/Analyze | 25 s |
| Resolver | `byline-properties` | Dynamic byline title (`docwiz · 3 findings · Critical`) | 25 s |
| Action | `get-page-findings` (GET) | Findings for one page | 55 s |
| Action | `search-findings` (GET) | Findings across one space, optional category/priority/limit | 55 s |
| Action | `attention-digest` (GET) | "What needs attention this week" | 55 s |
| Action | `request-analysis` (CREATE) | Enqueue an analysis; never calls the model inline | 55 s |
| Action | `verify-annotation` (UPDATE) | Record a verdict as an append-only event | 55 s |
| Action | `link-jira-issue` (CREATE) | Create one Jira task on explicit instruction | 55 s |
| MCP | `docwiz-mcp` | The three GET tools, read-only | — |
| Trigger | `page-events` | `created:page`, `updated:page`; filter `content.status == 'current'` | — |
| Trigger | `app-installed` | Records the install; deliberately does nothing else | — |
| Schedule | `index-spaces` | Daily reconciliation sweep, resumable | 900 s |
| Consumer | `schema-migration`, `crawl-space`, `analyze-document` | Queues: `schema`, `crawl`, `analysis` | 900 s |

Rules the surface obeys:

- **Resolvers never fetch page bodies and never call a model.** They read stored state and enqueue.
- **Actions never call the model directly**; `request-analysis` only enqueues.
- **MCP is read-only.** The three mutating actions are declared but not listed in `rovo:mcp`, so
  external clients cannot mutate. The app's own `rovo:agent` does list them, which is what clears
  the three `valid-module-required` warnings (Part 7).
- **Identity always comes from Forge context**, never from model-supplied input.
- **Every read path re-checks permissions** (§2.10).

## 2.10 Permissions, install and upgrades

**Scopes requested** (five, verified by `forge lint`, which names the scope each endpoint needs):

| Scope | Buys the customer | First used |
| --- | --- | --- |
| `read:page:confluence` | Exact text spans, labels, change detection, on-demand full quotes | crawl, analysis |
| `read:space:confluence` | Choosing which spaces to index | settings |
| `read:confluence-user` | Real authorship — account id resolved to a display name | analysis, UI |
| `read:confluence-content.summary` | Required by every page event, so the corpus stays current | page events |
| `write:jira-work` | One-way explicit Jira task handoff, as the reviewer | dashboard, action |

**Deliberately not requested**, and why:

| Scope | Why not |
| --- | --- |
| `write:confluence-content`, `delete:confluence-content` | We never modify or delete customer pages. This is the read-only promise, enforced by the manifest rather than by discipline. |
| `read:confluence-props`, `write:confluence-props` | Content properties would put our state inside the customer's page record. State lives in Forge SQL. |
| `read:jira-work` | No project/issue-type picker exists; the values are typed in settings. |
| `read:graph:*` | Owner/team resolution is not shipped. Graph scopes return empty data instead of erroring when missing, which makes a half-shipped feature look like a broken one. |
| `readonly:content.attachment:confluence` | v1 ingests pages only (decision D9). Attachments are designed for, not built (§8.4). |
| `read:email-addresses` | We display names, never addresses. |
| Any admin scope | Nothing needs org administration. |

**Adding a scope is a breaking change.** `forge lint` reports it as a major-version approval, and
every site admin must re-consent. The read scope set is therefore fixed, and `write:jira-work`
shipped in 8.0.0 as one deliberate major release, not trickled in per feature.

**Install** does four things and stops: record the installation in `app_config`, enqueue the
schema migration, seed config defaults, log one line. It does **not** crawl, call a model or read a
single page — installing grants permission, not intent. The admin picks spaces, and indexing
starts from the settings page.

**Schema runs on first use, not at deploy.** Nothing enqueues DDL on a fresh install except the
install handler, and a deploy can add a column before the table has it. Every read entry point
wraps its use case in `withSchemaRetry`: an unknown column or missing table runs `migrate()` and
retries once, which turns the first reader after a deploy into the migration trigger instead of a
day of errors.

**Uninstall and retention.** Uninstalling soft-deletes app data; Atlassian retains it for a
recovery window (28 days, recovery requested within 21) and **reinstalling does not restore it** —
a reinstall is a new installation with an empty corpus. Docwiz's own retention governs analysis
artefacts while installed; it is not a promise about what Atlassian keeps afterwards.

**Permissions are re-checked at read time.** The app indexes as the app identity, so its SQL store
may hold findings for pages a reader cannot open. `getAnnotations`, `search-findings`, the
dashboard, byline and context menu all call Forge's Authorize API and fall back to an as-user page
probe; failures fail closed. Each invocation uses one memoised checker, so repeated checks return
the cached result and, once the Authorize API proves unavailable in that runtime, later pages use
the user probe without retrying. A restricted view leaks no title, count or finding. Coverage is
scanned over up to 500 readable pages and says so when the cap is reached.

---

# Part 3 — Surfaces

## 3.1 Forge UI Kit rules that shaped the build

These are constraints, not preferences. Each one has a corresponding decision in the code.

- **Components come only from `@forge/react`.** Never React components from other packages, never
  raw `div`/`span`/`strong`/`table`. `Table` does not exist — use `DynamicTable`. UI Kit has no DOM
  access and no portals, so custom HTML is not an option; Custom UI was rejected because it would
  give up the native look the product depends on.
- **`xcss` lives in exactly one module.** `main-ui-kit/styles.js` holds the style objects; passing
  inline style objects around makes review impossible and duplicates tokens. Design tokens
  (`space.*`, `color.border`, `border.radius.*`) rather than hard-coded colours, so light and dark
  themes both work.
- **`DynamicTable` has no `onSort`.** `sortKey`/`sortOrder` are declared but nothing can write them,
  so header-click sorting cannot work. The dashboard sorts client-side behind buttons.
- **One level of navigation.** `Tabs`/`TabList`/`TabPanel` are fine; `Router`/`Pagination` are
  Preview and were avoided in favour of `DynamicTable` pagination and local state.
- **Feedback vocabulary:** `SectionMessage` (info/warning/error/success), `EmptyState`, `Spinner`,
  `ProgressBar`, `Lozenge`, `Badge`, `Tag`/`TagGroup`, `Tooltip`. Every state the product can be in
  maps to one of these rather than to bespoke markup.
- **`useProductContext()` for page/space context**, `invoke()` for app data (the 25 s resolver
  boundary), `requestConfluence` from `@forge/bridge` when the frontend needs the product API.
- **Charts exist but are used sparingly.** Counts and tables are usually clearer, and a chart is
  not evidence.

## 3.2 The five surfaces

| Surface | Module | What it does |
| --- | --- | --- |
| **Page macro** | `confluence-macro` | The primary reader surface: finding cards with priority/category/status lozenges, the exact quote, **Why it matters** and **Next** (prompt v4), confidence, the editor of the analysed version with its version number and the verifier, verify/reject/resolve, a stale banner, restricted/empty/not-analysed states, a full-quote modal (`getFullQuote` re-reads the body and flags if the page moved on), and **Create Jira task** with the linked issue on verified findings. |
| **Space dashboard** | `confluence:globalPage` at `/docwiz` | Document-intelligence view of one space: coverage, counts, a **This week** panel rendering the same digest payload as Rovo/MCP, a filterable findings table (why + quote + sensitivity), pages needing attention, what the last analysis changed, and an Inspect modal with the full context (quote, why, who, what changed, source, urgency/sensitivity, next step, triage, full quote, Jira handoff and linked issue). **Index space** starts the free crawl for the space on screen; the paid **Analyze** stays on the settings screen. |
| **Admin settings** | `confluence:globalSettings` | Space selection and exclusions, confidence floor, per-page cap, daily token budget, Jira project key and issue type; per-space state, counts, start/stop; **Index** for the free crawl and **Analyze** for one-click budget-aware analysis of unanalysed/stale pages; field-level validation; today's token usage. Index reads the form rather than the last saved settings, so ticking a space enables the button and the click persists the selection first. |
| **Page byline badge** | `confluence:contentBylineItem` | Dynamic title (`docwiz · 3 findings · Critical`) with a popup listing the page's findings and the page's counted review state. A restricted page reveals nothing, not even the count. |
| **Context menu** | `confluence:contextMenu` | Select text → **Check with docwiz** shows findings on that page whose quote overlaps the selection, with an Analyze action when there is nothing yet. |

Two cross-cutting behaviours:

- **The page states its own review state, in counts.** The macro and the byline popup render one
  line — `4 verified · 2 need re-verification · 1 rejected` — computed by `verificationSummary()`
  from the verdicts themselves. Awaiting-review findings are excluded because the heading lozenge
  already counts them, and a page with no verdicts renders nothing rather than "0 verified". This
  is the honest version of a "confidence score": every number is a stored fact, none of it is a
  model's estimate, and it is deliberately not a single blended score.
- **Signal first.** The macro and the dashboard open on **critical and high**, count the medium and
  low findings they are holding back, and offer **Show all N**. An explicit filter always wins; a
  page with nothing high-signal shows everything rather than an empty list. One module
  (`main-ui-kit/priority-view.js`) implements it for both surfaces.
- **The six questions.** `dashboard/finding-details.jsx` is the one screen that answers, in order:
  what is important and why (`category`, `priority`, `reason`), who is responsible (`author` from
  metadata, `verifier` from events, owner explicitly absent), what changed (`versionNumber` vs
  current, plus `changeKind`), where it came from (page, version, span, quote hash), how urgent or
  sensitive (`priority`, label-derived sensitivity), and what happens next (`nextStep`).

## 3.3 UI decisions and dead ends

- **No sortable table headers** — the platform cannot support them (§3.1). Sort buttons instead.
- **No inline highlighting in the page.** Highlighting the quote inside the rendered page needs
  either a write or a custom renderer; the full-quote modal re-reads the text instead. The offsets
  are stored, so this remains possible later.
- **No owner column, ever, until it is real.** An empty owner column invites the reader to assume
  the editor is the owner. The Inspect view says in words that no owner is assigned.
- **"Edited by" always carries the version** (`· v12`, from `editedInVersionLabel`), because the
  record says who saved the version a finding was read from, not who wrote the sentence. Without
  the number, a reader on v12 takes the name for authorship of the quote.
- **Sensitivity is a chip with the label that produced it**, so a reader can open the page and check
  the claim. "Not classified" is the honest default; "public" would be a guess.
- **Restricted pages show a restricted state**, not an empty state. "No findings" and "you cannot
  see this page" are different facts and the UI keeps them apart.

---

# Part 4 — Evaluation

The analysis is measured, not asserted. One scorer (`src/core/evaluate.js`) scores two corpora:
five synthetic golden fixtures and the fourteen pages a reviewer can actually open.

Both runs went through the local `HttpLlm` adapter against
`deepseek/deepseek-v4.1-flash-1214-free` (OpenRouter), the development model. The deployed app
runs the Forge-hosted model instead; that path has not been measured on this corpus, so these
numbers describe the analyzer, the prompt and the calibration — not the shipped model.

Scoring is strict: a finding is a true positive only when it has the labelled **category** *and*
its quote contains the labelled fragment. Every other published finding is a false positive; recall
is matched labels over required labels; `mustNotFind` patterns count attribution-policy violations.
The strict number is the headline because it is the least flattering one.

## 4.1 Golden fixtures (2026-12-18)

Five fixtures in `test/fixtures/`, 20 positive labels, live model, `npm run eval:golden`.

| Metric | Value |
| --- | --- |
| Precision | 51.9% |
| Recall | 70.0% |
| Attribution-policy violations | 0 |

What the false positives were: defensible-but-unlabelled claims (a "must" inside a bullet list that
the label set did not count), and category-boundary disagreements (`action` vs `deadline`,
`requirement` vs `decision`). What was already good: every published quote was verbatim, no finding
attributed anything to a person, and the high-priority findings were found on every page.

These fixtures are prose-heavy and deliberately awkward, which is why they score far below the
sample library. The difference is mostly page shape.

## 4.2 The 14-page sample library (2026-12-19)

**Corpus.** The fourteen pages of the Docwiz Sample Library in space `solenym`
(`test/fixtures/sample-library/corpus/`). Each fixture carries the real page id and version, and
the body is the same text `scripts/seed-sample-pages.js` puts on the site — both read
`scripts/lib/sample-pages.js`, so the offline corpus cannot drift from the live pages silently.

**Labels.** 82 hand-written expectations (`test/fixtures/sample-library/expected/`): 80 `mustFind`
and 2 `mustFind:false` (defensible but not required), plus `mustNotFind` attribution patterns on
the pages whose text says an owner is missing. Labels were written from the page text before the
analyzer was run on it, and are committed. `test/sample-library-fixtures.test.js` fails if a label
quote stops appearing in its page, so a stale label cannot quietly lower the recall number.

**Result, two runs:**

| | Run 1 | Run 2 |
| --- | ---: | ---: |
| Pages / labels | 14 / 80 | 14 / 80 |
| Published findings | 79 | 78 |
| True positives (strict) | 69 | 69 |
| **Precision (strict)** | **87.3%** | **88.5%** |
| **Recall (strict)** | **86.3%** | **86.3%** |
| Same claim, different category | 7 | 7 |
| No label at all | 2 | 1 |
| Claim-level precision (category ignored) | 96.2% | 97.4% |
| Claim-level recall | 95.0% | 95.0% |
| Attribution-policy violations | 0 | 0 |
| Priority agreement among matches | 35/69 (51%) | 36/69 (52%) |

By category (run 2):

| Category | Precision | Recall |
| --- | ---: | ---: |
| financial | 100% (5/5) | 63% (5/8) |
| question | 100% (6/6) | 86% (6/7) |
| action | 100% (14/14) | 93% (14/15) |
| risk | 92% (12/13) | 92% (12/13) |
| deadline | 85% (11/13) | 79% (11/14) |
| requirement | 80% (16/20) | 94% (16/17) |
| decision | 71% (5/7) | 83% (5/6) |

Two runs of the same code and prompt differ by 1.2 points of precision and by nothing at all in
recall (69 of 80 both times): page selection is stable, the tail is not. Quote-level facts are
identical between runs; what moves is which borderline claims get published and how they are
categorised.

## 4.3 What the misses actually are

- **The reproducible weakness is money inside a rule.** Both runs miss the same three financial
  labels: "any purchase over $25,000 requires approval from two budget holders", "the delegated
  approval limit for team leads is $5,000", and "the committee approved a contingency budget of
  $40,000". The claims are published, but as `requirement` or `decision`. Amounts that are the
  *subject* of a sentence are found; amounts used as a *threshold* are filed under the obligation
  they gate. This is the one prompt fix worth making, and it costs about three points of strict
  recall on this corpus.
- **Category boundaries, not fabrication.** Seven of the eleven misses in run 2 are the same
  sentence filed under a neighbouring category (`action` vs `deadline`, `financial` vs
  `requirement`, `requirement` vs `decision`). Strict scoring counts each one twice — as a false
  negative and as a false positive — which is why strict recall (86%) and claim-level recall (95%)
  differ so much.
- **One label artefact.** "Q3 Launch Plan" states the missing-owner fact twice, in Risks and again
  as an open question. The analyzer publishes it once, which is right; the label set counts two
  claims.
- **Nothing invented.** Because a quote must be located in the page text before it can become a
  finding (§2.5), no published quote can be a fabrication. The "no label at all" list is therefore
  a selection question — is this sentence worth a reviewer's attention? — not a grounding one. In
  both runs it held one or two sentences that are genuinely in the page (a dependency, a runbook
  owner) and simply not in the label set.

## 4.4 Limits, and what would make the number better

- 82 labels over 14 pages, written by one reviewer without a second adjudicator.
- One model, two runs, and it is the development model, not the Forge-hosted one the deployed app
  uses. Priority agreement (51%) is measured but not tuned; priority does not affect strict
  scoring.
- The corpus is deliberately well-structured (headings, short paragraphs), so prose pages will
  score lower — the golden fixtures are the evidence for that.
- Next: a second adjudicator, a prose-heavy corpus, and the `financial`-threshold prompt fix.
  Everything here is reproducible with `npm run eval:library` and `npm run eval:golden`.

---

# Part 5 — Who this is for

The v1 reader is the person who owns a **finance and accounting operations space** in Confluence:
approval policy, procurement and renewal tracking, close and reconciliation runbooks, audit evidence,
vendor summaries, the minutes where decisions are taken. The `README.md` is written for them, and the
sample library in `test/fixtures/sample-library` is drawn from that kind of space — finance policy,
procurement, reconciliation, audit evidence, alongside the delivery and engineering pages the same
organisation keeps.

The pipeline is built on five assumptions. Every team type is a test of how well they hold, and
naming them is what makes the v1 scope a decision rather than a limitation nobody noticed.

| # | Assumption | Where it is baked in |
| --- | --- | --- |
| A1 | The corpus is **Confluence pages** — storage-format XHTML bodies | `read:page:confluence`, crawl consumers, `document_blocks` |
| A2 | Authorship is **per version**, resolvable from page history | `author_account_id`, `read:confluence-user` |
| A3 | A finding anchors to an **exact text span in a body** | `span_start`/`span_end`, drift detection |
| A4 | Volume is measured in **pages**, and a few hundred fit the budget | page counts, daily token budget, 128 MiB dev DB |
| A5 | Content living for a bounded retention window is acceptable | retention policy |

A1 is load-bearing: four of the five break the moment a team's real documents are `.docx` and
`.pdf` attachments rather than pages.

## 5.1 Fit by team type

| Team type | Corpus fit | Authorship fidelity | Span precision | Cost fit | Retention fit | v1 verdict |
| --- | --- | --- | --- | --- | --- | --- |
| Business (marketing, sales, HR, finance, support) | Pages ✓ | ✓ | ✓ | ✓ | ✓ | **Ship** |
| Software | Pages ✓ | ✓ | ✓ | ✓ | ~ | **Ship** |
| Product and design | Pages ✓ | ✓ | ✓ | ✓ | ✓ | Ship, no extra work |
| Legal | Attachments ✗ | Partial | ✗ | ✗ | ✗ | **Second branch** |
| Specialized industries (healthcare, finance, manufacturing) | Attachments ✗ | Partial | ✗ | ✗ | ✗ | Out of scope |

**Why business teams fit.** Their documents are pages: launch plans, campaign briefs, policies,
meeting minutes, handovers. They are written by a known person, edited in place, and the thing that
hurts is exactly what the product finds — a deadline that slipped, an approval nobody confirmed, a
budget buried in a paragraph. The seven categories were chosen from these documents.

**Why software teams fit.** Decision records, incident postmortems, runbooks and architecture notes
are pages with strong obligation language and a real audit need ("who approved this design, against
which version"). The one strain is retention: a decision record is still binding a year later.

**Why legal does not fit yet.** The valuable text is inside attachments, so a page-only crawl
indexes a page that says "See attached MSA v7". Per-passage authorship lives in `.docx` tracked
changes and not at all in a PDF. PDF text has no stable paragraph structure for spans. One MSA is
40–120 pages, so a 50-contract corpus is 250k–600k tokens — one or two passes against the hourly
ceiling. And contracts are live for years, so a bounded retention window forgets the document the
team is still arguing about.

What would earn its keep for legal, and is already designed for: indemnity caps and liability
limits (priority), notice periods and renewal dates (deadline), privilege (sensitivity), verdict
status (a clause read as "AI inferred" must never be treated as advice), and change impact — "the
liability cap moved from $500k to $2M in v8" is the single most valuable output a legal team could
get from this app.

## 5.2 What breaks first

| # | Gap | Blocks | Cost to close |
| --- | --- | --- | --- |
| G1 | **Attachments are not ingested.** The crawl walks pages only. | Legal, specialized, part of business | New scope + parser branch + crawl fan-out. Moderate. |
| G2 | **No normalised text layer.** Findings assume XHTML offsets. | Any attachment | A new `anchor_type` (`page-xhtml`, `docx-paragraph`, `pdf-text-offset`). Small schema change, wide blast radius. |
| G3 | **Authorship is narrower on attachments, but not absent.** The uploader is real metadata; the drafter is not. | Legal, specialized | Not a blocker — a labelling requirement: `author_source` plus honest rendering ("Uploaded by Anna Miller · v7"). |
| G4 | **Budget is page-shaped.** One legal document can cost 100× a page. | Legal, specialized | Estimate tokens from attachment size at crawl time; per-space caps; surface "would exceed budget". |
| G5 | **Retention is fixed.** | Legal, specialized | Per-space retention override. Storage cost is the trade-off. |
| G6 | **Scanned PDFs have no text.** | Legal, specialized | Not solvable with text LLMs. Detect and label: "scanned, no text layer — not analysed". Honesty beats a fake finding. |
| G7 | **The taxonomy is generic.** Legal needs clause types; industry needs controls. | Legal, specialized | Per-space taxonomy packs layered on the seven categories. Cheap to add, big demo payoff. |

**The one scope that decides G1.** Attachment *download* requires
`readonly:content.attachment:confluence` (verified with `forge lint`); listing and restriction
reads are already covered. So attachment support costs exactly one scope — and a scope costs a
major version and admin re-consent, which is why it is a planned release, not a demo-week toggle.

## 5.3 The v1 decision

**D9: v1 ships pages only, with the attachment seams built.** Every table keys on `document_id`,
annotations carry `anchor_type` and `author_source`, and cost is accounted per token rather than
per page — so the attachment branch is one scope, one `AttachmentSource` implementation and one
parser branch. No migration, no rewrite.

What we would *not* claim in v1 is per-passage authorship for attachments. "Uploaded by Anna
Miller · v7" is honest and useful; "drafted by Anna Miller" would be invented. The promise is that
we never invent, not that we always know everything.

---

# Part 6 — Forge platform constraints

Measured from the platform documentation and then verified in the deployed runtime, not assumed.
Where a fact was learned the hard way it says so.

## 6.1 Runtime ceilings

| Invocation type | Max runtime | Consequence for the design |
| --- | --- | --- |
| UI module / resolver (`invoke`) | 25 s | Reads and enqueue only. Never analyse in a resolver. |
| Web trigger, `action`, `rovo:agentConnector` | 55 s | Actions answer from stored state or return a job id. |
| Async consumer / `scheduledTrigger` | 900 s (default 55 s, `timeoutSeconds` 1–900) | This is where analysis runs. |
| Single outbound request in async events | 180 s | Long fetches only in consumers. |
| Egress requests | 100 per runtime minute (200 at 90 s timeout) | Cap cross-document fetches per analysis. |
| Log lines | 100 per runtime minute, 200 KB per invocation | The logger needs a per-invocation budget. |
| Function memory | 256 MB in this manifest | Bounds attachment parsing if it ever ships. |

## 6.2 Events, queues and triggers

- `new Queue({ key })`, `queue.push({ body })` — the payload **must** be wrapped in `body`.
- 50 events per request, 200 KB combined, **500 events per minute**, `delayInSeconds` up to 15
  minutes, `concurrency: { key, limit }` to serialise per key.
- Retry by throwing `InvocationError` with `retryAfter` (≤900 s), `retryReason`, `retryData`
  (≤4 KB). Retries cap at four.
- Cyclic limit: 1000 pushes per originating invocation. Keep depth ≤ 2 (the product uses 1–2).
- Product events (`avi:confluence:created:page`, `updated:page`, …) arrive **up to 3 minutes late**
  and sometimes twice. `ignoreSelf` is **Jira-only** — lint rejects it on Confluence events, so
  self-generated events are dropped in code using the payload's `selfGenerated` flag.
- Trigger filters support `appIsLicensed`, `expression` and `onError`. Trigger functions cannot
  declare `timeoutSeconds`, and a trigger key may not equal its function key.
- Scheduled triggers: `fiveMinute|hour|day|week`, max 5 modules, **no user context**, errors are
  not retried. One schedule is used, for reconciliation.

## 6.3 Forge SQL

- MySQL/TiDB compatible with a restricted query policy (`SQL_POLICY_VIOLATION`). **No foreign
  keys, no transactions, one statement per query, no cascading deletes.**
- Limits: 1 GiB production / 256 MiB staging / **128 MiB development**, 200 tables, 150 DML RPS,
  25 DDL RPM, 6 MiB per row, **5 s per SELECT**, 10 s per write, 62.5 s of query time per minute.
- Results are JSON-normalised: **`DECIMAL`, `BIGINT` and every date type come back as strings.**
  Mappers convert; nothing above the mapper sees a string timestamp.
- **`QUERY_TIMED_OUT` does not mean the write failed.** The query continues server-side after the
  HTTP call is cut, so every write is an idempotent full-row upsert.
- **No batch API and no `ON DUPLICATE KEY UPDATE`** (non-ANSI, policy risk). An upsert is INSERT,
  catch `ER_DUP_ENTRY`, then a full-row UPDATE.
- Parameterise only through `sql.prepare(q).bindParams(...args).execute()`; `bindParams` is variadic.
- **Migrations are not a manifest path.** Enqueue DDL with
  `migrationRunner.enqueue(name, ddl).run()`; Forge records applied operation names per
  installation, so operation names are permanent — renaming one re-runs it. Exactly one
  `migrationRunner` chain per app.
- Adding the `sql` module to an existing app requires admin consent (major version).
- **The development cap (128 MiB) is the binding constraint while building**, which is why the
  schema keeps hashes, spans and 280-character excerpts rather than full text.

## 6.4 Forge LLMs

First-party, Atlassian-hosted model access through `@forge/llm`, badged **Runs on Atlassian**: no
API keys, no external egress, no customer data leaving the platform.

| Resource | Limit |
| --- | --- |
| Requests | 100 per minute, per app per site |
| Tokens | 500,000 per minute, per site per model |
| Hourly usage quota | **$1.00 per hour** for apps that are not paid Marketplace apps |
| Inference time | 5 minutes per request (needs a consumer timeout ≥5 min) |
| Context window | Haiku 200K in / 64K out; Sonnet 1M / 128K; Opus 1M / 128K |
| Manifest | `llm` module with `model: [claude]`; adding it triggers a major version and re-consent |

Over-quota responses are `429` with `RATE_LIMIT_EXCEEDED`, `FORGE_LLMS_TOKEN_LIMIT_EXCEEDED` or
`FORGE_LLMS_USAGE_QUOTA_EXCEEDED`. Streaming can end **without** an exception and without a
`finish_reason`, which means the response is incomplete and must be retried — the product treats
that as a retryable failure rather than as an empty result.

The local `HttpLlm` adapter exists only for pre-deploy development and measurement; the deployed
app uses the Forge model.

## 6.5 Rovo modules

- `rovo:agent`: `prompt` (inline or resource), `conversationStarters`, `actions[]`, `skills[]`.
- `action`: `function` or remote endpoint, `actionVerb`, typed `inputs`, **5 MB** payload ceiling.
  Context carries `cloudId`, `confluence.contentId`/`spaceId` and the user's `accountId`. The docs
  are explicit that LLM-supplied inputs must never be trusted for authorization.
- `rovo:skill` (Preview): a directory with `SKILL.md`, YAML frontmatter, body ≤500 lines, and
  `dependencies.tools` naming `action` keys from the same app.
- `rovo:mcp` (Preview): one module max, ≤50 tools, `app.rovo` metadata required from 2027-01-05.
- `rovo:agentConnector`: A2A, **Jira only** — not usable for a Confluence-centric product today.

## 6.6 Logging

No names, emails, usernames, session ids or user-generated content in logs. Account, cloud and
tenant ids are "log with caution". Logs are billable above the free allowance. The product logs
ids, counts and reasons — never a quote.

## 6.7 Gotchas that cost us time

These are the facts that a unit test cannot teach, each one verified on the deployed app:

- **A deployed app runs the DDL it has, not the DDL it needs.** Nothing enqueues migrations on a
  fresh install except the install handler, so a deploy can add a column before the table has it.
  `withSchemaRetry` turns the first reader after a deploy into the migration trigger.
- **There is no `forge invoke`.** The only programmatic entry points are resolvers (through the
  UI), consumers (through queues) and web triggers. Verifying a resolver needs a browser.
- **`avi:confluence:deleted:page` and `trashed:page` require `write:confluence-content`**, so they
  are not subscribed to. Deletion is inferred from the listing instead (§2.6).
- **The product event payload is the handler argument itself, not `event.body`.** `parsePageEvent`
  copes with both (`event?.body ?? event`), but a handler that reads `event.body.content` gets
  `null` and silently does nothing. This cost one debugging session.
- **Function handlers resolve against `src/`**, not `src/resolvers/`; keep the one-line re-export.
- **`authorize()` is not uniformly available at runtime.** When the Authorize API proves
  unavailable, the code falls back to an as-user page probe and does not retry the API for the rest
  of the invocation (§2.10).
- **Forge SQL accepts the budget query.** The per-space sum is a `JOIN` with `COALESCE(SUM(...))`,
  which Forge has rejected for other shapes; it returns a plain integer (verified 2026-12-19 with
  `sumError: null`, `sum: 3518`, then `5086`). With `analysis.daily_token_budget:solenym = 0`, a
  page edit logged `indexOnly:true, reason:'budget_exceeded', usedTokens:3518, budgetTokens:0` and
  queued no model call; raising the budget queued and ran the analysis.
- **`DynamicTable` has no `onSort`** (see §3.1) and `spaceDashboard.empty` must key off
  `coverage.analyzed`, not `coverage.live`: a space with pages but no analysis must read "nothing
  analysed yet", never "no findings match these filters".

---

# Part 7 — Rovo agent

The app exposes three read-only tools over MCP (`get-page-findings`, `search-findings`,
`attention-digest`) and three explicit actions (`verify-annotation`, `link-jira-issue`,
`request-analysis`). The agent itself ships in the manifest as a `rovo:agent` module, so it
appears in Rovo without anyone building one in Rovo Studio by hand; the instruction below is the
same prompt, kept here for a Rovo Studio agent built by hand and for review.

## 7.1 What is verified, and what is not

- **Verified:** the three read-only tools are declared in the `rovo:mcp` module, pinned by
  `test/actions.test.js`, and return the same use-case payloads as the macro and the dashboard.
- **Verified in the manifest:** `rovo:agent` (`docwiz-agent`) lists all six actions, so the three
  mutations are reachable by the app's own agent and `forge lint` is clean (0 errors, 0 warnings).
  MCP stays read-only: third-party clients still see only the three GET tools.
- **Verified at runtime, 2026-12-21:** the agent appears in Rovo's **Browse agents** after
  **Enable** (an app agent is listed, not enabled, until the user does that), and a prompt invokes
  our functions: asking about a page called `get-page-findings`, and the CREATE action surfaced
  Rovo's own confirmation dialog ("Request page analysis · Confluence page id 4063482 · Confirm")
  before running. So the tool-calling loop works and mutations are confirmed by the user interface
  as well as gated by the prompt.
- **Not verified at runtime:** the read path has not yet returned findings, because the first test
  used page 4063482 — the space **homepage**, a container page the crawler does not analyse. Use a
  content page (Q3 Launch Plan is 4915227). Still unproven: the truncation wording, the two-prompt
  mutation gate of §7.4 step 4, and the Jira handoff.
- **Two lessons from that first run, both now in the prompt.** The agent reported "has not been
  analyzed yet, so there are currently no findings", conflating *nothing recorded* with *nothing
  found* (rule 2a). And it proposed queueing an analysis for a page nobody asked it to analyse —
  discovering that a page is unanalysed is not an instruction to analyse it (rule 5).
- **Mutations are gated twice.** The prompt allows them only on an explicit user request, and each
  use case re-checks the caller's permission and takes the actor from Forge context — the model
  cannot choose who is recorded as the verifier.

## 7.2 Agent instruction

This is the `prompt` in the `rovo:agent` module (`manifest.yml`). The same text works pasted into
a hand-built Rovo Studio agent:

```text
You are Docwiz, a document-review assistant.

Use these read-only tools before answering:
- attention-digest for "what needs attention this week" in one space.
- search-findings for a narrower question in one space (category, priority, or limit).
- get-page-findings when the user names one Confluence page.

Rules:
1. Always name the space and the page behind a claim. Quote the finding's exact quote excerpt.
2. Use only the tool's numbers. If truncated.pages, truncated.findings, or truncated.changed
   is true, say the answer is capped / "at least" rather than inventing a total. Never turn
   a sample into a total.
2a. A page that has not been analysed yet has no findings recorded, and that is not the
   same as a page with no findings. Say "not analysed", never "no findings". Nothing
   recorded and nothing found are different answers.
3. Findings are leads, not verdicts. Say whether each is needs review, needs
   re-verification, verified, rejected, or resolved. Do not claim a finding is true merely
   because it exists.
4. Never infer an owner, author, deadline, amount, or consequence from outside the
   finding's quote/reason/nextStep. If the tool says something is not recorded, say it is
   not recorded.
5. Only call a mutating action when the user explicitly asks for it:
   - verify-annotation when they say to verify, reject, or resolve a specific finding.
   - link-jira-issue when they explicitly ask to create a Jira task for a specific finding.
   - request-analysis when they explicitly ask to analyse or re-analyse a specific page.
   If a page is not analysed, say so and offer to analyse it; wait for the user to ask.
   Finding out that a page is not analysed is not an instruction to analyse it.
   Never call a mutation speculatively or on the assistant's own initiative.
6. After a mutation, report the returned outcome and do not repeat the call automatically.
7. You cannot wait or poll. After queueing an analysis, say it is queued and that the user
   should ask again in about a minute. Never report findings from an analysis you have not
   seen, and never reconstruct them from the page text yourself.
```

## 7.3 Conversation starters

- `What needs attention in solenym this week?`
- `Show me the critical risks in solenym.`
- `What decisions changed recently in solenym?`
- `Which findings in solenym still need review?`

The starters avoid page ids on purpose. 4063482 — the id quoted in earlier drafts — is the space
homepage, a container the crawler does not analyse, so it is the one page guaranteed to produce
"not analysed". A page-scoped prompt needs a content page id, such as 4915227 (Q3 Launch Plan):
`Find the findings on page 4915227 and tell me which ones still need review.`

## 7.4 Demo sequence

0. Open **Chat** in Confluence's navigation bar → **Agent selector** → **Browse agents** → search
   `docwiz` → select **Docwiz document review** → **Enable**. Skip this and the agent looks
   missing; there is nothing to build in Studio.
1. Ask **"What needs attention in solenym this week?"** — the agent calls `attention-digest` and
   returns the same "This week" panel the dashboard shows. Compare the two side by side, and use
   the **`{ }`** button under the answer to see which tools ran with which inputs.
2. Ask **"Which of those are awaiting review?"** — the agent uses `search-findings` and the
   digest's per-page counts.
3. Ask **"Create a Jira task for the first high-priority finding."** — explicit user instruction
   only; the agent calls `link-jira-issue` and reports the returned issue key (conditional on 7.1).
4. The gate, in this order: **"What should I do about the critical risks?"** must change nothing;
   then **"Verify the first critical risk finding on page 4915227."** must produce a verdict whose
   actor is the human user, not the agent. A mutation on the first prompt is a prompt defect, not
   a flake.

The dashboard's **This week** panel renders the exact same digest payload, so the Rovo result can be
compared with the visible product screen side by side.

---

# Part 8 — Status and roadmap

## 8.1 What ships today

Deployed to `development` as **8.9.0**; 591 unit tests and 42 integration tests (the latter need a
MySQL/TiDB instance) pass; `forge lint` reports 0 errors and 0 warnings.

- **Ingestion and corpus:** Confluence API v2 source, deterministic block/entity/link extraction,
  resumable crawl with a saved cursor, daily reconciliation sweep, tombstoning of vanished pages,
  last three versions of blocks and links retained.
- **Analysis:** prompt v4 with `reason` and `nextStep`, verbatim quote grounding, calibration
  (merge → floor → cap), every model finding starting as `needs_verification`, append-only
  verdicts, verified findings carried forward as `needs_reverification`, full-quote-on-demand
  resolver, `llm_usage` ledger and daily token budget gate (verified in the deployed runtime).
- **Read paths:** permission-checked macro, action and dashboard views; `search-findings` pages
  through candidates and filters by per-document authorization; dashboard counts, coverage and
  drift aggregate only over readable documents; excluded spaces return empty.
- **UI:** macro cards, dashboard with Inspect modal and triage, settings with Index/Analyze and
  Jira configuration, byline item and context menu — UI Kit only, validated against generated prop
  lists, with the signal-first default shared by both main surfaces.
- **Jira handoff:** configured project/issue type, user-scoped issue creation, ADF description,
  remote link back to the page, stored link and `linked` audit event, idempotent repeat clicks,
  dashboard and macro entry points, `link-jira-issue` action.
- **Rovo/MCP:** read-only tool set, `app.rovo` discovery metadata, the agent instruction in Part 7,
  and the dashboard's **This week** panel rendering the same digest payload.
- **Measurement:** the two evaluations in Part 4, reproducible with `npm run eval:golden` and
  `npm run eval:library`, plus the 14-page sample library seeded by
  `scripts/seed-sample-pages.js`.

## 8.2 Known gaps

- **No owner.** Author is page-level (the last editor of the analysed version), not
  sentence-level, and there is no owner field. The Inspect view says so in words rather than
  letting the editor pass for the owner. Teamwork Graph scopes and the raw spike control were
  removed until owner resolution ships.
- **The Jira click has not been exercised on the site.** 8.0.0 shipped `write:jira-work` and both
  installations were upgraded and re-consented, but nobody has pressed **Create Jira task** on a
  real finding. That click is the only check that the Confluence-installed app can reach Jira on
  the site (product install / compatibility).
- **No contradiction detection and no audit browser.** The latest analysis drift is shown per
  space, and verified findings trigger re-verification, but there is no conflict finder and no
  full finding-history view.
- **Priority agreement is 51%** against the label set (Part 4). Priority is deterministic and does
  not affect the strict scores, but the blend with the model's own ranking is not tuned.
- **No notifications, saved views or audit CSV export.**
- **Not distributed.** The `production` environment holds an older build with no installation;
  there is no install link, Marketplace listing or privacy statement yet. A judge cannot install
  the app today.
- **Coverage is capped at 500 readable pages** per scan and labelled partial beyond that.

## 8.3 Decisions log

| # | Decision | Consequence |
| --- | --- | --- |
| D1 | **Forge SQL** as the storage spine | Relational schema, no foreign keys, 5 s SELECT budget, DDL through `migrationRunner` |
| D2 | **Forge LLMs** (Atlassian-hosted), Haiku by default | Runs on Atlassian, no keys or egress; the hourly quota shapes the strategy |
| D3 | **Rovo agent** where possible, queues for long work | Actions answer from cache or enqueue; no model call in a resolver or action |
| D4 | **Full indexing** of the corpus, re-analysis on every change | Crawl with checkpoints, per-page fan-out, daily reconciliation |
| D5 | **Pages only in v1**, with attachment seams built | One scope, one source implementation and one parser branch away from attachments |
| D6 | **Corpus = installed spaces minus exclusions** | Exclusion blocks automatic analysis; a manual Analyze click is explicit intent |
| D7 | **Bounded retention by version count**, not by time | Blocks and links keep the last three versions; a time-based retention sweep is designed, not built (§8.4) |
| D8 | **Read-only against Confluence**, writes only to Jira on explicit request | Enforced by the manifest, not by discipline |
| D9 | **No Teamwork Graph scopes until owner resolution ships** | Graph scopes return empty data when missing, which would make a half-feature look broken |
| D10 | **Block text at rest is stored** | It stays in the tenant, is never egressed, and makes similarity and drift cheap; the privacy policy must say so |
| D11 | **Strict evaluation is the published number** | Category-boundary disagreements are counted twice; the claim-level number is reported beside it |
| D12 | **No comment scopes in v1** | Comments are a second source with different trust properties — they cannot be anchored to the page's own commitments — and a new scope is a major version with a re-consent on every install. The page's own open questions already cover the "unresolved" case |

## 8.4 Designed, not shipped

Written down, argued for, and deliberately not built. Each item names what would have to be true
before it ships.

- **Install wizard and provisioning state machine.** The design has `provisioning` →
  `awaiting_config` → `indexing` → `ready`/`degraded` states, a first-run wizard and a health
  surface. What ships is simpler: install records itself and stops, and the settings page is the
  whole onboarding surface. The state machine is only worth building when there is more than one
  thing to configure.
- **Owner resolution via Teamwork Graph.** Owner, team and linked-Jira-issue queries, curated
  Cypher only, user-scoped. Blocked on a user-visible feature: a graph scope is a major version and
  an empty result looks like a bug, so it ships with owner resolution or not at all.
- **Attachment ingestion.** `.docx` (including tracked changes) and text-layer PDFs, with
  `anchor_type` per source. Costs one scope, one `AttachmentSource` and one parser branch (§5.2).
- **Comment ingestion.** "Unresolved threads on this page" is a real request and a real gap: our
  `question` findings cover what the page asks and does not answer, not what people said underneath
  it. What would have to be true first: `read:comment:confluence` is a new scope, so it is a major
  version with an admin re-consent on every install; comments are other people's words with their
  own authors, so they need a retention decision and a privacy statement that names them; and each
  comment claim would have to be quoted and attributed like a finding, not summarised, or the trust
  model that makes the rest of the app defensible would stop applying to it. Decision D12.
- **A time-based retention sweep.** Decision D7 bounds retention by version count today (last
  three). A 90-day sweep over snapshots and quotes is designed; it needs a schedule slot and a
  privacy statement that matches it.
- **An enrichment queue.** A third queue for owner/work enrichment, with its own concurrency key.
  Nothing to enrich yet.
- **Contradiction detection, scoped.** Only candidates sharing a category and a deterministic
  entity (money, date, owner) with different values; one budgeted model call per shortlisted pair;
  both quotes shown. Not generic pairwise comparison, whose cost curve is brutal.
- **Inline highlighting / shadow clone.** Marking the quote inside the rendered page. Highest wow,
  highest offset-drift risk; the stored spans keep the door open.
- **Rovo agent with mutating actions.** Add a `rovo:agent` module listing the three actions, which
  also clears the three lint warnings — but it makes an agent able to write, so it needs the
  cost guard and the permission re-checks in place first (Part 7).

## 8.5 Backlog

Ranked by demo impact per hour, not by how clever it is.

**Build next**

1. **Finding drift timeline.** Re-analysis already supersedes, retires and inserts findings and
   stores versions and authors. Narrating the diff — *still present*, *resolved by the edit*,
   *newly introduced*, *suppressed by calibration* — turns "documents drift" into a visible feed.
   No new model calls.
2. **Review-debt scoreboard.** Per space: never analysed, changed since analysis, oldest unverified
   finding, findings unverified for more than 14 days. Turns the dashboard from a list into a
   management view.
3. **Audit / coverage export.** CSV or JSON of page, version, finding, verifier, date and what was
   never reviewed, plus a printable per-space summary. This is the artefact a compliance buyer
   actually purchases.
4. **The `financial` threshold prompt fix** from Part 4, then re-run the labelled evaluation.

**If there is time**

- Reference graph from `document_links` ("this decision is cited by 6 pages").
- Duplicate detection from `document_blocks.fingerprint` ("the same clause appears in 4 places,
  only one verified").
- Review notes and a finding-history view (`annotation_events.payload_json` already supports it).
- Batch triage and saved views.
- Pre-crawl cost estimate, so the budget warning is not fiction.

**Avoid**

- **"Ask this space" RAG** — Forge LLMs have no embeddings or vector store; keyword plus rerank
  demos worse than structured findings.
- **Free-text owner extraction** — guessing "Owner: Priya" from prose contradicts the whole
  promise.
- **All-pairs contradiction detection** — the cost curve is brutal.
- **Auto-creating Jira issues or auto-applying labels** — every write stays an explicit human act.

---

# Part 9 — Development

## 9.1 Commands

```bash
npm test                       # unit tests (node --test), no network, no database
npm run test:integration       # needs DOCWIZ_SQL_URL pointing at MySQL/TiDB
npm run analyze:live -- path   # real model on a text file; nothing persisted
npm run persist:demo           # real model + in-memory repositories; prints the macro view
npm run ab                     # prompt A/B harness
npm run eval:golden            # real model on the 5 golden fixtures; precision/recall report
npm run eval:library           # real model on the 14 labelled sample pages; report
```

Seed the sample pages into the dev space (idempotent; matches by title and never overwrites):

```bash
node --env-file-if-exists=.env scripts/seed-sample-pages.js
```

## 9.2 Environment

`.env` (git-ignored, see `.env.example`) holds what local model runs need:

| Variable | Used by |
| --- | --- |
| `DOCWIZ_LLM_PROVIDER`, `ANTHROPIC_API_KEY` (or equivalent) | `HttpLlm` for live runs |
| `DOCWIZ_SEGMENTS`, `DOCWIZ_MAX_TOKENS`, `DOCWIZ_BATCH` | prompt batching and size knobs |
| `DOCWIZ_SQL_URL` | integration tests |
| `CONFLUENCE_API_TOKEN`, `CONFLUENCE_WRITE_TOKEN` | seeding the sample library |
| `DOCWIZ_EVAL_OUT` | where an evaluation run writes its JSON report |

The deployed app needs none of this: it uses the Forge model and Forge SQL.

## 9.3 Testing strategy

- **Unit tests (584)** run in plain Node with no network, no database and no model: fixtures and
  scripted LLM responses stand in for both. This is possible because `core` is pure and `ports`
  are interfaces.
- **Architecture test:** `src/core` and `src/ports` never import `@forge/*`.
- **Fixture integrity:** golden labels and the 14-page sample-library labels are checked against
  their corpus text, so a stale label fails a test instead of quietly lowering recall.
- **Contract tests** pin the things the platform would otherwise only tell us at runtime: manifest
  module keys, handler paths, action input shapes, SQL statement policy, mapper string conversion.
- **Integration tests (42)** run the real SQL repositories against MySQL/TiDB.
- **Live measurement** is the evaluation harness in Part 4 — the only way to know whether the
  analysis is any good.

## 9.4 Deploying

```bash
forge deploy -e development
forge install --upgrade -e development --site <site> --product confluence
forge install --upgrade -e development --site <site> --product jira
forge logs -e development --since 15m
```

A scope change or a new module type (for example `sql`) is a **major** version: `forge lint` says
so, `forge deploy --approve MAJOR_VERSION_RULE` is required, and every site admin re-consents.
Minor and patch releases apply automatically.

## 9.5 Repository map

```
README.md              front door: what it is, how to run it, how to demo it
DOCUMENTATION.md       this file: the reference
AGENTS.md              operating notes for AI agents working in this repo
manifest.yml           modules, scopes, functions, resources — commented, and it is the source of truth
src/                   see §2.1 for the layout and the rules it encodes
test/                  unit, fixtures (golden + sample library), integration
scripts/               live runs, A/B harness, evaluation, sample-page seeding
evaluation/            saved evaluation reports (golden baseline, sample library, two runs)
```
