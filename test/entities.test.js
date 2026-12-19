import assert from 'node:assert/strict';
import { test } from 'node:test';

import { extractEntities, summariseEntities } from '../src/core/entities.js';

const find = (text, kind) => extractEntities(text).filter((entity) => entity.kind === kind);

test('money keeps its currency and normalises the suffix', () => {
  assert.deepEqual(find('Budget for the migration is $60,000.', 'money'), [
    { kind: 'money', text: '$60,000', start: 28, end: 35, value: { currency: 'USD', amount: 60000 } },
  ]);
  assert.equal(find('Spend above £1.2m needs approval', 'money')[0].value.amount, 1_200_000);
  assert.equal(find('Spend above £1.2m needs approval', 'money')[0].value.currency, 'GBP');
});

test('a percentage is a number, not a string', () => {
  const [percent] = find('Churn fell 12.5% this quarter', 'percent');
  assert.equal(percent.value.amount, 12.5);
  assert.equal(percent.text, '12.5%');
});

test('dates are normalised to ISO so two spellings compare equal', () => {
  assert.equal(find('Public launch is 1 March 2027.', 'date')[0].value.iso, '2027-03-01');
  assert.equal(find('Public launch is March 1, 2027.', 'date')[0].value.iso, '2027-03-01');
  assert.equal(find('The review is on 2027-03-01.', 'date')[0].value.iso, '2027-03-01');
});

test('a quarter is kept as a quarter, because Q3 is not a date', () => {
  assert.deepEqual(find('Launch slips to Q3 2027', 'quarter')[0].value, { quarter: 3, year: 2027 });
  assert.deepEqual(find('Reviewed in Q2', 'quarter')[0].value, { quarter: 2, year: null });
});

test('a duration keeps its unit and whether it means working days', () => {
  assert.deepEqual(find('Raise it at least 10 working days in advance', 'duration')[0].value, {
    amount: 10,
    unit: 'day',
    working: true,
  });
  assert.equal(find('The contract renews every 12 months', 'duration')[0].value.unit, 'month');
});

test('offsets point at the entity inside the text it was found in', () => {
  const text = 'The liability cap is $250,000, agreed on 5 December 2026.';
  for (const entity of extractEntities(text)) {
    assert.equal(text.slice(entity.start, entity.end), entity.text);
  }
});

test('a name is never extracted, because attribution comes from metadata', () => {
  const entities = extractEntities('Tomas to own the fix by 5 December 2026. Priya Raman reviews it.');

  assert.deepEqual(
    entities.map((entity) => entity.kind),
    ['date'],
    'only the date is a fact here; the names would be a guess',
  );
});

test('a page with nothing to extract yields nothing', () => {
  assert.deepEqual(extractEntities('Nothing measurable here.'), []);
  assert.deepEqual(summariseEntities([]), {});
});

test('entity extraction refuses input that is not text', () => {
  assert.throws(() => extractEntities(undefined), TypeError);
});
