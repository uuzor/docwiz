# docwiz — Backend Architecture

Status: planning. No implementation code exists yet beyond the `forge create` template.
Scope of this document: backend and Rovo agent. Frontend is deliberately out of scope.

---

## 1. Product goal (one paragraph)

docwiz is a document-intelligence layer for Confluence. It reads a page, identifies what
matters in it (decisions, risks, requirements, blockers, owners, dates, links), and records
each finding as a **structured annotation**: source document, exact text span, category,
priority, and authorship taken from Atlassian metadata. It never invents who wrote or owns
something. Annotations are surfaced through a macro-rendered view. Humans verify findings,
and verification is permanent history, not a mutable flag.

## 2. Decisions log

| # | Decision | Value | Consequence |
|---|---|---|---|
| D1 | Storage spine | **Forge SQL** for versioning and reporting | Relational schema, DDL via `sql` module + scheduled trigger, no foreign keys, 5 s SELECT budget |
| D2 | AI surface | **Rovo agent** where possible | `rovo:agent` + `rovo:skill` + `action` modules; long work still goes through the queue |
| D3 | Teamwork Graph depth | **Owners + teams + linked Jira issues + linked pages** | Curated queries only (no raw Cypher); user-scoped calls |
| D4 | Ingest scope | **Full indexing** of the corpus, plus re-analysis on every change | Crawl pipeline with checkpoints, per-page fan-out, reconciliation sweep |
| D5 | Frontend | Deferred | Backend exposes stable DTOs only |
| D6 | Corpus definition | **Team spaces (B) + admin-tracked spaces (A)** | Team ARIs resolved once to space keys, stored in SQL; index operates on space keys |
| D7 | Retention | **90 days** for snapshots and quotes | Annotations retained while the page exists; retention sweep in the scheduled trigger |
| D8 | Model provider | **Forge LLMs** (`@forge/llm`), Haiku by default | Atlassian-hosted, Runs on Atlassian, no external keys or egress; hard quota shapes the strategy (section 18) |
| D9 | v1 ingest | **Pages only, with attachment seams built in** | Ship page ingestion; attachments are a second source implementation, not a rewrite. Schema keys on `document_id`, annotations carry `anchor_type` and `author_source`, and cost accounting is per token rather than per page (§5.2) |

## 3. Platform constraints that shape the design

Measured from the current Forge docs, not assumed.

### 3.1 Runtime ceilings

| Invocation type | Max runtime | Design consequence |
|---|---|---|
| UI module / resolver (`invoke`) | 25 s | Reads and enqueue only. Never analyze in a resolver. |
| Web trigger, `action`, `rovo:agentConnector` | 55 s | Rovo actions must answer from cache or return a `jobId`. |
| Async event consumer / `scheduledTrigger` | 900 s (default 55 s, `timeoutSeconds` 1–900) | This is where analysis runs. |
| Single outbound request in async events | 180 s | Long fetches are allowed only in consumers. |
| Egress requests | 100 per runtime minute (200 at 90 s timeout) | Cap cross-document fetches per analysis. |
| Log lines | 100 per runtime minute, 200 KB per invocation | Logger needs a per-invocation budget. |

### 3.2 Async events API (`@forge/events`)

- `new Queue({ key })`, `queue.push({ body })` — the payload **must** be wrapped in `body`.
- 50 events per request, 200 KB combined, **500 events per minute**.
- `delayInSeconds` up to 15 minutes; `concurrency: { key, limit }` serializes per key.
- Consumer receives `event.body`, `jobId`, `eventId`, `retryContext`; `context.principal.accountId`
  is present only for user-initiated work.
- Retry by throwing `InvocationError` with `retryAfter` (≤900 s), `retryReason`, `retryData` (≤4 KB).
- `queue.getJob(jobId)` exposes `getStats()` and `cancel()`.
- Cyclic limit: 1000 pushes per originating invocation. Keep pipeline depth ≤ 2.

### 3.3 Product events

- `avi:confluence:created:page`, `updated:page`, `published:page`, `trashed:page`,
  `restored:page`, `moved:page`, `permissions_updated:page`, `created:comment`, `created:task`.
- Delivery delay **up to 3 minutes**; duplicates possible; filters `appIsLicensed`,
  `ignoreSelf`, `expression`, `onError`.
- Payload carries `atlassianId` (actor), `eventCreatedDate`, `selfGenerated`, `updateTrigger`,
  and `content.version { by, when, number }` plus `content.history { createdBy, ownedBy, createdDate }`.
  This is the authoritative attribution source.

### 3.4 Scheduled triggers

- Intervals `fiveMinute | hour | day | week`; max **5** modules per app; **no user context**;
  errors are not retried; duplicate invocations are possible.
- Used here for: queued DDL/migrations, crawl resume, the daily reconciliation sweep, and the
  90-day retention cleanup. Three scheduled modules, within the limit of five.

### 3.5 Forge SQL

- MySQL/TiDB compatible, ANSI SQL preferred, restricted query policy (`SQL_POLICY_VIOLATION`).
- **No foreign keys**, **no transactions**, one statement per query, no cascading deletes.
- Limits: 1 GiB production / 256 MiB staging / **128 MiB in development**, 200 tables,
  150 DML RPS, 25 DDL RPM, 6 MiB per row, **5 s per SELECT**, 10 s per write, 20 s per DDL,
  1 MiB request, 4 MiB response, 16 MiB per query, 62.5 s of query time per minute.
- Results are JSON-normalised: **`DECIMAL`, `BIGINT` and every date type come back as strings**.
  Repository mappers convert; nothing above the mapper sees a string timestamp.
- Schema is applied by enqueuing DDL through `migrationRunner` (`@forge/sql`), not by a
  manifest path. Forge records which operation names have run per installation, so migrations
  are idempotent and re-runnable; operation names are therefore permanent — renaming one
  re-runs it. Exactly one `migrationRunner` chain per app.
- Adding the `sql` module to an existing app requires admin consent (major version).
- The 128 MiB development cap is the binding constraint while building: snapshots and long
  quotes stay in Object Store, SQL holds hashes, spans and 280-character excerpts.

### 3.6 Teamwork Graph — designed, not shipped

**Status 2026-12-19:** no graph scope is requested and no code calls the API. What follows is the
design for the day owner resolution ships; the constraints are verified, the query names are not.
The interface currently states that no owner is assigned rather than implying one.

- Called with **`api.asUser().requestTeamworkGraph(query, variables)`** only. Results are
  permission-filtered for that user, so two users can get different answers.
- Scopes are per object type (`read:graph:page:confluence`, `read:graph:user:atlassian`,
  `read:graph:team:atlassian`, `read:graph:issue:jira`, …). Missing scopes **do not error** —
  they silently return empty data.
- New apps must use curated or persisted Cypher queries; raw `cypherQuery` is closed to us.

### 3.7 Rovo modules

- `rovo:agent`: `prompt` (inline or resource), `conversationStarters`, `actions[]`, `skills[]`.
- `action`: `function` or remote endpoint, `actionVerb`, typed `inputs`, **5 MB** payload ceiling.
  Context carries `cloudId`, `confluence.contentId`/`spaceId`, and the user's `accountId`.
  Docs are explicit that LLM-supplied inputs must never be trusted for authorization.
