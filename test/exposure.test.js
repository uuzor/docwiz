import assert from 'node:assert/strict';
import { test } from 'node:test';

import { EMPTY_EXPOSURE, readExposure } from '../src/core/exposure.js';

const NOW = new Date('2026-12-17T07:41:00Z');

test('a filing amount written in words is scaled, not read as a bare number', () => {
  const exposure = readExposure('and will invest an additional $2.7 billion by Q4 2025.', {
    now: NOW,
    category: 'financial',
  });

  assert.equal(exposure.money.text, '$2.7 billion');
  assert.equal(exposure.money.amount, 2_700_000_000);
  assert.equal(exposure.money.currency, 'USD');
});

test('a range reports its largest figure, because that is the exposure', () => {
  const exposure = readExposure('Amazon could be subject to $ 166 million to $986 million in damages', {
    now: NOW,
    category: 'risk',
  });

  assert.equal(exposure.money.amount, 986_000_000);
  assert.equal(exposure.due, null);
});

test('a quarter becomes the date the period ends, and an elapsed one is overdue', () => {
  const exposure = readExposure('We have an agreement that expires in Q1 2024 to invest up to $1.3 billion', {
    now: NOW,
    category: 'deadline',
  });

  assert.equal(exposure.due.iso, '2024-03-31');
  assert.equal(exposure.due.daysLeft, -991);
  assert.equal(exposure.due.overdue, true);
});

test('a deadline still ahead counts down instead of being called overdue', () => {
  const exposure = readExposure('Written notice must be given by 15 January 2027.', {
    now: NOW,
    category: 'deadline',
  });

  assert.equal(exposure.due.iso, '2027-01-15');
  assert.equal(exposure.due.daysLeft, 29);
  assert.equal(exposure.due.overdue, false);
});

test('a past date in a sentence that asks for nothing is not overdue', () => {
  const exposure = readExposure('In April 2024, a jury found that Amazon infringed the asserted patent.', {
    now: NOW,
    category: 'risk',
  });

  assert.equal(exposure.due.iso, '2024-04-30');
  assert.equal(exposure.due.overdue, false);
});

test('a quarter with no year is not placed on the calendar', () => {
  const exposure = readExposure('We expect to complete the migration in Q3.', { now: NOW, category: 'deadline' });

  assert.equal(exposure.due, null);
  assert.equal(exposure.deadline, true);
});

test('text with nothing to read yields nothing rather than a guess', () => {
  assert.deepEqual(readExposure('', { now: NOW }), EMPTY_EXPOSURE);
  assert.deepEqual(readExposure(null, { now: NOW }), EMPTY_EXPOSURE);
  assert.deepEqual(readExposure('No numbers here at all.', { now: NOW }), {
    money: null,
    due: null,
    deadline: false,
  });
});

test('a stated notice period is counted back from the renewal date', () => {
  const exposure = readExposure(
    'This agreement renews automatically for 12 months unless written notice is given 30 days before the renewal date. The current term ends 14 February 2027.',
    { now: NOW, category: 'deadline' },
  );

  assert.equal(exposure.due.iso, '2027-02-14');
  assert.deepEqual(exposure.due.notice, { days: 30, iso: '2027-01-15', daysLeft: 29, overdue: false });
});

test('a quote with no notice period has no notice deadline to miss', () => {
  const exposure = readExposure('We have an agreement that expires in Q1 2024.', { now: NOW, category: 'deadline' });

  assert.equal(exposure.due.notice, null);
});
