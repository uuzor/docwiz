import { LlmError } from '../ports/llm-port.js';

/**
 * Model output is untrusted input. It is parsed defensively and never used to build SQL.
 */
export function parseCandidates(raw) {
  const json = extractJson(raw);

  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new LlmError('Model did not return valid JSON', { code: 'invalid_response', cause: error });
  }

  const items = Array.isArray(parsed) ? parsed : parsed?.annotations;
  if (!Array.isArray(items)) {
    throw new LlmError('Model JSON is not an array of annotations', { code: 'invalid_response' });
  }

  const candidates = [];
  const dropped = [];

  for (const item of items) {
    if (!item || typeof item !== 'object' || typeof item.quote !== 'string' || item.quote.trim() === '') {
      dropped.push({ reason: 'malformed_candidate', item });
      continue;
    }

    candidates.push({
      segmentId: typeof item.segmentId === 'string' ? item.segmentId : null,
      quote: item.quote,
      category: String(item.category ?? '').trim().toLowerCase(),
      priority: String(item.priority ?? '').trim().toLowerCase(),
      confidence: normaliseConfidence(item.confidence),
      // The model's own "why a reviewer should care" and "what it implies". Kept here rather
      // than dropped, because the analyzer reads them and the finding shows them beside the
      // quote; without them every finding falls back to the same category gloss.
      reason: typeof item.reason === 'string' ? item.reason : null,
      nextStep: typeof item.nextStep === 'string' ? item.nextStep : null,
    });
  }

  return { candidates, dropped };
}

/** Strips code fences and any prose around the JSON body. */
function extractJson(raw) {
  const text = String(raw ?? '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fenced ? fenced[1].trim() : text;

  const start = body.search(/[[{]/);
  if (start === -1) return body;

  const open = body[start];
  const close = open === '[' ? ']' : '}';
  const end = body.lastIndexOf(close);
  return end > start ? body.slice(start, end + 1) : body;
}

function normaliseConfidence(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.min(Math.max(number, 0), 1);
}
