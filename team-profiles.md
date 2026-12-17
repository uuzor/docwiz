# docwiz — Fit by team type

Weighs the install pipeline (`pipeline.md`) and the backend design (`Architecture.md`) against the
team types the README targets: legal, business, software, specialized industries, product.

The question is not "is the taxonomy good" — the README's seven dimensions are sound. The
question is **which team types the current pipeline can actually serve, and what breaks first
for the others.**

---

## 1. What the pipeline silently assumes

Everything in `pipeline.md` and `Architecture.md` rests on five assumptions. Each team type is
really a test of how well they hold.

| # | Assumption | Where it is baked in |
|---|---|---|
| A1 | The corpus is **Confluence pages** — storage-format XHTML bodies | `read:page:confluence`, crawl consumers, `body_storage` column |
| A2 | Authorship is **per version**, resolvable from page history | attribution layer (§11), `read:confluence-user` |
| A3 | An annotation anchors to an **exact text span in a body** | `annotation.span_start/span_end`, drift detection |
| A4 | Volume is measured in **pages**, and a few hundred fit the budget | wizard page counts, $0.50/h default, 1 GiB cap |
| A5 | Content lives **90 days** and that is acceptable | decision D7, retention step in the wizard |

A1 is the load-bearing one. Four of the five break the moment a team's real documents are
`.docx` and `.pdf` attachments rather than pages.

---

## 2. Legal teams

**What they keep in Confluence:** contract pages that are mostly containers — the real
documents are attachments. NDAs, MSAs, DPAs, vendor agreements, board minutes, litigation
bundles. Heavy `.docx` with tracked changes, heavy `.pdf`, and a meaningful share of **scanned
PDFs with no text layer**. Restricted permissions on almost everything.

| Dimension | Fit | Detail |
|---|---|---|
| A1 pages | **Breaks** | The valuable text is in attachments. A page-only crawl indexes a page that says "See attached MSA v7". |
| A2 authorship | **Breaks partially** | Page history tells you who *uploaded* v7, not who drafted clause 12. Real per-passage authorship lives inside the `.docx` as tracked changes (`w:ins`/`w:del`), and not at all in a PDF. |
| A3 span | **Breaks** | PDF text has no stable structure. Paragraph indices differ between the file and the rendered view. |
| A4 volume | **Strains** | One MSA is 40–120 pages. A 50-contract corpus is 250k–600k tokens — one or two analysis passes against a $1.00/h ceiling. |
| A5 retention | **Wrong** | Contracts are live for years. A 90-day index forgets the document the team is still arguing about. |

**What earns its keep here:** priority (indemnity caps, penalty clauses, liability limits),
deadlines (notice periods, renewal dates), sensitivity (legal privilege), verification status
(a clause read as "AI inferred" must never be treated as advice), and change impact — "the
liability cap moved from $500k to $2M in v8" is the single most valuable output a legal team
could get from this app.

**Where the product promise is at risk:** "never invent authorship" is the core claim. For
attachments we cannot always honour it — we can show *uploaded by* and, for `.docx`, tracked
changes. Anything else must be labelled "author not available in source" rather than guessed.

**Verdict:** highest demo value, largest gap. Doable, but it is a second ingestion branch, not
a config toggle.

---

## 3. Business teams (marketing, sales, HR, finance, support)

**What they keep:** project pages, campaign briefs, meeting notes, decision logs, onboarding
docs, policy pages, KB articles. Mostly pages. Attachments appear as decks, spreadsheets and
signed forms — important, but secondary to the page body.

| Dimension | Fit | Detail |
|---|---|---|
| A1 pages | **Fits** | Page-native. This is what the crawl already does. |
| A2 authorship | **Fits** | Page version history gives real per-version authorship, exactly as promised. |
| A3 span | **Fits** | Storage-format XHTML gives stable offsets. |
| A4 volume | **Fits** | 200–2,000 pages is the design target; $0.50/h is a sensible default. |
| A5 retention | **Fits** | 90 days matches how teams treat working documents. |

**What earns its keep:** decisions, action items, deadlines, status (pending/overdue/blocked),
and the Teamwork Graph payoff — an action item that resolves to a real owner and a linked Jira
issue is the README's strongest idea, and it works best on page content.