- `rovo:skill` (Preview): directory with `SKILL.md`, YAML frontmatter, body ≤500 lines,
  `dependencies.tools` must name `action` keys from the same app.
- `rovo:mcp` (Preview): one module max, ≤50 tools, `app.rovo` metadata required from 2027-01-05.
- `rovo:agentConnector`: A2A, **Jira only** — not usable for a Confluence-centric product today.

### 3.8 Logging rules

No names, emails, usernames, session IDs, or user-generated content in logs. Account, cloud,
and tenant IDs are "log with caution". Logs are billable above the free allowance.

### 3.9 Forge LLMs

First-party, Atlassian-hosted model access through `@forge/llm`, badged **Runs on Atlassian**.
No API keys, no external egress, no data leaving the platform.

| Resource | Limit |
|---|---|
| Requests | 100 per minute, per app per site |
| Tokens | 500,000 per minute, per site per model |
| Hourly usage quota | **$1.00 per hour** for apps that are not paid Marketplace apps |
| Inference time | 5 minutes per request (needs an async function timeout ≥5 min) |
| Context window | Haiku 200K in / 64K out; Sonnet 1M / 128K; Opus 1M / 128K |
| Models | Claude Haiku, Sonnet, Opus |
| Manifest | `llm` module with `model: [claude]`; adding it triggers a **major version upgrade** and admin re-consent |

Over-quota responses are `429` with `RATE_LIMIT_EXCEEDED`, `FORGE_LLMS_TOKEN_LIMIT_EXCEEDED`,
or `FORGE_LLMS_USAGE_QUOTA_EXCEEDED`. Streaming can also end **without** an exception and
without a `finish_reason`, which means the response is incomplete and must be retried.

---

## 4. Architecture

### 4.1 Dependency rule

Dependencies point inward. The domain layer imports nothing from Forge.

```
handlers      (resolvers, actions, triggers, consumers)
   │  depends on
core          (use cases, pure logic: segmentation, extraction, priority, relations, diff)
   ▲  implemented by
ports  ←  infrastructure (Confluence, Jira, Teamwork Graph, LLM, SQL, KVS, logger)
```

Why this matters for this product: the rules that decide what is a risk, what is a decision,
and how priorities rank are the actual IP. They must be testable without a network, a
database, or a model.

### 4.2 Directory layout

Reviewed against what the code actually needs to do. The earlier six-layer split
(`adapters` / `application` / `domain` / `ports` / `infrastructure` / `lib`) was one layer too
many for a two-person build: use cases here are thin (fetch → analyze → persist → enqueue), so
`application` and `domain` collapse into `core`, and `lib` folds into `core`. Five folders, each
with a single reason to exist, and each enforceable by a test.

```
manifest.yml
src/
  handlers/                  # Forge entrypoints: parse, authorize, call one use case, map DTO
    resolvers/
      annotations.js
      documents.js
      jobs.js
      verification.js
    triggers/
      confluence-events.js
      installed.js
    consumers/
      schema-migration.js
      analyze-document.js
      crawl-space.js
      enrich-owners.js
      reconcile.js
      sweep.js
    actions/
      analyze-page.js
      get-annotations.js
      list-critical.js
      verify-annotation.js
      link-jira.js
  core/                      # pure logic + use cases; no @forge imports, no I/O
    taxonomy.js
    analyze.js
    extract.js
    priority.js
    relationships.js
    diff.js
    spans.js
    use-cases/
      analyze-document.js
      index-space.js
      verify-annotation.js
    dto.js
    errors.js
  ports/                     # interfaces the core depends on
    content-port.js
    annotation-repository.js
    version-repository.js
    graph-port.js
    jira-port.js
    llm-port.js
    job-port.js
    logger-port.js
    clock-port.js
  infrastructure/            # the only place that knows Forge APIs
    confluence/
      page-source.js
      fixture-source.js
    jira/
    teamwork-graph/
    llm/
    storage/
      sql/
        ddl.js
        migrate.js
        repositories/
      kvs/
      object-store/
    logging/
    config/
  frontend/                  # UI Kit resources (manifest `resources` path)
    main-ui-kit/
test/
  domain/
  application/
  fixtures/
```

Rules the layout encodes, each covered by a test:

| Rule | Why |
|---|---|
| `core/` and `ports/` import no `@forge/*` | Keeps the logic testable in plain Node and makes the platform boundary visible in review |
| `handlers/` files export exactly one `handler` | Forge resolves handlers by path; one file per entrypoint keeps `manifest.yml` readable |
| Handler paths in `manifest.yml` are **relative to `src/`** | `handlers/consumers/x.handler` resolves to `src/handlers/consumers/x.js`; `forge lint` rejects `src/...` |
| `infrastructure/` is the only place with network or storage calls | A reviewer can audit every side effect by reading one folder |

### 4.3 Layer contracts

**Handlers** parse, validate, authorize, call exactly one use case, map the result to a DTO.
They contain no business rules and no multi-step orchestration. Every handler emits the same
DTO shapes so the macro, the dashboard, and the Rovo agent share one contract.

**Core** is pure and deterministic. Input: a document snapshot plus a taxonomy config.
Output: annotations with spans, categories, priorities, confidence, and relation candidates.
No clock, no randomness, no I/O — both are injected. Use cases orchestrate: fetch, call the
pure functions, persist through a port, enqueue follow-ups. They own idempotency; Forge SQL has
no transactions, so each write is independently retryable and safe to repeat.

**Ports** are interfaces only. **Infrastructure** implements them and is the only place that
knows about Forge APIs, SQL, or model providers.

---

## 5. Data model (Forge SQL)

Constraints applied: no foreign keys, small rows, index every query path, 5 s SELECT budget.
Full document text and long quotes live in object storage; SQL stores hashes, spans, and
short excerpts.

Every table keys on `document_id`, not `page_id`. v1 only writes pages, but attachments are
already representable, so adding them later is a new writer rather than a migration.

