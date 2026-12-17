import assert from 'node:assert/strict';
import { test } from 'node:test';

import { HttpLlm } from '../src/infrastructure/llm/http-llm.js';

const credentials = {
  baseUrl: 'https://llm.example.test/v1',
  apiKey: 'test-key',
  model: 'test-model',
};

function respondWith(status, body) {
  return async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  });
}

test('a chat completion is mapped to text and usage', async () => {
  let sent;
  const llm = new HttpLlm({
    ...credentials,
    fetchImpl: async (url, init) => {
      sent = { url, init };
      return respondWith(200, {
        model: 'served-model',
        choices: [{ message: { content: '[]' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 120, completion_tokens: 8 },
      })();
    },
  });

  const response = await llm.complete({ messages: [{ role: 'user', content: 'hi' }] });

  assert.equal(sent.url, 'https://llm.example.test/v1/chat/completions');
  assert.equal(sent.init.headers.authorization, 'Bearer test-key');
  assert.equal(JSON.parse(sent.init.body).model, 'test-model');
  assert.deepEqual(response.usage, { tokensIn: 120, tokensOut: 8 });
  assert.equal(response.text, '[]');
  assert.equal(response.stopReason, 'stop');
});

test('provider failures become codes the caller can act on', async () => {
  const cases = [
    { status: 429, body: 'slow down', code: 'rate_limited' },
    { status: 429, body: 'token limit exceeded', code: 'token_limit' },
    { status: 402, body: 'no credit', code: 'quota_exceeded' },
    { status: 500, body: 'boom', code: 'transport' },
  ];

  for (const { status, body, code } of cases) {
    const llm = new HttpLlm({ ...credentials, fetchImpl: respondWith(status, body) });
    await assert.rejects(
      () => llm.complete({ messages: [] }),
      (error) => error.code === code,
      `expected ${code} for ${status}`,
    );
  }
});

test('a hung provider surfaces as a timeout, not a hang', async () => {
  const llm = new HttpLlm({
    ...credentials,
    timeoutMs: 10,
    fetchImpl: async () => {
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    },
  });

  await assert.rejects(() => llm.complete({ messages: [] }), (error) => error.code === 'timeout');
});

test('a response without content is rejected rather than parsed as empty', async () => {
  const llm = new HttpLlm({
    ...credentials,
    fetchImpl: respondWith(200, { choices: [{ message: {} }] }),
  });

  await assert.rejects(() => llm.complete({ messages: [] }), (error) => error.code === 'invalid_response');
});

test('missing credentials fail at construction, not mid-request', () => {
  assert.throws(() => new HttpLlm({ baseUrl: 'x', apiKey: '', model: 'm' }), /API key/);
  assert.throws(() => new HttpLlm({ baseUrl: '', apiKey: 'k', model: 'm' }), /base URL/);
  assert.throws(() => new HttpLlm({ baseUrl: 'x', apiKey: 'k', model: '' }), /model/);
});

test('the anthropic style moves the system prompt out of the message list', async () => {
  let sent;
  const llm = new HttpLlm({
    baseUrl: 'https://api.anthropic.test/v1',
    apiKey: 'claude-key',
    model: 'claude-haiku-4-5',
    style: 'anthropic',
    fetchImpl: async (url, init) => {
      sent = { url, init };
      return respondWith(200, {
        model: 'claude-haiku-4-5',
        content: [{ type: 'text', text: '[]' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 50, output_tokens: 5 },
      })();
    },
  });

  const response = await llm.complete({
    messages: [
      { role: 'system', content: 'be terse' },
      { role: 'user', content: 'hi' },
    ],
  });

  const body = JSON.parse(sent.init.body);
  assert.equal(sent.url, 'https://api.anthropic.test/v1/messages');
  assert.equal(sent.init.headers['x-api-key'], 'claude-key');
  assert.equal(sent.init.headers['anthropic-version'], '2023-06-01');
  assert.equal(body.system, 'be terse');
  assert.deepEqual(body.messages, [{ role: 'user', content: 'hi' }]);
  assert.deepEqual(response.usage, { tokensIn: 50, tokensOut: 5 });
  assert.equal(response.stopReason, 'end_turn');
});

test('a body that never finishes still hits the deadline', async () => {
  const llm = new HttpLlm({
    ...credentials,
    timeoutMs: 25,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: () => new Promise(() => {}),
      text: async () => '',
    }),
  });

  await assert.rejects(() => llm.complete({ messages: [] }), (error) => error.code === 'timeout');
});
