import { CATEGORIES, PRIORITIES } from './taxonomy.js';

/**
 * The prompt is code: it is deterministic, versioned with the repo and tested. The model is
 * asked for quotes, not for authorship — attribution comes from Atlassian metadata alone.
 */
export const ANALYSIS_SYSTEM_PROMPT = `You find the parts of a document that a team must act on.

Return ONLY a JSON array. Each item:
{"segmentId":"s1","quote":"exact words copied from the segment","category":"one of ${CATEGORIES.join('|')}","priority":"one of ${PRIORITIES.join('|')}","confidence":0.0-1.0}

Rules:
- The quote MUST be copied verbatim from the segment. Do not paraphrase, summarise or fix typos.
- Quote the smallest span that carries the meaning, at most 280 characters.
- Never state or guess who wrote, owns or approved something. If the text does not name a person, say nothing about people.
- Prefer omissions over invention: if you are unsure, lower the confidence or skip the item.
- Return [] when the document contains nothing worth flagging.`;

export function buildAnalysisPrompt({ segments, title = null }) {
  const header = title ? `Document: ${title}\n\n` : '';
  const body = segments
    .map((segment) => `[${segment.id}]\n${segment.text}`)
    .join('\n\n');

  return [
    { role: 'system', content: ANALYSIS_SYSTEM_PROMPT },
    { role: 'user', content: `${header}Segments:\n\n${body}` },
  ];
}
