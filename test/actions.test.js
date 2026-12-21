import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

import { requestAnalysis } from '../src/core/use-cases/request-analysis.js';
import { verifyAnnotation } from '../src/core/use-cases/verify-annotation.js';
import { InMemoryAnnotationRepository } from '../src/infrastructure/memory/repositories.js';

const ROOT = new URL('../', import.meta.url).pathname;
const NOW = new Date('2026-12-18T09:00:00.000Z');
const manifest = await readFile(join(ROOT, 'manifest.yml'), 'utf8');

// Forge caps function keys at 23 characters, so long action names use `-fn` instead of
// `-handler` (search-findings-handler and attention-digest-fn fit within the limit).
const ACTIONS = {
  'get-page-findings': { verb: 'GET', fn: 'get-page-findings-fn', handler: 'handlers/actions/get-page-findings.handler' },
  'search-findings': { verb: 'GET', fn: 'search-findings-handler', handler: 'handlers/actions/search-findings.handler' },
  'attention-digest': { verb: 'GET', fn: 'attention-digest-fn', handler: 'handlers/actions/attention-digest.handler' },
  'request-analysis': { verb: 'CREATE', fn: 'request-analysis-fn', handler: 'handlers/actions/request-analysis.handler' },
  'verify-annotation': { verb: 'UPDATE', fn: 'verify-annotation-fn', handler: 'handlers/actions/verify-annotation.handler' },
  'link-jira-issue': { verb: 'CREATE', fn: 'link-jira-issue-fn', handler: 'handlers/actions/link-jira-issue.handler' },
};

test('each action is declared with its verb, function and handler file', async () => {
  for (const [key, expected] of Object.entries(ACTIONS)) {
    assert.match(manifest, new RegExp(`^\\s{4}- key: ${key}$`, 'm'), `${key} action is missing`);
    assert.match(liveActionBlock(key), new RegExp(`actionVerb: ${expected.verb}`), `${key} verb`);
    assert.match(liveActionBlock(key), new RegExp(`function: ${expected.fn}`), `${key} function`);
    assert.match(manifest, new RegExp(`^\\s+- key: ${expected.fn}$`, 'm'), `${expected.fn} function is missing`);
    assert.match(manifest, new RegExp(`handler: ${expected.handler.replace('.', '\\.')}`));

    const module = await import(`../src/${expected.handler.replace('.handler', '.js')}`);
    assert.equal(typeof module.handler, 'function', `${key} handler must be exported`);
  }
});

test('every action block carries the mandatory name, description and inputs', () => {
  for (const key of Object.keys(ACTIONS)) {
    const block = liveActionBlock(key);
    for (const field of ['name:', 'description:', 'inputs:']) {
      assert.ok(block.includes(field), `${key} is missing ${field}`);
    }
  }
});

test('the MCP surface exposes only the read-only tools', () => {
  const start = manifest.indexOf('rovo:mcp:');
  const rest = manifest.slice(start + 'rovo:mcp:'.length);
  // End at the next module key, not at `action:`: modules may be declared in between (the
  // rovo:agent lists the mutating actions deliberately), and they are not MCP tools.
  const end = rest.search(/\n {2}[A-Za-z][\w:-]*:/);
  const mcpBlock = rest.slice(0, end);
  const tools = [...mcpBlock.matchAll(/^\s{8}- (\S+)$/gm)].map((match) => match[1]);

  assert.deepEqual(tools, ['get-page-findings', 'search-findings', 'attention-digest'], 'only GET actions are MCP tools');
  assert.ok(!tools.includes('request-analysis'), 'CREATE action must stay out of MCP');
  assert.ok(!tools.includes('verify-annotation'), 'UPDATE action must stay out of MCP');
  assert.ok(!tools.includes('link-jira-issue'), 'Jira handoff CREATE action must stay out of MCP');
});

