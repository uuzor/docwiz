import { LlmError } from '../../ports/llm-port.js';

/**
 * OpenAI-compatible chat completions over fetch. This is the local, pre-deploy adapter: the
 * same request shape @forge/llm takes, so the prompt and parsing do not change at deploy time.
 */
export class HttpLlm {
  constructor({
    baseUrl = process.env.DOCWIZ_LLM_BASE_URL,
    apiKey = process.env.DOCWIZ_LLM_API_KEY,
    model = process.env.DOCWIZ_LLM_MODEL,
    style = process.env.DOCWIZ_LLM_STYLE ?? 'openai',
    fetchImpl = globalThis.fetch,
    timeoutMs = Number(process.env.DOCWIZ_LLM_TIMEOUT ?? 120_000),
  } = {}) {
    if (!baseUrl) throw new TypeError('HttpLlm needs a base URL (DOCWIZ_LLM_BASE_URL)');
    if (!apiKey) throw new TypeError('HttpLlm needs an API key (DOCWIZ_LLM_API_KEY)');
    if (!model) throw new TypeError('HttpLlm needs a model (DOCWIZ_LLM_MODEL)');

    if (!['openai', 'anthropic'].includes(style)) {
      throw new TypeError(`HttpLlm style must be openai or anthropic, got ${style}`);
    }

    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.apiKey = apiKey;
    this.model = model;
    this.style = style;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  /**
   * The deadline covers the whole call, not just time-to-headers: a slow model can stream its body
   * for minutes, and aborting after the response has started does not stop `response.json()`.
   */
  async complete(request) {
    const controller = new AbortController();
    let timer;

    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new LlmError(`Model call timed out after ${this.timeoutMs}ms`, { code: 'timeout' }));
      }, this.timeoutMs);
    });

    try {
      return await Promise.race([this.perform(request, controller.signal), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  async perform({ model = this.model, messages, temperature = 0, maxCompletionTokens = 2000 }, signal) {
    const response = await this.send(
      this.style === 'anthropic'
        ? toAnthropicRequest({ model, messages, temperature, maxCompletionTokens })
        : { model, messages, temperature, max_completion_tokens: maxCompletionTokens },
      signal,
    );

    if (!response.ok) throw await toLlmError(response);

    const body = await response.json();
    const choice = body?.choices?.[0];
    const text = this.style === 'anthropic' ? body?.content?.[0]?.text : choice?.message?.content;
    const stopReason = this.style === 'anthropic' ? (body?.stop_reason ?? null) : (choice?.finish_reason ?? null);

    if (typeof text !== 'string' || text.trim() === '') {
      const reasoning = choice?.message?.reasoning_tokens ?? body?.usage?.completion_tokens_details?.reasoning_tokens;
      throw new LlmError(
        `Model returned no usable content (finish_reason=${stopReason}, reasoning_tokens=${reasoning ?? 'n/a'})`,
        { code: 'invalid_response' },
      );
    }

    return {
      text,
      model: body?.model ?? model,
      stopReason,
      usage:
        this.style === 'anthropic'
          ? { tokensIn: Number(body?.usage?.input_tokens ?? 0), tokensOut: Number(body?.usage?.output_tokens ?? 0) }
          : { tokensIn: Number(body?.usage?.prompt_tokens ?? 0), tokensOut: Number(body?.usage?.completion_tokens ?? 0) },
    };
  }

  async send(payload, signal) {
    try {
      const anthropic = this.style === 'anthropic';
      return await this.fetchImpl(`${this.baseUrl}/${anthropic ? 'messages' : 'chat/completions'}`, {
        method: 'POST',
        headers: anthropic
          ? {
              'content-type': 'application/json',
              'x-api-key': this.apiKey,
              'anthropic-version': '2023-06-01',
            }
          : {
              'content-type': 'application/json',
              authorization: `Bearer ${this.apiKey}`,
            },
        body: JSON.stringify(payload),
        signal,
      });
    } catch (error) {
      if (error?.name === 'AbortError') {
        throw new LlmError(`Model call timed out after ${this.timeoutMs}ms`, { code: 'timeout', cause: error });
      }
      throw new LlmError(`Model call failed: ${error?.message ?? error}`, { code: 'transport', cause: error });
    }
  }
}

async function toLlmError(response) {
  const body = await response.text().catch(() => '');
  const detail = body.slice(0, 500);

  if (response.status === 429) {
    const code = /token/i.test(detail) ? 'token_limit' : 'rate_limited';
    return new LlmError(`Rate limited by the model provider: ${detail}`, { code });
  }
  if (response.status === 402 || /quota|credit|billing/i.test(detail)) {
    return new LlmError(`Model quota exhausted: ${detail}`, { code: 'quota_exceeded' });
  }
  return new LlmError(`Model call failed with ${response.status}: ${detail}`, { code: 'transport' });
}

/** Claude takes the system prompt as a top-level field, not as a message. */
function toAnthropicRequest({ model, messages, temperature, maxCompletionTokens }) {
  const system = messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n\n');

  return {
    model,
    max_tokens: maxCompletionTokens,
    temperature,
    ...(system ? { system } : {}),
    messages: messages
      .filter((message) => message.role !== 'system')
      .map((message) => ({ role: message.role, content: message.content })),
  };
}