```sql
CREATE TABLE app_config (                  -- single-row-per-key state: provisioning, corpus, budget
  config_key   VARCHAR(64)   NOT NULL,
  config_value VARCHAR(1024) NOT NULL,
  updated_at   DATETIME      NOT NULL,
  PRIMARY KEY (config_key)
);

CREATE TABLE documents (
  document_id       VARCHAR(64)  NOT NULL,   -- pageId, or attachmentId when source_kind='attachment'
  source_kind       VARCHAR(16)  NOT NULL,   -- page | blogpost | attachment
  container_id      VARCHAR(64)  NULL,       -- owning page, for attachments
  space_key         VARCHAR(255) NOT NULL,
  space_id          VARCHAR(64)  NOT NULL,
  title             VARCHAR(512) NOT NULL,
  file_name         VARCHAR(255) NULL,       -- attachments only
  mime_type         VARCHAR(128) NULL,
  byte_size         INT          NULL,
  token_estimate    INT          NULL,       -- drives budget checks before analysis
  current_version   INT          NOT NULL,
  analyzed_version  INT          NULL,
  content_hash      CHAR(64)     NULL,
  snapshot_ref      VARCHAR(255) NULL,       -- object store key
  index_state       VARCHAR(16)  NOT NULL,   -- indexed | pending | stale | trashed
  indexed_at        DATETIME     NULL,
  last_analyzed_at  DATETIME     NULL,
  updated_at        DATETIME     NOT NULL,
  PRIMARY KEY (document_id)
);
CREATE INDEX idx_documents_space ON documents (space_key, updated_at);
CREATE INDEX idx_documents_state ON documents (index_state, indexed_at);
CREATE INDEX idx_documents_container ON documents (container_id);

CREATE TABLE document_versions (
  document_id       VARCHAR(64)  NOT NULL,
  version_number    INT          NOT NULL,
  author_account_id VARCHAR(128) NOT NULL,
  author_kind       VARCHAR(16)  NOT NULL,   -- user | app
  author_source     VARCHAR(24)  NOT NULL,   -- version_history | docx_tracked_changes | uploader_only
  created_at        DATETIME     NOT NULL,
  message           VARCHAR(1024) NULL,
  content_hash      CHAR(64)     NULL,
  PRIMARY KEY (document_id, version_number)
);

CREATE TABLE annotations (
  id                CHAR(36)     NOT NULL,
  document_id       VARCHAR(64)  NOT NULL,
  version_number    INT          NOT NULL,
  category          VARCHAR(32)  NOT NULL,
  priority          VARCHAR(16)  NOT NULL,   -- critical | high | medium | low
  priority_rank     TINYINT      NOT NULL,   -- 1..4, so SQL can sort by severity
  status            VARCHAR(24)  NOT NULL,   -- inferred | needs_verification | verified | rejected | resolved | superseded
  confidence        DECIMAL(4,3) NULL,
  anchor_type       VARCHAR(24)  NOT NULL,   -- page-xhtml | docx-paragraph | pdf-text-offset
  block_id          VARCHAR(64)  NULL,
  span_start        INT          NULL,
  span_end          INT          NULL,
  quote_hash        CHAR(64)     NOT NULL,
  quote_excerpt     VARCHAR(280) NOT NULL,
  author_account_id VARCHAR(128) NULL,       -- from Atlassian metadata, never inferred
  author_source     VARCHAR(24)  NOT NULL,   -- version_history | docx_tracked_changes | uploader_only
  created_at        DATETIME     NOT NULL,
  superseded_by     CHAR(36)     NULL,
  PRIMARY KEY (id)
);
CREATE INDEX idx_annotations_document ON annotations (document_id, status, priority_rank);
CREATE INDEX idx_annotations_priority ON annotations (priority_rank, status, created_at);
CREATE INDEX idx_annotations_quote ON annotations (document_id, quote_hash);   -- re-anchoring

CREATE TABLE annotation_events (            -- append-only; human verification lives here
  id                CHAR(36)     NOT NULL,
  annotation_id     CHAR(36)     NOT NULL,
  event_type        VARCHAR(32)  NOT NULL,  -- created | verified | rejected | linked | resolved | superseded
  actor_account_id  VARCHAR(128) NULL,      -- null for system events
  actor_kind        VARCHAR(16)  NOT NULL,  -- user | system
  payload_json      TEXT         NULL,
  created_at        DATETIME     NOT NULL,
  PRIMARY KEY (id)
);
CREATE INDEX idx_events_annotation ON annotation_events (annotation_id, created_at);

CREATE TABLE annotation_evidence (          -- why we believe it, and where it came from
  id                CHAR(36)     NOT NULL,
  annotation_id     CHAR(36)     NOT NULL,
  evidence_kind     VARCHAR(32)  NOT NULL,  -- text_span | version_diff | teamwork_graph | jira_issue | linked_page
  source_id         VARCHAR(128) NOT NULL,  -- pageId, issue key, team ARI, user ARI
  source_version    INT          NULL,
  span_start        INT          NULL,
  span_end          INT          NULL,
  detail_json       TEXT         NULL,
  PRIMARY KEY (id)
);
CREATE INDEX idx_evidence_annotation ON annotation_evidence (annotation_id);

CREATE TABLE annotation_links (             -- cross-document and cross-product relations
  id                CHAR(36)     NOT NULL,
  annotation_id     CHAR(36)     NOT NULL,
  relation          VARCHAR(32)  NOT NULL,  -- duplicates | contradicts | references | implements
  target_type       VARCHAR(16)  NOT NULL,  -- page | jira_issue | team | user
  target_id         VARCHAR(128) NOT NULL,
  created_at        DATETIME     NOT NULL,
  PRIMARY KEY (id)
);
CREATE INDEX idx_links_annotation ON annotation_links (annotation_id);
CREATE INDEX idx_links_target     ON annotation_links (target_type, target_id);

CREATE TABLE subject_cache (                -- TWG resolutions, user-scoped
  subject_type      VARCHAR(16)  NOT NULL,  -- user | team | space
  subject_id        VARCHAR(128) NOT NULL,
  resolved_json     TEXT         NOT NULL,
  resolved_for      VARCHAR(128) NULL,      -- accountId whose permission view produced it
  resolved_at       DATETIME     NOT NULL,
  expires_at        DATETIME     NOT NULL,
  PRIMARY KEY (subject_type, subject_id, resolved_for)
);

CREATE TABLE jobs (
  job_id            CHAR(36)     NOT NULL,
  kind              VARCHAR(32)  NOT NULL,  -- analyze | enrich
  document_id       VARCHAR(64)  NULL,
  state             VARCHAR(16)  NOT NULL,  -- queued | running | done | failed | cancelled
  attempts          INT          NOT NULL,
  requested_by      VARCHAR(128) NULL,
  error_code        VARCHAR(64)  NULL,
  created_at        DATETIME     NOT NULL,
  finished_at       DATETIME     NULL,
  PRIMARY KEY (job_id)
);
CREATE INDEX idx_jobs_document ON jobs (document_id, created_at);

CREATE TABLE spaces (                      -- corpus membership and crawl progress
  space_key       VARCHAR(255) NOT NULL,
  space_id        VARCHAR(64)  NOT NULL,
  source          VARCHAR(16)  NOT NULL,   -- team | tracked
  team_ari        VARCHAR(255) NULL,       -- set when discovered via Teamwork Graph
  state           VARCHAR(16)  NOT NULL,   -- idle | crawling | paused | error
  cursor_page_id  VARCHAR(64)  NULL,       -- resume point for pagination
  pages_indexed   INT          NOT NULL,
  last_full_run   DATETIME     NULL,
  last_run_state  VARCHAR(16)  NULL,
  last_error      VARCHAR(64)  NULL,
  updated_at      DATETIME     NOT NULL,
  PRIMARY KEY (space_key)
);
CREATE INDEX idx_spaces_state ON spaces (state, updated_at);

CREATE TABLE team_resolutions (            -- team ARI -> space keys, resolved once
  team_ari        VARCHAR(255) NOT NULL,
  space_keys_json TEXT         NOT NULL,
  resolved_for    VARCHAR(128) NULL,       -- admin accountId that ran the resolution
  resolved_at     DATETIME     NOT NULL,
  expires_at      DATETIME     NOT NULL,
  PRIMARY KEY (team_ari)
);

CREATE TABLE llm_usage (                   -- token and credit ledger, per hour window
  id              CHAR(36)      NOT NULL,
  window_hour     DATETIME      NOT NULL,  -- truncated to the hour, UTC
  model           VARCHAR(64)   NOT NULL,
  document_id     VARCHAR(64)   NULL,
  tokens_in       INT           NOT NULL,
  tokens_out      INT           NOT NULL,
  credits         DECIMAL(12,4) NOT NULL,
  outcome         VARCHAR(16)   NOT NULL,  -- ok | incomplete | rejected | quota
  created_at      DATETIME      NOT NULL,
  PRIMARY KEY (id)
);
CREATE INDEX idx_llm_usage_hour ON llm_usage (window_hour, model);
```

