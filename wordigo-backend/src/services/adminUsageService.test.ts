import test from 'node:test';
import assert from 'node:assert/strict';
import { EVENTS, EVENT_TITLES } from './analyticsService';
import { USAGE_PERIODS, cleanPeriod } from './adminUsageService';

test('the page offers 14, 30 and 90 days', () => {
  assert.deepEqual(USAGE_PERIODS, [14, 30, 90]);
});

test('a period that is not offered becomes 14 days', () => {
  assert.equal(cleanPeriod(14), 14);
  assert.equal(cleanPeriod('30'), 30);
  assert.equal(cleanPeriod('90'), 90);
  for (const value of [undefined, null, '', '7', 365, -1, 'all', '30; DROP TABLE users', ['30', '90']]) {
    assert.equal(cleanPeriod(value), 14, `${JSON.stringify(value)} is not a period`);
  }
});

test('every event that is counted has a title on the usage page, once, and no other has', () => {
  const titled = EVENT_TITLES.map(entry => entry.event);
  assert.deepEqual([...titled].sort(), Object.keys(EVENTS).sort());
  assert.equal(new Set(titled).size, titled.length);
  assert.equal(new Set(EVENT_TITLES.map(entry => entry.title)).size, EVENT_TITLES.length, 'two events share a title');
});
