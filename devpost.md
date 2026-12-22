# docwiz — Devpost submission

## Inspiration

The theme was "Build with context. Ship with confidence." The two halves are not the same problem,
and the second one is the hard one.

Confluence is where teams write decisions down and then lose track of them. The failure we kept
finding was not a missing page. It was two pages in the same space, both current, both approved,
disagreeing about who owns a migration — and nobody able to say whether anyone had checked either
claim since the last edit. Search found the page. Nothing found the sentence. A chatbot summarised
the page, and then we could not check the summary, because the summary was the evidence.

So we built the thing we wanted while staring at a page we were about to sign off: not a summary of
related context, but the page's own commitments — quoted, attributed, and marked with whether a
human has checked them since the page last changed.

## What it does

docwiz reads a Confluence space and turns prose into a reviewable record. It extracts findings
across seven categories — decision, requirement, risk, deadline, financial, action, question — and
anchors every one to a verbatim span of the page.

- **Every finding is a quote, not a paraphrase.** If the model proposes a sentence the page does not
  contain, it is dropped before it can become a finding. A published quote is always a real span of
  the real document.
- **Every finding starts at Needs review.** A person verifies, rejects or resolves it. Verdicts are
  append-only events, so "who signed this off, against which page version" stays answerable later.
- **Verified findings do not stay green after an edit.** When the page changes, a verified finding
  becomes **Needs re-verification** rather than silently remaining true.
- **The page states its own review state in counts** — `4 verified · 2 need re-verification ·
  1 rejected` — computed from verdicts, never a model's confidence score.
- **Five surfaces, one read path.** A page macro, a byline badge with a popup, a space dashboard
  with coverage and a "This week" panel, a context-menu action on selected text, and a Rovo agent
  plus read-only MCP tools over the same record.
- **Jira only when asked.** A reviewer creates one Jira task from a finding, on a click; docwiz
  records the link and an audit event. It never mirrors a board and never writes to Confluence.

## How we built it

Forge, end to end, with no external service in the data path.

- **UI Kit 2 (`@forge/react`) for all five surfaces.** One style module holds every `xcss` object,
  so design tokens are used rather than hard-coded colours and both themes work.
- **Forge SQL for state** — documents, versions, findings, annotation events, evidence, links,
  jobs, usage. Schema changes are additive and applied on demand.
- **Forge-hosted models.** No API keys, no egress: analysis runs on the platform's own LLM, one
  budgeted call per page, with a daily token budget enforced in the admin settings.
- **Async by default.** Page events refresh a page's corpus immediately; analysis runs on a queue
  consumer, so the 25-second resolver boundary is never in the path of a user action. A nightly
  scheduled sweep catches drift.
- **Deterministic indexing first, model second.** Blocks, entities (money, dates, quarters,
  durations, percentages) and links with exact offsets are extracted without a model, so freshness,
  similarity and drift are cheap and reproducible.
- **Rovo and MCP.** Three read-only MCP tools (`get-page-findings`, `search-findings`,
  `attention-digest`) declared under `rovo:mcp`, for third-party agents; and the app's own Rovo
  agent under `rovo:agent`, which can additionally call the three mutating actions — gated in the
  prompt and confirmed by Forge's own action dialog.
- **An evaluation harness, not a vibe check.** Five synthetic golden fixtures plus fourteen real
  sample pages with 82 hand-written labels, run against the live model.

591 unit tests and 42 integration tests, `node:test`, no mocks in the read path.

## Challenges we ran into

**The model invents quotes, and it invents people.** Grounding is exact substring matching against
stored block text, and a quote that is not found is dropped — which cost recall and was worth it.
Attribution was the harder call: the obvious feature is an "owner" field, and the obvious
implementation is to let the model fill it. We removed the field. Authorship comes from Confluence
version history, sensitivity comes from page labels, and the UI says "no owner assigned" rather than
guessing.

**Staleness is four states, not one.** A finding can be carried into a new version, removed because
its sentence left the page, or unflagged because the model did not flag it again. "Removed" does not
mean "fixed", and the UI says so in those words.

**Scopes are a design surface.** Confluence API v2 accepts granular scopes only — the classic
`read:confluence-content.all` answers 401 — and Teamwork Graph returns empty data rather than an
error when a scope is missing. That combination makes a half-built graph feature look broken, so we
request no graph scopes at all until owner resolution ships. The app holds no permission to write to
Confluence, which makes read-only a property of the manifest rather than a promise.

**UI Kit tells you what you cannot build.** There is no `Table` (use `DynamicTable`), no portals,
no DOM access, and `DynamicTable` declares sort props that nothing can write. The dashboard sorts
client-side behind buttons instead of pretending.

**The agent failed in public, in the most instructive way.** Our first live run pointed the agent at
a page id and it answered that the page "has not been analyzed yet, so there are currently no
findings". That page was the space homepage — a container the crawler does not analyse — and our
own starter had sent it there. Worse, the agent then offered to queue an analysis nobody had asked
for, and narrated progress it could not observe. All three were prompt defects, and all three are
now rules: *nothing recorded is not nothing found*; *finding out a page is unanalysed is not an
instruction to analyse it*; *you cannot poll, so hand back to the user*.