**Verdict:** the pipeline was effectively designed for this segment. Lowest risk, and it maps
to the "Apps for Business Teams" prize directly.

---

## 4. Software teams

**What they keep:** ADRs, RFCs, runbooks, incident postmortems, architecture notes, release
notes. Page-native, dense, Jira-linked, short-lived.

| Dimension | Fit | Detail |
|---|---|---|
| A1 pages | **Fits** | Page-native. |
| A2 authorship | **Fits** | Version history is reliable; PR-style review culture means authorship matters and is well recorded. |
| A3 span | **Fits** | XHTML bodies. Code blocks are the only awkward case. |
| A4 volume | **Fits** | Small corpora, high value per page. |
| A5 retention | **Mostly fits** | ADRs outlive 90 days more often than marketing pages do; a per-space override would help. |

**What earns its keep:** decision and risk extraction (ADR supersedes ADR), contradiction
detection ("runbook says retry 3×, postmortem says 5×"), dependency and action items routed to
Jira. The Rovo agent is a natural fit here — engineers will ask questions in chat.

**Verdict:** best fit-to-effort ratio alongside business teams, and it maps to "Apps for
Software Teams" plus the Rovo bonus prizes.

---

## 5. Specialized industries (healthcare, finance, manufacturing)

**What they keep:** SOPs, regulatory filings, certificates, inspection reports, batch records,
clinical protocols. Attachment-heavy, compliance-audited, often under data-residency or
retention obligations.

| Dimension | Fit | Detail |
|---|---|---|
| A1 pages | **Breaks** | Regulatory artefacts are PDFs. |
| A2 authorship | **Breaks partially** | Documents are authored in external systems; Confluence holds the upload. |
| A3 span | **Breaks** | Same PDF anchoring problem as legal. |
| A4 volume | **Strains** | Long documents, high per-document cost. |
| A5 retention | **Wrong** | Audit requirements are measured in years, not months. |

Additional blockers beyond legal's: an **audit trail** (who saw which annotation when) and a
defensible record of what the model asserted. We store annotations and versions, but we do not
yet store an immutable analysis log.

**Verdict:** out of scope for v1. The prize category is attractive, but the requirements are a
superset of legal's plus compliance infrastructure we have not designed.

---

## 6. Product and design teams

**What they keep:** specs, research notes, discovery interviews, launch plans. Pages plus Figma
links plus attached decks.

| Dimension | Fit | Detail |
|---|---|---|
| A1–A5 | **Mostly fits** | Same as business teams, with heavier attachment use for decks. |

**Verdict:** served adequately by the business-team pipeline; no dedicated work needed.

---

## 7. Scorecard summary

| Team type | Corpus fit | Authorship fidelity | Span precision | Cost fit | Retention fit | v1 verdict |
|---|---|---|---|---|---|---|
| Business | Pages ✓ | ✓ | ✓ | ✓ | ✓ | **Ship** |
| Software | Pages ✓ | ✓ | ✓ | ✓ | ~ | **Ship** |
| Product | Pages ✓ | ✓ | ✓ | ✓ | ✓ | Ship (no extra work) |
| Legal | Attachments ✗ | Partial | ✗ | ✗ | ✗ | **Second branch** |
| Specialized | Attachments ✗ | Partial | ✗ | ✗ | ✗ | Out of scope |

---

## 8. Gaps, ranked by what they block