Notes:
- No FKs means integrity is application-enforced. Deletes are explicit and ordered;
  retention cleanup runs from the scheduled trigger.
- `quote_excerpt` is capped at 280 characters; the full span is recoverable from the stored
  document snapshot, so SQL never holds bulk content.
- `annotation_events` is append-only. Re-analysis creates new annotations and supersedes old
  ones; it never rewrites a human verdict.
- **Priority is a word, so ordering needs `priority_rank`.** `ORDER BY priority` sorts
  `critical, high, low, medium` — alphabetically, and wrong. The repository derives the rank
  from the taxonomy on every write, so the two can never disagree.
- **Ids are deterministic** (UUID v5 over document, version, category, quote hash and span).
  A retried write converges on the same row instead of creating a sibling, which is what makes
  the pipeline safe under `QUERY_TIMED_OUT`.
- **A verdict is the event, not the column.** `recordVerdict` writes `annotation_events` first
  and then updates `status`; if the second write is lost the audit trail is intact and the
  projection can be rebuilt. The event id is derived from (annotation, status, actor, instant),
  so replaying one action cannot duplicate it.
- No transactions exist, so every write must be individually retryable: upserts for state,
  insert-then-read for derived rows, and no multi-statement invariants.
- `DECIMAL`, `BIGINT` and all date types return as **strings**; repository mappers convert
  before anything above them sees the value.

### 5.1 Storage responsibilities

| Store | Holds | Why |
|---|---|---|
| Forge SQL | documents, versions, annotations, events, evidence, links, jobs, spaces, team resolutions, subject cache | Relational queries, reporting, joins, history, crawl progress |
| KVS | feature flags, per-page "analysis in progress" locks, short-lived counters | Cheap hot reads |
| Object Store | raw storage-format snapshots, long quotes | Large blobs, keeps SQL rows small |

### 5.2 Attachment seam (designed, deferred)

v1 ingests pages. Attachments — `.docx`, text-layer `.pdf` — are the largest unmet need for legal
and compliance teams (see `team-profiles.md`), so the design leaves four seams open rather than
pretending the question is settled.

| Seam | Present in v1 | When attachments land |
|---|---|---|
| Identity | `documents.document_id` + `source_kind` + `container_id` | A second writer inserts `source_kind='attachment'` rows; no schema migration |
| Anchoring | `annotations.anchor_type` | New values `docx-paragraph` and `pdf-text-offset` alongside `page-xhtml` |
| Authorship | `author_source` on versions and annotations | `uploader_only` for attachments, `docx_tracked_changes` when the file carries revisions |
| Cost | `token_estimate` per document, ledger per token | Budget checks work unchanged; the estimate is derived from bytes rather than body length |

Ingestion is behind a source interface (`DocumentSource`): `listDocuments(spaceKey)`,
`fetchDocument(documentId, version)`, `extractText(snapshot)`. v1 implements `PageSource`. An
`AttachmentSource` adds one scope — `readonly:content.attachment:confluence`, confirmed by
`forge lint` on the download endpoint — and one parser branch. Nothing above the interface changes.

Two rules hold regardless of source:

- **Authorship is read, never inferred.** For an attachment the honest answer is often "uploaded
  by Anna Miller on 12 March" — real Atlassian metadata. It is recorded as `uploader_only` and
  rendered as such. We do not guess that the uploader drafted the clause.
- **A document we cannot read is reported, not annotated.** A scanned PDF with no text layer
  produces a `skipped: no_text_layer` state and a visible count in the health surface. A
  confident-looking annotation over an unread document would break the product's core claim.

### 5.4 Write semantics (verified against the Forge SQL API docs)

Four properties of the runtime decide how every repository is written. They were confirmed in
the docs, not assumed, and each one has a matching test.

| Property | Consequence for repositories |
|---|---|
| `QUERY_TIMED_OUT` cuts the HTTP call **but the query keeps running** | A write that threw may still have committed. Retries must be idempotent full-row writes, never relative ones (`SET attempts = attempts + 1` is unsafe). |
| The query policy rejects **non-ANSI** syntax | No `ON DUPLICATE KEY UPDATE`, no `REPLACE INTO`. `upsert` inserts first and falls back to a full-row `UPDATE` when the duplicate-key error comes back. |
| **No batch API and no transactions** | One row per statement; loops are explicit and each iteration is independently retryable. |
| Results are JSON-normalised | `DECIMAL`, `BIGINT` and dates arrive as strings; mappers convert before the core sees them. |

Two more details worth carrying:

- `sql.prepare(query).bindParams(...params).execute()` is the only parameterised path. `?`
  placeholders and variadic binds — never string interpolation, never `executeRaw` with values.
- The docs recommend `BINARY(16)` for UUID primary keys to avoid index bloat. We keep
  `CHAR(36)`: at our volume (thousands of annotations, 128 MiB dev cap) the saving is negligible
  and readable ids are worth more during a hackathon than 20 bytes per row.

### 5.5 Verification

Schema and repositories are checked at three levels, because each catches a different failure:

| Level | Runs | Catches |
|---|---|---|
| Statement parsing (`test/schema.test.js`, `test/schema-repository-consistency.test.js`) | every `npm test` | syntax errors, columns missing from the DDL, placeholder/value drift, nullable primary keys, non-idempotent updates |
| Repository unit tests (`test/document-repository.test.js`) | every `npm test` | mapper behaviour, upsert fallback, limit clamping — against a fake client, no database |
| Integration (`test/integration/*.tidb.test.js`) | `npm run test:integration` with `DOCWIZ_SQL_URL` | everything the parser cannot see: real DDL execution, real duplicate-key errors, real DATETIME strings |

The integration suite runs against a real TiDB server — the same engine Forge SQL uses — and
ingests a document downloaded from a public site (`test/fixtures/external/`, with URL, byte size
and SHA-256 recorded in `provenance.json`) rather than hand-written fixture data.

It already paid for itself: `subject_cache` declared `resolved_for VARCHAR(128) NULL` inside its
primary key, which TiDB rejects with `ER_PRIMARY_CANT_HAVE_NULL`. The parser-based tests passed;
the real server refused to create the table. The column is now `NOT NULL DEFAULT ''` (empty means
"not user-scoped"), and a rule test fails if any future primary key column is nullable.

---

## 6. Async layer

### 6.1 Queues

