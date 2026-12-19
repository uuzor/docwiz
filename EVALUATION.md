# Golden-corpus evaluation — baseline (2026-12-18)

This is the first published precision/recall baseline for Docwiz's analyzer. It is deliberately
strict and small; it is a starting point, not a claim of production accuracy.

## Method

- **Corpus:** the 5 golden fixture documents in `test/fixtures/corpus/` (vendor agreement, Q3
  campaign brief, incident postmortem, onboarding policy, ADR migration note).
- **Labels:** `test/fixtures/expected/*.json` — 20 `mustFind` expectations (category + quote
  fragment), 5 `mustFind:false` negative labels, and attribution `mustNotFind` patterns.
- **Analyzer:** production prompt `v4`, confidence floor `0.70`, cap `12`, live model
  `deepseek/deepseek-v4.1-flash-1214-free` via the configured model endpoint.
- **Scoring (`src/core/evaluate.js`):**
  - a published finding is a **true positive** only if it matches one unused golden expectation
    by category and quote fragment;
  - every other published finding counts as a **false positive** (no “reasonable extra” credit);
  - **recall** = matched golden expectations / all `mustFind` expectations;
  - **precision** = matched findings / all published findings;
  - a `mustNotFind` attribution pattern anywhere in generated quote/reason/nextStep is a policy
    violation.
- **Reproduce:** `npm run eval:golden` (live model calls; optional `DOCWIZ_EVAL_OUT=report.json`).
  The raw report from this run is in `evaluation/golden-baseline.json`.

## Headline result

| Metric | Baseline |
| --- | ---: |
| Golden expectations (`mustFind`) | 20 |
| Published findings | 27 |
| True positives | 14 |
| **Precision** | **51.9%** |
| **Recall** | **70.0%** |
| **F1** | **59.6%** |
| Attribution policy violations | **0** |

Per document:

| Document | Precision | Recall |
| --- | ---: | ---: |
| 8200001 — Vendor agreement | 50% (3/6) | 75% (3/4) |
| 8200002 — Q3 campaign brief | 38% (3/8) | 75% (3/4) |
| 8200003 — Incident postmortem | 40% (2/5) | 50% (2/4) |
| 8200004 — Onboarding policy | 100% (4/4) | 100% (4/4) |
| 8200005 — ADR search index | 50% (2/4) | 50% (2/4) |

Per category:

| Category | Precision | Recall |
| --- | ---: | ---: |
| decision | 50% (2/4) | 100% (2/2) |
| requirement | 50% (4/8) | 67% (4/6) |
| risk | 60% (3/5) | 75% (3/4) |
| action | 40% (2/5) | 50% (2/4) |
| deadline | 50% (2/4) | 100% (2/2) |
| financial | 100% (1/1) | 50% (1/2) |

## What the false positives look like

The strict label set does not give credit to plausible extra findings, so some “false positives”
are useful findings the labels did not include. Examples from this run:

- `8200002` — *“The landing page is blocked on the new pricing page, which has no owner yet.”*
  (risk; a reasonable finding not in the golden list)
- `8200002` — *“Any spend above $120,000 requires finance approval.”* (requirement; valid but not
  labelled)
- `8200003` — *“Tomas to own the fix by 5 December 2026.”* (action text that was labelled as
  action, but the model’s category/fragment did not match the strict expectation)
- `8200005` — *“Mitigation: keep the indexing contract behind an internal interface so the provider
  can be…”* — model flagged a mitigation/requirement fragment that the golden list did not
  require.
- `8200001` — *“Security addendum v3 is still unsigned.”* — a useful status risk, not a labelled
  expectation.

This is exactly why the baseline needs a broader human-labelled set: some errors are real false
positives, some are label gaps, and some are category-boundary disagreements. The next step is to
hand-label the 14 seeded `solenym` sample pages and publish a second, larger baseline with an
adjudicated label set.

## What is already demonstrably good

- **No fabricated attribution:** zero `mustNotFind` violations across 27 findings.
- **No fabricated quotes:** quote validation is enforced before scoring; unmatched model prose is
  not counted as a finding.
- **Onboarding policy:** 100% precision/recall on the clearest policy document.
- **The weak areas are visible and addressable:** action extraction and strict recall on
  financial/requirement categories.

## Limitations

- Only 5 fixture documents and 20 positive labels; the broad 14-page sample library is measured
  separately below.
- Strict category matching penalises defensible category disagreement.
- Unmatched findings are all counted as false positives; a larger adjudication set will separate
  label gaps from errors.
- One model and one run in this section; the sample-library measurement below repeats the run and
  reports the variance.

---

# Labelled measurement — 14-page sample library (2026-12-19)

The golden baseline above is five synthetic fixtures. This section measures the analyzer on the
fourteen pages a reviewer can open in the dev space, which is the corpus the demo actually shows.

## Method