**Tooling friction, twice a day.** The Forge CLI's global install is blocked by permissions, the dev
container wipes `$HOME` between sessions, and our first attempt to automate the reinstall failed
silently because `npm init -y` rejects a dotted directory name. It now lives in a script that
installs, configures and loads credentials on first use.

## Accomplishments that we're proud of

- **88.5% precision and 86.3% recall** under strict category-and-quote matching on fourteen pages
  with 82 hand-written labels; **97.4% / 95.0%** when the category boundary is set aside; zero
  attribution-policy violations.
- **Read-only is structural.** No Confluence write scope exists in the manifest, so the guarantee
  cannot be broken by a future bug in our code.
- **A review record, not a status flag.** Verdicts are events, so the answer to "who approved this,
  and against which version" survives re-analysis and page edits.
- **One read path.** The macro, the dashboard, the Rovo agent and MCP all render the same payload,
  including the stale flag and the human verdict — a tool caller sees exactly what a reader sees.
- **The agent ships in the manifest.** `rovo:agent: docwiz-agent` in `manifest.yml` — no Studio
  build, no copy-pasted instructions: six actions, a mutation gate, and a test that asserts the
  documented prompt is byte-identical to the one in the manifest.
- **We deleted our own claims.** During review we removed every statement about Teamwork Graph,
  owners and confidentiality that the app could not support. The submission says less than the first
  draft and is worth more.

## What we learned

**A summary is unfalsifiable; a quote is checkable.** Once you accept that, most of the product
design follows: anchors, offsets, dropped quotes, per-finding confidence, verdicts as events.

**"Not analysed" and "no findings" must never be the same sentence.** Our agent collapsed them, and
it was right to — the prompt did not tell it not to. Ambiguity in a prompt becomes a wrong answer in
front of a user.

**An agent needs to be told what it cannot do.** Telling it which tools it has was not enough; the
missing instruction was "you cannot wait or poll", which is the difference between a queued job and
a fabricated result.

**Documentation drifts into fiction unless something checks it.** The prompt is now compared against
the manifest in the test suite, because a paraphrased prompt in a doc is a claim about code that no
longer exists.

**Every scope is a consent screen.** Requesting one is a product decision with a support cost, not a
line in a file.

## What's next for Docwiz

- **Audit export and a drift timeline** — the review record is already append-only; the next step is
  to let a team read it as a history rather than a snapshot.
- **A review-debt scoreboard** — which pages are carrying unverified critical findings, and for how
  long. The data is there; the surface is not.
- **Attachment ingestion** — `.docx` including tracked changes, and text-layer PDFs, behind an
  `anchor_type` so a quote still points at its source. One scope, one parser branch.
- **Owner resolution via Teamwork Graph** — designed and deliberately unshipped until there is a
  user-visible feature to justify the scopes, because a graph scope that returns nothing looks like
  a bug.
- **Comment ingestion, done honestly** — unresolved threads are a real gap, but a comment claim has
  to be quoted and attributed like any other finding, with a retention rule and a privacy statement
  that names it. Not a "recent discussions" summary panel.

## Try it

Install (Forge, Confluence Cloud): [install docwiz](https://developer.atlassian.com/console/install/9c6719ee-23dd-458f-bed2-d9f2334b5963?signature=AYABeEVMoPHqcDHNvAclDbhOeswAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB4P9ZpBLFNcLiLGlapEW0TwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDGUS6GMRfk%2BqHs%2BvzgIBEIA7TDnIX%2FCBqyN4f9k1S5fIy%2FteEn%2Bai1Obmloy1SCawqiIAuG9IVjEDNGVBlrN%2Bs4alquUJW55rhXqAx0AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFbQfcQ9oZuqYZgCIabLVsUAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM7jwP29S1XvuI6fWSAgEQgDuugAXCEmEIRzDCXNwzOZKSkCXWDDSziEd8QUmzNegpP26kCWOIu9jan6m%2FrX6XQihRNqMx1mKEp%2FsvmAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAWGcOpwxP1hR9FM58heQe1EAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwB5ecIiWf7%2BLHDzCoCARCAO7Ay0FRxBsPimhGhW6A1Or%2BZRQjIjxW6yU7x83Qy6KA3wPapNPgr0CXQa5HoDHX2YTv%2FY8XlasZCeVv4AgAAAAAMAAAQAAAAAAAAAAAAAAAAAGaHLq3WBNj7PypWE1u9Nqz%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKSr6V5o7njULdJeqOMbf3lflghWalFZAVQiExPSFpHZ6smuy3AqruaMA08wFZiu9lob2UKPEc9lOiT2VsD1xqLoUY%3D&product=confluence)

Judge-facing test path, in `TESTING.md`: install, pick a space, **Index** then **Analyze**, verify
one finding, edit the page, watch it become **needs re-verification**. No credentials are required —
the app reads pages in your own site and sends nothing outside Atlassian.

## Built with

Forge, Forge UI Kit 2, Forge SQL, Forge-hosted LLM, Forge events and queues, Rovo agents, MCP,
Confluence Cloud REST API v2, Jira REST API, Node.js 26, `node:test`.
