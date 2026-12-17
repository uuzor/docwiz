import { LlmError } from '../../ports/llm-port.js';

/**
 * Production adapter. `@forge/llm` is Atlassian-hosted, so there is no key and no egress, but it
 * only resolves inside the Forge runtime — hence the dynamic import and the deploy-time check.
 */
const FORGE_CODE_MAP = {
  RATE_LIMIT_EXCEEDED: 'rate_limited',
  FORGE_LLMS_TOKEN_LIMIT_EXCEEDED: 'token_limit',
  FORGE_LLMS_USAGE_QUOTA_EXCEEDED: 'quota_exceeded',
};

export class ForgeLlm {
  constructor({ model = 'claude-haiku-4-5', maxCompletionTokens = 2000 } = {}) {
    this.model = model;
    this.maxCompletionTokens = maxCompletionTokens;
    this.client = null;
  }

  async load() {
    if (this.client) return this.client;
    this.client = await import('@forge/llm');
    return this.client;
  }

  async complete({ model = this.model, messages, temperature = 0, maxCompletionTokens = this.maxCompletionTokens }) {
    const client = await this.load();

    try {
      const response = await client.chat({
        model,
        messages,
        temperature,
        max_completion_tokens: maxCompletionTokens,
      });

      const text = response?.choices?.[0]?.message?.content;
      if (typeof text !== 'string') {
        throw new LlmError('Model response has no message content', { code: 'invalid_response' });
      }

      return {
        text,
        model: response?.model ?? model,
        stopReason: response?.choices?.[0]?.finish_reason ?? null,
        usage: {
          tokensIn: Number(response?.usage?.input_tokens ?? 0),
          tokensOut: Number(response?.usage?.output_tokens ?? 0),
        },
      };
    } catch (error) {
      if (error instanceof LlmError) throw error;
      const code = FORGE_CODE_MAP[error?.code] ?? (error?.code === 'ETIMEDOUT' ? 'timeout' : 'transport');
      throw new LlmError(`Forge LLM call failed: ${error?.message ?? error}`, { code, cause: error });
    }
  }
}
