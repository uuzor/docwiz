# Codegeist 2026 — submission package

Status of the six things the submission needs. Facts below are checked against the repository and
the Forge CLI; the three items marked **you** cannot be done from here.

| # | Item | Status |
| --- | --- | --- |
| 1 | Public YouTube video, under 5:00 | **you** — script `demo/script.md`, run sheet `demo/recording-sheet.md`, metadata `demo/youtube.md` |
| 2 | Forge installation link for judges | Link constructed; **click-test required** (see below) |
| 3 | Forge Developer Console App ID | Ready: `9c6719ee-23dd-458f-bed2-d9f2334b5963` |
| 4 | Testing instructions and credentials | Ready: `TESTING.md`. **No credentials required** — judges install into their own site |
| 5 | Project start date / pre-existing? | Ready: first commit **2026-12-17**, so **no**, it did not exist before 27 October 2026 |
| 6 | Forge experience and AI-tools answers | Drafts below; **you** confirm the wording of the questions and the experience level |

## 2. Installation link

**App ID:** `9c6719ee-23dd-458f-bed2-d9f2334b5963`
**App ARI:** `ari:cloud:ecosystem::app/9c6719ee-23dd-458f-bed2-d9f2334b5963`
**Console:** https://developer.atlassian.com/console/myapps/9c6719ee-23dd-458f-bed2-d9f2334b5963

**Development install link:**

```
https://developer.atlassian.com/console/install/9c6719ee-23dd-458f-bed2-d9f2334b5963?product=confluence&environment=development
```

This is the format `forge install` prints. It could not be verified from the build container —
`developer.atlassian.com` serves a client-rendered page for every path, including a deliberately
invalid app id, so an HTTP 200 proves nothing. **Open it once in a private window:** if it shows the
app name and an **Install** button, it is the link for the submission. If it does not, take the
canonical link from the console: your app → **Distribution** → install link, and use that instead.

Development deployments are installable on any site, so judges can use this link today. The cleaner
option is a production deployment, which is currently blocked:

```
scripts/forge.sh deploy -e production
# Error: [DEPLOY_APPROVAL_REQUIRED] This deployment needs 1 approval.
#   "Change due to scope modification" — MAJOR_VERSION_RULE
```

That approval is a consent step for a scope change, so it is yours to click, not mine:

```
scripts/forge.sh deploy -e production --approve MAJOR_VERSION_RULE
```

After that, re-run `scripts/forge.sh install -e production -p Confluence -s <your-site>` and use the
production install link. Do this only if you have time to re-test the app after the deploy; the
development link works for judges either way.

## 5. Project dates

Paste-ready answer:

> docwiz was started on **17 December 2026**. The first commit is `31faeee` ("Initial commit"),
> 2026-12-17 06:21:44 UTC, and the repository has 36 commits since. It did not exist before
> 27 October 2026, and no code, design or asset in it predates that date.

Evidence, reproducible from the repository:

```
git log --reverse --format='%ad %h %s' --date=iso | head -1
# 2026-12-17 06:21:44 +0000 31faeee Initial commit
git rev-list --count HEAD
# 36
```

If the form asks whether the project was **built specifically for Codegeist 2026**: yes. The Forge
app, the Rovo agent, the evaluation corpus and the documentation were all written inside this
repository after that date.

## 6. Questionnaire drafts

### Forge experience

> This was my first Forge app taken past a prototype. I built it against the platform rather than
> around it: UI Kit 2 for all five surfaces, Forge SQL for state, Forge-hosted models with no
> external egress, events and queues so analysis never blocks a user action, a scheduled trigger
> for the nightly sweep, and both `rovo:mcp` and `rovo:agent` modules so the same record answers
> questions from Rovo and from other agents.
>
> What I learned about the platform specifically: Confluence API v2 only accepts granular scopes;
> UI Kit has no `Table` and no portals, so several layouts had to be rebuilt with `DynamicTable` and
> inline stacks; a development deployment can be installed on any site but a production deploy with
> a scope change needs an explicit major-version approval; and a Forge app's agent does not appear
> in Rovo until a user enables it under **Browse agents**.

