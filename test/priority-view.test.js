import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  HIGH_SIGNAL_PRIORITIES,
  attentionView,
  isHighSignal,
} from '../src/frontend/main-ui-kit/priority-view.js';

const rows = [
  { id: 'a', priority: 'critical' },
  { id: 'b', priority: 'low' },
  { id: 'c', priority: 'high' },
  { id: 'd', priority: 'medium' },
];

test('the default view keeps critical and high and counts the rest', () => {
  const view = attentionView(rows);

  assert.deepEqual(view.shown.map((row) => row.id), ['a', 'c']);
  assert.deepEqual(view.hidden.map((row) => row.id), ['b', 'd']);
  assert.equal(view.fallback, false);
});

test('show all and an explicit filter both win over the default view', () => {
  assert.deepEqual(attentionView(rows, { showAll: true }).shown.map((row) => row.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(attentionView(rows, { filtered: true }).shown.map((row) => row.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(attentionView(rows, { filtered: true }).hidden, []);
});

test('a page with nothing high-signal shows its rows rather than an empty table', () => {
  const quiet = [
    { id: 'x', priority: 'medium' },
    { id: 'y', priority: 'low' },
  ];
  const view = attentionView(quiet);

  assert.deepEqual(view.shown.map((row) => row.id), ['x', 'y']);
  assert.deepEqual(view.hidden, []);
  assert.equal(view.fallback, true, 'the caller can tell "shown everything" from "nothing hidden"');
});

test('empty and malformed input never throws', () => {
  assert.deepEqual(attentionView(), { shown: [], hidden: [], fallback: false });
  assert.deepEqual(attentionView(null), { shown: [], hidden: [], fallback: false });
  assert.deepEqual(attentionView(rows).hidden.length + attentionView(rows).shown.length, rows.length);
});

test('the signal priorities are critical and high, and unknown priorities are not signal', () => {
  assert.deepEqual([...HIGH_SIGNAL_PRIORITIES], ['critical', 'high']);
  assert.equal(isHighSignal({ priority: 'critical' }), true);
  assert.equal(isHighSignal({ priority: 'high' }), true);
  assert.equal(isHighSignal({ priority: 'medium' }), false);
  assert.equal(isHighSignal({ priority: 'low' }), false);
  assert.equal(isHighSignal({}), false);
  assert.equal(isHighSignal(null), false);
});
