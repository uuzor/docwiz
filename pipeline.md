# docwiz — Install & Onboarding Pipeline

Companion to `Architecture.md` (§17 manifest plan, §13 security, §10 corpus).
Covers the window between an admin clicking **Install** and the first annotation rendering.
Runtime pipelines (crawl, analysis, reconcile) are specified in `Architecture.md` §6 and §10.
Segment fit — which team types this pipeline can serve, and what breaks first for the rest — is
in `team-profiles.md`.

Three questions, in order:

1. Which permissions do we request, and what does each buy the customer?
2. What code runs at install, and what must never run there?
3. What does the admin see at each step?

---

## 1. The install flow at a glance

```
Admin clicks Install (Confluence → Apps → docwiz)
  │
  ├─ Atlassian shows the consent screen: scopes from manifest.yml, product access
  │     └─ admin approves → installation created
  │
  ├─ trigger: avi:forge:installed:app  (no user context, app identity only)
  │     ├─ 1. record installation
  │     ├─ 2. ensure schema (DDL, guarded)
  │     ├─ 3. seed config defaults
  │     └─ 4. state := awaiting_config
  │
  ├─ admin lands on confluence:globalSettings (settings page)
  │     ├─ state awaiting_config → first-run wizard
  │     ├─ wizard: corpus (spaces + teams), retention, LLM budget
  │     └─ admin clicks "Start indexing"  ← the consent gate
  │
  ├─ state indexing → crawl queue seeded per space, fan-out per page
  │
  └─ state ready → macro renders annotations; page events keep it current
```

Two rules that shape everything below:

- **Nothing is read until the admin says so.** Installing grants permission; it does not
  grant intent. Indexing starts only from the wizard.
- **The install event cannot do user-scoped work.** It has no principal, so Teamwork Graph
  queries, "who am I" lookups and anything permission-filtered per user must happen later,
  from the settings page where a user context exists.

---

## 2. Permissions

### 2.1 Scopes we request

Verified against `forge lint` — the linter names the required scope per endpoint
(`permission-scope-required` rule). Treat the CLI as the source of truth; it caught two
names that memory would have got wrong.

| Scope | Verified by | Buys the customer | First used |
|---|---|---|---|
| `read:space:confluence` | lint: `GET /spaces`, `GET /spaces/{id}` | Choose which spaces to index; `.asUser()` picker lists only spaces the admin can open | settings |
| `read:page:confluence` | lint: `GET /pages`, `GET /pages/{id}` | Exact text spans, labels, change detection and on-demand full quotes | crawl, analysis |
| `read:confluence-user` | lint: `GET /wiki/rest/api/user` | Real authorship display — account ID resolved to a display name, never AI-invented | analysis/UI |
| `read:confluence-content.summary` | required by page events | Keeps the corpus current after page create/update events | page events |
| `write:jira-work` | Jira v3 issue create/remotelink, `.asUser()` | One-way explicit Jira task handoff; no Confluence writes | dashboard, Rovo |

The current `manifest.yml` requests the granular Confluence read scopes above, `read:confluence-user`,
`read:confluence-content.summary`, and `write:jira-work`. It does **not** request
`read:confluence-content.all`, `search:confluence`, `storage:app`, attachment scopes, or Teamwork
Graph scopes. Teamwork Graph scopes return only after owner resolution has a user-visible
feature; adding any scope is a major version and requires admin re-consent.

### 2.2 What we deliberately do not request

| Scope | Why not |
|---|---|
| `write:confluence-content` | We never modify customer pages. Annotations live in our storage and render through the macro. |
| `delete:confluence-content` | No product feature needs it. A destructive scope in a hackathon app is a trust failure. |
| `read:confluence-props` / `write:confluence-props` | Content properties would put our state inside the customer's page record. State lives in Forge SQL. |
| `read:jira-work` | No project/issue-type picker exists yet; the Jira project key and issue type are typed into settings. |
| `write:jira-work` | **Requested now** for the explicit one-way Jira handoff (create issue + remote link as the reviewer); it is the only Jira write, never automatic. |
| `read:graph:*` | Owner/team resolution is not shipped; no Teamwork Graph scopes are requested until it has a user-visible feature. |
| `write:confluence-content` | We never modify customer pages. Annotations live in our storage and render through the macro. |
| `delete:confluence-content` | No product feature needs it. A destructive scope in a hackathon app is a trust failure. |
| `read:confluence-props` / `write:confluence-props` | Content properties would put our state inside the customer's page record. State lives in Forge SQL. |
| `readonly:content.attachment:confluence` | v1 ingests pages only (decision D9). Attachment support is designed for but not built — see `Architecture.md` §5.2 — so it lands as one planned major version instead of an emergency scope change mid-demo. |
| `read:email-addresses` | We display names, never addresses. |
| Any `admin` scope | Nothing in the product needs org administration. |

