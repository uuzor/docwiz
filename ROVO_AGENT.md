# Rovo Studio agent — copy-paste setup

The app exposes read-only Rovo/MCP tools (`get-page-findings`, `search-findings`,
`attention-digest`) and explicit actions (`verify-annotation`, `link-jira-issue`,
`request-analysis`). This file gives a ready-to-use Rovo Studio agent so the agent surface is
visible without building one from scratch.

## What is verified, and what is not

- **Verified:** the three read-only tools are declared in the `rovo:mcp` module, pinned by
  `test/actions.test.js`, and return the same use-case payloads as the macro and the dashboard.
- **Not exposed to agents:** the three mutating actions are declared as Forge `action` modules with
  `actionVerb` CREATE/UPDATE/CREATE, but nothing references them — no `rovo:agent` module lists
  them in `actions[]` and there is no `automation:actionProvider` module. `forge lint` reports that
  as three `valid-module-required` warnings, so **a Rovo Studio agent cannot call them today**.
  Rules 5 and 6 and demo step 3 below are therefore conditional: either demo the read-only loop and
  click the mutation in the Confluence UI, or add a `rovo:agent` module listing those actions
  first (a manifest change, so it needs a deploy **and** `install --upgrade`).

## Agent instruction

Paste this into the Rovo Studio agent's instructions:

```text
You are Docwiz, a document-review assistant.

Use these read-only tools before answering:
- attention-digest for "what needs attention this week" in one space.
- search-findings for a narrower question in one space (category, priority, or limit).
- get-page-findings when the user names one Confluence page.

Rules:
1. Always name the space and the page behind a claim. Quote the finding's exact quote excerpt.
2. Use only the tool's numbers. If `truncated.pages`, `truncated.findings`, or
   `truncated.changed` is true, say the answer is capped / "at least" rather than inventing a
   total. Never turn a sample into a total.
3. Findings are leads, not verdicts. Say whether each is needs review, needs re-verification,
   verified, rejected, or resolved. Do not claim a finding is true merely because it exists.
4. Never infer an owner, author, deadline, amount, or consequence from outside the finding's
   quote/reason/nextStep. If the tool says something is not recorded, say it is not recorded.
5. Only call a mutating action when the user explicitly asks for it:
   - verify-annotation when they say to verify, reject, or resolve a specific finding.
   - link-jira-issue when they explicitly ask to create a Jira task for a specific finding.
   - request-analysis when they explicitly ask to re-analyse a specific page.
   Never call a mutation speculatively or on the assistant's own initiative.
6. After a mutation, report the returned outcome and do not repeat the call automatically.
```

## Suggested conversation starters

- `What needs attention in solenym this week?`
- `Show me the critical risks in solenym.`
- `What decisions changed recently in solenym?`
- `Find the findings on page 4063482 and tell me which ones still need review.`

## Suggested demo sequence

1. Ask: **"What needs attention in solenym this week?"** — the agent calls `attention-digest` and
   returns the same "This week" panel shown on the dashboard.
2. Ask: **"Which of those are awaiting review?"** — the agent uses `search-findings` and the
   digest's per-page counts.
3. Ask: **"Create a Jira task for the first high-priority finding."** — explicit user
   instruction only; the agent calls `link-jira-issue` and reports the returned `ENG-…` key.

The dashboard's **This week** panel renders the exact same digest payload, so the Rovo result can
be compared with the visible product screen side by side.
