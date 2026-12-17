import { PRIORITIES } from './taxonomy.js';

/**
 * Ranking stays in our code. The model may propose a priority, but it is one input among
 * several and can only move the result within the rules below.
 */
const CATEGORY_WEIGHT = Object.freeze({
  risk: 3,
  deadline: 3,
  financial: 2,
  requirement: 2,
  decision: 1,
  action: 1,
  question: 1,
});

const SIGNALS = Object.freeze([
  { pattern: /\b(liabilit|indemnit|penalt|terminat|breach)\w*/i, weight: 2, label: 'legal-exposure' },
  { pattern: /(?:[$£€]|\bUSD\b|\bEUR\b)\s?\d/, weight: 2, label: 'money' },
  { pattern: /\b(must|shall|required|mandatory|non-negotiable)\b/i, weight: 1, label: 'obligation' },
  { pattern: /\b(legal|compliance|security|audit|gdpr|soc ?2)\b/i, weight: 1, label: 'control' },
  { pattern: /\b(deadline|due|by (?:the )?\d|q[1-4]\b|end of (?:month|quarter|year))\b/i, weight: 1, label: 'time-pressure' },
]);

const MODEL_WEIGHT = Object.freeze({ critical: 3, high: 1, medium: 0, low: -1 });

export function scorePriority({ category, modelPriority, quote = '' }) {
  const signals = SIGNALS.filter((signal) => signal.pattern.test(quote));
  const score =
    (CATEGORY_WEIGHT[category] ?? 0) +
    signals.reduce((total, signal) => total + signal.weight, 0) +
    (MODEL_WEIGHT[modelPriority] ?? 0);

  return {
    score,
    priority: toPriority(score),
    signals: signals.map((signal) => signal.label),
  };
}

function toPriority(score) {
  if (score >= 6) return 'critical';
  if (score >= 3) return 'high';
  if (score >= 1) return 'medium';
  return PRIORITIES.at(-1);
}