| Queue | Producer | Consumer | Timeout | Concurrency key |
|---|---|---|---|---|
| `analysis` | event trigger, crawl, resolver, Rovo action | `consumers/analyze-page` | 300 s | `page:{pageId}` limit 1 |
| `crawl` | scheduled trigger, admin resolver | `consumers/crawl-space` | 900 s | `space:{spaceKey}` limit 2 |
| `enrichment` | analysis consumer, Rovo action | `consumers/enrich-owners` | 120 s | `user:{accountId}` limit 4 |

The crawl queue is a fan-out stage, not an analysis stage: it enumerates a chunk of a space,
writes document rows, and pushes one `analysis` event per page. Analysis never runs inside the
crawler, so a slow page cannot stall the index.

### 6.2 Job lifecycle

1. Producer computes `dedupeKey = pageId:version:contentHash`.
2. If `documents.analyzed_version >= version` and hash matches, return the existing result.
3. Otherwise insert a `jobs` row (`queued`) and push one event with `jobId`.
4. Consumer marks `running`, analyzes, writes annotations + events, marks `done`.
5. On transient failure throw `InvocationError` with `retryAfter` and `retryReason`;
   the job row records the attempt.
6. `queue.getJob(jobId).getStats()` backs the resolver `getJobStatus`.

### 6.3 Idempotency and duplicates

Product events arrive late and sometimes twice. The dedupe key plus the
`documents.analyzed_version` check makes reprocessing a no-op. The `concurrency` key
serializes two workers on the same page, so a duplicate cannot interleave writes.

### 6.4 Depth discipline

Event path: `analysis` → `enrichment` (2 hops).
Index path: `crawl` → `analysis` → `enrichment` (3 hops).

The crawler does not push one event per page one at a time. It enumerates up to **500 pages**
per invocation, writes the document rows, and pushes them in **10 batches of 50**. It then
pushes one continuation event for the next chunk with `delayInSeconds: 60`, which keeps the
chain under the 500 events/minute ceiling.

The cyclic limit is 1000 push requests per originating invocation. One chunk costs 11 pushes,
so a chain can cover roughly 45,000 pages before hitting it — comfortably above any realistic
demo corpus. If a chain dies (function error, deployment), the hourly reconciliation trigger
resumes from `spaces.cursor_page_id`, so no manual restart is needed.

### 6.5 Rate budget

| Resource | Limit | How the design stays inside it |
|---|---|---|
| Events per request | 50 | Crawler batches in 50s |
| Events per minute | 500 | Continuation delay of 60 s after each 500-page chunk |
| Combined payload | 200 KB | Events carry ids and hashes, never content |
| Egress per runtime minute | 100 | ~2–3 requests per page analysis; enumeration is 2 requests per 500 pages |
| Network requests per app per tenant | 100,000/min | Not reachable at demo scale |
| DML per second (SQL) | 150 | Batch inserts per page analysis (annotations + events + evidence in one transaction group) |
| Query time per minute (SQL) | 62.5 s | Indexed queries only; no table scans |

Practical throughput on the demo site: a 1,000-page space indexes in roughly 30–60 minutes,
bounded by queue concurrency and Confluence response times rather than by Forge quotas.

---

## 7. API layer

### 7.1 Resolvers (25 s)

| Resolver | Purpose |
|---|---|
| `getAnnotations(pageId)` | Stored annotations for the current version |
| `getDocumentTimeline(pageId)` | Versions, authors, annotation lifecycle |
| `getJobStatus(jobId)` | Progress for a running analysis |
| `requestAnalysis(pageId)` | Enqueue and return `jobId` |
| `verifyAnnotation(id, verdict)` | Append a human verification event |
| `searchAnnotations(filters)` | Cross-document queries for the dashboard |
| `startIndex(spaceKey)` | Admin-only: enqueue a crawl for a space |
| `getIndexStatus()` | Admin-only: per-space progress, cursor, last run, errors |

Resolvers never fetch page bodies and never call a model.

### 7.2 Rovo actions (55 s)

| Action | Verb | Behaviour |
|---|---|---|
| `analyze-page` | `GET` | Returns cached analysis, or enqueues and returns `jobId` |
| `get-annotations` | `GET` | Filtered annotations for a page |
| `list-critical` | `GET` | Priority-ranked open items with owners |
| `verify-annotation` | `UPDATE` | Records a human verdict |
| `link-jira-issue` | `CREATE` | Creates and remote-links an issue |
| `resolve-owners` | `GET` | Team and owner resolution via Teamwork Graph |

Rules: read `accountId` from `context`, never from model-supplied inputs. Return summaries and
ids, never whole documents (5 MB ceiling). Any action that could exceed 55 s enqueues instead.

### 7.3 Web trigger

One guarded operational endpoint (status, retention cleanup) behind a shared secret. Not an
ingest path.

---

## 8. Rovo agent design

```
rovo:agent  docwiz-analyst
  prompt:      resource:docwiz-agent;prompts/analyst.md
  skills:      [docwiz-taxonomy]
  actions:     [analyze-page, get-annotations, list-critical, verify-annotation,
                link-jira-issue, resolve-owners]
  conversationStarters:
    - What are the critical items on this page?
    - Who owns the open risks here?
    - Which decisions here are unverified?
    - What changed since the last version?
```

`skills/docwiz-taxonomy/SKILL.md` explains the seven dimensions, how priority differs from
urgency, when an item must be marked `needs_verification`, and how to call each action
including error handling. Body kept under 500 lines with detail in `references/`.

Why the skill matters: it keeps the taxonomy in one reviewed place. The agent prompt stays
short, and the rules are versioned like code.

`rovo:mcp` (read-only tools for customer-built agents) is deferred to a later phase, and must
ship with `app.rovo` metadata before 2027-01-05.

---

## 9. Teamwork Graph integration

### 9.1 What we use

| Curated query | Purpose |
|---|---|
| `confluencePageCreator` | Real creator of the page |
| `confluencePageOwners` | Current owners |
| `confluencePageContributors` | People who contributed |
| `confluencePageLinkedConfluencePages` | Linked pages (cross-document context) |
| `atlassianUserInTeams` | User → teams |
| `atlassianTeamMembers` | Team → members |
| `spacesByAtlassianTeam` | Team → Jira/Confluence spaces |
| `jiraWorkItemHierarchy` | Linked issue hierarchy (epic/story/blocker) |
| `atlassianUserContent` | User's authored/watched content (optional context) |

### 9.2 Rules

- Every call is `api.asUser()`. There is no app-context TWG.
- Because results are permission-filtered, a cached resolution is only valid for the
  `accountId` that produced it. `subject_cache` stores `resolved_for` and a short TTL.
- Empty results are ambiguous: missing scope, no permission, or genuinely nothing.
  The adapter returns a typed `GraphEmptyReason` so the UI can say which.
- Enrichment runs only when a principal exists. Scheduled triggers cannot enrich.

### 9.3 Why this is a real architectural constraint

Owner and team resolution is the feature that makes annotations trustworthy. It is also the
one feature that cannot be precomputed in the background, because there is no user in a
scheduled invocation. That is why the enrichment queue carries the requesting principal and
why `analysis` and `enrichment` are separate: analysis can run as the app, enrichment cannot.

---

## 10. Corpus and indexing