- **Corpus:** the fourteen pages of the Docwiz Sample Library in space `solenym`
  (`test/fixtures/sample-library/corpus/*.json`). Each fixture carries the real Confluence page id
  and version, and the body is the same text `scripts/seed-sample-pages.js` puts on the site —
  both read `scripts/lib/sample-pages.js`, so the offline corpus and the live pages cannot drift
  apart silently.
- **Labels:** `test/fixtures/sample-library/expected/*.json` — 82 hand-written expectations
  (80 `mustFind`, 2 `mustFind:false` for claims that are defensible but not required) plus
  `mustNotFind` attribution patterns on the pages where the text explicitly says an owner is
  missing. Labels were written from the page text alone, before the analyzer was run on it, and
  are committed: a claim is labelled if a careful reviewer would want it surfaced.
- **Scoring:** unchanged `src/core/evaluate.js`. A finding is a true positive only when it has
  the labelled category *and* its quote contains the labelled fragment; every other published
  finding is a false positive. Recall is matched labels over `mustFind` labels.
- **Two extra counts, reported separately and not folded into the headline:** findings that match
  a label's quote under a *different* category ("same claim, different category"), and findings
  that match no label at all ("no label at all"). The first is a taxonomy-boundary disagreement,
  the second is either a label gap or a real error and is printed for a human to read.
- **Reproduce:** `npm run eval:library` (live model calls; optional `DOCWIZ_EVAL_OUT=report.json`).
  Raw reports: `evaluation/sample-library-baseline.json` (run 2) and `evaluation/sample-library-run1.json`.

## Headline result

| | Run 1 | Run 2 |
| --- | ---: | ---: |
| Pages | 14 | 14 |
| Labels (`mustFind`) | 80 | 80 |
| Published findings | 79 | 78 |
| True positives (strict) | 69 | 69 |
| **Precision (strict)** | **87.3%** | **88.5%** |
| **Recall (strict)** | **86.2%** | **86.3%** |
| F1 | 86.8% | 87.3% |
| Same claim, different category | 7 | 7 |
| No label at all | 2 | 1 |
| Claim-level precision (category ignored) | 96.2% | 97.4% |
| Claim-level recall | 95.0% | 95.0% |
| Attribution policy violations | 0 | 0 |
| Priority agreement among matches | 35/69 (51%) | 36/69 (52%) |

Two runs of the same code and prompt differ by 1.2 points of precision and 0.1 of recall: page
selection is stable, the tail is not. Quote-level facts are identical between runs; what moves is
which borderline claims get published and how they are categorised.

## By category (run 2)

| Category | Precision | Recall |
| --- | ---: | ---: |
| financial | 100% (5/5) | 63% (5/8) |
| question | 100% (6/6) | 86% (6/7) |
| action | 100% (14/14) | 93% (14/15) |
| risk | 92% (12/13) | 92% (12/13) |
| deadline | 85% (11/13) | 79% (11/14) |
| requirement | 80% (16/20) | 94% (16/17) |
| decision | 71% (5/7) | 83% (5/6) |

## What the misses actually are

- **The reproducible weakness is money inside a rule.** Both runs miss the same three financial
  labels: "any purchase over $25,000 requires approval from two budget holders", "the delegated
  approval limit for team leads is $5,000", and "the committee approved a contingency budget of
  $40,000". The claims are published, but as `requirement` or `decision` rather than `financial`.
  Amounts that are the *subject* of a sentence are found; amounts used as a *threshold* are filed
  under the obligation they gate. This is the one thing to fix in the prompt, and it costs about
  three points of strict recall on this corpus.
- **Category boundaries, not fabrication.** Seven of the eleven misses in run 2 are the same
  sentence filed under a neighbouring category (`action` vs `deadline`, `financial` vs
  `requirement`, `requirement` vs `decision`). Strict scoring counts each one twice — as a false
  negative and as a false positive — which is why strict recall (86%) and claim-level recall (95%)
  differ so much.
- **One label artefact.** "Q3 Launch Plan" states the missing-owner fact twice, in Risks and
  again as an open question. The analyzer publishes it once, which is the right behaviour; the
  label set counts two claims. Strict recall on that page reads 91% for a dedup that should not
  be penalised.
- **Nothing invented.** A candidate whose quote is not found verbatim in the page text is dropped
  before it can become a finding (`locateQuote` in `src/core/analyze.js`), and the stored excerpt
  is sliced out of the source text. So no published quote can be a fabrication, and the "no label
  at all" list is a selection question — is this sentence worth a reviewer's attention? — not a
  grounding one. In both runs that list held one or two sentences that are genuinely in the page
  (a dependency and a runbook owner) and simply not in the label set.

## Limitations

- 82 labels over 14 pages, written by one reviewer (the agent) without a second adjudicator.
- One model, two runs. Priority agreement (51%) is measured but not yet tuned; priority does not
  affect strict scoring.
- The corpus is deliberately well-structured (headings, short paragraphs). Prose pages will score
  lower, and the golden fixtures — which are closer to prose — score 51.9% strict precision. The
  difference between the two numbers is mostly page shape, not model behaviour.
