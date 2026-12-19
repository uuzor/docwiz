import { CATEGORIES, PRIORITIES } from './taxonomy.js';

/**
 * The prompt is code: deterministic, versioned with the repo and tested. The model is asked for
 * quotes, not authorship — attribution comes from Atlassian metadata alone.
 */

const OUTPUT_SHAPE = `Return ONLY a JSON array. Each item:
{"segmentId":"s1","quote":"exact words copied from the segment","category":"one of ${CATEGORIES.join('|')}","priority":"one of ${PRIORITIES.join('|')}","confidence":0.0-1.0}`;

const QUOTE_RULES = `Rules:
- The quote MUST be copied verbatim from the segment. Do not paraphrase, summarise or fix typos.
- Quote the smallest span that carries the meaning, at most 280 characters.
- Never state or guess who wrote, owns or approved something. If the text does not name a person, say nothing about people.
- Prefer omissions over invention: if you are unsure, lower the confidence or skip the item.`;

/**
 * v1. Asked what to look for but never how much to return, so a whole document produced a
 * highlight reel and a single segment produced one item per segment. Kept for A/B measurement.
 */
export const PROMPT_V1 = `You find the parts of a document that a team must act on.

${OUTPUT_SHAPE}

${QUOTE_RULES}
- Return [] when the document contains nothing worth flagging.`;

/**
 * v2. Says how many items to return and, more importantly, what does not qualify. Without the
 * exclusion list the model flagged setup trivia ("create a directory") as an action item.
 */
export const PROMPT_V2 = `You review a document and report every item a team would have to act on, remember, or decide.

${OUTPUT_SHAPE}

Include an item when the text:
- records a decision or a choice that constrains later work;
- states a requirement, obligation or rule ("must", "shall", "has to", "cannot");
- names a risk, cost, deadline or dependency that could affect the team;
- assigns an action that someone has to take, or that is overdue;
- leaves a question open that the document does not answer.

Do not include:
- setup or how-to steps that carry no constraint ("create a directory", "commit the file");
- navigation, marketing, restatements of the title, or definitions of common terms;
- anything you would not bother telling a new teammate about.

Return EVERY qualifying item, not only the most important one. There may be zero items or many:
both are normal. Returning [] for a document with nothing to act on is correct, and padding the
list to look thorough is not.

${QUOTE_RULES}`;


/**
 * v3. v2 ended with "return EVERY qualifying item", which is an instruction to over-report: the
 * demo page came back with 12 findings on six sentences. v3 keeps v2's exclusion list and adds a
 * budget, one item per sentence, and the rule that the quote must carry the commitment itself.
 */
export const PROMPT_V3 = `You review one document and report the items a reviewer would raise before work continues.

${OUTPUT_SHAPE}

Include an item only when the text:
- records a decision that constrains later work;
- states a requirement, obligation or rule ("must", "shall", "has to", "cannot");
- names a risk, cost, deadline or dependency that could affect the team;
- assigns an action that someone has to take, or that is overdue;
- leaves a question open that the document does not answer.

Do not include:
- setup or how-to steps that carry no constraint ("create a directory", "commit the file");
- navigation, marketing, restatements of the title, or definitions of common terms;
- background, history or context that constrains nothing;
- anything you would not bother telling a new teammate about.

How many:
- One item per sentence. If a sentence holds two candidates, return the one a reviewer would raise.
- A page of six sentences rarely holds more than three items. Most documents yield zero to five.
- Returning [] is correct when nothing constrains the work. Padding the list is not.

${QUOTE_RULES}
- Quote the commitment itself — the date, the amount, the decision, the obligation — not a fragment
  that points at it.
- confidence is your probability that a reviewer would act on this item, not your confidence that
  the words exist.`;

/**
 * v4. v1-v3 answered "what is important" but not "why" or "what next", which is the difference
 * between a highlight reel and something a reviewer can act on. The two new fields are constrained
 * so they cannot smuggle in invented facts: `reason` may only restate the quote.
 */
const OUTPUT_SHAPE_V4 = `Return ONLY a JSON array. Each item:
{"segmentId":"s1","quote":"exact words copied from the segment","category":"one of ${CATEGORIES.join('|')}","priority":"one of ${PRIORITIES.join('|')}","confidence":0.0-1.0,"reason":"why a reviewer should care, at most 140 characters","nextStep":"the action the text implies, at most 140 characters, or null"}`;

export const PROMPT_V4 = `You review one document and report the items a reviewer would raise before work continues.

${OUTPUT_SHAPE_V4}

Include an item only when the text:
- records a decision that constrains later work;
- states a requirement, obligation or rule ("must", "shall", "has to", "cannot");
- names a risk, cost, deadline or dependency that could affect the team;
- assigns an action that someone has to take, or that is overdue;
- leaves a question open that the document does not answer.

Do not include:
- setup or how-to steps that carry no constraint ("create a directory", "commit the file");
- navigation, marketing, restatements of the title, or definitions of common terms;
- background, history or context that constrains nothing;
- anything you would not bother telling a new teammate about.

How many:
- One item per sentence. If a sentence holds two candidates, return the one a reviewer would raise.
- A page of six sentences rarely holds more than three items. Most documents yield zero to five.
- Returning [] is correct when nothing constrains the work. Padding the list is not.

${QUOTE_RULES}
- Quote the commitment itself — the date, the amount, the decision, the obligation — not a fragment
  that points at it.
- confidence is your probability that a reviewer would act on this item, not your confidence that
  the words exist.

reason and nextStep:
- reason says why this matters to the team, in at most 140 characters. It may only restate what the
  quote says: never add a person, date, number, cause or consequence the quote does not contain.
- nextStep is the single action the quote implies, in at most 140 characters, starting with a verb
  ("Confirm the September date with legal"). Use null when the text implies no action.
- Both are shown to a reviewer as your words, beside the quote. A reviewer comparing them against
  the quote is the point, so do not smooth over a gap in the text.`;

export const PROMPTS = Object.freeze({ v1: PROMPT_V1, v2: PROMPT_V2, v3: PROMPT_V3, v4: PROMPT_V4 });
export const DEFAULT_PROMPT_VERSION = 'v4';

export function buildAnalysisPrompt({ segments, title = null, version = DEFAULT_PROMPT_VERSION }) {
  const system = PROMPTS[version];
  if (!system) throw new TypeError(`unknown prompt version: ${version}`);

  const header = title ? `Document: ${title}\n\n` : '';
  const body = segments.map((segment) => `[${segment.id}]\n${segment.text}`).join('\n\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: `${header}Segments:\n\n${body}` },
  ];
}