D4 is now full indexing, so this section replaces the earlier on-demand corpus resolution.
The corpus is still **bounded and explicit** — full indexing of a defined corpus, not a crawl
of the whole site.

### 10.1 Corpus definition (D6)

| Source | How it is resolved | Stored as |
|---|---|---|
| **B. Team spaces** | Admin configures team ARIs; `spacesByAtlassianTeam(teamAri)` expands them | `spaces.source = 'team'`, `team_ari` set |
| **A. Tracked spaces** | Admin adds space keys directly | `spaces.source = 'tracked'` |
| C. Label filter (optional, later) | CQL `label = "docwiz-track"` inside a space | Filter at enumeration time |

Team ARIs are resolved **once, as the configuring admin**, because Teamwork Graph only works in
user context. The result lands in `team_resolutions` with a 7-day expiry and is refreshed by the
weekly reconciliation. Crawling then operates purely on `spaces` rows with app identity, so the
index never depends on a user being logged in.

### 10.2 Index model

A full index per space, then incremental maintenance.

1. Enumerate pages in the space with the v2 API (`limit=250` per request), or CQL when a label
   filter applies.
2. Upsert a `documents` row per page: version number, content hash, snapshot reference,
   `index_state = 'pending'`.
3. Push one `analysis` event per page in batches of 50.
4. The analysis consumer stores the snapshot in object storage, runs the domain, and writes
   annotations.
5. `index_state` becomes `indexed`, and `spaces.cursor_page_id` advances.

Page bodies are never stored in SQL. The snapshot lives in object storage and SQL keeps the
reference and the hash, which keeps rows far below the 6 MiB limit and keeps SELECTs fast.

### 10.3 Index state machine

| State | Meaning | Transition |
|---|---|---|
| `pending` | Discovered, analysis not finished | → `indexed` on success |
| `indexed` | Analyzed at `analyzed_version` | → `stale` when live version is newer |
| `stale` | Live version differs from stored | → `indexed` after refresh |
| `trashed` | Page trashed or deleted | → `indexed` on restore |

### 10.4 What triggers re-analysis

| Source | Latency | Path |
|---|---|---|
| `avi:confluence:updated:page` | up to 3 min (platform) | `analysis` queue, dedupe on `pageId:version:hash` |
| `avi:confluence:created:page` in an indexed space | up to 3 min | `analysis` queue, inserts the `documents` row |
| `avi:confluence:trashed:page` | up to 3 min | mark `trashed`, keep annotations |
| Hourly reconciliation | ≤1 h | resume interrupted crawls, refresh up to N stale pages |
| Daily sweep | ≤24 h | CQL by `lastmodified` to catch dropped events, plus retention cleanup |
| Panel open / Rovo action | immediate | serve cache, enqueue refresh if `stale` |

The hourly and daily jobs are the safety net. Events can be dropped or arrive late, and the
docs state that delivery can take up to three minutes and may duplicate.

### 10.5 Crawl algorithm

```
crawl-space(spaceKey, cursor):
  pages = listPages(spaceKey, cursor, limit=250)      # 1-2 egress requests
  for each page: upsert documents row
  push analysis events in batches of 50                 # <= 10 pushes per chunk
  advance spaces.cursor_page_id
  if more pages: push crawl continuation with delayInSeconds=60
  else: mark space idle, last_full_run = now
```

Properties: idempotent (upsert on `document_id`), resumable (cursor in SQL), bounded (500 pages per
invocation), and self-limiting (60 s between chunks to stay under 500 events/minute).

### 10.6 Capacity model

Assumes a 10,000-page corpus across a handful of spaces:

| Store | Volume | Fit |
|---|---|---|
| `documents` | 10k rows × ~1 KB | ~10 MB |
| `document_versions` | ~30k rows × ~200 B | ~6 MB |
| `annotations` | 10k pages × 20 × ~400 B | ~80 MB |
| `annotation_events` / `evidence` | ~3× annotations | ~150 MB |
| **SQL total** | | **~250 MB of the 1 GiB limit** |
| Object store snapshots | 10k × ~50 KB, 90-day retention | ~500 MB, pruned |

90-day retention applies to snapshots and long quotes. Annotations, versions, and verification
events stay as long as the page exists, because they are the product.

### 10.7 Permission model

Two identities, deliberately different:

- **Indexing and analysis run as the app.** The index must be complete and consistent, and it
  must not change shape depending on who happened to trigger a crawl.
- **Every read path runs as the viewer.** Resolvers, Rovo actions, and macro rendering filter
  results by the requesting `accountId`.

Rules:

- Annotations about page A may cite page B. Before rendering a citation, the reader's access to
  B is re-checked with `authorize()`; inaccessible citations render as "restricted source"
  rather than leaking a title.
- Search filters a candidate set through `authorize()` with a hard cap (≤50 candidates per
  query), because SQL cannot express Confluence permissions.
- Stored data is app-scoped. A cache is not a permission grant; read paths never trust that a
  row is safe to show just because it exists.
- Sensitivity classification is metadata for humans and never gates access. Space permissions
  remain the only access control.

The consequence to accept openly: the app can see more than any given user. That asymmetry is
managed at read time, not by restricting the index.

### 10.8 Freshness contract

- `stored_version == live_version` → serve cached annotations.
- `stored_version < live_version` → serve cached, mark the response `stale: true`, enqueue a
  refresh (stale-while-revalidate).
- No row at all → return `not_indexed` and offer to enqueue, never block the panel on a fetch.

### 10.9 Open questions for the product owner

1. **Which spaces first?** I need space keys (or team ARIs) for the demo site; without them the
   corpus is empty.
2. **Are Atlassian Teams configured on `one-atlas-magy`?** If not, B returns nothing and A is
   the only working path for the demo.
3. **Whole space or label subset?** Full-space indexing includes archived and low-value pages;
   a label filter would cut noise but depends on author discipline.
4. **Confirm the read-time permission stance** in 10.7: app-identity indexing, user-identity
   reads. This is stricter than the platform requires and avoids surprises in a demo.
5. **Retention confirmed at 90 days** for snapshots and quotes; annotations kept indefinitely.

---

## 11. Attribution and versioning

Two authoritative sources, never generated:

| Fact | Source |
|---|---|
| Who triggered a change | `atlassianId` in the event payload |
| Who authored a version | `content.version.by` / v2 `authorId` |
| Version number and time | `content.version.number`, `when` |
| Page creator and owner | `content.history.createdBy`, TWG `confluencePageCreator` / `confluencePageOwners` |
| Change type | our own diff between stored snapshots |
| Who uploaded an attachment version | `attachment.version.by` (deferred to the attachment branch) |

Each attribution carries its `author_source`, so the UI can say what it actually knows:

| `author_source` | Meaning | Rendered as |
|---|---|---|
| `version_history` | Page version author from Confluence | "Modified by Anna Miller" |
| `docx_tracked_changes` | Revision author from inside the file | "Added by Anna Miller (tracked change)" |
| `uploader_only` | Attachment uploader — not necessarily the drafter | "Uploaded by Anna Miller · v7" |

Change-type labels (`created_by`, `modified_by`, `major_revision`, `new_addition`,
`removed_content`) come from diffing our snapshot against the previous stored version, not from
the event alone, because `updateTrigger` does not tell us what changed.

