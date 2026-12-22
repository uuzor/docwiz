# Codegeist 2026 — submission package

Status of the six things the submission needs. Facts below are checked against the repository and
the Forge CLI; the three items marked **you** cannot be done from here.

| # | Item | Status |
| --- | --- | --- |
| 1 | Public YouTube video, under 5:00 | **you** — script `demo/script.md`, run sheet `demo/recording-sheet.md`, metadata `demo/youtube.md` |
| 2 | Forge installation link for judges | **Signed link ready** — click-test once in a private window (see below) |
| 3 | Forge Developer Console App ID | Ready: `9c6719ee-23dd-458f-bed2-d9f2334b5963` |
| 4 | Testing instructions and credentials | Ready: `TESTING.md`. **No credentials required** — judges install into their own site |
| 5 | Project start date / pre-existing? | Ready: first commit **2026-12-17**, so **no**, it did not exist before 27 October 2026 |
| 6 | Forge experience and AI-tools answers | Drafts below; **you** confirm the wording of the questions and the experience level |

## 2. Installation link

**App ID:** `9c6719ee-23dd-458f-bed2-d9f2334b5963`
**App ARI:** `ari:cloud:ecosystem::app/9c6719ee-23dd-458f-bed2-d9f2334b5963`
**Console:** https://developer.atlassian.com/console/myapps/9c6719ee-23dd-458f-bed2-d9f2334b5963

**Install link (signed, from the Forge console):**

```
https://developer.atlassian.com/console/install/9c6719ee-23dd-458f-bed2-d9f2334b5963?signature=AYABeEVMoPHqcDHNvAclDbhOeswAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB4P9ZpBLFNcLiLGlapEW0TwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDGUS6GMRfk%2BqHs%2BvzgIBEIA7TDnIX%2FCBqyN4f9k1S5fIy%2FteEn%2Bai1Obmloy1SCawqiIAuG9IVjEDNGVBlrN%2Bs4alquUJW55rhXqAx0AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFbQfcQ9oZuqYZgCIabLVsUAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM7jwP29S1XvuI6fWSAgEQgDuugAXCEmEIRzDCXNwzOZKSkCXWDDSziEd8QUmzNegpP26kCWOIu9jan6m%2FrX6XQihRNqMx1mKEp%2FsvmAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAWGcOpwxP1hR9FM58heQe1EAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwB5ecIiWf7%2BLHDzCoCARCAO7Ay0FRxBsPimhGhW6A1Or%2BZRQjIjxW6yU7x83Qy6KA3wPapNPgr0CXQa5HoDHX2YTv%2FY8XlasZCeVv4AgAAAAAMAAAQAAAAAAAAAAAAAAAAAGaHLq3WBNj7PypWE1u9Nqz%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKSr6V5o7njULdJeqOMbf3lflghWalFZAVQiExPSFpHZ6smuy3AqruaMA08wFZiu9lob2UKPEc9lOiT2VsD1xqLoUY%3D&product=confluence
```

This is the real link: the `signature` parameter is a signed token that authorises the install. My
earlier hand-built link had the right path and no signature, which is why it could not be verified —
it would not have worked. Any Atlassian site administrator who opens this one can install docwiz on
their own site, which is exactly what a judge needs.

Two things to know about signed links:

- **Test it once in a private window.** It should show the app name, the version and an **Install**
  button, before you paste it anywhere.
- **If the page refuses the install** ("not available", "no deployment in this environment"), the
  link points at a production deployment that does not exist yet. Either approve the major version
  and deploy to production, or regenerate the link from a development install.
- **They can be revoked or expire.** If the page says the link is no longer valid, regenerate it:
  Forge console → your app → **Distribution** → install link (or `scripts/forge.sh install -p
  Confluence -s <site>` and copy the URL it prints). Paste the fresh one into Devpost and
  `TESTING.md`. Regenerating takes a minute, so do it on submission day rather than a week early.

The link installs the **development** deployment (8.9.0), which is the version that has been tested.
A production deployment is still blocked on an approval click:

```
scripts/forge.sh deploy -e production
# Error: [DEPLOY_APPROVAL_REQUIRED] This deployment needs 1 approval.
#   "Change due to scope modification" — MAJOR_VERSION_RULE
```

That approval is a consent step for a scope change, so it is yours to click, not mine:

```
scripts/forge.sh deploy -e production --approve MAJOR_VERSION_RULE
```

Do that only if you have time to re-test afterwards. The signed development link works for judges
either way.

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