test('app.rovo discovery metadata obeys the length limits', () => {
  const start = manifest.indexOf('  rovo:\n');
  const block = manifest.slice(start, manifest.indexOf('  id:', start));
  const tag = block.match(/tag:\s*(\S+)/)?.[1] ?? '';
  const description = block.match(/description:\s*(.+)/)?.[1]?.trim() ?? '';
  const keywords = [...block.matchAll(/^\s{6}- (\S+)$/gm)].map((match) => match[1]);

  assert.ok(tag.length > 0 && tag.length <= 8, `tag must be 1..8 chars, got ${tag.length}`);
  assert.ok(description.length > 0 && description.length <= 100, `description too long (${description.length})`);
  assert.ok(keywords.length > 0);
  assert.ok(
    keywords.join('').length <= 50,
    `keywords combined length ${keywords.join('').length} exceeds 50`,
  );
});

test('action handlers never import the model adapter', async () => {
  for (const { handler } of Object.values(ACTIONS)) {
    const path = join(ROOT, 'src', handler.replace('.handler', '.js'));
    await access(path);
    const source = await readFile(path, 'utf8');
    assert.ok(!source.includes('@forge/llm'), `${path} must not import @forge/llm`);
    assert.ok(!source.includes('ForgeLlm'), `${path} must not use ForgeLlm`);
  }
});

test('requestAnalysis stamps once and queues the page without calling a model', async () => {
  const pushed = [];
  const queue = { push: async (message) => pushed.push(message) };
  const canReadDocument = async () => true;

  const result = await requestAnalysis({
    documentId: '4063482',
    queue,
    now: NOW,
    requestedBy: 'acc-1',
    canReadDocument,
  });

  assert.deepEqual(result, { queued: true, documentId: '4063482' });
  assert.deepEqual(pushed, [
    { body: { documentId: '4063482', requestedAt: NOW.toISOString(), requestedBy: 'acc-1' } },
  ]);

  await assert.rejects(() => requestAnalysis({ documentId: '', queue, now: NOW, canReadDocument }), /documentId/);
  await assert.rejects(() => requestAnalysis({ documentId: '4063482', queue, now: 'now', canReadDocument }), /now/);
});

test('requestAnalysis refuses a page the caller cannot read and queues nothing', async () => {
  const pushed = [];
  const queue = { push: async (message) => pushed.push(message) };

  await assert.rejects(
    () =>
      requestAnalysis({
        documentId: '4063482',
        queue,
        now: NOW,
        canReadDocument: async () => false,
      }),
    (error) => error.code === 'NOT_AUTHORIZED',
  );
  assert.equal(pushed.length, 0);
});

test('verifyAnnotation records an append-only verdict through recordVerdict', async () => {
  const repository = new InMemoryAnnotationRepository();
  await repository.upsertAnalysis({
    id: 'ann-1',
    documentId: '4063482',
    versionNumber: 1,
    category: 'risk',
    priority: 'high',
    status: 'inferred',
    confidence: 0.9,
    anchorType: 'page-xhtml',
    quoteHash: 'h'.repeat(64),
    quoteExcerpt: 'The launch is blocked on pricing.',
    createdAt: NOW,
  });

  const canReadDocument = async () => true;
  const verified = await verifyAnnotation({
    annotationId: 'ann-1',
    status: 'verified',
    actorAccountId: 'acc-1',
    at: NOW,
    note: 'confirmed',
    annotationRepository: repository,
    canReadDocument,
  });

  assert.equal(verified.ok, true);
  assert.equal(verified.outcome, 'changed');
  assert.equal((await repository.findById('ann-1')).status, 'verified');
  assert.equal((await repository.listEvents('ann-1'))[0].eventType, 'verified');
  assert.equal((await repository.listEvents('ann-1'))[0].actorAccountId, 'acc-1');

  const rejected = await verifyAnnotation({
    annotationId: 'ann-1',
    status: 'rejected',
    actorAccountId: 'acc-2',
    at: new Date(NOW.getTime() + 1000),
    annotationRepository: repository,
    canReadDocument,
  });
  assert.equal(rejected.outcome, 'changed');
  assert.equal((await repository.findById('ann-1')).status, 'rejected');

  await assert.rejects(
    () =>
      verifyAnnotation({
        annotationId: 'ann-1',
        status: 'deleted',
        actorAccountId: 'acc-1',
        at: NOW,
        annotationRepository: repository,
        canReadDocument,
      }),
    /status/,
  );
  await assert.rejects(
    () =>
      verifyAnnotation({
        annotationId: 'ann-1',
        status: 'verified',
        actorAccountId: null,
        at: NOW,
        annotationRepository: repository,
        canReadDocument,
      }),
    /actorAccountId/,
  );
  await assert.rejects(
    () =>
      verifyAnnotation({
        annotationId: 'missing',
        status: 'verified',
        actorAccountId: 'acc-1',
        at: NOW,
        annotationRepository: repository,
        canReadDocument,
      }),
    /unknown annotation/,
  );
});