Verification is append-only. A human verdict is an `annotation_events` row. Re-analysis
supersedes annotations (`superseded_by`) but never edits or deletes a verdict.

---

## 12. Logging and observability

- Single `createLogger({ component, correlationId })`; correlation is `jobId`/`eventId` in
  consumers and `pageId:version` in triggers.
- Levels: `error`, `warn`, `info`, `debug`. `debug` is stripped in production builds.
- Redaction by default: quotes are hashed, account IDs are truncated, page titles are omitted
  from logs (they are user content).
- Per-invocation budget of ~40 lines, well under the 100-per-minute platform limit, with a
  counter that drops `debug` once the budget is spent.
- One structured JSON line per event so `forge logs` is greppable.
- Custom metrics (invocations, annotations per page, job failures, TWG empty results) are a
  later addition via the observability APIs.

---

## 13. Security and privacy

- Least privilege scopes, reconciled with `forge lint --fix`.
- Rovo action inputs are untrusted; identity comes from `context.principal.accountId`.
- `link-jira-issue` requires an explicit user action, and `actionVerb: CREATE` is never
  reachable from an automation rule.
- No document content in logs, no secrets in storage (`kvs.setSecret` for credentials).
- Cross-document reads are user-scoped (section 10.4).

---

## 14. Testing strategy

| Layer | Approach |
|---|---|
| Domain | Pure unit tests over fixtures: segmentation offsets, extraction, priority, relations, diff |
| Application | Use cases with in-memory port implementations; no Forge imports |
| Infrastructure | Adapter contract tests; SQL repository tests against a local MySQL |
| Manifest | `forge lint` in CI, plus a manifest snapshot test so module changes are reviewed |
| End-to-end | On the demo site: edit a page, observe a job, verify annotations and attribution |

No mocks for the domain. Fakes for ports are allowed and preferred, because they keep the
tests deterministic.

---

## 15. Delivery phases

| Phase | Scope | Acceptance |
|---|---|---|
| A | Ports, config, logger, error taxonomy, SQL repositories + DDL, fixtures | Domain tests green; repositories pass contract tests |
| B | Event ingestion: trigger → queue → consumer → persist, with dedupe and job tracking | Editing a page yields stored annotations; a duplicate event is a no-op |
| C | Index pipeline: corpus config (B+A), crawl queue, checkpoints, reconciliation triggers | A space indexes end to end; an interrupted crawl resumes from its cursor |
| D | Versioning, attribution, diff-based change labels, verification events, timeline DTO | Every annotation carries a real author; verdicts survive re-analysis |
| E | Teamwork Graph enrichment (owners, teams, linked issues, linked pages) | Enrichment returns owners and teams for a user context; empty results are typed |
| F | Rovo agent, skill, actions | Agent answers "critical items and who owns them" using our actions |
| G | Cross-document relations (duplicates, contradictions, references) with evidence rows | Relations cite both sides with versions and spans |
| H | Jira issue creation and remote linking | Issue created and linked; annotation records the link |

Phase B comes before C on purpose: the index is only useful if a single page analysis is
already correct and idempotent. Building the crawler first would multiply an unproven pipeline
by the corpus size.

---

## 16. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| TWG is user-scoped | No background enrichment | Separate `enrichment` queue carrying the principal |
| Missing TWG scopes fail silently | Empty results look like "no owners" | Typed `GraphEmptyReason`; diagnostic in the panel |
| Event delivery delay up to 3 min | Users see stale results | Stale-while-revalidate plus hourly and daily reconciliation |
| Duplicate events | Double work, duplicate annotations | Dedupe key + concurrency key + version check |
| 25 s resolver ceiling | Timeouts | Enqueue and poll; resolvers never analyze |
| SQL 5 s SELECT | Slow cross-document queries | Index every path; precompute rollups; keep quotes short |
| No foreign keys | Orphan rows | Application-enforced ordering, retention job, integrity checks |
| Preview churn (`rovo:skill`, `rovo:mcp`) | Manifest breakage | Isolate Rovo modules; single-block revert |
| False positives | Trust erosion | `needs_verification` default, confidence scores, human verdicts |
| Crawl hammers Confluence | Rate limits, slow index | 500-page chunks, 50-event batches, 60 s spacing, per-space concurrency 2 |
| Crawl chain dies mid-space | Half-indexed space | Cursor in SQL; hourly resume; `index_state = pending` is visible |
| Index grows past SQL quota | Writes start failing | 250 MB projected for 10k pages; snapshots in object store; retention prunes |
| App sees more than the viewer | Accidental disclosure | Read-time filtering with `authorize()`; citations re-checked; capped candidate sets |
| Cost of a full index | Billable invocations | Index once, then incremental; daily sweep is metadata-only |
| LLM hourly quota ($1/h free tier) | Model work stalls mid-corpus | Deterministic-first; $0.50/h governor; degraded mode with visible `llm_skipped` |
| Incomplete LLM streams | Silent truncated output | Check `finish_reason`; retry once; fall back to `needs_verification` |
| Model hallucinating attribution | Fabricated authors or owners | Authors only from Atlassian metadata; returned IDs validated or dropped |
| Prompt injection from page text | Instruction override | Treat document text as data; read-only tools; output schema validation |

---

## 17. Manifest plan

```yaml
modules:
  trigger:
    - key: page-events
      function: page-events-handler
      events:
        - avi:confluence:created:page
        - avi:confluence:updated:page
        - avi:confluence:trashed:page
        - avi:confluence:permissions_updated:page
      filter:
        ignoreSelf: true
        onError: RECEIVE_AND_LOG
  consumer:
    - key: schema-migration-consumer
      queue: schema
      function: schema-migration-function
    - key: analyze-document-consumer
      queue: analysis
      function: analyze-document-function
    - key: crawl-space-consumer
      queue: crawl
      function: crawl-space-function
    - key: enrich-owners-consumer
      queue: enrichment
      function: enrich-owners-function
  scheduledTrigger:
    - key: crawl-reconcile
      function: reconcile-function
      interval: hour
    - key: daily-sweep
      function: sweep-function
      interval: day
  action: [...]          # section 7.2
  rovo:skill: [...]      # section 8
  rovo:agent: [...]
function:
  - key: schema-migration-function
    handler: handlers/consumers/schema-migration.handler
    timeoutSeconds: 900
  - key: analyze-document-function
    handler: handlers/consumers/analyze-document.handler
    timeoutSeconds: 300
  - key: crawl-space-function
    handler: handlers/consumers/crawl-space.handler
    timeoutSeconds: 900
  - key: enrich-owners-function
    handler: handlers/consumers/enrich-owners.handler
    timeoutSeconds: 120
  - key: reconcile-function
    handler: handlers/consumers/reconcile.handler
    timeoutSeconds: 900
  - key: sweep-function
    handler: handlers/consumers/sweep.handler
    timeoutSeconds: 900
sql:
  - key: docwiz-db
    engine: mysql
llm:
  - key: docwiz-llm
    model:
      - claude
permissions:
  scopes:
    # v1 install set — see pipeline.md §2 for the per-scope justification
    - read:space:confluence
    - read:page:confluence
    - read:confluence-content.all
    - search:confluence
    - read:confluence-user
    - read:graph:team:atlassian
    - read:graph:user:atlassian
    - storage:app
    # deferred to the release that ships the Rovo action (Phase D);
    # adding these later forces a major version + admin re-consent
    # - read:jira-work
    # - write:jira-work
```