| # | Gap | Blocks | Cost to close |
|---|---|---|---|
| G1 | **Attachments are not ingested.** Crawl walks pages only. | Legal, specialized, part of business | New scope + parser branch + crawl fan-out. Moderate. |
| G2 | **No normalized text layer.** Annotations assume XHTML offsets. | Any attachment | New `anchor_type` on the annotation object: `page-xhtml`, `docx-paragraph`, `pdf-text-offset`. Small schema change, wide blast radius. |
| G3 | **Authorship is narrower on attachments, but not absent.** The uploader is real Atlassian metadata; the drafter is not. | Legal, specialized | Not a blocker — a labelling requirement. `author_source` (`version_history`, `docx_tracked_changes`, `uploader_only`) plus honest rendering: "Uploaded by Anna Miller · v7". |
| G4 | **Budget is page-shaped.** One legal doc can cost 100× a page. | Legal, specialized | Estimate tokens from attachment size at crawl time; per-space budget caps; surface "would exceed budget" in the wizard. |
| G5 | **Retention is fixed at 90 days.** | Legal, specialized | Per-space retention override (90 / 365 / 730). Storage cost is the tradeoff. |
| G6 | **Scanned PDFs have no text.** | Legal, specialized | Not solvable with text LLMs. Detect and label: "scanned, no text layer — not analyzed". Honesty beats a fake annotation. |
| G7 | **Taxonomy is generic.** Legal needs clause types; industry needs controls. | Legal, specialized | Per-space taxonomy pack layered on the seven dimensions. Cheap to add, big demo payoff. |

### The one scope that decides G1

Verified with `forge lint`: attachment **download** requires a scope we do not hold —

```
GET /wiki/rest/api/content/{id}/child/attachment/{attachmentId}/download
  requires "readonly:content.attachment:confluence"
```

Attachment *listing* and restriction reads are already covered by `read:confluence-content.all`.
So attachment support costs exactly one scope — but scopes force a major version and admin
re-consent, so it has to be decided now, not after the demo.

---

## 9. What this means for the pipeline

If we stay page-only, `pipeline.md` is correct as written. If we want legal, these sections change:

| Section | Change |
|---|---|
| §2.1 Scopes | Add `readonly:content.attachment:confluence` in the same release, or accept a second re-consent later. |
| §2.2 Never request | Unchanged — attachments are read-only too, and that claim gets stronger, not weaker. |
| §3.3 Not at install | Add: no attachment parsing at install. Parsing is the most expensive step and must be consented to. |
| §4.2 Consent | Disclose attachments explicitly: contracts, signed forms and scans are a different data class from pages. |
| §4.3 Wizard | Show "212 pages · 1,430 attachments (89% PDF/DOCX)" per space, plus an estimated token cost. |
| §4.4 Health | Add per-attachment counts: parsed, skipped (scanned), failed (too large). |
| §4.5 Macro | Attachment-backed annotations must name the file and version they came from. |
| §4.1 Degraded | Add "12 attachments skipped — scanned PDFs" as a first-class banner. |

---

## 10. Recommendation

**Decision (D9): v1 ships pages only, with the attachment seams built.** The reasoning below is
what that decision was made against.

**Build v1 for business and software teams.** The pipeline, the crawl, the attribution model and
the span model all fit page content, and the Teamwork Graph plus Jira integration is strongest
there. It also hits two prize categories without contorting the architecture.

**Legal is the second branch, and the seams are already in place.** `Architecture.md` §5.2 keys
every table on `document_id`, carries `anchor_type` and `author_source`, and estimates cost per
token — so the attachment branch is one scope (`readonly:content.attachment:confluence`), one
`AttachmentSource` implementation, and one parser branch. No migration, no rewrite. The remaining
work is a per-space budget and a "legal pack" taxonomy of clause types.

What we would *not* claim in v1 is per-passage authorship for attachments. "Uploaded by Anna
Miller · v7" is honest and useful; "drafted by Anna Miller" would be invented. The uploader is
real metadata, and saying so is enough — the promise is that we never invent, not that we always
know everything.

**Say no to specialized industries in v1.** The audit-trail requirement is a real feature, not a
config flag.

---

## 11. Spikes to run before committing

1. **Attachment round trip** — download a `.docx` and a text-layer `.pdf` in a Forge function,
   parse to plain text, measure memory and wall time. This decides G1's feasibility, and the
   function memory ceiling in `manifest.yml` (currently 256 MB) is the constraint to watch.
2. **PDF text extraction quality** — do we get usable paragraph boundaries, or a soup of lines?
   G2's anchor design depends on the answer.
3. **Tracked-changes extraction** — can we map `w:ins`/`w:del` to authors and spans well enough to
   show "Anna added this clause in v7"? If not, G3 becomes uploader-only and the UI must say so.
4. **Token estimate accuracy** — compare a bytes-based estimate against actual `usage` returned by
   the LLM call, so the wizard's budget warning is not fiction.
