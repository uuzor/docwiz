# Recording sheet — the Devpost demo video

Target: **4:45**, hard ceiling 5:00. One take per beat, cut together; do not try to record it in a
single pass. The spoken script is `demo/script.md` Part A — this sheet is the operational side:
what has to be true before you hit record, and what to do when a beat misbehaves.

## The state the site must be in before recording

Recording fails when the product is in the wrong state, not when the script is wrong. Fix the state
first.

| Thing | Required state | Why |
| --- | --- | --- |
| Space `solenym` | Indexed and analysed, dashboard shows 14 of 14 | Every beat depends on real findings |
| Q3 Launch Plan (`4915227`) | At a version whose findings include the "no confirmed owner" risk, **unverified** | The verify beat needs a finding with no verdict |
| That same page | Edit ready to make: a date you can change and save | The staleness beat needs a real edit |
| Jira | **Only if you have tested the click end to end.** Otherwise no Jira task exists for that finding and the beat is cut | Showing an untested write is worse than not showing it |
| Rovo agent | Enabled, and you have already run one prompt in the last hour | First prompt after idle is slow and may look broken |
| Browser | One window, three tabs: the page, `/docwiz`, Rovo Chat. Zoom 110%. Bookmarks bar hidden | Cursor travel between tabs is dead air |
| Notifications | Off. Slack closed. No personal tabs | One popup ruins a take |
| Screen | 1920×1080, no retina scaling, cursor highlight on | Judges watch on laptops |

Do a full rehearsal of beats 4 and 5 (verify → edit → analyze → re-verify). They are the only beats
that change state, and they are the only ones that can leave the site unusable for a second take.
After rehearsal, **revert the page to the state above** (restore the original date, re-verify or
reset the finding as needed).

## Beat sheet

| Clock | Beat | Screen | Risk | If it goes wrong |
| --- | --- | --- | --- | --- |
| 0:00–0:25 | The hook | Q3 Launch Plan at Risks → cut to Steering Committee Minutes at Open questions | Low | Re-record; no state involved |
| 0:25–0:45 | What it is | Macro on the launch plan | Low | Reload the page before rolling |
| 0:45–1:45 | Nothing is invented | One card; scroll up to the same sentence in the body | Quote must be visible in both places | Pick a card whose quote is short enough to show in one screen |
| 1:45–2:25 | Verdict, then the page moves | Verify → edit date → save → Analyze → Refresh | **Highest.** Analysis latency; the finding may not return as needs-re-verification if the edit does not touch its quote | Edit the sentence the finding quotes, not an unrelated date. If analysis exceeds 30 s, say the line over a spinner still and cut to the result — do not fake it |
| 2:25–3:15 | Whole space | `/docwiz` → coverage → This week → Inspect | Medium: dashboard may show a filter from earlier | Clear filters before rolling |
| 3:15–3:45 | Rovo | Chat → agent → "What needs attention in solenym this week?" | **Medium-high: read path unverified.** Keep only if the counts match the dashboard | Cut the beat entirely and go from 2:25 straight to the numbers. Do not narrate an agent you did not see answer |
| 3:45–4:20 | One write | Inspect → Create Jira task → issue key | **Only if tested.** Untested write on camera is a coin flip | Cut the beat |
| 4:20–4:45 | Numbers and limits | Findings table, or a slide | Low | Read from a slide if you stumble |

## Cut order when you are over time

1. The Jira beat (0:35) — the product story survives without it.
2. The Rovo beat (0:30) — the agent is in the submission text and the README.
3. Inspect (0:20) — keep coverage and This week.
4. The hook's second page (0:10) — keep the first.

Never cut the staleness beat. It is the only part of the video that cannot be inferred from a
screenshot.

## What not to show

- The space **homepage** (`4063482`). It is a container and is not analysed; it will produce "not
  analysed" on camera.
- Any page or space you have not checked for client names, real customer data or personal email
  addresses.
- The agent's read path unless it just worked in front of you.
- Our internal evaluation scripts, terminals, or the developer console.
- A spinner longer than three seconds without a voiceover line explaining what is happening.

## Post-production

- Cut on the word, not on the click. Every beat should start with a full screen already painted.
- No music, no zooms, no cursor effects beyond a highlight. The product is the subject.
- Captions: on. Burn in nothing else.
- Export 1080p, H.264, under 200 MB.
- Upload as **Unlisted** first, check that processing finished and the audio is in sync, then switch
  to **Public**. Devpost requires a public video.
- Title, description, tags and chapters: `demo/youtube.md`.