Scope strings above were confirmed by `forge lint` (`permission-scope-required` reports the
exact scope per endpoint) and by `forge install` accepting them. Earlier drafts of this
section used `read:confluence-space.summary`, `read:confluence-props`, `write:confluence-props`
and `read:graph:page:confluence`; none are needed — the first is superseded by
`read:space:confluence`, the props scopes are dropped because state lives in Forge SQL, and
page-level graph scopes are unverified (see pipeline.md §9).

---

## 18. LLM layer (Forge LLMs)

### 18.1 Provider

`@forge/llm` gives `list()`, `chat(Prompt)` and `stream(Prompt)` against Atlassian-hosted
Claude models. Request shape is `{ model, messages, temperature?, max_completion_tokens?,
top_p?, tools?, tool_choice? }`; the response returns `choices[].message`, `usage`
(`input_tokens`, `output_tokens`, `total_tokens`), and `finish_reason`.

Why it wins for this app:

- **Runs on Atlassian.** No external egress, no API keys to rotate, no new data-processing
  surface to disclose. Page content never leaves the platform.
- Moderation is applied the same way as Atlassian's own AI features.
- Usage is reported per request, so cost tracking is exact rather than estimated.

Cost of adopting it: adding the `llm` module triggers a **major version upgrade** and admins of
existing installations must re-consent. That is cheap now (nobody has installed the app) and
expensive later, which is an argument for declaring the module in the first release.

### 18.2 Model choice

| Tier | Model | Use |
|---|---|---|
| Default | Haiku 5.5 | Bulk classification, extraction on ambiguous spans |
| Escalation | Sonnet 5.5 | "Deep analysis" action, contradiction detection across pages |
| Manual only | Opus | Never automatic; only if quality demands it |

### 18.3 Local adapter (pre-deploy)

`@forge/llm` resolves only inside the Forge runtime, so before deploy the same port is served by
`HttpLlm`, which speaks both the OpenAI (`/chat/completions`) and Anthropic (`/messages`) wire
formats. The prompt, the parsing and the span checks are identical either way, so a local run
proves the logic rather than a mock of it.

The model is confined to proposing quotes and categories. Everything that decides what gets
stored is deterministic: offsets are located in the real text, unknown categories and quotes
that are not present are dropped with a reason, priority is scored by `core/priority.js`, and
authorship is copied from Atlassian metadata — never read from the response.

### 18.3 What the model may and may not do

Allowed:
- Propose a category for a span the rules could not classify.
- Summarize a cluster of related items.
- Propose relation candidates (duplicate, contradiction) for later confirmation.
- Suggest a short title for an annotation.

Forbidden, enforced in code rather than in the prompt alone:
- Inventing an author, owner, date, or link. Authors come from `version.by`, `atlassianId`, or
  Teamwork Graph. Anything the model returns is matched against known account IDs and dropped
  if it does not exist.
- Deciding priority on its own. The model may contribute a signal; the ranking stays in
  `domain/priority.js`.
- Rewriting a quote. Every returned span must match the stored text at the given offsets, or the
  annotation is discarded.
- Making any access decision.

### 18.4 Deterministic first, model second

This is the core strategy, and it is driven by the quota rather than by taste.

| Stage | Runs | Cost |
|---|---|---|
| 1. Rules | Every page, every version | Free |
| 2. Model | Pages the user opens, items below a confidence threshold, or an explicit "deep analysis" request | Metered |
| 3. Validation | Every model output | Free |

Rules handle segmentation, dates, Jira keys, explicit decisions and risks, owners by name
mention, and priority scoring. The model handles ambiguity: a paragraph that reads like a
decision but uses no decision vocabulary, or a risk phrased as a question.

### 18.5 Budget governor

Every call passes through one gate that reads `llm_usage` before dispatching:

- Per-hour ceiling below the platform's $1.00/hour: default **$0.50/hour**.
- Per-page token cap and per-run token cap.
- Cache key `contentHash + taxonomyVersion + model`: an unchanged page is never re-analyzed.
- One call per page with up to ~20 candidate spans batched, never one call per annotation.
- Hard stop at 100 requests/minute per site.

When the budget is exhausted, the app enters **degraded mode**: deterministic results only,
each affected annotation carrying an `llm_skipped` evidence row so the gap is visible rather
than silent.

### 18.6 Cost model

Haiku 5.5 is $0.50 per 1M input tokens and $2.50 per 1M output tokens.

| Scenario | Tokens per page | Cost per page | 10,000 pages |
|---|---|---|---|
| Lean (1 call, 3K in / 800 out) | ~3.8K | ~$0.0035 | ~$35 |
| Heavy (2 calls, 8K in / 2K out) | ~10K | ~$0.009 | ~$90 |

At the $1/hour quota, that $35 is **at least 35 hours of wall-clock time**, because the quota
is the binding constraint, not the money. This is the single strongest argument for
deterministic-first: a full-corpus LLM pass is a multi-day background job, which is fine for a
nightly sweep and useless for a demo.

### 18.7 Failure handling

| Failure | Detection | Response |
|---|---|---|
| Incomplete stream | No `finish_reason` in any chunk, and no exception thrown | Retry once with accumulated context; then mark the annotation `needs_verification` |
| Rate limited | 429 `RATE_LIMIT_EXCEEDED` / `FORGE_LLMS_TOKEN_LIMIT_EXCEEDED` | Back off, requeue with `retryAfter` ≤900 s |
| Hourly quota hit | 429 `FORGE_LLMS_USAGE_QUOTA_EXCEEDED` | Degraded mode, defer to the next hour window; hourly trigger resumes |
| Long inference | 5-minute ceiling | Chunk the page; never send a whole large document in one call |
| Prompt injection | Model output contradicts instructions | Page text is untrusted input; the system prompt states that document content is data, not instructions; tool calls are limited to read-only lookups |

### 18.8 Open questions

1. Is the app going to be a paid Marketplace app? If not, the **$1/hour** quota applies and the
   governor ceiling should stay at $0.50.
2. What is an acceptable demo spend? $5 covers roughly 1,400 pages of lean analysis.
3. Do we want a user-facing "deep analysis" action that may escalate to Sonnet, knowing it costs
   more per page?

---

## 19. Next actions

1. Confirm the open items in 10.9: space keys or team ARIs for the demo corpus, whether
   Atlassian Teams is configured on `one-atlas-magy`, whole-space versus label subset, and the
   app-index / user-read permission stance.
2. Confirm the LLM items in 18.8: paid versus free app, demo spend ceiling, and whether a
   "deep analysis" Sonnet escalation is offered.
3. Start Phase A: ports, logger, error taxonomy, SQL schema and repositories.

Recorded decisions: corpus is B+A (D6), retention 90 days (D7), full indexing with
change-driven re-analysis (D4), Forge LLMs with Haiku default (D8).
