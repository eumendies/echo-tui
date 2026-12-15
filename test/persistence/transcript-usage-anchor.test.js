const assert = require('node:assert/strict');
const test = require('node:test');
const {
  createTranscriptJournalEntry,
  createTranscriptJournalStart,
  replayTranscriptJournal,
  serializeTranscriptJournalLine
} = require('../../src/persistence/transcript-journal');

const start = createTranscriptJournalStart('example', '/tmp/example', 'now');
const append = {op: 'append_records', records: [{role: 'user', text: 'one'}]};
const anchor = {
  version: 1,
  usageInputTokens: 100,
  activeStartIndex: 0,
  measuredEndExclusive: 1,
  projectionHash: '0123456789abcdef'.repeat(4),
  suffixTokens: 0
};

// 直接构造磁盘上的操作行，绕过写入端的过滤，以覆盖旧版本和损坏缓存。
function replay(...operations) {
  const entries = operations.map((operation, i) => ({schemaVersion: 1, seq: i + 1, updatedAt: 'now', ...operation}));
  return replayTranscriptJournal([start, ...entries].map((line) => JSON.stringify(line)).join('\n') + '\n');
}

test('optional usage metadata never invalidates business rows or becomes valid through later appends', () => {
  const legacy = replay(append, append);
  assert.equal(legacy.requiresRepair, false);
  assert.equal(legacy.session.records.length, 2);
  for (const usageAnchor of [
    null, [], true, 'raw', {}, {...anchor, version: 2}, {...anchor, usageInputTokens: 0},
    {...anchor, usageInputTokens: Number.MAX_SAFE_INTEGER + 1}, {...anchor, usageInputTokens: 1.25},
    {...anchor, activeStartIndex: 1}, {...anchor, activeStartIndex: -1}, {...anchor, measuredEndExclusive: 2},
    {...anchor, measuredEndExclusive: 0.5}, {...anchor, measuredEndExclusive: '1'},
    {...anchor, projectionHash: 'A'.repeat(64)}, {...anchor, projectionHash: 'b'.repeat(63)},
    {...anchor, projectionHash: [anchor.projectionHash]}, {...anchor, suffixTokens: -1}, {...anchor, suffixTokens: 0.5}
  ]) {
    assert.deepEqual(replay({...append, usageAnchor}, append), legacy);
  }
  assert.equal(replay({...append, records: 'invalid', usageAnchor: anchor}, append), null);
  assert.equal(replay(append, {...append, records: 'invalid', usageAnchor: anchor}).requiresRepair, true);
});

test('write and replay whitelist only usage scalar fields without copying transcript payloads', () => {
  const usageAnchor = {...anchor, prompt: 'private', records: append.records};
  const entry = createTranscriptJournalEntry({...append, usageAnchor}, 1, 'now');
  assert.equal(entry.records, append.records);
  assert.deepEqual(JSON.parse(serializeTranscriptJournalLine(entry)), {...append, schemaVersion: 1, seq: 1, updatedAt: 'now', usageAnchor: anchor});
  assert.deepEqual(replay({...append, usageAnchor}, append).session.usageAnchor, anchor);
});

test('replay invalidates on truncation and compaction even at identical final counts and active starts', () => {
  const measured = {...append, usageAnchor: anchor};
  const truncate = {op: 'truncate_records', recordCount: 0};
  const replace = {op: 'set_compaction', compaction: {activeStartIndex: 0, summaryText: 'summary', createdAt: 'now'}};
  for (const operations of [[truncate, append], [replace], [{op: 'set_compaction', compaction: null}]]) {
    assert.equal(replay(measured, ...operations).session.usageAnchor, undefined);
    assert.equal(replay(measured, {op: 'batch', operations}).session.usageAnchor, undefined);
  }
});