Adjust the first sentence if you have shipped Forge before — the rest is accurate either way.

### AI tools

> AI was used heavily, and specifically:
>
> - **Agentic coding assistant (OpenHands, running Claude)** wrote and reviewed the bulk of the
>   code, tests and documentation under my direction. Every change is in the commit history with a
>   message explaining the reasoning, and I reviewed the diffs.
> - **Atlassian's Forge-hosted model** performs the extraction at runtime — one budgeted call per
>   page. It is the product's engine, not a development aid.
> - **No AI-generated images, audio, music or voiceover** appear in the submission. The video is a
>   screen recording of the real app.
> - Every number in the submission (88.5% precision, 86.3% recall, 82 labels, 14 pages, 591 unit
>   tests) comes from a script in this repository that can be re-run, not from a model's estimate.

## 7. Distribution form (Marketplace listing)

| Field | Answer |
| --- | --- |
| Support contact (email or URL) | `https://github.com/uuzor/docwiz/issues` |
| Privacy policy URL | `https://github.com/uuzor/docwiz/blob/main/PRIVACY.md` |
| Terms of service URL | `https://github.com/uuzor/docwiz/blob/main/TERMS.md` |
| Personal Data Declaration | **Yes** — see below |

The two policy documents are in the repository (`PRIVACY.md`, `TERMS.md`) and the repo is public, so
the URLs above resolve as soon as the files are on `main`. They must be reachable without logging
in: a private repository or a `file://` path will be rejected.

### Personal Data Declaration — the answer is Yes, not No

The form's own wording decides it: *"Select Yes if you copy and store personal data associated with
user references (e.g. AccountID) in your own systems or if you cache data for longer than 24
hours."* docwiz does both. Selecting **No** would be a false declaration, and it is checkable against
the schema in this repository:

| Stored | Column | Why it is there |
| --- | --- | --- |
| Page editor's account id, per version | `document_versions.author_account_id` | Attribution of the analysed version, taken from Confluence version history |
| Account id on each finding | `annotations.author_account_id` | Same attribution, denormalised onto the finding |
| Account id of the person who verified, rejected or resolved | `annotation_events.actor_account_id` | The review audit trail. Append-only and never deleted |
| Account id that requested an analysis | `jobs.requested_by` | Queue bookkeeping and abuse prevention |
| Page text and the quotes behind each finding | `document_blocks`, `annotations.quote_excerpt` | The anchor that makes a finding checkable |

Retention is the life of the installation, not 24 hours: verdict events are append-only by design,
because "who signed this off, against which version" is the product. Everything stays in the
customer's Atlassian instance in Forge SQL, with no external sub-processors, and uninstalling the
app removes the storage.

Paste-ready justification if the form offers a free-text field:

> docwiz stores Atlassian account identifiers in Forge SQL: the page editor's account id per
> analysed version, the account id recorded on each finding, the account id of the person who
> verified, rejected or resolved a finding (append-only review events), and the requesting account
> id on analysis jobs. It also stores the page text it quotes. Findings and verdicts are retained
> for the life of the installation, well beyond 24 hours, because the review record is the product.
> No names, emails or IP addresses are stored; no data leaves the customer's Atlassian instance; and
> uninstalling the app removes the app's storage.

If the listing asks for a support **email** rather than a URL, use a dedicated address you are happy
to publish — do not put a personal mailbox in a public listing.

## Before you submit — the three things only you can do

1. **Click-test the install link** in a private window and, if it works, confirm `TESTING.md` reads
   correctly from a judge's point of view (it assumes you are a site admin).
2. **Record and publish the video**, public, under five minutes. Cut the Rovo and Jira beats if
   either has not just worked in front of you.
3. **Answer the two questionnaire questions** above with your own experience level, and paste the
   project-dates answer verbatim.
