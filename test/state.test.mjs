import test from 'node:test';
import assert from 'node:assert/strict';
import { addDomains, removeDomains, setDomainsActive, computeCounts, newState, findRecords } from '../lib/state.mjs';

test('addDomains deduplicates, normalizes and reports invalid/skipped', () => {
  const state = newState();
  const config = { maxDomains: 2 };
  const first = addDomains(state, ['example.com', 'www.example.com', 'bad domain', 'example.org'], config);
  assert.equal(first.added.length, 2);
  assert.equal(first.skipped.length, 1);
  assert.equal(first.invalid.length, 1);
  const second = addDomains(state, ['example.com', 'third.com'], config);
  assert.equal(second.added.length, 0);
  assert.equal(second.skipped.length, 2);
  assert.equal(state.domains.length, 2);
});

test('remove, pause and resume work by domain or id', () => {
  const state = newState();
  addDomains(state, ['example.com', 'example.org'], { maxDomains: 10 });
  const rec = findRecords(state, ['example.com'])[0];
  setDomainsActive(state, ['example.com'], false);
  assert.equal(rec.active, false);
  setDomainsActive(state, [rec.id], true);
  assert.equal(rec.active, true);
  const removed = removeDomains(state, ['example.org']);
  assert.equal(removed.length, 1);
  assert.equal(state.domains.length, 1);
});

test('computeCounts totals all statuses', () => {
  const counts = computeCounts([
    { status: 'available' }, { status: 'registered' }, { status: 'error' }, { status: 'unknown' }
  ]);
  assert.deepEqual(counts, { total: 4, available: 1, registered: 1, unknown: 1, error: 1 });
});