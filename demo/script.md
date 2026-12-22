# Demo package

Script, shot list, pre-flight checklist and written pitch. Recording target: **5:00**, hard cap
5:30. Everything here is written to be true on the day — no beat depends on something unverified
unless the checklist says so.

---

## Part A — the 5-minute script

Spoken lines are what you say. Screen actions are what you do. Times are cumulative.

### 0:00–0:25 — The hook (two Confluence pages, no app yet)

**Screen:** Q3 Launch Plan, scrolled to Risks. Cut to Steering Committee Minutes, scrolled to Open
questions. Both are real pages in `solenym`.

> This is a launch plan for a migration. It says the historical reconciliation workstream has no
> confirmed owner.
>
> These are the steering committee minutes for the same migration. They say nobody has confirmed
> who signs off the rollback plan.
>
> Both pages are current. Both were approved. Neither page knows the other exists — and nobody is
> going to read all fourteen of them before the next review.
>
> Confluence stores pages. It does not store what those pages commit you to.

### 0:25–0:45 — What it is

**Screen:** the macro on Q3 Launch Plan, already loaded.

> docwiz reads those pages and turns them into a reviewable record: decisions, deadlines, risks,
> requirements, money and open questions. Each one is anchored to the exact sentence that says it,
> each one carries a reason it matters and a next step, and each one waits for a human to verify
> it.

### 0:45–1:45 — Nothing is invented

**Screen:** the "no confirmed owner" finding card. Read the quote, then read the same sentence in
the page body above it.

> Every finding is a quote that exists in the page. If the model proposes a sentence the page does
> not contain, we drop it before it can become a finding. The quote in this card is the sentence
> you just read — not a paraphrase, not a summary.
>
> Who wrote it? We don't know, and we say so. That name is the person who saved version 1 of this
> page. That is page history, and Confluence already gives you that. What Confluence cannot give
> you is the line underneath: nobody has verified this finding yet.

### 1:45–2:25 — The human record, and what happens when the page moves

**Screen:** press **Verify** on that card. Status becomes Verified, with your name and today's
date. Then edit the page: change "15 February" to "22 February", save.

> A verdict is an append-only event. The status is a projection; the audit trail behind it is not
> something a later analysis can overwrite.

**Screen:** back on the page, the macro shows the stale banner. Press **Analyze**, wait, refresh.

> The page changed. The finding does not silently stay verified — it comes back as needs
> re-verification, with the original verdict preserved. That distinction is the whole product:
> *still true*, *changed*, and *nobody has looked* are three different states.

> **If analysis takes more than 30 seconds**, cut here rather than show a spinner. Say the line
> over a still of the spinner and cut to the result. Do not fake the result.

### 2:25–3:15 — The same record for a whole space

**Screen:** `/docwiz`. Coverage, counts, **This week**, the findings table.

> The dashboard is the same record for the whole space: how many pages are analysed, how many
> findings are waiting, and what needs attention this week.

**Screen:** open **Inspect** on one finding.

> Inspect answers six questions in order. What matters and why. Who is responsible — and no owner
> is assigned, because we do not guess one. What changed since the last analysis. Where it came
> from: page, version, span, quote. How sensitive — and that comes from the page's own labels,
> never from the model. And what happens next.

### 3:15–3:45 — Rovo and MCP

