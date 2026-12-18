import { LlmError } from '../../ports/llm-port.js';

/**
 * Forge types `content` as `string | ContentPart[]`, and Claude answers with the array form.
 * Anything else is a response we cannot read, which must not be mistaken for "no findings".
 */
function toText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return null;

  const parts = content.filter((part) => part?.type === 'text' && typeof part.text === 'string');
  if (parts.length !== content.length) return null;

  return parts.map((part) => part.text).join('');
}

/**
 * Production adapter. `@forge/llm` is Atlassian-hosted, so there is no key and no egress, but it
 * only resolves inside the Forge runtime — hence the dynamic import and the deploy-time check.
 */
const FORGE_CODE_MAP = {
  RATE_LIMIT_EXCEEDED: 'rate_limited',
  FORGE_LLMS_TOKEN_LIMIT_EXCEEDED: 'token_limit',
  FORGE_LLMS_USAGE_QUOTA_EXCEEDED: 'quota_exceeded',
};

// Forge rejects `claude-haiku-4-5`; model ids are dated or versioned, and the supported list is at
// developer.atlassian.com/platform/forge/runtime-reference/forge-llms-models.
const DEFAULT_MODEL = 'claude-haiku-5-5';

export class ForgeLlm {
  constructor({ model = DEFAULT_MODEL, maxCompletionTokens = 2000, client = null } = {}) {
    this.model = model;
    this.maxCompletionTokens = maxCompletionTokens;
    this.client = client;
  }

  async load() {
    if (this.client) return this.client;
    this.client = await import('@forge/llm');
    return this.client;
  }

  async complete({ model = this.model, messages, maxCompletionTokens = this.maxCompletionTokens }) {
    const client = await this.load();

    try {
      // No temperature: Forge rejects sampling parameters for the models that do not support them,
      // and the ids that do change between model releases.
      const response = await client.chat({
        model,
        messages,
        max_completion_tokens: maxCompletionTokens,
      });

      const text = toText(response?.choices?.[0]?.message?.content);
      if (text === null) {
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