The customer-facing claim that follows: **docwiz is read-only against Confluence content.** The
only external write is creating a Jira task when a reviewer explicitly asks; Jira owns assignment
and task status, and Docwiz does not mirror them back.

### 2.3 Adding a scope is a breaking change

`forge lint` reports:

```
approval  This deployment triggers a major version upgrade ... Change due to scope modification
```

Every scope addition forces a major version, and every major version forces each site admin
to re-approve. That has two consequences:

- The Confluence read scope set is fixed; do not trickle scopes in per feature.
- `write:jira-work` ships with the explicit Jira handoff in a major release, announced in the
  settings page changelog — not silently, mid-quarter. Teamwork Graph scopes stay out until owner
  resolution has a user-visible feature; adding them later is another major consent step.

---

## 3. What runs at install

### 3.1 Module

```yaml
modules:
  trigger:
    - key: on-install
      function: lifecycle-installed
      events:
        - avi:forge:installed:app
  consumer:
    - key: schema-migration-consumer
      queue: schema
      function: schema-migration-function
function:
  - key: lifecycle-installed
    handler: handlers/triggers/installed.handler
  - key: schema-migration-function
    handler: handlers/consumers/schema-migration.handler
    timeoutSeconds: 900
```

The payload carries `id` (installation ID), optional `installerAccountId`, and the app
version. It carries **no user context** — there is no principal to act as.

### 3.2 Steps

| # | Step | Idempotency | On failure |
|---|---|---|---|
| 1 | Upsert `app_config` keys: `installation_id`, `cloud_id`, `app_version`, `installed_at`, `installed_by` | upsert on `config_key`; the database is already per-installation | rely on event redelivery |
| 2 | Push one `schema` queue event; the consumer runs `migrationRunner`, which applies only DDL operations this installation has not seen | Forge tracks applied operation names, so re-running is a no-op | state stays `provisioning`; `reconcile` re-pushes until it succeeds |
| 3 | Seed config defaults: `retention_days=90`, `llm_hourly_budget_usd=0.50`, `corpus_mode=unset`, `taxonomy_version=1` | `INSERT … IF NOT EXISTS` semantics | non-fatal, retried by sweep |
| 4 | Set `provisioning_state='awaiting_config'` | idempotent set | — |
| 5 | Emit one structured log line: installation ID, cloud ID, app version, duration | n/a | — |

### 3.3 What must not run here

| Not at install | Reason |
|---|---|
| Crawling spaces | No corpus chosen, no consent given. Reading content before the admin opts in is the fastest way to lose their trust. |
| LLM calls | Budget unknown, corpus unknown, and the hourly quota is site-wide — an install-time burst could starve real work. |
| Teamwork Graph queries | TWG is user-scoped; the event has no principal, and missing scopes fail silently. |
| Any write to customer content | We hold no Confluence write scopes at all; the only write is an explicit Jira task create/remote link as the reviewer |
| Queue fan-out | Keeps the handler inside the function timeout; work belongs to the wizard. |

### 3.4 Eventual consistency — the trap

Atlassian's docs are explicit: during installation the app's own permissions are granted
**eventually**, and the `installed` event can arrive before `asApp()` calls succeed. Expect
sporadic 401/403 for the first minutes on a large site.

Handling:

- Wrap every `asApp()` call in the install handler with retry and exponential backoff
  (5 attempts, 1 s → 16 s), returning `FUNCTION_RETRY_REQUEST` rather than throwing.
- Make every step idempotent, so a redelivered event is harmless.
- Treat the `reconcile` scheduled trigger as the safety net: if `provisioning_state` is still
  `provisioning` after an hour, it finishes the job. The sweep must no-op when state is
  anything other than `provisioning`.

### 3.5 State machine

```
installed ──▶ provisioning ──▶ awaiting_config ──▶ indexing ──▶ ready
                    │                                   │          │
                    └──────────────▶ degraded ◀─────────┴──────────┘
```

