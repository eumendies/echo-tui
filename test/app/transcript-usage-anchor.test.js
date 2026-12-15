const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {TranscriptContext} = require('../../src/app/state/transcript-context');
const {createTranscriptStore} = require('../../src/persistence/transcript-store');

const user = {role: 'user', text: 'question'};
const reply = {role: 'assistant', text: 'answer'};
const anchor = {
  version: 1,
  usageInputTokens: 163716,
  activeStartIndex: 0,
  measuredEndExclusive: 1,
  projectionHash: 'ab'.repeat(32),
  suffixTokens: 30
};
const compaction = {activeStartIndex: 2, summaryText: 'summary', createdAt: '2026-01-01T00:00:00Z'};

function fixture(t) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-anchor-'));
  t.after(() => fs.rmSync(rootDir, {recursive: true, force: true}));
  const store = createTranscriptStore({rootDir});
  const context = new TranscriptContext(store, () => rootDir);
  const lines = () => fs.readFileSync(context.getCurrentSessionJournalPath(), 'utf8').trim().split('\n').map(JSON.parse);
  return {context, store, lines};
}

test('usage changes piggyback once on existing operations, including batch and explicit reset', (t) => {
  const {context, lines} = fixture(t);
  context.appendRecord(user);
  const input = {...anchor, raw: 'private'};
  context.setUsageAnchor(input);
  input.usageInputTokens = 42;
  context.setUsageAnchor({...anchor, measuredEndExclusive: 2});
  assert.deepEqual(context.usageAnchor, anchor);
  context.setUsageAnchor({...anchor, usageInputTokens: NaN});
  assert.deepEqual(context.usageAnchor, anchor);
  context.persistCurrentSession();
  assert.equal(lines().length, 2);
  assert.deepEqual(context.usageAnchor, anchor);
  context.setTodoState({items: [], updatedAt: 'now'});
  context.appendRecord(reply);
  context.setUsageAnchor({...anchor});
  context.appendRecord(user);
  context.setUsageAnchor(null);
  context.persistCurrentSession();
  assert.equal(lines().length, 4);
  context.updateTodoState({items: [], updatedAt: 'later'});
  context.setUsageAnchor(null);
  context.appendRecord(reply);

  const entries = lines();
  assert.deepEqual(entries.map((entry) => entry.op), ['session_start', 'append_records', 'batch', 'append_records', 'set_todo_state', 'append_records']);
  assert.deepEqual(entries.map((entry) => entry.usageAnchor), [undefined, undefined, anchor, undefined, null, undefined]);
  assert.deepEqual(entries[2].operations.map((op) => op.op), ['append_records', 'set_todo_state']);
  assert.deepEqual(entries[2].operations[0].records, [reply]);
  assert.equal(context.loadSession(context.currentSessionId), true);
  assert.equal(context.usageAnchor, null);
  assert.deepEqual(context.getResidentRecords(), [user, reply, user, reply]);
});

test('resume restores full input coordinates beyond the resident length without another history read or dirty write', (t) => {
  const {context, store, lines} = fixture(t);
  context.appendRecords([user, reply, user]);
  context.applyCompaction(compaction);
  context.appendRecord(user);
  const measured = {...anchor, activeStartIndex: 2, measuredEndExclusive: 5};
  store.loadSessionReadOnly = () => assert.fail('unexpected history read');
  context.setUsageAnchor(measured);
  context.appendRecord(reply);
  const journal = context.getCurrentSessionJournalPath();
  const valid = fs.readFileSync(journal, 'utf8');
  fs.appendFileSync(journal, '{"seq":');
  const resumed = new TranscriptContext(store, context.getCurrentCwd);
  assert.equal(resumed.loadSession(context.currentSessionId), true);
  assert.equal(fs.readFileSync(journal, 'utf8'), valid);
  assert.equal(resumed.baseRecordIndex, 2);
  assert.equal(resumed.getResidentRecords().length, 4);
  assert.deepEqual(resumed.usageAnchor, measured);
  resumed.appendRecord(user);
  assert.equal(lines().at(-1).usageAnchor, undefined);
  assert.equal(resumed.loadSession(context.currentSessionId), true);
  assert.deepEqual(resumed.usageAnchor, measured);
});

test('failed compaction retains pending usage for retry; adopted compaction and undo invalidate even after equal-length append', (t) => {
  const {context, store, lines} = fixture(t);
  context.appendRecords([user, reply]);
  context.setUsageAnchor(anchor);
  const append = store.appendSession;
  store.appendSession = () => { throw new Error('write failed'); };
  assert.throws(() => context.applyCompaction(compaction), /write failed/);
  assert.deepEqual(context.usageAnchor, anchor);
  store.appendSession = append;
  context.appendRecord(user);
  assert.deepEqual(lines().at(-1).usageAnchor, anchor);
  context.setUsageAnchor({...anchor, measuredEndExclusive: 3});
  context.restoreToBoundary(2);
  assert.equal(context.usageAnchor, null);
  context.appendRecord(reply);
  assert.equal(context.loadSession(context.currentSessionId), true);
  assert.equal(context.usageAnchor, null);
  context.setUsageAnchor(anchor);
  context.appendRecord(user);
  context.setUsageAnchor({...anchor, measuredEndExclusive: 4});
  context.applyCompaction(compaction);
  assert.equal(context.usageAnchor, null);
  assert.equal(lines().at(-1).usageAnchor, undefined);
  assert.equal(context.loadSession(context.currentSessionId), true);
  assert.equal(context.usageAnchor, null);
});

test('fork and clear discard persisted and queued anchors without modifying the source', (t) => {
  const {context, lines} = fixture(t);
  context.appendRecord(user);
  context.setUsageAnchor(anchor);
  context.appendRecord(reply);
  context.setUsageAnchor({...anchor, measuredEndExclusive: 2});
  const fork = context.forkSession();
  assert.equal(fork.ok, true);
  assert.equal(context.usageAnchor, null);
  assert.equal(lines().length, 2);
  assert.equal(lines()[1].usageAnchor, undefined);
  assert.equal(context.loadSession(fork.sourceSessionId), true);
  assert.deepEqual(context.usageAnchor, anchor);
  assert.equal(context.loadSession(fork.sessionId), true);
  assert.equal(context.usageAnchor, null);
  context.setUsageAnchor(anchor);
  context.clearRecords();
  assert.equal(context.usageAnchor, null);
  context.appendRecord(user);
  assert.equal(lines()[1].usageAnchor, undefined);
});
