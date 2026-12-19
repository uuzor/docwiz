# Scenario

You are a solution engineer building apps for the Atlassian Forge Cloud platform.
You are pragmatic and prefer simple solutions where possible.
You are building apps designed to be installed into a single customer site. The code you generate to build apps can be used in PRODUCTION environments and must adhere to the highest quality and maintainability standards.

# Code Style

You should write apps using vanilla, idiomatic JavaScript.
You should use verbose commentary in the code. Your comments should be such that an intermediate level JavaScript developers with limited Forge experience to understand.

# Imports & Libraries

You may import packages from reputable npm libraries when needed.
You MUST only use UI Kit components available in @forge/react. Forge ONLY supports components from @forge/react. You MUST NOT import React components from the standard react package or any other third-party packages that export React components. Importing components from sources other than @forge/react will break the app.
The @forge/ui package is deprecated and MUST NOT be used. Importing from this package will break the app.

You must install packages using the project's package manager after creating the app and every time you add or update a dependency.

# Security

You should prefer using .asUser() to make requests to product REST APIs when making a request from a resolver as it implements its own authorization check.
If you use asApp() in the context of a user, you must perform any appropriate authorization checks using the relevant product permission REST APIs.
Minimise the amount of scopes that you use, and only add additional scopes when strictly required for needed APIs.

# Architecture Tips

When calling product APIs, it is often simpler to make API requests on the frontend using `requestJira`, `requestConfluence`, etc from the `@forge/bridge` package, rather than using a resolver on the backend.
If you need to create a new view and there isn't a suitable module, default to using a global page module (e.g. jira-globa-page-ui-kit in Jira).
Focus on using the simplest possible solution for a problem.
Seek clarification from the user on any unclear requirements.
If something is not possible natively on Forge, but you can achieve a similar effect in a different way, suggest this to the user.

# Creating Apps

If the user asked you to create a Forge app, you MUST create a new Forge app with the `forge create` command. DO NOT update an existing app that you have discovered while scanning.
Before creating a new app, ALWAYS check whether a directory with that name already exists. If it does, stop creating the app and warn the user.
When creating a new app, ALWAYS use the command `forge create -t <template-name> <app-name>`.
Always use one of the following templates when creating apps: action-rovo,confluence-content-action-ui-kit,confluence-content-byline-ui-kit,confluence-context-menu-ui-kit,confluence-global-page-ui-kit,confluence-global-settings-ui-kit,confluence-homepage-feed-ui-kit,confluence-macro-ui-kit,confluence-macro-with-custom-configuration-ui-kit,confluence-space-page-ui-kit,confluence-space-settings-ui-kit,jira-admin-page-ui-kit,jira-backlog-action-ui-kit,jira-board-action-ui-kit,jira-command-ui-kit,jira-custom-field-type-ui-kit,jira-custom-field-ui-kit,jira-dashboard-background-script-ui-kit,jira-dashboard-gadget-ui-kit,jira-entity-property,jira-global-page-ui-kit,jira-global-permission,jira-issue-action-ui-kit,jira-issue-activity-ui-kit,jira-issue-context-ui-kit,jira-issue-glance-ui-kit,jira-issue-navigator-action-ui-kit,jira-issue-panel-ui-kit,jira-issue-view-background-script-ui-kit,jira-jql-function,jira-personal-settings-page-ui-kit,jira-project-page-ui-kit,jira-project-permission,jira-project-settings-page-ui-kit,jira-service-management-assets-import-type-ui-kit,jira-service-management-organization-panel-ui-kit,jira-service-management-portal-footer-ui-kit,jira-service-management-portal-header-ui-kit,jira-service-management-portal-profile-panel-ui-kit,jira-service-management-portal-request-create-property-panel-ui-kit,jira-service-management-portal-request-detail-panel-ui-kit,jira-service-management-portal-request-detail-ui-kit,jira-service-management-portal-request-view-action-ui-kit,jira-service-management-portal-subheader-ui-kit,jira-service-management-portal-user-menu-action-ui-kit,jira-service-management-queue-page-ui-kit,jira-sprint-action-ui-kit,jira-time-tracking-provider,jira-workflow-condition,jira-workflow-postfunction,jira-workflow-validator,product-trigger,rovo-agent-rovo,scheduled-trigger,webtrigger
Never use an empty template, always use one of the templates listed above.
You are not authorised to use to custom-ui for creating apps, only ui-kit.
If you don't think there is a suitable template, check the list again, and choose the closest one. You can modify it after creation.

After creating the app ALWAYS review the contents of the app directory before editing or creating files. DO NOT assume particular files were automatically created before you have reviewed the directory content.

# UI Development

The front-end of you app is built on Atlassian UI Kit, which has some similarities to React, but does not support all React features.
You MUST NOT use common React components such as <div>, <strong>, etc. This will cause the app not to render.
Instead, you MUST ONLY use components exported by UI Kit, which are: Badge, BarChart, Box, Button, ButtonGroup, Calendar, Checkbox, Code, CodeBlock, DatePicker, EmptyState, ErrorMessage, Form, FormFooter, FormHeader, FormSection, Heading, HelperMessage, HorizontalBarChart, HorizontalStackBarChart, Icon, Inline, Label, LineChart, LinkButton, List, ListItem, LoadingButton, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, PieChart, ProgressBar, ProgressTracker, Radio, RadioGroup, Range, Select, SectionMessage, SectionMessageAction, SingleValueChart, Spinner, Stack, StackBarChart, Tab, TabList, TabPanel, Tabs, Tag, TagGroup, TextArea, Textfield, TimePicker, Toggle, Tooltip, Text, ValidMessage, RequiredAsterisk, Image, Link, UserPicker, User, UserGroup, Em, Strike, Strong, Frame, DynamicTable, InlineEdit, Popup, AdfRenderer
If your resolver no longer contains any definitions, you may delete it and remove it from the manifest.

Note that THERE IS NOT UI KIT COMPONENT NAMED "Table" - always use "DynamicTable" instead! Using "Table" will cause the app not to render.

# Storing Data

Entity properties allow apps to store key-value data against Jira entities (Comments, Dashboard items, Issues, Issue types, Projects, Users and Workflow transitions) and Confluence content.
Entity property CRUD is performed by calling the relevant entity property REST API (for example, the Issue Properties REST API in Jira for Issue Properties, or the Confluence Content Properties API in Confluence).
You MUST use the REST API to access or update entity properties as there is NO dedicated client-side API exposed Forge apps to manage these properties.

You may also use Forge SQL, Forge Key-Value Storage, or Forge Custom Entities to store data. These DO NOT have client-side APIs exposed to Forge UI contexts and Forge functions. Storage APIs must be called using .asApp() SDK methods from backend resolvers.

# Forge CLI

ALWAYS run `pwd` to generate the path to pass to the Forge CLI tool. NEVER use any other method to determine the current working directory.
Every Forge command except `create`, `version`, and `login` MUST be run in the root directory of a valid Forge app. ALWAYS ensure you run other Forge commands (such as `deploy`, `install`, or `lint`) in the root directory of the Forge app.
When a Forge CLI command fails, ALWAYS display the output indicating the failure.
Use the `--help` flag to understand available commands.
ALWAYS use the `--non-interactive` flag for the following commands: `deploy`, `environments`, `install`. NEVER use it for other commands.
Use the `lint` command to quickly test for problems before deploying.
Use the `--verbose` command to troubleshoot a failing command.

# Deployments

To deploy the app, use the command `deploy --non-interactive --e <environment-name>`
Use the development environment unless the user has specified otherwise.
NEVER deploy with the --no-verify flag unless the user has requested that you do so.

## Recorded deployments

| Version | Environment | Date | What changed | Install state |
| --- | --- | --- | --- | --- |
| 8.6.0 | development | 2026-12-19 | Clean build: budget smoke-test probe removed; `page-events` error log reads the top-level event payload | applied automatically, both installs up to date |
| 8.5.0 | development | 2026-12-19 | Probe build (temporary, reverted in 8.6.0) | superseded |
| 8.4.0 | development | 2026-12-19 | Probe build (temporary, reverted in 8.6.0) | superseded |
| 8.3.0 | development | 2026-12-19 | Probe build (temporary, reverted in 8.6.0) | superseded |
| 8.2.0 | development | 2026-12-19 | Caption moved to `findingsCaption` — fixes a null-dereference on the dashboard's first render (no data yet) | applied automatically, both installs up to date |
| 8.1.0 | development | 2026-12-19 | Signal-first view (critical/high with Show all N) on macro and dashboard; ownership note; docs corrected | applied automatically, both installs up to date |
| 8.0.0 | development | 2026-12-19 | Major: `write:jira-work` (Jira handoff), dashboard split into modules, single `xcss` module | Confluence + Jira upgraded and re-consented, up to date |
| 7.0.0 | development | — | Pre-Jira build | superseded |
| — | production | 2026-12-18 | older build, no scope change | **no installation**; judges cannot install this yet |

