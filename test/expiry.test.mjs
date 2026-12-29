import test from 'node:test';
import assert from 'node:assert/strict';
import { expiryInfo, expiryStageFor, markExpiryStages } from '../lib/expiry.mjs';

const DAY = 86400000;
const NOW = Date.parse('2026-12-29T00:00:00Z');

test('expiryInfo parses ISO and GMT strings', () => {
  assert.equal(expiryInfo('2026-12-31T00:00:00Z', NOW).daysLeft, 2);
  assert.equal(expiryInfo('2026-12-31 00:00:00 GMT', NOW).daysLeft, 2);
  assert.equal(expiryInfo('not a date', NOW), null);
});

test('expiryStageFor maps days to thresholds', () => {
  assert.equal(expiryStageFor(31), null);
  assert.equal(expiryStageFor(30), 30);
  assert.equal(expiryStageFor(22), 30);
  assert.equal(expiryStageFor(14), 14);
  assert.equal(expiryStageFor(3), 7);
  assert.equal(expiryStageFor(0), 1);
  assert.equal(expiryStageFor(-5), 1);
});

test('markExpiryStages skips thresholds already passed', () => {
  assert.deepEqual(markExpiryStages([], 30), [30]);
  assert.deepEqual(markExpiryStages([30], 14), [30, 14]);
  assert.deepEqual(markExpiryStages([], 7), [30, 14, 7]);
  assert.deepEqual(markExpiryStages([30, 14, 7], 1), [30, 14, 7, 1]);
});