test('verifyAnnotation refuses without writing when the caller cannot read the finding page', async () => {
  const repository = new InMemoryAnnotationRepository();
  await repository.upsertAnalysis({
    id: 'ann-2',
    documentId: '4063482',
    versionNumber: 1,
    category: 'risk',
    priority: 'high',
    status: 'inferred',
    confidence: 0.9,
    anchorType: 'page-xhtml',
    quoteHash: 'h'.repeat(64),
    quoteExcerpt: 'A finding on a restricted page.',
    createdAt: NOW,
  });

  await assert.rejects(
    () =>
      verifyAnnotation({
        annotationId: 'ann-2',
        status: 'verified',
        actorAccountId: 'acc-1',
        at: NOW,
        annotationRepository: repository,
        canReadDocument: async () => false,
      }),
    (error) => error.code === 'NOT_AUTHORIZED',
  );

  assert.equal((await repository.findById('ann-2')).status, 'inferred');
  assert.equal((await repository.listEvents('ann-2')).length, 0);
});

/** The action entry for `key`: from its own "- key:" line to the next action or module end. */
function liveActionBlock(key) {
  const start = manifest.indexOf(`    - key: ${key}\n`);
  assert.notEqual(start, -1, `no live action block for ${key}; is the action module commented out?`);
  const rest = manifest.slice(start + 1);
  const nextAction = rest.search(/\n\s{4}- key: /);
  const nextModule = rest.search(/\n\s{2}[a-zA-Z]/);
  const ends = [nextAction, nextModule].filter((index) => index !== -1);
  const end = ends.length > 0 ? Math.min(...ends) : rest.length;
  return manifest.slice(start, start + 1 + end);
}

test('the Rovo agent exists, lists all six actions, and keeps the mutation gate in its prompt', () => {
  const start = manifest.indexOf('rovo:agent:');
  assert.ok(start > 0, 'rovo:agent module is missing');
  const end = manifest.indexOf('\n  action:', start);
  assert.ok(end > start, 'rovo:agent block is not bounded by the action module');
  const agent = manifest.slice(start, end);

  for (const key of Object.keys(ACTIONS)) {
    assert.match(agent, new RegExp(`^\\s+- ${key}$`, 'm'), `${key} is not listed on the agent`);
  }
  // Without this line the agent may mutate on its own initiative; it is the only gate that the
  // manifest can carry, because the prompt is the whole policy.
  assert.match(agent, /Only call a mutating action when the user explicitly asks/);
  assert.match(agent, /Never call a mutation speculatively/);

  const name = agent.match(/^\s+name: (.+)$/m);
  assert.ok(name, 'agent name is missing');
  assert.ok(name[1].length <= 30, `agent name is ${name[1].length} characters, limit is 30`);
});

test('the documented agent prompt is the manifest prompt, not a paraphrase', async () => {
  const docs = await readFile(join(ROOT, 'DOCUMENTATION.md'), 'utf8');
  const raw = manifest.slice(manifest.indexOf('prompt: |') + 'prompt: |\n'.length)
    .split('      conversationStarters:')[0];
  const fromManifest = raw.split('\n').map((line) => line.slice(8)).join('\n').trim();

  const section = docs.slice(docs.indexOf('## 7.2 Agent instruction'));
  const block = section.slice(section.indexOf('```text') + 7).split('```')[0].trim();

  assert.equal(block, fromManifest);
});