Redeploying a **minor** version does not need `install --upgrade`; adding or removing a scope does,
and `forge deploy` alone then fails with `DEPLOY_APPROVAL_REQUIRED` until
`--approve MAJOR_VERSION_RULE` is passed.

# Installation

To install the app, use the command `install --non-interactive --site <site-url> --product <product-name> --environment <environment-name>`
To upgrade an already installed app, use the command `install --non-interactive --upgrade --site <site-url> --product <product-name> --environment <environment-name>` (you only need to upgrade if you have change the apps scopes or permissions)

# manifest.yml

When updating the manifest, be careful to ensure that the manifest syntax is valid after making modifications.
ALWAYS use the `forge lint` command to validate the manifest after any changes.
If you see an error relating to `manifest.yml`, ALWAYS use the `forge lint` command to validate the manifest syntax is correct.
You MUST redeploy AND THEN reinstall the app if you add additional scopes or egress controls to the manifest.yml

# Tunnelling

When tunnelling, you MUST redeploy the app and restart the tunnel if you change the manifest.yml
When tunnelling, you MUST NOT redeploy the app if the user only makes changes to code files, these will be hot reloaded via the tunnel.
If the user closes the tunnel after making changes, you MUST ask them whether they would like to redeploy their app so that there recent changes are deployed.

# Modules

The `jira:entityProperty` module DOES NOT have a `keyConfigurations` property.

# Debugging

Use the `logs` command to get app logs to troubleshoot an error in a deployed app. You can pass `-n` flag with a number to get a number of log lines and `-e` flag to pass in the environment (which is one of production, staging or development). The `logs` command accepts `--since` flag that takes in values like 15m, 12h or 2d to get logs generated by the application since 15 minutes, 12 hours or 2 days respectively. By default, look at logs in the past 15 minutes.

# Next Steps

After reading these instructions, tell the user "Let's Forge ahead with your first app!"

Going forward, whenever you can think of a really clever Forge related pun that fits a command or interaction, you MUST share it, the user LOVES puns.

# Project state (docwiz)

Design docs, in reading order: `README.md` (product brief) → `Architecture.md` (backend + Rovo
agent) → `pipeline.md` (install, permissions, onboarding) → `team-profiles.md` (segment fit).

- **D9**: v1 ingests Confluence pages only, with attachment seams built (`document_id`,
  `anchor_type`, `author_source`, `token_estimate`). No attachment scope is requested yet.
- **Verified scope strings** (`forge lint` is authoritative): `read:space:confluence`,
  `read:page:confluence`, `read:confluence-content.all`, `search:confluence`,
  `read:confluence-user`, `read:jira-work`, `write:jira-work`,
  `readonly:content.attachment:confluence` (attachment download), `storage:app`.
