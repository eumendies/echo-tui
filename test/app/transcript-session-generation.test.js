const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {TranscriptContext} = require('../../src/app/state/transcript-context');
const {createTranscriptStore} = require('../../src/persistence/transcript-store');

function createHarness(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-session-generation-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  let cwd = path.join(root, 'workspace');
  fs.mkdirSync(cwd);
  const store = createTranscriptStore({rootDir: path.join(root, 'store')});
  const context = new TranscriptContext(store, () => cwd);
  return {
    context,
    store,
    root,
    get cwd() { return cwd; },
    setCwd(nextCwd) { cwd = nextCwd; }
  };
}

function userRecord(text = 'message') {
  return {role: 'user', text};
}

test('session generation is instance-local and stays stable across ordinary writes and first persistence', (t) => {
  const h = createHarness(t);
  const {context, store} = h;
  const initial = context.getSessionGeneration();
  const second = new TranscriptContext(store, () => h.cwd);
  assert.equal(Number.isInteger(initial), true);
  assert.equal(second.getSessionGeneration(), initial);
  assert.equal(context.getSessionGeneration(), initial);

  context.persistCurrentSession();
  context.setTodoState({updatedAt: '2026-01-01T00:00:00.000Z', items: []});
  context.persistCurrentSession();
  context.appendRecords([]);
  assert.equal(context.getCurrentSessionId(), null);
  assert.equal(context.getSessionGeneration(), initial);

  const createSession = store.createSession;
  store.createSession = () => { throw new Error('first write failed'); };
  assert.throws(() => context.appendRecord(userRecord()), /first write failed/);
  assert.equal(context.getCurrentSessionId(), null);
  assert.equal(context.getSessionGeneration(), initial);
  store.createSession = createSession;
  context.appendRecord(userRecord());
  const sessionId = context.getCurrentSessionId();
  assert.ok(sessionId);
  assert.equal(context.getSessionGeneration(), initial);

  context.appendRecords([{role: 'assistant', text: 'reply'}]);
  assert.equal(context.getSessionGeneration(), initial);
  context.updateTodoState({updatedAt: '2026-01-02T00:00:00.000Z', items: []});
  context.persistCurrentSession();
  context.applySessionTitle('title');
  context.restoreToBoundary(1, undefined);
  assert.equal(context.getSessionGeneration(), initial);

  const journal = fs.readFileSync(store.getSessionFilePath(h.cwd, sessionId), 'utf8');
  const index = fs.readFileSync(store.getSessionIndexFilePath(h.cwd), 'utf8');
  assert.doesNotMatch(journal, /sessionGeneration/);
  assert.doesNotMatch(index, /sessionGeneration/);
  context.clearRecords();
  assert.notEqual(context.getSessionGeneration(), initial);
  assert.equal(second.getSessionGeneration(), initial);
});

test('every explicit clear starts a distinct logical session, including blank to blank', (t) => {
  const {context} = createHarness(t);
  const generations = [context.getSessionGeneration()];

  context.clearRecords();
  generations.push(context.getSessionGeneration());
  assert.equal(context.getCurrentSessionId(), null);
  context.clearRecords();
  generations.push(context.getSessionGeneration());
  assert.equal(context.getCurrentSessionId(), null);

  context.appendRecord(userRecord());
  const savedId = context.getCurrentSessionId();
  assert.ok(savedId);
  assert.equal(context.getSessionGeneration(), generations.at(-1));
  context.clearRecords();
  generations.push(context.getSessionGeneration());
  assert.equal(context.getCurrentSessionId(), null);

  context.appendRecords([userRecord('new blank session')]);
  assert.ok(context.getCurrentSessionId());
  assert.equal(context.getSessionGeneration(), generations.at(-1));
  assert.equal(new Set(generations).size, generations.length);
});

test('loading another session advances generation, but reloading the same session does not', (t) => {
  const {context} = createHarness(t);
  context.appendRecord(userRecord('same contents'));
  const firstId = context.getCurrentSessionId();
  const firstGeneration = context.getSessionGeneration();
  context.clearRecords();
  context.appendRecord(userRecord('same contents'));
  const secondId = context.getCurrentSessionId();
  const secondGeneration = context.getSessionGeneration();
  assert.notEqual(firstId, secondId);
  assert.notEqual(firstGeneration, secondGeneration);

  assert.equal(context.loadSession(secondId), true);
  assert.equal(context.getSessionGeneration(), secondGeneration);
  context.appendRecord({role: 'assistant', text: 'updated'});
  assert.equal(context.loadSession(secondId), true);
  assert.equal(context.getSessionGeneration(), secondGeneration);

  assert.equal(context.loadSession(firstId), true);
  const firstReload = context.getSessionGeneration();
  assert.notEqual(firstReload, secondGeneration);
  assert.equal(context.loadSession(firstId), true);
  assert.equal(context.getSessionGeneration(), firstReload);
  assert.equal(context.loadSession(secondId), true);
  const secondReload = context.getSessionGeneration();
  assert.equal(context.loadSession(firstId), true);
  const firstReloadAgain = context.getSessionGeneration();
  assert.equal(new Set([firstGeneration, secondGeneration, firstReload, secondReload, firstReloadAgain]).size, 5);

  context.clearRecords();
  const blankGeneration = context.getSessionGeneration();
  assert.equal(context.loadSession(firstId), true);
  assert.notEqual(context.getSessionGeneration(), blankGeneration);
});

