/**
 * The only place a model is called from. Core depends on this interface, never on a provider,
 * so the analyzer is testable with a scripted adapter and the deployed app can use @forge/llm.
 */

export const LLM_ERROR_CODES = Object.freeze([
  'rate_limited',
  'token_limit',
  'quota_exceeded',
  'timeout',
  'transport',
  'invalid_response',
]);

export class LlmError extends Error {
  constructor(message, { code = 'transport', retryAfterMs = null, cause } = {}) {
    super(message, { cause });
    this.name = 'LlmError';
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * @typedef {Object} LlmRequest
 * @property {string} model
 * @property {Array<{role: 'system'|'user'|'assistant', content: string}>} messages
 * @property {number} [temperature]
 * @property {number} [maxCompletionTokens]
 */

/**
 * @typedef {Object} LlmResponse
 * @property {string} text
 * @property {{ tokensIn: number, tokensOut: number }} usage
 * @property {string} model
 * @property {string|null} stopReason
 */

export class LlmPort {
  /** @returns {Promise<LlmResponse>} */
  async complete(_request) {
    throw new Error('complete not implemented');
  }
}

export function assertLlmPort(llm) {
  if (typeof llm?.complete !== 'function') {
    throw new TypeError('LlmPort must implement complete(request)');
  }
  return llm;
}
