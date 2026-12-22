# Testing docwiz — for judges

docwiz is a Forge app for Confluence Cloud. It is **read-only against Confluence**: the app holds
no permission to write page content, comments or attachments. The only write it can make is a Jira
task, and only when you click **Create Jira task**.

**No credentials are required and none are shared with us.** You install the app into your own
Confluence site, and every page it reads is a page in your site. There is no external service in the
data path: extraction runs on Atlassian's own Forge-hosted model, so no page text leaves Atlassian
and there are no API keys to supply.

## 1. Install

Open the install link and choose your Confluence site. You need to be a site admin.

https://developer.atlassian.com/console/install/9c6719ee-23dd-458f-bed2-d9f2334b5963?signature=AYABeEVMoPHqcDHNvAclDbhOeswAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB4P9ZpBLFNcLiLGlapEW0TwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDGUS6GMRfk%2BqHs%2BvzgIBEIA7TDnIX%2FCBqyN4f9k1S5fIy%2FteEn%2Bai1Obmloy1SCawqiIAuG9IVjEDNGVBlrN%2Bs4alquUJW55rhXqAx0AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFbQfcQ9oZuqYZgCIabLVsUAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM7jwP29S1XvuI6fWSAgEQgDuugAXCEmEIRzDCXNwzOZKSkCXWDDSziEd8QUmzNegpP26kCWOIu9jan6m%2FrX6XQihRNqMx1mKEp%2FsvmAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAWGcOpwxP1hR9FM58heQe1EAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwB5ecIiWf7%2BLHDzCoCARCAO7Ay0FRxBsPimhGhW6A1Or%2BZRQjIjxW6yU7x83Qy6KA3wPapNPgr0CXQa5HoDHX2YTv%2FY8XlasZCeVv4AgAAAAAMAAAQAAAAAAAAAAAAAAAAAGaHLq3WBNj7PypWE1u9Nqz%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKSr6V5o7njULdJeqOMbf3lflghWalFZAVQiExPSFpHZ6smuy3AqruaMA08wFZiu9lob2UKPEc9lOiT2VsD1xqLoUY%3D&product=confluence

Then, in Confluence, open **Apps → docwiz** (space dashboard) or add the **docwiz** macro to any
page.

## 2. Point it at a space (about 2 minutes)

1. Open **Apps → docwiz → Settings** (or **Space settings → docwiz**).
2. Select the space you want analysed. Any space with real prose works; a project plan, meeting
   notes or a decision log is ideal.
3. Click **Index**. This is free and deterministic — it stores paragraphs and entities, and calls
   no model. It takes seconds for a small space.
4. Click **Analyze**. This spends model tokens, one budgeted call per page, and runs on a queue.
   A handful of pages takes under a minute.

You can watch progress on the same screen. Findings appear as pages finish.

## 3. The five-minute test path

| Step | Do this | What a pass looks like |
| --- | --- | --- |
| 1 | Open an analysed page | The **docwiz** byline badge shows `docwiz · N findings · <priority>`, and the macro lists finding cards |
| 2 | Read one card | The quote is a real sentence from the page above it, and **Why it matters** / **Next** are specific to that sentence |
| 3 | Click **Verify** on one finding | Status becomes Verified with your name and today's date; the page's review line changes (e.g. `1 verified`) |
| 4 | Edit that page — change a date or a sentence — and save | The macro shows a stale banner: the findings describe an older version |
| 5 | Click **Analyze**, then **Refresh** | The verified finding is now **Needs re-verification**, and the original verdict is still in its history |
| 6 | Open the dashboard (**Apps → docwiz**) | Coverage (`N of M pages analyzed`), counts, a **This week** panel, and a filterable findings table |
| 7 | Open **Inspect** on any finding | Six answers: why, who (owner explicitly absent), what changed, where it came from, urgency/sensitivity, next step |

Step 4 is the point of the product. *Still true*, *changed since someone checked*, and *nobody has
looked* are three different states, and the app keeps them apart.

## 4. Optional: the Rovo agent

The agent ships in the manifest — there is nothing to build.

1. Confluence → **Chat** → **Agent selector** → **Browse agents** → search `docwiz` →
   **Docwiz document review** → **Enable**.
2. Select it and ask: **"What needs attention in this space this week?"**
3. Ask a page-scoped question using a real page id:
   **"Find the findings on page <id> and tell me which ones still need review."**
   The id is in the page URL (`/pages/<id>/...`).
4. Use the **`{ }`** button under an answer to see which tools ran and with which inputs.

The agent has three read-only tools plus three mutating actions. Mutations are gated in the prompt
and confirmed by Forge's own dialog — if you ask it a question, it should not change anything.

Note: if you point it at a space **homepage**, it will correctly answer that the page has not been
analysed. Container pages are not part of the crawl. Use a content page.

## 5. Optional: the one write

Open **Inspect** on a verified finding → **Create Jira task**. The task carries the quote, the
reason, the next step and a link back to the page. This is the only write in the app, and it only
happens on that click.

## 6. What is deliberately absent

- **No writes to Confluence.** No `write:confluence-content` scope exists in the manifest, so this
  cannot be broken by a bug in our code.
- **No owner field.** Authorship comes from Confluence version history; the UI says "no owner
  assigned" rather than letting a model guess.
- **No Teamwork Graph.** Graph scopes return empty data instead of an error when missing, so we
  request none until owner resolution ships as a real feature.
- **No comment ingestion.** Unresolved threads are a real gap; adding them needs a new scope, a
  retention rule and a privacy statement, so it is designed and not shipped.

## 7. If something looks wrong

| Symptom | Cause | Fix |
| --- | --- | --- |
| Dashboard empty | Nothing indexed yet | Settings → **Index**, then **Analyze** |
| Page says "not analyzed" | It is a container/homepage, or was excluded | Analyse a content page; check space exclusions |
| Macro shows no findings on an analysed page | Analysis found nothing above the confidence floor, or the per-page cap trimmed it | Lower the confidence floor in Settings and re-analyze |
| Agent missing from the list | App agents must be enabled once | Chat → Agent selector → Browse agents → Enable |
| Analysis seems stuck | Queue latency, or the daily token budget is spent | Check Settings for today's usage; the budget resets daily |

## 8. Uninstall

Site settings → Apps → Manage apps → docwiz → Uninstall. The app stores its own data in Forge SQL;
uninstalling removes the installation and its scheduled jobs. Nothing is written to your pages at
any point, so there is nothing to clean up in your content.