| State | Meaning | Who moves it |
|---|---|---|
| `provisioning` | Schema or config incomplete | install handler, then reconcile sweep |
| `awaiting_config` | Installed, nothing read, wizard not finished | admin, via settings page |
| `indexing` | Crawl in progress, progress bar live | crawl consumers |
| `ready` | Corpus indexed, page events keeping it current | reconcile |
| `degraded` | Index stale, LLM budget exhausted, or a scope gap | any component; surfaces a banner |

`degraded` is a state, not an error. It renders as a banner with the specific cause and a
retry affordance, because a silent stale index is worse than a visible one.

---

## 4. What the admin sees

### 4.1 Settings page by state

The `confluence:globalSettings` page is the whole onboarding surface. No email, no external
redirect, no separate admin console.

**`awaiting_config`** — the first-run screen

> **docwiz is installed, and not reading anything yet.**
> Nothing has been indexed. Choose what to analyze, then start indexing.
> [ Choose spaces ] [ Choose teams ] [ Retention: 90 days ▾ ] [ Hourly LLM budget: $0.50 ▾ ]
> **Start indexing** — about 2 minutes for a 150-page corpus.

**`indexing`**

> Indexing **148 of 212 pages** in 6 spaces. 12 annotations so far.
> Safe to close this page; indexing continues in the background.

**`ready`**

> **212 pages indexed · 1,340 annotations · last checked 4 minutes ago**
> Watching for changes: every page edit triggers a re-analysis of that page.
> Storage: 340 MB of 1 GiB · LLM spend this hour: $0.12 of $0.50

**`degraded`**

> **Index is 2 days stale.** Cause: LLM hourly quota reached at 14:32.
> Annotations shown are from the last successful run. [ Retry now ]

### 4.2 The consent block

Shown in the wizard, above the start button, in plain language rather than scope names:

> **What docwiz reads**
> Page titles, bodies and version history · who wrote and edited each version · space and
> team membership · page labels.
>
> **What docwiz does not read in this version**
> File attachments — Word documents, PDFs, spreadsheets. Pages only.
>
> **What docwiz never does**
> It does not edit, move or delete your pages. It does not email anyone. It does not send
> your content outside Atlassian — analysis runs on Atlassian-hosted models, and the app has
> no external network access.
>
> **What it keeps**
> Annotations and page snapshots for 90 days, then deleted. Uninstalling revokes access
> immediately; Atlassian removes app data on its own retention schedule.

That third line is not a limitation to hide. Legal teams will ask about attachments within the
first minute, and a product that states its boundary up front is more credible than one that
lets them discover it after indexing. `team-profiles.md` §8 tracks what closing it costs.

Authorship deserves its own line, because it is the product's core promise:

> Every annotation is attributed to a real person from Atlassian's own metadata. If we
> cannot resolve an author, we show "unknown" rather than guessing.

### 4.3 Wizard steps and defaults

| Step | Control | Default | Skippable |
|---|---|---|---|
| 1. Spaces | Multi-select of spaces the admin can see, with page counts from CQL | none selected | no — corpus needs at least one space |
| 2. Teams | Team ARIs resolved from TWG for the signed-in admin | none | yes |
| 3. Retention | 30 / 90 / 180 days | 90 | no |
| 4. Budget | Hourly LLM ceiling, capped at the platform's $1.00/h | $0.50 | no |
| 5. Review | Summary + consent block + **Start indexing** | — | — |

Step 2 is the only place a user principal exists, which is why team resolution lives here
and not in the install handler.

### 4.4 Health surface

Always visible on the settings page, even when healthy — the point is that an admin can
answer "is this thing working?" without reading logs:

- pages indexed / discovered, per space
- last successful reconcile, and last page event processed
- LLM spend this hour against the ceiling
- SQL rows and bytes against the 1 GiB cap
- failed pages, with the error class (permission, timeout, parse, LLM)

### 4.5 Macro-side messaging

Frontend is deferred (decision D5), but the macro must never render a blank box:

| Situation | Macro shows |
|---|---|
| Space not in corpus | "This space isn't indexed. An admin can add it in docwiz settings." |
| Page not yet analyzed | "Not analyzed yet — queued." |
| Analysis failed | "Analysis failed: page too large." with a retry affordance |
| Ready | Annotation list, each with author, span, category, priority |

