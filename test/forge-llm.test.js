import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ForgeLlm } from '../src/infrastructure/llm/forge-llm.js';
import { LlmError } from '../src/ports/llm-port.js';

const MESSAGES = [{ role: 'user', content: 'Find the risks.' }];

function clientReturning(response) {
  const calls = [];
  return {
    calls,
    client: {
      chat: async (request) => {
        calls.push(request);
        return response;
      },
    },
  };
}

test('the request carries the model and no sampling parameters', async () => {
  const { client, calls } = clientReturning({
    model: 'claude-haiku-5-5',
    choices: [{ message: { content: '[]' }, finish_reason: 'stop' }],
    usage: { input_tokens: 12, output_tokens: 3 },
  });

  const result = await new ForgeLlm({ client }).complete({ messages: MESSAGES, temperature: 0 });

  assert.equal(calls[0].model, 'claude-haiku-5-5');
  assert.deepEqual(calls[0].messages, MESSAGES);
  assert.equal(calls[0].max_completion_tokens, 2000);
  assert.equal('temperature' in calls[0], false, 'Forge rejects temperature for some models');
  assert.equal(result.text, '[]');
  assert.deepEqual(result.usage, { tokensIn: 12, tokensOut: 3 });
});

test('content parts are joined, because Claude answers with an array', async () => {
  const { client } = clientReturning({
    choices: [
      {
        message: {
          role: 'assistant',
          content: [
            { type: 'text', text: '[]' },
            { type: 'text', text: '' },
          ],
        },
        finish_reason: 'stop',
      },
    ],
  });

  const result = await new ForgeLlm({ client }).complete({ messages: MESSAGES });

  assert.equal(result.text, '[]');
});

test('a response without content is an LlmError, not an empty analysis', async () => {
  const { client } = clientReturning({ choices: [{ message: { role: 'assistant', content: [{ type: 'image' }] } }] });

  await assert.rejects(() => new ForgeLlm({ client }).complete({ messages: MESSAGES }), (error) => {
    assert.ok(error instanceof LlmError);
    assert.equal(error.code, 'invalid_response');
    return true;
  });
});

test('a rate limit surfaces as a typed error the queue can retry on', async () => {
  const client = {
    chat: async () => {
      throw Object.assign(new Error('Too many requests'), { code: 'RATE_LIMIT_EXCEEDED' });
    },
  };

  await assert.rejects(() => new ForgeLlm({ client }).complete({ messages: MESSAGES }), (error) => {
    assert.ok(error instanceof LlmError);
    assert.equal(error.code, 'rate_limited');
    return true;
  });
});

test('an unknown transport failure is classified rather than rethrown raw', async () => {
  const client = {
    chat: async () => {
      throw new Error('socket hang up');
    },
  };

  await assert.rejects(() => new ForgeLlm({ client }).complete({ messages: MESSAGES }), (error) => {
    assert.ok(error instanceof LlmError);
    assert.equal(error.code, 'transport');
    return true;
  });
});