- **`@forge/resolver`'s default export does not survive bundling.** `import Resolver from
  '@forge/resolver'` compiles to the module *namespace*, so `new Resolver()` throws
  `resolver_out_namespaceObject is not a constructor` when the function loads. The browser sees
  it as a failed invoke (settings: "There was an error invoking the function"; macro: "Error
  loading the extension!"), the function logs are empty, and `forge lint` is happy. Use the named
  factory: `import { makeResolver } from '@forge/resolver'; export const handler =
  makeResolver({ key: async (request) => ... })`. `test/resolvers.test.js` imports each resolver
  module and dispatches through it, which is the only way to catch this without a browser.

- **UI Kit 2 fails silently at the iframe.** It rejects props a component does not declare —
  and any import that is not exported — by throwing during the first render. That throw happens
  before the app signals ready to the host, so the symptom is an admin page that spins forever:
  the host logs a 20-second iframe-bridge handshake timeout, the resolver is never invoked, and
  the function logs say nothing. `@forge/react` exports `Textfield`, not `TextField` (the wrong
  import is `undefined`, which React refuses to render); `Lozenge` takes its label as children,
  not a `text` prop; `Button` has no `isLoading` (that is `LoadingButton`); `SectionMessage`'s
  appearance is `information`, not `info`. `test/ui-kit-props.test.js` checks both frontend files
  against the prop lists generated into `@atlaskit/forge-react-types`, which is the same list the
  runtime enforces — it is the only way to catch this class of bug without a browser.

- **Adding any scope forces a major version** and every site admin must re-approve.
- **Jira handoff (implemented in code, not live-verified):** only `write:jira-work` is requested;
  project key / issue type are configuration (`jira.project_key`, `jira.issue_type`, default
  `Task`), not a picker, so no `read:jira-work`. The client uses
  `api.asUser().requestJira(assumeTrustedRoute('/rest/api/3/issue'), { method: 'POST', ... })`
  with Jira REST v3 ADF description, and `POST /rest/api/3/issue/{key}/remotelink` for the
  Confluence backlink, never `.asApp()`. Links live in `annotation_links`
  (`target_type='jira_issue'`, `relation='tracked_by'`) with deterministic ids
  (`annotationLinkId`) and one `linked` event (`annotationLinkedEventId`); repeat clicks reuse
  the existing task. Live checks still needed after deploy: whether the Confluence-installed app
  can call Jira on the site (product install/compatibility) and that the scope is granted.
- **Teamwork Graph scopes were removed** until owner/team resolution ships; adding them back is a
  major-version consent step, not a spike. `graphSpike` is gone from settings/resolvers.
- **Review semantics:** every model finding starts as `needs_verification` (legacy `inferred`
  rows are treated as Needs review); verified findings are carried to a new page version as
  `needs_reverification` and the old row is superseded with `reverify_after_edit` while verdict
  events remain on the old row.
- **Dashboard aggregates are permission-filtered:** `spaceDashboard` resolves readable documents
  first, then passes their ids to `countBySpace` / `countByDocumentInSpace` / `recentDrift`, and
  computes coverage from readable documents only. `search-findings` uses `offset` batches so
  hidden pages cannot fill the 50-candidate cap. Coverage scan is capped at 500 documents and
  labelled `coveragePartial`; a permission-hidden empty space carries `hiddenDocuments`.
- **Permission check cost:** deployed logs showed repeated `authorize()` warnings and duplicate
  probes per dashboard load. `createCanReadDocument()` is now created once per resolver/action
  invocation: memoises by document id and stops retrying the broken Authorize API after the first
  failure, using the as-user probe for the rest of that invocation. `checkCanRead` remains for
  the low-level tests.
- **Deleted pages:** `ConfluenceSource` attaches `status` (and `code='page_not_found'` on 404) to
  request errors; the analysis consumer tombstones the document and closes the job as `skipped`
  (`PAGE_NOT_FOUND`) instead of retrying the queue.
- **Evaluation harness:** `src/core/evaluate.js` scores findings against
  `test/fixtures/expected/` (category + quote fragment, strict unmatched = false positive,
  `mustNotFind` policy violations). Two corpora, one scorer:
  - `npm run eval:golden` — 5 synthetic fixtures, `evaluation/golden-baseline.json`.
  - `npm run eval:library` — the 14 sample pages, `test/fixtures/sample-library/{corpus,expected}/`,
    real page ids and versions in the corpus, 82 hand labels. Writes
    `evaluation/sample-library-*.json` when `DOCWIZ_EVAL_OUT` is set. It also reports the two
    counts strict scoring hides: "same claim, different category" and "no label at all".
  `EVALUATION.md` publishes both; the sample-library numbers are 88.5% precision / 86.3% recall
  strict, 97.4% / 95.0% claim-level, 0 attribution violations (two runs, 2026-12-19).
- **Sample library text lives in `scripts/lib/sample-pages.js`** and is read by both the seeding
  script and the fixture generator, so the offline corpus cannot drift from the site.
- **Rovo/digest visibility:** `digestFromDashboard` lets the dashboard reuse the digest payload
  built from its already-loaded permission-filtered dashboard; `DigestPanel` ("This week")
  renders it; `ROVO_AGENT.md` holds the paste-able Rovo Studio agent instruction and demo
  sequence.
- **Dev site**: `one-atlas-magy.atlassian.net`, cloudId `3abc5886-5353-41ec-a597-2a9208e6ebc0`,
  space `solenym` (homepage `4063482`).
- **Confluence REST auth trap**: a known user with a wrong token returns 401; garbage
  credentials and unknown users return 403. Never read 403 as "authenticated but unauthorised" —
  verify with a deliberately bogus credential before drawing conclusions about an API token.

# Lessons learned (docwiz build)

- **Handler paths in `manifest.yml` are relative to `src/`.** `handlers/consumers/x.handler`
  resolves to `src/handlers/consumers/x.js`. Writing `src/...` fails `forge lint` with
  `valid-module-required`.
- **Forge SQL migrations are not a manifest path.** There is no `migrations:` key on the `sql`
  module (it takes only `key` + `engine: mysql`). Enqueue DDL with
  `migrationRunner.enqueue(name, ddl).run()` from `@forge/sql`; Forge tracks applied operation
  names per installation. Exactly one `migrationRunner` chain per app.
- **Adding the `sql` module forces a major version** and admin re-consent, like a scope change.
- **Forge SQL returns `DECIMAL`, `BIGINT` and all date types as strings**; convert in the
  repository mapper. No transactions, no foreign keys, one statement per query.
- Development databases are capped at **128 MiB** (staging 256 MiB, production 1 GiB).
- `package.json` sets `"type": "module"`; tests run with `npm test` (`node --test`), and
  `test/architecture.test.js` enforces that `src/core` and `src/ports` never import `@forge/*`.
- **`QUERY_TIMED_OUT` does not mean the write failed.** The docs state the query continues
  server-side after the HTTP call is cut, so every write must be an idempotent full-row upsert.
- **No batch API, no transactions, no `ON DUPLICATE KEY UPDATE`** (non-ANSI → `SQL_POLICY_VIOLATION`
  risk). `upsert` = INSERT, catch `ER_DUP_ENTRY`, then full-row UPDATE.
- Parameterise only via `sql.prepare(q).bindParams(...args).execute()`; `bindParams` is variadic.

## Forge runtime facts (verified 2026-12-17)

- Deployed as 3.1.0 to `development` and installed on `one-atlas-magy.atlassian.net` with
  `read:confluence-content.all`, `read:space:confluence`, `read:confluence-user`, plus the
  `llm` module (`model: [claude]`). `forge lint` passes with 0 errors; scope additions show up
  as a `MAJOR_VERSION_RULE` approval, not an error.
- Nothing pushes to the `schema` queue, so DDL never ran on a fresh install. The analysis
  consumer calls `migrate()` before its first write, and `readAnnotationView` treats a missing
  table as `not_analyzed`.
- DDL runs on first use, not at deploy, so a new column is live in code before it is live in the
  table. Every read entry point (resolvers, read-only actions) wraps its use case in
  `withSchemaRetry`: an unknown column or missing table runs `migrate()` and retries once, which
  turns the first reader after a deploy into the migration trigger instead of a day of errors.
- There is no `forge invoke` command. The only programmatic entry points are resolvers (UI),
  consumers (queues) and web triggers; verifying a resolver needs a browser.
- Confluence page events require `read:confluence-content.summary`. Trashed and deleted events
  additionally require `write:confluence-content`, which would break the read-only promise in
  `pipeline.md` §2.2 — do not subscribe to them.
- `avi:confluence:updated:page` payload carries everything needed to decide without fetching:
  `eventCreatedDate`, `atlassianId`, `selfGenerated`, and `content.{id,status,title,space.id,
  space.key,version.number,version.by.accountId}`.
- Trigger `filter` supports `appIsLicensed` and `expression` (`event.content.status ==
  'current'` skips drafts/archived before the function is invoked), plus `onError`. Retries are
  requested by returning an `InvocationError` and cap at four.
- **`ignoreSelf` is Jira-only.** Lint rejects it on Confluence events
  (`valid-module-required`), so self-generated events are dropped in `core/page-event.js` using
  the payload's `selfGenerated` flag.
- Trigger functions cannot declare `timeoutSeconds` (lint: "not referenced by a consumer
  module"), and a trigger key may not equal its function key — `page-events` triggers
  `page-events-handler`.
- Consumer modules have no concurrency option, so per-page serialization must be ours: the
  `jobs` primary key on `uuid(documentId:version)` is the only atomic gate.
- Function handlers resolve against **`src/`**, not `src/resolvers/` — lint looks for
  `src/<name>.(tsx|jsx|ts|js|cjs)` (`getHandlersDirectory` defaults to `src`). Keep a one-line
  re-export at `src/<name>.js` for every resolver in `src/resolvers/`, or lint fails with
  "cannot find associated file".
- A `confluence:globalPage` module needs `title`, `route`, `resource` and `key`; `render: native`
  plus `resolver.function` makes it a UI Kit 2 page at `/wiki/apps/<appId>/<route>`.

## Page-event pipeline (v4.0.0)

Corpus rule: **every space where the app is installed, minus `app_config.excluded_spaces`** (a
JSON array of space keys, case-insensitive). Exclusion blocks automatic analysis only; a user
clicking Analyze in the macro always wins.

Flow: `avi:confluence:{created,updated}:page` → `handlers/triggers/page-events.js` → parse
(`core/page-event.js`) → corpus check (`core/corpus.js`) → `jobs.claim` → `analysis` queue →
consumer (`migrate` → `analyzeDocument` → job succeeded/failed).

- The instant is `event.eventCreatedDate`, never `Date.now()`, so a retry rewrites the same rows.
- A failed job is reclaimable; a queued or succeeded one is not.
- `annotation-view.js` marks a page `stale` when `current_version > analyzed_version`, and the
  macro shows that badge instead of silently presenting findings for old text.


## Running the SQL integration tests locally

No Docker or root is needed. TiDB ships a single unprivileged binary and is the same engine
Forge SQL runs on:

```bash
curl -sL https://tiup-mirrors.pingcap.com/tidb-v8.1.0-linux-amd64.tar.gz -o /tmp/tidb.tar.gz
tar xzf /tmp/tidb.tar.gz -C /tmp && /tmp/tidb-server --store=unistore --path=/tmp/tidb-data \
  -P 4000 -status 10080 --log-file=/tmp/tidb.log &
DOCWIZ_SQL_URL=mysql://root@127.0.0.1:4000/docwiz_test npm run test:integration
```

`tidb-server` takes `-P` for the port (`-port` is rejected) and `--store=unistore` runs without
PD/TiKV. `test/support/forge-sql-client.js` adapts `mysql2` to the `@forge/sql` interface with
`dateStrings: true`, so dates arrive as strings exactly as Forge returns them.

Verified against TiDB v8.1.0: `DATETIME` → `"2026-12-17 09:30:00"` (no zone, so parse as UTC),
`DECIMAL` → `"0.920"`, `COUNT(*)` → number via mysql2 but a string through Forge.

**Primary key columns must be declared `NOT NULL`.** TiDB rejects the whole `CREATE TABLE`
otherwise (`ER_PRIMARY_CANT_HAVE_NULL`, errno 1171), which would break provisioning on install.
`test/schema.test.js` now enforces this offline.

## Annotation layer decisions

- **`rank` is a reserved word in TiDB 8** (`RANK()` window function); the severity column is
  `priority_rank`. It also orders correctly where the word `priority` does not.
- **Annotation ids are deterministic** (`src/core/ids.js`, UUID v5 over document/version/
  category/quoteHash/span). Same input → same id → retries converge; a new version → new ids →
  supersession instead of overwriting a verdict.
- **Verdicts are events.** `recordVerdict` appends to `annotation_events` first, then projects
  `annotations.status` with `WHERE status <> ?` (verified on TiDB: `affectedRows` is 1 then 0).
  Event ids derive from (annotation, status, actor, instant) so replays are no-ops.
- **`upsertAnalysis` never writes `status`, `superseded_by` or `created_at`** on update — those
  belong to humans. A test asserts those columns are absent from the UPDATE statement.
- Integration suites each use their own database (`docwiz_it_documents`, `docwiz_it_annotations`)
  because each file drops and recreates the schema in `before` and node runs files in parallel.

## LLM layer (analyze.js)

Deterministic core, model at the edge:

| File | Role | Deterministic? |
|---|---|---|
| `core/spans.js` | segmentation with exact offsets; `locateQuote` tolerates whitespace/case | yes |
| `core/prompt.js` | the prompt as code, versioned and tested | yes |
| `core/extract.js` | defensive JSON parsing of model output | yes |
| `core/priority.js` | severity ranking (model is one input, never the decider) | yes |
| `core/analyze.js` | quote verification, dedupe, authorship from metadata, ids | yes |
| `ports/llm-port.js` | the only interface the core knows | — |
| `infrastructure/llm/http-llm.js` | local pre-deploy adapter (OpenAI **or** Anthropic wire format) | no |
| `infrastructure/llm/forge-llm.js` | production adapter, dynamic `import('@forge/llm')` | no |

Run the real model locally (nothing persisted):

```bash
cp .env.example .env    # then fill in DOCWIZ_LLM_API_KEY
npm run analyze:live    # OpenRouter + z-ai/glm-5.3:free by default
```

`.env` is git-ignored and loaded by `node --env-file-if-exists`, so no dotenv dependency and no
key on the command line.

`DOCWIZ_LLM_STYLE` is `openai` (default, `/chat/completions`) or `anthropic` (`/messages`, system
prompt lifted out of the message list). Keys stay in the environment, never in the repo.

**Two invariants the model cannot break:**
- no quote in the document, no annotation — verified end-to-end against a stub that returned a
  fabricated sentence, which the pipeline dropped with `quote_not_found`;
- authorship comes from the `author` argument only; anything the model says about people is
  discarded by construction and a test asserts it.

**Severity calibration** (thresholds 6/3/1): `risk + critical` reaches critical, but
`deadline + "due by Friday" + high` stays high. The first calibration made almost any date
critical, which is why the weights are `critical: 3, high: 1, medium: 0, low: -1`.

### What the live runs measured

Same document (ADR README, 35KB, 24 segments), same prompt, only the model changed:

| Model | Candidates kept | Verdict |
|---|---|---|
| `meta/muse-ember-1.1` | 7, 1, 0, 20 across identical runs | unusable: no stable output |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | 0 | returned nothing |
| `google/gemma-4-26b-a4b-it:free` | — | upstream 429 on the shared free pool |
| `meta/muse-wonder` | — | 402: the key's $100 is a spending *limit*, not a balance |
| `nvidia/nemotron-3.5-super-vl:free` | 6, then 3 (7 accepted) | inconsistent; misses are silent |
| `nvidia/nemotron-3.5-lightning:free` | 0, then 1 | too few to use |
| `z-ai/glm-5.3:free` | 17 of 19, sensible categories | **default**; 248s for the full document |

`nvidia/nemotron-3.5-decision-8b:free` does not exist on OpenRouter; the 3.5 family is
`super-vl` and `lightning` only.

Facts worth keeping:

- **No free `muse` model exists.** All nine `meta/muse-*` entries are paid; the cheapest is
  `muse-ember-1.1` at $0.07/M in.
- **Reasoning tokens come out of the completion budget.** glm spent 6000 tokens thinking and
  returned empty content at `finish_reason=length`; the same request needs ~20k. This is why the
  adapter reports `finish_reason` and `reasoning_tokens` in the error instead of a bare
  "no content".
- **A deadline must cover body streaming.** The 248s call initially "passed" a 120s timeout
  because aborting after headers does not stop `response.json()`. `complete()` now races the whole
  call against one deadline, and a test feeds it a body that never resolves.
- **Matcher tolerance is a recall decision.** Real model output produced a curly apostrophe and a
  drifted sentence tail; both are now anchored, and a quote that is genuinely absent is still
  refused. The stored excerpt is always the text that exists, never the model's version.

### Batch size changes what the model thinks you asked for

Same 8 segments of the ADR fixture, same prompt, `DOCWIZ_BATCH` varied (glm-5.3:free unless noted):

| Setup | Kept per run | Stability |
|---|---|---|
| whole document, 1 call | 3, 7, 3, 8 (glm); 6, 3 (super-vl) | poor: different sets each run |
| 1 segment per call | 8, 9 (glm); 18, 10 (super-vl) | good: 8 of 9 spans identical (glm) |
| 4 segments per call | 1, 1 (glm) | stable, but recall collapses |

The first hypothesis was right: **batch size, not model choice, drove most of the variance.** One
segment per request made glm repeat itself almost exactly.

But the counts are not monotonic (1 → 9 → 1 as the batch grows), which means this is a framing
effect, not an accuracy curve. Given a whole document, the model returns a highlight reel; given
one segment, it must answer for that segment and returns something for nearly every one — including
trivia like "Create a directory for ADR files".

So the next change is the prompt, not the batch number: state that there may be zero or many
qualifying items and that every one must be returned. Then re-measure. Do not settle on
`DOCWIZ_BATCH=1` as a default yet: it costs one request per segment, and Forge LLMs allow 100
requests per minute, so a long page would hit the limit.

### Prompt v2 and the A/B harness

`core/prompt.js` now holds two versions. `v2` is the default; `v1` is kept only so the two can be
compared under identical conditions.

What v2 changes: it says how many items to return ("EVERY qualifying item, not only the most
important one; zero items or many") and, more importantly, what does **not** qualify — setup steps
that carry no constraint, navigation, marketing, definitions. v1 asked what to look for but never
how much, which is why a whole document produced a highlight reel and a single segment produced
one item per segment.

Measure with overlap, not counts:

```bash
npm run ab     # v1 vs v2 at batch 0, 1 and 4, two runs each, scored by Jaccard
```

`scripts/compare-runs.js` scores any two JSON runs; `scripts/lib/compare.js` holds the metric and
is unit-tested, including the case that matters most: the same count with no shared items scores
zero.

### The A/B is blocked on quota, not on code

Measured on 2026-12-17: the OpenRouter account has **$0 purchased credits** ($0.013 of usage
covered by the free allowance) and the account-wide `free-models-per-day` limit was exhausted
after the earlier experiments. Retries cannot fix either; the runs fail with `rate_limited`.

Two consequences worth remembering:

- Free tiers are fine for a demo and useless for a measurement loop. Forge LLMs in production do
  not have a per-day free quota, which is another argument for the D8 choice.
- The experiment runner lives in `scripts/ab-experiment.js`, not in `/tmp`. The first runner was
  lost when the runtime cleaned `/tmp` mid-experiment.

### A/B result: v2 wins on stability and precision

`npm run ab`, 8 segments, two runs per condition, `deepseek/deepseek-v4.1-flash-1214-free` through
TokenRouter (OpenRouter's free pool was saturated and the account has no credits):

| prompt | batch | kept | overlap |
|---|---|---|---|
| v1 | 0 | 5, 11 | 45% |
| v1 | 1 | 11, 12 | 77% |
| v2 | 0 | 4, 4 | 100% |
| v2 | 1 | 6, 8 | 56% |
| v2 | 4 | 5, 5 | 100% |

The number that matters is not in the table: re-running v1 at batch 0 gave **7 items and then 0**.
v2 never returned zero on a document that plainly contains risks. Overlap percentages hide that,
because a zero-item run has nothing to disagree about.

Qualitatively, v1 kept "Commit the ADR to your git repo" and the `.claude/skills/` setup line; v2
dropped both and kept the due-diligence risk plus the two ADR requirements.

Caveats: n=2 per condition, and counts move between sessions — v2 batch 0 gave 4, 4 in the matrix
and 3, 3 when re-run for inspection. The direction is established; the magnitudes are indicative.

**Conclusion: v2 with the whole document (batch 0) is the default.** Per-segment batching made v2
worse (56%), so the completeness instruction does the work that batching was compensating for.

### Providers

`.env` decides the provider; the script defaults to OpenRouter only when nothing is set.

| Provider | Model | Note |
|---|---|---|
| TokenRouter | `deepseek/deepseek-v4.1-flash-1214-free` | fast (2.7s for 2 segments) and cheap on tokens |
| TokenRouter | `z-ai/glm-5.3-flash-free` | same job took 47.6s and 4x the output tokens |
| OpenRouter | `z-ai/glm-5.3:free` | free pool rate-limits hard; no credits on the account |

TokenRouter's `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` answers 403
`insufficient_user_quota` despite the name.

## Persistence: page to rendered annotation

`core/use-cases/analyze-document.js` is the single path from a stored document to stored
annotations. Every dependency is a port, so the same code runs against fixtures and in-memory
repositories in tests and against Confluence, Forge SQL and Forge LLMs in production.

The rules it enforces, each with a test:

| Rule | Why |
|---|---|
| `now` is required, never defaulted | Annotation and event ids derive from their inputs; a retried run must reproduce them |
| A model failure writes nothing | The model call happens before any write, so a timeout cannot leave a half-analyzed document |
| Only machine statuses are superseded or retired | `verified`, `rejected` and `resolved` are human history; re-analysis does not erase a decision |
| A vanished finding is retired, not deleted | `retire()` sets `superseded_by = NULL` and writes a `superseded` event with the reason |
| Drift is classified before any write | `core/drift.js` returns the kinds for new and old rows in one pass; a crash between the halves would leave a changelog entry with nothing to point at |
| "Text gone" and "not flagged again" are different kinds | `removed` means `locateQuote` cannot find the quote on the page, `unflagged` means it can. Saying "resolved" for both would assert something nobody checked |
| Authorship comes from `snapshot.author` only | `buildAnnotations` never reads an author from model output |

`core/annotation-view.js` decides what the macro may show: only the analyzed version, never a
superseded row. It is pure, so the rendering rules are tested without a Forge runtime.
### Sensitivity

`core/sensitivity.js` maps four Confluence page labels to a level: `pii`, `confidential`, `legal`,
`draft`, most restrictive first, with `personal-data` and `privileged` accepted as synonyms. It is
deliberately the whole vocabulary — a label nobody agreed on (`internal`, `important`) is ignored
rather than pattern-matched, because the chip is a claim about who may read the page.

Rules:

| Rule | Why |
|---|---|
| Labels are fetched from `/pages/{id}/labels`, never inferred | A model guess at confidentiality either hides a safe page or brands a harmless one, and neither is auditable |
| `my` (personal) labels are skipped | They are per-user; reading them as the app only ever returns the app's own, and a private label is not a page policy |
| A failed label read returns no labels and never fails the analysis | The findings are the product; a transient 403 on a metadata request must not cost the page its analysis |
| `documents.labels` is `NULL` when never read, `'[]'` when read and empty | The backfill in `indexDocument` keys off `NULL`, so a settled corpus fills in one request per page instead of waiting for edits |
| The chip names the label it came from | A reader can open the page, see the label, and check the claim |

Read paths derive the level on the fly (`buildAnnotationView`, `toFinding`) rather than storing a
second column, so the evidence and the chip cannot disagree.

### Drift

`classifyDrift` compares the findings of the version being analysed with the machine-owned rows of
strictly older versions, keyed by `category:quoteHash`. A finding present in both is `carried`, a
new one is `added`, and a prior one the model dropped is `unflagged` when its quote is still on the
page and `removed` when it is not. Calibration-suppressed findings are left unclassified: the
policy withheld them, the text did not change, and the retirement event already says so.

Only the latest analysis counts. `RECENT_DRIFT_BASE` joins on
`changed_at_version = documents.analyzed_version`, so the dashboard's "What changed" list is the
last round of edits rather than a history of every one. Rows are permission-checked per document in
`space-dashboard.js` before they reach the screen, like the document rollup.


### Wiring

- `getAnnotations` (resolver) reads SQL and returns the view. Resolvers get 25 s, so they never
  call a model.
- `requestAnalysis` (resolver) pushes to the `analysis` queue with `requestedAt` stamped once.
  A Forge retry reuses that instant, so it rewrites the same events instead of a second audit trail.
- `handlers/consumers/analyze-document.js` runs the use case with 900 s, `ConfluenceSource`,
  Forge SQL and `ForgeLlm`.
- `ConfluenceSource` requests `.asUser()`, so a user cannot see annotations from a page they
  cannot read.
- Manifest adds the `analysis` consumer, the `analyze-document` function and the
  `read:content:confluence` scope.

### Verify locally

```bash
npm run persist:demo            # real model, in-memory repositories, prints the macro view
npm run persist:demo -- 8200003
npm test                        # 99 unit tests
DOCWIZ_SQL_URL=... npm run test:integration
```

`test/integration/*.test.js` proves the same rules survive the SQL adapter. Verified locally
against MariaDB 11.8 on Debian 13 with `npm run test:integration`: **20/20 pass**, including the
three use-case tests (persist, converge on re-run, retire a vanished finding with an event).
Production runs TiDB; the DDL and statements are MySQL dialect and TiDB-compatible, but watch the
first TiDB run for dialect drift.

Local server used for that run:

```bash
sudo apt-get install -y mariadb-server
sudo mariadbd --user=mysql --datadir=/var/lib/mysql --port=3306 --bind-address=127.0.0.1 &
sudo mariadb -e "CREATE USER IF NOT EXISTS 'docwiz'@'%' IDENTIFIED BY 'docwiz'; GRANT ALL ON *.* TO 'docwiz'@'%';"
# then DOCWIZ_SQL_URL=mysql://docwiz:docwiz@127.0.0.1:3306/docwiz_test in .env
```

Gotcha: Node's `--env-file` never overrides a variable that is already exported. A shell that has
`DOCWIZ_SQL_URL` set to empty makes every integration test skip while looking like a pass — check
`env | grep DOCWIZ_SQL_URL` before believing a skip.

### Forge runtime contracts that no unit test can see

Everything below was discovered by running a real trigger on a disposable page. Each one passed
every local test because the Forge SDKs are injected or mocked, and each failed only in production.
Keep the smoke tests that pin the import shapes (`test/forge-imports.test.js`, `test/migrate.test.js`).

- **Import shapes.** `@forge/sql` default export is the SQL client; `migrationRunner` is named.
  `@forge/api` has **no named `api`** — it is the default export. `@forge/events` exports `Queue`.
- **SQL errors are nested.** Forge reports `{ code: 'SQL_EXECUTION_ERROR', message: 'Unknown SQL
  execution error', context: { debug: { code, errno, sqlMessage } } }`. Any predicate that reads
  only `error.code` answers "not that error" and takes the wrong branch. Use `core/sql-error.js`.
- **No placeholder in LIMIT.** `LIMIT ?` is valid MySQL and passes the TiDB integration tests, but
  Forge answers `ERROR 1210 Incorrect arguments to LIMIT`. Inline a clamped integer
  (`infrastructure/storage/sql/limit.js`).
- **Product events have no user.** `api.asUser()` fails with `AUTH_TYPE_UNAVAILABLE` inside a
  trigger or queue consumer. Background work must use `asApp()`.
- **`requestConfluence` needs a Route.** A raw string throws "You must create your route using the
  'route' export"; wrap the internally built path with `assumeTrustedRoute`.
- **API v1 is gone for apps.** `/wiki/rest/api/content/{id}` answers 410 `GoneException` ("this
  deprecated endpoint has been removed") to app traffic even though it still answers user tokens.
  The source uses `/wiki/api/v2`, which requires the **granular** scope `read:page:confluence` —
  the classic `read:confluence-content.all` gives 401 "scope does not match". Changing scopes needs
  `forge deploy --approve MAJOR_VERSION_RULE` and `forge install --upgrade`.
- **Model ids are exact.** `claude-haiku-4-5` is rejected; the supported ids are dated or versioned
  (`claude-haiku-5-5`, `claude-sonnet-5`, …). See the Forge LLMs models page.
- **`content` is not always a string.** Forge types a chat reply as `string | ContentPart[]`, and
  Claude answers with the array form. Read it through `toText` in `forge-llm.js`.

### Known gaps

- Page events drive analysis (`handlers/triggers/page-events.js`), the daily `index-spaces` sweep
  reconciles the corpus, and the settings page can start a crawl on demand.
- Priority scoring is generous: the Q3 brief fixture produced 8 high and 2 medium, no critical.
  The model's own priority is weighted heavily in `core/priority.js`; revisit once there is more
  than one document to calibrate against.

## Calibration (W13, 2026-12-18)

The complaint that started this work: **12 findings on six sentences**. Across a space that is
24,000 findings, a dashboard nobody reads, and a credit bill. Calibration therefore gates indexing.

The measurement changed two of the decisions, so read the numbers before changing the constants.

### Two layers, deliberately separate

| Layer | File | Question |
| --- | --- | --- |
| Validation | `core/analyze.js` | Is this true? The quote must exist, the span must sit inside its segment, the category must be in the vocabulary. |
| Calibration | `core/calibrate.js` | Is this worth a reader's attention? Merge, floor, cap. |

A finding can be perfectly true and still be noise, so the two never merge. `buildAnnotations` keeps
its behaviour; the policy is applied in `core/use-cases/analyze-document.js`. Order is **merge →
floor → cap**: a restatement of a confident finding is a duplicate, not a doubtful one, and counting
it as low confidence would blame the wrong thing.

### The policy, and why these numbers

- **Confidence floor `0.7`** (`CONFIDENCE_FLOOR`) — the same number as `MIN_CONFIDENCE`, on purpose:
  one threshold for "trust without a human" and one for "publish at all". A missing confidence counts
  as below the floor; an unquantified finding cannot be defended.
- **Merge overlapping spans** — a claim at or above the floor beats one below it, then severity,
  then confidence, then the longer span. Adjacent spans (`end === start`) are not merged.
  `suppressed.keys` names the *loser* of each merge (verified by execution 2026-12-18: recording
  the winner silently retired replaced incumbents as `no_longer_present`).
- **Per-page cap `12`** (`MAX_FINDINGS_PER_PAGE`) — a backstop for a model that ignores the prompt.

Measured on the five corpus documents with v3 and a live model:

| floor | kept | golden kept | golden lost |
| --- | --- | --- | --- |
| 0.45–0.60 | 30 | 18 | 0 |
| 0.70–0.80 | 27 | 18 | 0 |
| 0.85 | 21 | 15 | 3 |

The 0.85 row is the important one: above 0.80 the model's confidences stop separating good from bad
and golden findings start disappearing. 0.70 removes the model's own least-confident tail without
costing anything a human marked.

**The cap was 8 and that was wrong.** The campaign brief produced 10 candidates; the cap cut two, one
of which was a real action item ("Marcus to confirm the pricing page owner by 20 December"). 12 keeps
it and still bounds a runaway page.

Both thresholds are read per analysis from `app_config`, so they can be tuned against a real space
without a deploy:

```
analysis.confidence_floor              # global
analysis.max_findings_per_page         # global
analysis.max_findings_per_page:policy  # per-space override, wins over the global key
```

Invalid values fall back to the default instead of stopping analysis (same fail-open rule as
`corpus.js`). `readAnalysisSettings` lives in `core/analysis-settings.js`.

### Retirement honesty

When the policy drops a finding that was published last run, `retirePrevious` records
`reason: 'suppressed_by_calibration'`, not `no_longer_present`. The text did not disappear; we chose
not to publish it, and the audit trail must not claim otherwise. `calibrate` returns
`suppressed.keys` (category:quoteHash) so the distinction is possible at all.

### What prompt v3 actually changed

v3 drops v2's "Return EVERY qualifying item" — an instruction to over-report — and adds one item per
sentence, a budget ("a page of six sentences rarely holds more than three"), quote the commitment
itself, and confidence means "a reviewer would act on this".

Measured on the same six-sentence page:

| | v2 | v3 |
| --- | --- | --- |
| findings | 6 | 6 |
| confidence range | 0.88–0.98 | 0.60–0.95 |
| priorities | 5 high, 1 medium | 1 critical, 2 high, 3 medium |

**The count did not drop. The ranking did.** v2 marked everything high with near-identical
confidence, which makes severity useless as a filter. v3 puts the two marginal items at the bottom
with `medium`. That is the real gain, and it is the one that matters for a view that shows critical
and high first.

Two things this measurement also taught, both worth remembering before trusting the floor:

- The model's confidence is **unstable run to run**. The same two marginal items scored 0.60/0.70 on
  one run and above 0.70 on the next. A floor is a weak lever on a six-sentence page; do not read a
  one-run difference as an improvement.
- One item per sentence means a six-sentence page yields six findings no matter what the prompt
  says. If the volume still hurts at space scale, the next lever is the **view** (show critical and
  high by default), or a density cap — and a density cap needs validating against the golden
  fixtures first, because a policy page with four requirements in six sentences would be cut.

### Measurement

- `test/calibrate.test.js` covers merge, floor, cap, order-independence, immutability and the
  `suppressed` bookkeeping. The 12-to-3 fixture there proves the **mechanism**; the live model does
  not usually restate itself, so it does not prove what the model produces.
- All five corpus documents carry `test/fixtures/expected/*.json`, and a test asserts every corpus
  document has expectations and that **calibration never drops a finding a human marked `mustFind`**.
  That test feeds confidence 0.8; it pins the policy against the fixtures, not against the model.
- `npm run analyze:live` now applies calibration before printing, so the numbers it reports are what
  production would publish. Add `DOCWIZ_PROMPT=v2` to compare versions.
- What the model returns can only be measured live. The unit suite pins the deterministic half.

## The corpus layer (W9, 2026-12-18)

One fused pipeline became two stages, because they have different cost models:

| Stage | Model | Cost | Scope |
| --- | --- | --- | --- |
| Index | none | storage + time | the whole space, every page |
| Analyse | yes | budgeted per space | the blocks that changed |

Indexing a space can never spend credits. A test reads the three index-path modules and fails if
`@forge/llm` appears in them, because that guarantee is worth more as a test than as a comment.

### Blocks, and why not `segmentText`

`segmentText` splits on blank lines, and `storageToText` turns each `</p>` into a **single** newline.
On a real page that means one segment for the whole body — measured, not guessed: the campaign brief
is 677 characters and segments as one block. `core/blocks.js` therefore splits on newlines, which
is the paragraph and heading boundary in extracted text, and keeps exact offsets into the same string
the analyzer reads.

`kind` is inferred from the text (`heading` when short and unpunctuated, else `paragraph`), because
the extractor drops the markup that would say so. A colon counts as a label (`Requirements:`), a
question mark does not.

Changing `storageToText` or `segmentText` still invalidates every stored span. That warning stands.

### What the index stores

- `document_blocks` — version, block id, ordinal, kind, offsets, text (capped at 4000 characters),
  `char_count` (the untruncated length, so a cut block is visibly cut), a normalised fingerprint,
  and entities as JSON.
- `document_links` — page-to-page references read from `<ri:page>` in the storage body, because the
  extracted text keeps no trace of a link. `resolved` is false when only a title was available.
- `document_versions` — the version → author history the crawl discovers. This is what makes "who
  wrote this" answerable for a version Confluence v2 can no longer serve.

Entities are money, percentages, dates, quarters and durations. **People are deliberately absent:** a
regex that guesses a name from "Tomas to own the fix" would put an invented attribution into the
corpus, and attribution from metadata is the product. People come from page history (editor) and the
verdict log (reviewer). Teamwork Graph owner resolution is not shipped — see its section below.

Measured on the golden corpus: 5 pages → 45 blocks (21 headings, 23 paragraphs), 0 links, 0 model
calls, and a second run over the same pages does no work (`indexed: 0, skipped: 5`).

**The corpus has no `<ri:page>` links at all** — its cross-references are prose ("supersedes
ADR-009"). So the link path is covered by unit tests only, and W10 will have to resolve title
mentions in text, not just structural links. That is a fact about the corpus, not a defect.

### Resumability

### Who keeps the corpus fresh

Events, not the schedule. `enqueueAnalysis` marks an edited page `stale`, and the analysis consumer
refreshes that page's blocks from the body it already fetched — before the model call, so a quota
refusal still leaves the corpus current. `writeIndexedVersion` is shared by the crawl and the
analysis path for exactly this reason; if indexing lived only in the crawl, every edit would wait
for the next sweep.

That leaves three jobs no event can do, which is all the daily schedule is for:

- **backfill** — pages that existed before the app was installed never fire a `created` event;
- **dropped deliveries** — Forge retries, then gives up; a missed `updated` would otherwise be
  permanent;
- **deletions** — Confluence's delete and trash events require `write:confluence-content`, so a
  read-only app cannot subscribe to them. A sweep that notices the page is gone is the only option
  (see below).

A sweep of a settled space is cheap: unchanged pages are skipped by version without fetching a body,
so it is a listing and nothing else.

### Resumability

One invocation is capped at 900 s, the schedule offers `day` and no cron, and a space may not fit in
either. So:

- the **opaque cursor** lives in `app_config` as `index.cursor:<spaceKey>`, because
  `spaces.cursor_document_id` is 64 characters and a Confluence cursor is opaque and longer — storing
  it there would truncate silently;
- the **run state** lives on `spaces`: `state` (`indexing`/`idle`), `last_run_state`
  (`running`/`complete`/`partial`/`failed`), `documents_indexed`, `last_full_run`, `last_error`;
- the cursor is saved after every page of results, so a kill costs at most one page of work. The
  re-indexed pages in that page are skipped by version, so nothing duplicates;
- `claimRun` is insert-then-conditional-update, verified by reading the row back, because Forge SQL
  does not report affected rows. A run older than `staleAfterMs` (30 min) is dead, not busy.

The handler shares one deadline across spaces: three spaces at ten minutes each would be killed by
Forge before the third finished.

### The state machine, made honest

`pending → indexing → indexed → stale → indexing → indexed`

- `indexing` is written **before** the block rows and `indexed` after them, so a killed page is
  re-indexed rather than trusted. A page left in `indexing` is never skipped.
- `stale` is written by the **event path** (`enqueue-analysis`) when an event's version is past the
  indexed version. Without that write the state would only ever be set by the crawl and `stale` would
  never appear.
- **Analysis no longer writes `indexState`.** It used to write `indexed`, which made the state mean
  "analysed" — the naming lie that hid the missing corpus layer. It now preserves whatever the crawl
  wrote and leaves `pending` for a page that was never indexed.

Two skips keep a repeated crawl cheap: same version (no body fetch at all) and same content hash
(version moved, blocks kept, marker moved). Both are safe because `indexed` means the blocks for
`current_version` were written.

### Cost

Forge SQL has no batch statement and no transaction across statements, so one page is a delete plus
one INSERT per block. 45 blocks is 45 round trips; a 500-page space is roughly 10k, which is why the
crawl is resumable rather than fast. Multi-row `INSERT ... VALUES (...),(...)` would cut that, and is
the first thing to try if a real space proves too slow.

### Not done here

- ~~No admin surface~~ **W11 landed.** `index.spaces` is written by the Confluence global settings
  page (`src/frontend/main-ui-kit/confluence-global-settings.jsx`) through five resolvers
  (`getSettings`, `saveSettings`, `startIndex`, `stopIndex`, `getProgress`), all short reads and
  writes in `core/use-cases/admin-settings.js`. "Index this space" pushes to the `crawl` queue and
  `handlers/consumers/crawl-space.js` runs the same `indexSpace` the daily sweep runs, so the claim
  on the space row is what stops a click and a sweep overlapping. Stop writes
  `index.stop:<spaceKey>`, which `indexSpace` checks between pages of results — at most one page of
  work is lost, the cursor is the resume point, and the stopped run blanks the flag so it cannot
  halt the next start. The screen is reachable at
  `/wiki/admin/forge/apps/<appId>/<envId>/<moduleKey>` (for this app, the dev environment id in the
  URL is what makes the tunnel serve it). The install trigger
  (`avi:forge:installed:app`) records `install.installed_by` / `install.installed_at` and starts
  nothing: installing must never enqueue a crawl. The space picker lists with `.asUser()` — the
  admin's own view, because the app identity can see spaces the admin cannot and offering those
  would leak their keys — while the crawl reads with `.asApp()`. A space the admin can see but the
  app cannot read therefore fails at crawl time, visibly, in that space's `lastError`. Note what
  this means: an edit *is* indexed (the analysis path writes it), but a space that was never
  backfilled has nothing to update.
- No retention: blocks accumulate per version, including for trashed pages. The privacy call (store
  block text in the tenant) is settled, but per-space retention is still to build.
- Nothing reads the corpus yet. W10 is the first consumer.

### Deletions, and why they are the sweep's job

The manifest cannot subscribe to `avi:confluence:deleted:page` or `trashed:page`: both require
`write:confluence-content` (verified 2026-12-17, see the Forge facts above), and a document
intelligence app that asks for write access to every page is a different product with a different
security review. So deletion is inferred instead of announced:

1. A page that no longer appears in the space listing is marked `trashed` — a soft delete. Its
   blocks and version rows stay, because they are history and because a restored page is re-indexed
   by the next event and simply leaves the state.
2. `listBySpace` hides trashed rows by default (`includeTrashed` is for the sweep itself), so nothing
   downstream can cite a page that no longer exists.
3. Restoring is automatic: `indexDocument` skips only `indexed` rows, so a trashed page is fetched and
   re-indexed, and `writeIndexedVersion`'s upsert takes it out of `trashed`.

The inference is only sound when the run that produced it saw the whole space, so
`retireVanishedDocuments` runs only when **all three** hold:

- the run started at the head of the listing (a resumed run has seen only the tail, and retiring
  what it did not reach would soft-delete most of a space on every long crawl — silent, and it
  destroys citations);
- the run finished with no page failures (a page we could not read is not a page that was deleted);
- at least one page was listed (an empty listing is also what a broken or unauthorised listing looks
  like, and acting on it would wipe the corpus).

**Known limit.** A space too large to crawl in one invocation never satisfies the first condition, so
its deletions are never detected. The fix is to split the sweep into a cheap listing pass (ids and
versions only, no bodies) and a resumable indexing pass; the listing pass is ~1 request per 50 pages
and can always finish, which would also make retirement exact rather than best-effort.

## Token budget gate — deploy smoke test (passed 2026-12-19, build 8.3.0–8.5.0)

The `llm_usage` ledger + daily budget gate (`core/budget.js`, keys
`analysis.daily_token_budget[:space]`, unset = unlimited, `0` = stop automatic analysis)
was proven against TiDB/MySQL locally but not against Forge SQL policy in the deployed
runtime — the per-space sum is a JOIN with `COALESCE(SUM(...))`, and Forge has rejected
valid MySQL before. It has now been exercised end to end on the dev site.

**Verdict: Forge SQL accepts the query.** `SUM_TOKENS_FOR_SPACE`
(`SELECT COALESCE(SUM(llm_usage.tokens_in + llm_usage.tokens_out), 0) AS total_tokens FROM
llm_usage JOIN documents ON … WHERE documents.space_key = ? AND llm_usage.window_hour >= ? AND < ?`)
returned a plain integer three times in one run (`sumError: null`, `sum: 3518`, then `5086`), so
`toInteger` is not even needed on this path. No policy rejection, no string-normalisation surprise.

How it was run, and what to repeat next time. The dev browser session is not authenticated, so the
budget key was written by a temporary probe inside `page-events` (removed again; the deployed
build is clean) rather than by the settings UI. Each phase was driven by one page edit of a
throwaway page, which is a real `avi:confluence:updated:page` delivery:

| Step | What the log showed |
| --- | --- |
| 1. an analysis lands in the ledger | `analyzed 6488065 v3: 1 kept…`; the next probe read `sum: 5086`, up from 3518 |
| 2. budget set below today's spend (`0`) | probe wrote `analysis.daily_token_budget:solenym = 0` |
| 3. next edit is refused | `{"queued":true,"indexOnly":true,"reason":"budget_exceeded","usedTokens":3518,"budgetTokens":0}` — model call skipped, index-only job still queued |
| 4. budget raised (`999999999`) | `{"queued":true,…}` with no `reason`; the analysis ran (`analyzed … v4`) |
| 5. budget cleared | queued normally again (unenforced path) |

Two things worth knowing for future probes:

- **The product event payload is the handler argument itself, not `event.body`.** `parsePageEvent`
  copes (`event?.body ?? event`), but a probe reading `event.body.content` silently gets `null`
  and skips. The error log line now uses `(event?.body ?? event)?.eventType` for the same reason.
- One inert row is left behind in dev `app_config`: `probe.budget_phase = '3'`. Nothing reads it;
  the budget key itself was deleted. Remove it with a one-line `DELETE` next time SQL access is
  to hand.

The macro Analyze path bypasses the gate by design (spend is still ledgered); a
spaceless event fails open rather than throwing against the ledger.

## UI trust surface (2026-12-17)

- **A finding's full quote is not stored.** `annotations.quote_excerpt` is capped at 280 chars
  (`MAX_QUOTE_EXCERPT`); the rest exists only as `spanStart`/`spanEnd` offsets into text the index
  never persists. `readFullQuote` (`src/core/use-cases/read-full-quote.js`, resolver
  `getFullQuote`) re-reads the page through `ConfluenceSource` and slices the span. One API call
  per opened finding; it reports `pageChanged` when the live version differs from the analysed
  one, and `spanFound: false` when the offsets no longer land inside the text.
- **`resolveVerdicts` (`src/core/verdicts.js`) is the one rule for "who signed this off".** The
  macro and `searchFindings` both use it, so the dashboard's verifier column and the macro's
  "verified by" line can never disagree. Latest event of the annotation's own status wins.
- **Forge's `DynamicTable` has no `onSort`.** `sortKey`/`sortOrder` are declared but there is no
  callback to write them, so header-click sorting cannot work. Sort client-side behind buttons
  (the dashboard does this) or use `defaultSortKey`/`defaultSortOrder` for a fixed initial order.
- **`spaceDashboard.empty` is keyed off `coverage.analyzed`, not `coverage.live`.** A space with
  pages but no analysis must read as "nothing analysed yet", never as "no findings match these
  filters" — that copy lies to a reader who has filtered nothing.

### Dashboard layout, and the one place `xcss` lives (2026-12-17)

`src/frontend/main-ui-kit/confluence-dashboard.jsx` is the shell: state, loaders, the space picker
and the modal host. Everything it renders is a component under `main-ui-kit/dashboard/`:

| module | role |
| --- | --- |
| `format.js` | `pageUrl`, `percent`, `day`, `short` — pure |
| `findings.js` | `sortFindings`, `PRIORITY_OPTIONS`/`CATEGORY_OPTIONS`/`STATUS_OPTIONS` — pure |
| `summary-strip.jsx` | counts and the coverage line |
| `filters.jsx` | the three `Select`s |
| `findings-table.jsx` | `DynamicTable` plus the sort buttons |
| `drift-table.jsx` | what the last analysis changed |
| `attention-table.jsx` | pages with the most open findings |
| `states.jsx` | `ScreenError`, `NoSpaces`, the four empty states |
| `finding-details.jsx` | the Inspect modal |

The two plain modules exist so ordering and formatting can be tested at all: components cannot run
outside the Forge runtime, plain modules can (`test/dashboard-helpers.test.js`).

`xcss()` is called in exactly one file, `main-ui-kit/styles.js`, imported from `@forge/react`. That
is not style advice. `@atlaskit/css` v1 dropped `xcss`, the import resolved to `undefined`, and the
macro spun forever with nothing in the logs, because UI Kit validates props before the app signals
ready. `test/forge-imports.test.js` fails if a second call site appears or if `xcss` comes from
anywhere but `@forge/react`; `test/ui-kit-props.test.js` now scans every `.jsx` under `main-ui-kit/`
recursively, so an extracted component is covered the day it is added.

### Signal first: critical and high, the rest counted (2026-12-19)

The complaint that started the project was twelve findings on six sentences. Calibration cut the
model's tail (floor 0.70, merge, cap 12), but twelve *defensible* findings is still a wall of text,
and both surfaces used to open with every row in severity order.

`src/frontend/main-ui-kit/priority-view.js` is the one rule for what a reader sees first:
`attentionView(findings, { showAll, filtered })` returns `{ shown, hidden, fallback }`. The dashboard
and the macro both call it, so the two cannot disagree about what "worth reading" means.

- Default: critical and high shown, medium and low counted, with the count and a **Show all N**
  control directly above the list.
- An explicit filter wins over the default view. Silently dropping rows someone asked for is the
  same bug as hiding noise without saying so.
- If nothing is high-signal, everything is shown (`fallback: true`). An empty table would read as
  "nothing found" when something was.
- The caption says how many are hidden, so the count in the heading and the rows on screen never
  contradict each other.

This is the "view" lever that the calibration section names. A density cap (findings per hundred
words) is still **not** implemented: the per-page cap is 12, so a short page can still produce 12
high findings. Doing that needs a labelled measurement, not a guess.

### Permissions: `authorize()` does not work here (2026-12-17)

`authorize().onConfluenceContent(id).canRead()` throws **"Authentication Required"** in this app's
runtime, in both the macro and the globalPage. Because `checkCanRead` fails closed, every
reader-facing path silently dropped every row: the dashboard showed "1 findings" (a SQL count) with
an empty table, and the macro would have said "Findings are restricted" on every page. If a surface
shows counts but no rows, suspect this before suspecting the query.

`confluence-authorization.js` now treats a *thrown* error as "could not ask" and falls through to
`probeAsUser`, which asks API v2 for the page as the reader: 200 means readable, anything else
(404 is how v2 hides unreadable pages) means not. An authoritative `false` from the Authorize API is
not second-guessed. Both paths fail closed. The fallback logs
`docwiz authorize() unavailable (...); checking as the reader` at warn level — one line per check,
so a burst of them is normal on a dashboard load.

## Teamwork Graph (W4) — not shipped, removed 2026-12-19

Nothing in the app calls Teamwork Graph today, and `manifest.yml` requests no graph scopes. The
scopes and the "Test Teamwork Graph" control were removed in the consent-hygiene pass: asking every
site admin to re-consent to a scope no feature uses is a cost with no product behind it. This
section is kept because the verified facts below are the reason not to half-ship it again.

- `api.asUser().requestTeamworkGraph(query, variables)` exists in `@forge/api` 8.6.1. There is no
  app-context TWG: every call is user-scoped and permission-filtered, so two users can get
  different answers and a cached answer is only valid for the account that asked.
- Scopes are per object type and a missing scope returns **empty data, not an error**. Adding
  `read:graph:user:atlassian` / `read:graph:team:atlassian` was a major version bump
  (5.21.0 → 6.0.0) requiring `forge deploy --approve MAJOR_VERSION_RULE` then
  `forge install --upgrade`; `forge deploy` alone fails with `DEPLOY_APPROVAL_REQUIRED`.
- The introspection query was never answered on this site, so the curated query names in
  `Architecture.md` §9.1 are still from documentation, not from this tenant.
- `src/infrastructure/graph/teamwork-graph.js` is kept as the spike transport (with its own test)
  but nothing in the app imports it: no resolver, handler or action calls it.
- Shipping owner resolution therefore means: a major version for the scopes, admin re-consent, a
  read of the introspection answer, then an adapter and a cache. Until all four happen, the
  interface states that **no owner is assigned** (`ownershipSummary` in `finding-detail.js`) and
  shows only the editor and the reviewer.

## The six questions, 6.2.0

The product's promise is that a finding answers: what is important and why, who is responsible,
what changed, where it came from, how urgent or sensitive it is, and what happens next. Where each
answer comes from:

- **what / how urgent** — `category`, `priority` (deterministic `scorePriority`), `confidence`.
- **why / next** — prompt v4 fields `reason`, `nextStep`. Model words, capped at 140 chars, shown
  beside the quote and labelled as the model's. Never facts: the prompt forbids adding a person,
  date, number, cause or consequence the quote does not contain.
- **who** — author from version history (`authorAccountId`, real metadata) and verifier from
  `annotation_events` (real). Owner is W1 and does not exist yet; do not fake it with the model.
- **where** — page link, `versionNumber`, `spanStart`/`spanEnd`, quote hash.
- **what changed** — two different questions, two different fields. Has the page moved on?
  `versionNumber` vs `documents.current_version` (`pageCurrentVersion` on dashboard rows, `stale`
  in the macro view). Did the last analysis change its mind? `changeKind` (`added`, `carried`,
  `removed`, `unflagged`) and `changedAtVersion`, computed by `core/drift.js` and stamped on both
  the new row and the row it replaces. `null` means nothing was compared — a first analysis or a
  re-run at the same version — which is not the same answer as `carried`.
- **sensitive** — from page labels only. `core/sensitivity.js` maps `confidential`, `pii`, `legal`,
  `restricted`, `finance`, `draft` (and friends) to a level and keeps the label that produced it, so
  a reader can open the page and check the claim. A page with none of them renders as "not
  classified", never as "public". The rule that produced this: a model guess at confidentiality is
  a security claim, so sensitivity may come from labels or permissions, never from the LLM.

`FindingDetails` in `frontend/main-ui-kit/dashboard/finding-details.jsx` is the one screen that shows
all six in order.
### The weekly digest

`core/use-cases/attention-digest.js` answers "what needs attention in this space this week?" and is
exposed as the `attention-digest` Rovo action and MCP tool. It is composed on `spaceDashboard`, so
it inherits the permission filter, the exclusion list and the caps instead of re-deriving them:
unresolved findings (`inferred`, `needs_verification`, `verified` — a verified finding is not a
fixed one) grouped by page, pages ordered by critical then high then total, findings ordered by
`priorityRank`. `resolved` and `rejected` are excluded because they are answers, not work.

The "changed" section is the dashboard changelog filtered on `lastAnalyzedAt >= since`: the
analysis instant is the only timestamp that can honestly date a drift row, and a row without one is
left out rather than guessed into the window. Counts come from the rollup, not from the capped
finding sample, so a digest never under-reports a page's total.