---

## 5. Upgrade path

`avi:forge:upgraded:app` fires **only on major versions** — the same event that scope changes
trigger. The payload includes a `permissions` object listing scopes and egress, which makes
it the natural place to detect drift:

1. Diff incoming `permissions.scopes` against the stored set.
2. If new scopes appeared, log it and re-run the provisioning steps — the admin already
   re-approved at install time, but our own state may need reconciling.
3. If scopes were removed, mark `degraded` and surface which features are now unavailable.

Minor and patch releases fire no event; schema migrations still run from the daily scheduled
trigger, so DDL never depends on an upgrade event arriving.

---

## 6. Uninstall and data lifecycle

From Atlassian's hosted storage lifecycle doc:

- Uninstalling **soft-deletes** app data; it is retained for the remainder of the retention
  period (28 days per the recovery documentation).
- A recovery request must be raised **within 21 days**.
- **Reinstalling does not restore data** — a reinstall is treated as a new installation.

Product consequences:

- Our own 90-day retention (decision D7) governs analysis artefacts while installed; it is
  not a promise about what Atlassian keeps after uninstall. The consent copy says exactly
  that.
- A reinstall lands in `awaiting_config` with an empty corpus. Never assume prior state.
- The uninstall path needs no code from us — but the settings page should warn before the
  admin removes the app, since the index cannot be recovered by reinstalling.

---

## 7. Failure modes

| Failure | Detected by | Behaviour |
|---|---|---|
| Install event arrives before permissions propagate | 401/403 from `asApp()` | retry with backoff, then `FUNCTION_RETRY_REQUEST` |
| DDL fails or times out | exception in install handler | state stays `provisioning`; reconcile sweep retries |
| Admin never finishes the wizard | state unchanged | nothing is read; a single in-app nudge, no email |
| Corpus larger than the index budget | crawl progress vs. estimates | stop at cap, state `degraded`, report what was skipped |
| LLM quota exhausted mid-crawl | `FORGE_LLMS_USAGE_QUOTA_EXCEEDED` | pause analysis, keep crawling, resume next hour |
| Scope removed in an upgrade | `permissions` diff | `degraded` with the affected feature named |
| App uninstalled mid-crawl | consumers receive no context | all handlers must no-op on missing installation row |

---

## 8. Implementation checklist (Phase A)

- [ ] `permissions.scopes` set to the current verified manifest scopes; `forge lint` clean
- [ ] `on-install` trigger wired to `src/adapters/lifecycle/installed.handler`
- [ ] Install handler: retry wrapper, idempotent upsert, schema check, config seed
- [ ] `provisioning_state` column with the five states and transitions
- [ ] Reconcile sweep resumes `provisioning` and no-ops in every other state
- [ ] Settings page renders all five states with the copy in §4.1
- [ ] Consent block and wizard in §4.2–4.3; **Start indexing** is the only path to a crawl
- [ ] Health surface in §4.4
- [ ] `avi:forge:upgraded:app` handler with the permissions diff
- [ ] Test: install → wizard → index → edit a page → re-analysis (the end-to-end path)

---

## 9. Open questions

1. **Runs on Atlassian eligibility.** Deploys currently report the version as not eligible.
   Worth understanding before the consent copy claims "no external network access" — if
   eligibility fails, the claim needs rewording rather than the badge being dropped quietly.
2. **Teamwork Graph page scopes.** `read:graph:team:atlassian` and `read:graph:user:atlassian`
   install cleanly, but page-level graph queries need scope names the linter does not
   enumerate. Confirm before the enrichment queue depends on them.
3. **Free-tier LLM quota.** The $1.00/hour ceiling applies to non-paid apps. Verify the
   behaviour at the ceiling on a fresh install rather than discovering it mid-demo.
4. **Scope of the wizard's space list.** `GET /spaces` returns spaces the *app* can see,
   which may exceed what the admin can see. Filter by the admin's own visibility before
   showing the picker, or the wizard will offer spaces the admin cannot open.
5. **When attachments land.** Decision D9 keeps v1 pages-only with the seams built. The trigger
   for the attachment branch is the parse spike in `team-profiles.md` §11 — if `.docx` and
   text-layer `.pdf` parse within the function's memory ceiling, it becomes one planned major
   version (one scope, one source implementation), not a redesign.