test('missing and failed session loads leave generation and current session unchanged', (t) => {
  const h = createHarness(t);
  const {context, store} = h;
  const blankGeneration = context.getSessionGeneration();
  assert.equal(context.loadSession('missing'), false);
  assert.equal(context.getSessionGeneration(), blankGeneration);

  context.appendRecord(userRecord());
  const sessionId = context.getCurrentSessionId();
  const generation = context.getSessionGeneration();
  assert.equal(context.loadSession('missing'), false);
  assert.equal(context.getSessionGeneration(), generation);
  assert.equal(context.getCurrentSessionId(), sessionId);

  const other = new TranscriptContext(store, () => h.cwd);
  other.appendRecord(userRecord('other session'));
  const otherId = other.getCurrentSessionId();
  const loadSession = store.loadSession;
  store.loadSession = () => { throw new Error('load failed'); };
  assert.throws(() => context.loadSession(otherId), /load failed/);
  assert.equal(context.getSessionGeneration(), generation);
  assert.equal(context.getCurrentSessionId(), sessionId);
  store.loadSession = loadSession;

  store.listSessionSummaries = () => { throw new Error('index failed'); };
  assert.throws(() => context.loadSession(otherId), /index failed/);
  assert.equal(context.getSessionGeneration(), generation);
  assert.equal(context.getCurrentSessionId(), sessionId);
});

test('moving a session to another cwd and reloading it keeps its logical generation', (t) => {
  const h = createHarness(t);
  const {context, store} = h;
  context.appendRecord(userRecord());
  const sessionId = context.getCurrentSessionId();
  const generation = context.getSessionGeneration();
  const nextCwd = path.join(h.root, 'other-workspace');
  fs.mkdirSync(nextCwd);

  assert.equal(store.relocateSession(h.cwd, nextCwd, sessionId).ok, true);
  h.setCwd(nextCwd);
  assert.equal(context.loadSession(sessionId), true);
  assert.equal(context.getSessionGeneration(), generation);
  context.appendRecord({role: 'assistant', text: 'after relocation'});
  assert.equal(context.getSessionGeneration(), generation);
});

test('successful forks advance generation even when contents are identical or index maintenance fails', (t) => {
  const {context, store} = createHarness(t);
  context.appendRecord(userRecord());
  const sourceId = context.getCurrentSessionId();
  const sourceGeneration = context.getSessionGeneration();
  context.setTodoState({updatedAt: '2026-01-01T00:00:00.000Z', items: []});

  const first = context.forkSession();
  assert.equal(first.ok, true);
  assert.equal(first.sourceSessionId, sourceId);
  assert.notEqual(first.sessionId, sourceId);
  assert.deepEqual(context.getResidentRecords(), [userRecord()]);
  const firstGeneration = context.getSessionGeneration();
  assert.notEqual(firstGeneration, sourceGeneration);
  assert.equal(context.loadSession(first.sessionId), true);
  assert.equal(context.getSessionGeneration(), firstGeneration);

  store.updateSessionIndex = () => { throw new Error('index failed'); };
  const second = context.forkSession();
  assert.equal(second.ok, true);
  assert.equal(second.sourceSessionId, first.sessionId);
  const secondGeneration = context.getSessionGeneration();
  assert.equal(new Set([sourceGeneration, firstGeneration, secondGeneration]).size, 3);

  assert.equal(context.loadSession(sourceId), true);
  assert.notEqual(context.getSessionGeneration(), secondGeneration);
  assert.notEqual(context.getSessionGeneration(), sourceGeneration);
});

test('empty forks and failures before creating a fork leave generation unchanged', (t) => {
  const {context, store} = createHarness(t);
  const blankGeneration = context.getSessionGeneration();
  assert.deepEqual(context.forkSession(), {ok: false, reason: 'empty'});
  assert.equal(context.getSessionGeneration(), blankGeneration);

  context.appendRecord(userRecord());
  const sessionId = context.getCurrentSessionId();
  const generation = context.getSessionGeneration();
  const createSession = store.createSession;
  store.createSession = () => { throw new Error('fork creation failed'); };
  assert.throws(() => context.forkSession(), /fork creation failed/);
  assert.equal(context.getSessionGeneration(), generation);
  assert.equal(context.getCurrentSessionId(), sessionId);
  store.createSession = createSession;

  context.setTodoState({updatedAt: '2026-01-01T00:00:00.000Z', items: []});
  const appendSession = store.appendSession;
  store.appendSession = () => { throw new Error('pending write failed'); };
  assert.throws(() => context.forkSession(), /pending write failed/);
  assert.equal(context.getSessionGeneration(), generation);
  assert.equal(context.getCurrentSessionId(), sessionId);
  store.appendSession = appendSession;

  context.restoreToBoundary(0, undefined);
  assert.ok(context.getCurrentSessionId());
  assert.deepEqual(context.forkSession(), {ok: false, reason: 'empty'});
  assert.equal(context.getSessionGeneration(), generation);
});

test('fork failure when compacted history cannot be read leaves generation unchanged', (t) => {
  const {context, store} = createHarness(t);
  context.appendRecord(userRecord());
  context.applyCompaction({
    activeStartIndex: 1,
    summaryText: 'summary',
    createdAt: '2026-01-01T00:00:00.000Z'
  });
  const sessionId = context.getCurrentSessionId();
  const generation = context.getSessionGeneration();
  const readOnly = store.loadSessionReadOnly;
  for (const load of [
    () => null,
    () => { throw new Error('read failed'); },
    (...args) => {
      const loaded = readOnly(...args);
      loaded.reference.sequence -= 1;
      return loaded;
    }
  ]) {
    store.loadSessionReadOnly = load;
    const result = context.forkSession();
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'failed');
    assert.equal(context.getCurrentSessionId(), sessionId);
    assert.equal(context.getSessionGeneration(), generation);
  }
});
