const test = require('node:test');
const assert = require('node:assert/strict');

const {formatSessionGroup} = require('../../src/commands/session/session-browser');

// 固定「现在」为本地时间 2026-05-20 15:00:00；分组按本地自然日切分。
const NOW = new Date(2026, 4, 20, 15, 0, 0);
const at = (day, hour = 9) => new Date(2026, 4, day, hour, 0, 0).toISOString();

test('sessions updated today are grouped as 今天', () => {
  assert.equal(formatSessionGroup(at(20, 0), NOW), '今天');
  assert.equal(formatSessionGroup(at(20, 14), NOW), '今天');
});

test('sessions updated yesterday are grouped as 昨天', () => {
  assert.equal(formatSessionGroup(at(19, 0), NOW), '昨天');
  assert.equal(formatSessionGroup(at(19, 23), NOW), '昨天');
});

test('older sessions fall back to 更早', () => {
  assert.equal(formatSessionGroup(at(18, 23), NOW), '更早');
  assert.equal(formatSessionGroup('2025-01-01T00:00:00.000Z', NOW), '更早');
});

test('unparsable timestamps degrade to 更早 instead of throwing', () => {
  assert.equal(formatSessionGroup('not-a-date', NOW), '更早');
  assert.equal(formatSessionGroup('', NOW), '更早');
});