**The agent ships in the manifest as `docwiz-agent`, so there is nothing to build — but it is not
in your agent list until you enable it.** Confluence → **Chat** → **Agent selector** → **Browse
agents** → search `docwiz` → **Enable**. The tool loop is proven (a prompt reached
`get-page-findings`, and `request-analysis` raised Rovo's own confirm dialog); the read path is
not, because the first test page was the space homepage. Run prompt 1 below and keep this beat
only if the counts match the dashboard. Otherwise skip to 3:45.

**Screen:** Rovo, prompt: *"What needs attention in solenym this week?"*

> The same three read-only tools are exposed over MCP, so Rovo and other agents answer from the
> same record — with the same counts, and the same "at least" when a result is capped. Read-only
> on purpose: an agent cannot verify a finding or create anything.

### 3:45–4:20 — One write, on one click

**Only if the Jira click has been tested end to end. If it has not, cut this beat entirely and
leave Jira out of the video.**

**Screen:** Inspect → **Create Jira task** → the issue key appears, linked.

> One write, on an explicit click, as you: a Jira task carrying the quote, why it matters, the next
> step and a link back to this page. Jira owns the work. We keep the record of why it exists.

### 4:20–4:50 — The numbers, and the limits

**Screen:** the findings table, or a slide with the four numbers.

> Fourteen pages, eighty-two hand-written labels. Eighty-eight percent precision, eighty-six
> percent recall. Ninety-seven percent when the category boundary is set aside. Zero invented
> attributions, across two runs. Those runs used our development model; the shipped app runs the
> same prompt on Atlassian's model.
>
> And it is read-only by construction. The app holds no permission to write to Confluence. It
> cannot edit your pages, even if we wanted it to.

### 4:50–5:00 — Close

**Screen:** the macro, one card, static.

> Confluence is where the work gets written down. docwiz is where you find out what it committed
> you to — and who has actually checked.

---

## Part A2 — the 90-second cut

For a submission form that caps at three minutes, or a social clip. Same four non-negotiables:
the hook, the verbatim quote, the re-verification beat, the read-only line.

| Time | Screen | Line |
|---|---|---|
| 0:00 | Q3 Launch Plan, Risks | "This plan says the historical reconciliation workstream has no confirmed owner." |
| 0:06 | Minutes, Open questions | "These minutes, for the same migration, say nobody has confirmed who signs off the rollback plan. Neither page knows the other exists." |
| 0:14 | Macro on the plan | "docwiz reads the space and pulls out the commitments — decisions, deadlines, risks, money — each anchored to the exact sentence." |
| 0:24 | The card | "That quote is in the page. If the model proposes a sentence the page doesn't contain, we drop it." |
| 0:34 | Verify | "A person verifies it. The verdict is an append-only event, not a status we can overwrite." |
| 0:44 | Edit the page, save, stale banner | "Now the page changes." |
| 0:52 | Analyze → needs re-verification | "The finding comes back as needs re-verification — with the original verdict kept. Still true, changed, and nobody has looked are three different states." |
| 1:08 | Table / dashboard | "Fourteen pages, 88% precision, 86% recall, zero invented attributions." |
| 1:18 | Macro, static | "And no write permission to Confluence at all. It cannot edit your pages." |
| 1:26 | Title card | "docwiz — what the document committed you to, and who has checked." |

---

## Part B — pre-flight checklist

Run in this order. The first four are hard gates: do not record until they pass.

| # | Check | Why |
|---|---|---|
| 1 | **Deploy `ec2f412`** (`forge deploy -e development`, then `install --upgrade` if lint asks) | It carries the `· v12` editor label. Recording before it shows the old UI and the one thing we just fixed for honesty. |
| 2 | **All 14 pages analysed**: coverage reads 14 of 14, no page waiting | A cold analysis in shot is 30–90 s of dead air |
| 3 | **One finding pre-verified** on a page you are *not* using for the re-verification beat | Proves "Verified by" appears without spending the beat |
| 4 | **Measure two latencies** with a stopwatch: (a) edit → save → stale banner, (b) Analyze → findings appear | Decides whether the 1:45 beat is live or cut |
| 5 | **Set the daily token budget to unset or high** | A gate refusal mid-take is silent in the UI and looks like a bug |
| 6 | **Test the Jira click once**, on a real finding, with a project key configured | It has never been exercised on this site. If it fails, cut the 3:45 beat and say nothing about it |
| 7 | **Enable and run the agent** (Chat → Agent selector → Browse agents → `docwiz` → Enable), then ask "What needs attention in solenym this week?" | Proves the tool loop and the read path before they are on camera. Use page **4915227** for any page-scoped prompt; 4063482 is the homepage and is not analysed. If the counts do not match the dashboard, cut the 3:15 beat |
| 8 | **Reset state**: un-verify the test verdict, restore any edited sentence, re-analyse | Otherwise "nobody has verified this" is false on camera |
| 9 | **Browser hygiene**: one window, no personal tabs, notifications off, 100–110% zoom, 1080p, cursor visible | A stray tab with another customer's site is a data-protection problem in a public video |
| 10 | **Silent full run** with a timer before recording audio | The 5:00 budget fails on actions, not on words |

**If you are behind**, cut in this order: Jira beat → Rovo beat → dashboard Inspect walk-through
(keep the table and This week). **Never cut**: the hook, the verbatim quote, the re-verification
beat, the read-only line. Those four are the pitch.

---

## Part C — written pitch

The frame is borrowed from a competitor-shaped pitch and kept because it is true of us: *the right
context at the moment of decision*. The mechanism is ours — a claim with a quote and a verdict, not
a summary.

### 50 words (submission short description)

> docwiz turns a Confluence page into decision-ready context at the moment you need it: every
> decision, risk, deadline, amount and open question, quoted from the sentence that makes it,
> attributed to the page's real history, and marked with whether a person has checked it since the
> page last changed. Read-only against Confluence.

### 300 words (submission description)

> **The problem is not missing pages. It is missing certainty.** The commitments that matter sit
> inside prose: a launch plan with an unowned workstream, minutes recording an approval nobody
> linked to the budget, a vendor summary with a 90-day notice period in paragraph nine. Search
> finds the page, not the sentence. A chatbot summarises the page, and then you cannot check the
> summary — and when the page is edited, nothing tells you which decisions were reviewed against
> the text that no longer exists.
>
> **What docwiz does.** It reads a Confluence space and extracts findings across seven categories —
> decision, requirement, risk, deadline, financial, action, question. Every finding is anchored to
> a verbatim span of the page: if the model proposes a sentence the page does not contain, it is
> dropped before it can become a finding. Each carries a deterministic priority, a reason, a next
> step, and a status that starts at **needs review**.
>
> **Why it is different.** First, a finding is a claim, not a page: it survives an edit as *needs
> re-verification* instead of silently staying true. Second, verdicts are append-only events, so
> "who signed this off, against which version" stays answerable. Third, nothing about people is
> inferred — the editor comes from page history, sensitivity from page labels, and there is no
> owner field at all; the UI says "no owner assigned" rather than guessing. The page shows its own
> review state as counted facts — *4 verified · 2 need re-verification* — never a model's
> confidence score.
>
> **Built for the platform.** Forge SQL for state, Forge-hosted models (no external egress, no API
> keys), async consumers for the long work, read-only Rovo/MCP tools over the same record, and one
> explicit Jira handoff on a click. The app holds no permission to write to Confluence, so
> read-only is a property of the manifest, not a promise.
>
> **Measured, not asserted.** 88.5% precision and 86.3% recall on fourteen pages with 82
> hand-written labels, 97.4%/95.0% at claim level, zero invented attributions.

### The before/after, in one breath

Before: two current, approved pages in the same space, both about the Northwind migration, each
saying nobody has confirmed who owns the rollback. Neither knows the other exists, and nobody has
signed anything off.

After: the same pages, each finding quoted, each one either verified with a name and a version or
flagged as needing re-verification, and the two of them visible in one review queue.

### If you present live: five slides

1. The two pages that do not know about each other (screenshot, no words).
2. What docwiz extracts — one card, quote highlighted.
3. The three states: needs review / verified / needs re-verification.
4. What we refuse to do: no writes, no invented owners, no model-guessed confidentiality.
5. The numbers and the next three things (audit export, drift timeline, review-debt scoreboard).

---

## Part D — what not to say

| Do not say | Say instead |
|---|---|
| "We track who edits what" / "we show who wrote it" | "The editor comes from page history; what we add is who verified the claim, and when" |
| "Teamwork Graph integration" | Nothing. It is designed, not shipped (`DOCUMENTATION.md` §8.4), and a graph scope with no owner feature returns empty data |
| "Runs on Atlassian" (badge) | "Uses Atlassian-hosted models and makes no external network calls" — true, and checkable in `manifest.yml` |
| "88.5% accuracy" | "88.5% precision, 86.3% recall, on fourteen pages — with our development model" |
| "Available on the Marketplace" | "Submitted for review" only once there is a ticket, otherwise nothing |
| "AI-powered document intelligence" | The two pages in the hook. Show, don't label |
