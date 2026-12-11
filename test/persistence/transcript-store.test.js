const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  createAppendRecordsOperation,
  createBatchOperation,
  createTruncateRecordsOperation,
  createSetChangeHistoryOperation,
  createSetCompactionOperation,
  createSetTodoStateOperation
} = require('../../src/persistence/transcript-journal');
const {
  STORE_SCHEMA_VERSION,
  createSessionTitle,
  createTranscriptStore
} = require('../../src/persistence/transcript-store');
const {TranscriptContext} = require('../../src/app/state/transcript-context');
const {createOffloadedTextPreview, createToolResultStore} = require('../../src/tools/tool-result-offloading');

function createTempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'echo-tui-store-'));
}

test('createTranscriptStore atomically creates a JSONL journal under the project partition', () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const cwd = '/tmp/example/project';
  const reference = store.createSession(
    cwd,
    createAppendRecordsOperation([{role: 'user', text: 'hello'}]),
    '2026-07-01T00:00:00.000Z'
  );
  const filePath = store.getSessionFilePath(cwd, reference.sessionId);
  const lines = fs.readFileSync(filePath, 'utf8').trim().split('\n').map((line) => JSON.parse(line));

  assert.equal(path.extname(filePath), '.jsonl');
  assert.equal(store.getProjectDir(cwd).startsWith(path.join(rootDir, 'projects')), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(store.getProjectDir(cwd), 'project.json'), 'utf8')), store.getProjectMetadata(cwd));
  assert.deepEqual(lines, [
    {
      schemaVersion: STORE_SCHEMA_VERSION,
      op: 'session_start',
      sessionId: reference.sessionId,
      cwd,
      createdAt: '2026-07-01T00:00:00.000Z'
    },
    {
      schemaVersion: STORE_SCHEMA_VERSION,
      op: 'append_records',
      seq: 1,
      updatedAt: '2026-07-01T00:00:00.000Z',
      records: [{role: 'user', text: 'hello'}]
    }
  ]);
  assert.deepEqual(fs.readdirSync(path.dirname(filePath)).filter((name) => name.includes('.tmp-')), []);
  assert.equal(fs.existsSync(path.join(cwd, '.echo_tui')), false);
});

test('createTranscriptStore appends operations without rewriting earlier journal lines', () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const cwd = '/tmp/example/project';
  const reference = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'hello'}]), '2026-07-01T00:00:00.000Z');
  const filePath = store.getSessionFilePath(cwd, reference.sessionId);
  const originalJournal = fs.readFileSync(filePath, 'utf8');
  const nextReference = store.appendSession(
    cwd,
    reference,
    createBatchOperation([
      createAppendRecordsOperation([{role: 'assistant', text: 'world'}]),
      createSetCompactionOperation({summaryText: 'earlier context', activeStartIndex: 1, createdAt: '2026-07-01T00:00:01.000Z'}),
      createSetTodoStateOperation({updatedAt: '2026-07-01T00:00:01.000Z', items: [{id: 'todo_1', text: 'verify journal', status: 'open'}]})
    ]),
    '2026-07-01T00:00:01.000Z'
  );
  const journal = fs.readFileSync(filePath, 'utf8');
  const loaded = store.loadSession(cwd, reference.sessionId);

  assert.equal(journal.startsWith(originalJournal), true);
  assert.equal(journal.trim().split('\n').length, 3);
  assert.deepEqual(nextReference, {
    ...reference,
    sequence: 2,
    updatedAt: '2026-07-01T00:00:01.000Z'
  });
  assert.deepEqual(loaded, {
    session: {
      schemaVersion: STORE_SCHEMA_VERSION,
      sessionId: reference.sessionId,
      cwd,
      createdAt: '2026-07-01T00:00:00.000Z',
      updatedAt: '2026-07-01T00:00:01.000Z',
      records: [{role: 'user', text: 'hello'}, {role: 'assistant', text: 'world'}],
      compaction: {summaryText: 'earlier context', activeStartIndex: 1, createdAt: '2026-07-01T00:00:01.000Z'},
      todoState: {updatedAt: '2026-07-01T00:00:01.000Z', items: [{id: 'todo_1', text: 'verify journal', status: 'open'}]}
    },
    reference: nextReference
  });
});

test('transcript journal round-trips edit_file display metadata without migrating apply_patch records', () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const cwd = '/tmp/example/file-edit-project';
  const records = [
    {role: 'tool_call', text: '', toolCallId: 'edit-1', toolName: 'edit_file', argumentsText: '{"path":"a.txt"}'},
    {
      role: 'tool_result', text: 'Replaced 1 occurrence in a.txt.', toolCallId: 'edit-1', toolName: 'edit_file', ok: true,
      details: {kind: 'edit_file', display: {kind: 'edit_file', files: [{path: 'a.txt', kind: 'updated', lines: [{kind: 'added', text: 'new', postLine: 1}]}]}}
    },
    {
      role: 'tool_result', text: 'Applied patch.', toolCallId: 'patch-1', toolName: 'apply_patch', ok: true,
      details: {kind: 'apply_patch', display: {kind: 'apply_patch', files: [{path: 'old.txt', kind: 'updated', lines: [{kind: 'added', text: 'kept', postLine: 1}]}]}}
    }
  ];
  const reference = store.createSession(cwd, createAppendRecordsOperation(records), '2026-07-01T00:00:00.000Z');

  assert.deepEqual(store.loadSession(cwd, reference.sessionId).session.records, records);
});

test('transcript journal round-trips grep display metadata without rewriting result text', () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const cwd = '/tmp/example/grep-project';
  const records = [
    {role: 'tool_call', text: '', toolCallId: 'grep-1', toolName: 'grep', argumentsText: '{"pattern":"needle"}'},
    {
      role: 'tool_result',
      text: 'src/a.ts:3:5: const needle = true;',
      toolCallId: 'grep-1',
      toolName: 'grep',
      ok: true,
      details: {
        kind: 'grep',
        exitCode: 0,
        truncated: false,
        display: {kind: 'grep', matches: [{path: 'src/a.ts', line: 3, column: 5, text: 'const needle = true;'}]}
      }
    }
  ];
  const reference = store.createSession(cwd, createAppendRecordsOperation(records), '2026-07-01T00:00:00.000Z');

  assert.deepEqual(store.loadSession(cwd, reference.sessionId).session.records, records);
});

test('transcript journal round-trips glob display metadata without rewriting result text', () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const cwd = '/tmp/example/glob-project';
  const records = [
    {role: 'tool_call', text: '', toolCallId: 'glob-1', toolName: 'glob', argumentsText: '{"pattern":"**/*.ts"}'},
    {
      role: 'tool_result',
      text: 'src/a.ts\ntest/a.test.ts',
      toolCallId: 'glob-1',
      toolName: 'glob',
      ok: true,
      details: {
        kind: 'glob',
        exitCode: 0,
        truncated: false,
        display: {kind: 'glob', paths: ['src/a.ts', 'test/a.test.ts']}
      }
    }
  ];
  const reference = store.createSession(cwd, createAppendRecordsOperation(records), '2026-07-01T00:00:00.000Z');

  assert.deepEqual(store.loadSession(cwd, reference.sessionId).session.records, records);
});

test('transcript journal persists only bounded Bash, PDF, and shell offloading previews', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/offloading-project';
  const transcriptStore = createTranscriptStore({rootDir});
  const toolResultStore = createToolResultStore({cwd, rootDir});
  const completeText = `head-FULL_ARTIFACT_ONLY-${'x'.repeat(1000)}-tail`;
  const preview = createOffloadedTextPreview({maxPreviewBytes: 512, strategy: 'tail', store: toolResultStore, text: completeText});
  const marker = preview.text.match(/\[tool result truncated: [^\]]+\]/)[0];
  const completePdfText = `--- pdf: doc.pdf\npages: 1\npages_with_text: 1\n\nextracted_text:\n\`\`\`\n${'你'.repeat(500)}PDF_ARTIFACT_ONLY_${'你'.repeat(500)}\n\`\`\``;
  const pdfPreview = createOffloadedTextPreview({maxPreviewBytes: 512, strategy: 'head', store: toolResultStore, text: completePdfText});
  const records = [
    {
      role: 'tool_result',
      text: preview.text,
      toolCallId: 'call-offload',
      toolName: 'run_bash_command',
      ok: true,
      details: {kind: 'bash', truncated: true}
    },
    {
      role: 'tool_result',
      text: pdfPreview.text,
      toolCallId: 'call-pdf-offload',
      toolName: 'read_files',
      ok: true,
      details: {kind: 'read_files', truncated: true}
    },
    {
      role: 'shell',
      text: `$ printf output\n\n${marker}\n\ntail`,
      command: 'printf output',
      exitCode: 0,
      includeInContext: true,
      output: `${marker}\n\ntail`,
      truncated: true
    }
  ];
  const reference = transcriptStore.createSession(cwd, createAppendRecordsOperation(records), '2026-07-01T00:00:00.000Z');
  const journal = fs.readFileSync(transcriptStore.getSessionFilePath(cwd, reference.sessionId), 'utf8');
  const loaded = transcriptStore.loadSession(cwd, reference.sessionId);

  assert.equal(journal.includes('FULL_ARTIFACT_ONLY'), false);
  assert.equal(journal.includes('PDF_ARTIFACT_ONLY'), false);
  assert.equal(fs.readFileSync(preview.offloadFilePath, 'utf8'), completeText);
  assert.equal(fs.readFileSync(pdfPreview.offloadFilePath, 'utf8'), completePdfText);
  assert.deepEqual(loaded.session.records, records);
});

test('transcript journal persists complete shell-local output beyond the shell context limit', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/shell-local-project';
  const transcriptStore = createTranscriptStore({rootDir});
  const output = `head-${'x'.repeat(70_000)}-tail`;
  const records = [{
    role: 'shell',
    text: `$ local-command [local]\n\n${output}`,
    command: 'local-command',
    exitCode: 0,
    includeInContext: false,
    output,
    truncated: false
  }];
  const reference = transcriptStore.createSession(cwd, createAppendRecordsOperation(records), '2026-07-01T00:00:00.000Z');
  const journal = fs.readFileSync(transcriptStore.getSessionFilePath(cwd, reference.sessionId), 'utf8');
  const loaded = transcriptStore.loadSession(cwd, reference.sessionId);

  assert.match(journal, /head-x+/);
  assert.match(journal, /-tail/);
  assert.deepEqual(loaded.session.records, records);
});

test('createTranscriptStore replays change history and preserves caller-owned operation data', () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const cwd = '/tmp/example/project';
  const history = [{
    id: 'checkpoint-1',
    createdAt: '2026-07-01T00:00:00.000Z',
    cwd,
    transcriptStartIndex: 0,
    status: 'ready',
    files: []
  }];
  const reference = store.createSession(cwd, createBatchOperation([
    createAppendRecordsOperation([{role: 'user', text: 'hello'}]),
    createSetChangeHistoryOperation(history)
  ]), '2026-07-01T00:00:00.000Z');

  history[0].id = 'mutated';

  assert.deepEqual(store.loadSession(cwd, reference.sessionId).session.changeHistory, [{
    id: 'checkpoint-1',
    createdAt: '2026-07-01T00:00:00.000Z',
    cwd,
    transcriptStartIndex: 0,
    status: 'ready',
    files: []
  }]);
});

test('createTranscriptStore tolerates a torn final write and rejects corrupt earlier journal data', () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const cwd = '/tmp/example/project';
  const reference = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'saved'}]), '2026-07-01T00:00:00.000Z');
  const filePath = store.getSessionFilePath(cwd, reference.sessionId);

  fs.appendFileSync(filePath, '{"schemaVersion":1,"seq":2', 'utf8');
  const recovered = store.loadSession(cwd, reference.sessionId);
  const nextReference = store.appendSession(
    cwd,
    recovered.reference,
    createAppendRecordsOperation([{role: 'assistant', text: 'continued'}]),
    '2026-07-01T00:00:02.000Z'
  );

  assert.deepEqual(store.loadSession(cwd, reference.sessionId).session.records, [
    {role: 'user', text: 'saved'},
    {role: 'assistant', text: 'continued'}
  ]);
  assert.equal(nextReference.sequence, 2);
  assert.equal(fs.readFileSync(filePath, 'utf8').includes('{"schemaVersion":1,"seq":2{"'), false);

  fs.writeFileSync(filePath, `${fs.readFileSync(filePath, 'utf8').split('\n')[0]}\n{bad json\n${JSON.stringify({schemaVersion: 1, op: 'append_records', seq: 2, updatedAt: '2026-07-01T00:00:02.000Z', records: []})}\n`, 'utf8');
  assert.equal(store.loadSession(cwd, reference.sessionId), null);
});

test('journal replay streams long single lines and append-then-truncate histories', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/streamed-replay';
  const store = createTranscriptStore({rootDir});
  // 单行远超 64 KiB chunk；回放的中间状态（401 条）远大于最终结果（1 条）。
  const longText = 'y'.repeat(1_500_000);
  const reference = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: longText}]), '2026-07-01T00:00:00.000Z');
  const bulk = Array.from({length: 400}, (_value, index) => ({role: 'assistant', text: `bulk-${index}`}));
  const appended = store.appendSession(cwd, reference, createAppendRecordsOperation(bulk), '2026-07-01T00:00:01.000Z');
  const truncated = store.appendSession(cwd, appended, createTruncateRecordsOperation(1), '2026-07-01T00:00:02.000Z');
  const calls = {openSync: 0, readFileSync: 0};
  const countingFs = Object.create(fs);
  countingFs.openSync = (filePath, ...args) => {
    if (String(filePath).endsWith('.jsonl')) calls.openSync += 1;
    return fs.openSync(filePath, ...args);
  };
  countingFs.readFileSync = (filePath, ...args) => {
    if (String(filePath).endsWith('.jsonl')) calls.readFileSync += 1;
    return fs.readFileSync(filePath, ...args);
  };
  const reopened = createTranscriptStore({rootDir, fsImpl: countingFs});

  const loaded = reopened.loadSession(cwd, truncated.sessionId);

  assert.deepEqual(loaded.session.records, [{role: 'user', text: longText}]);
  assert.equal(calls.openSync, 1);
  assert.equal(calls.readFileSync, 0);
});

test('loadSessionReadOnly replays a torn tail without repairing the source journal', () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const cwd = '/tmp/example/read-only-reference';
  const reference = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'saved'}]), '2026-07-01T00:00:00.000Z');
  const filePath = store.getSessionFilePath(cwd, reference.sessionId);
  fs.appendFileSync(filePath, '{"schemaVersion":1,"seq":2', 'utf8');
  const source = fs.readFileSync(filePath, 'utf8');

  const loaded = store.loadSessionReadOnly(cwd, reference.sessionId);

  assert.deepEqual(loaded.session.records, [{role: 'user', text: 'saved'}]);
  assert.equal(fs.readFileSync(filePath, 'utf8'), source);
});

test('createTranscriptStore preserves unknown transcript fields while validating required record identity', () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const cwd = '/tmp/example/project';
  const records = [
    {
      role: 'user',
      text: 'future user',
      futureRecordField: {enabled: true},
      metadata: {
        interactionMode: 'normal',
        futureMetadataField: 'preserved'
      }
    },
    {
      role: 'tool_result',
      text: 'done',
      toolCallId: 'call-1',
      toolName: 'future_tool',
      ok: true,
      details: {kind: 'generic', futureDetailField: 1}
    }
  ];
  const reference = store.createSession(cwd, createAppendRecordsOperation(records), '2026-07-01T00:00:00.000Z');

  assert.deepEqual(store.loadSession(cwd, reference.sessionId).session.records, records);

  store.appendSession(cwd, reference, createAppendRecordsOperation([{role: 'assistant', text: 'continued'}]), '2026-07-01T00:00:01.000Z');
  const filePath = store.getSessionFilePath(cwd, reference.sessionId);
  const lines = fs.readFileSync(filePath, 'utf8').trimEnd().split('\n');
  const firstEntry = JSON.parse(lines[1]);
  firstEntry.records[1].toolCallId = '';
  lines[1] = JSON.stringify(firstEntry);
  fs.writeFileSync(filePath, `${lines.join('\n')}\n`, 'utf8');

  assert.equal(store.loadSession(cwd, reference.sessionId), null);
});

test('createTranscriptStore repairs a valid final line without newline before continuing', () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const cwd = '/tmp/example/project';
  const reference = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'saved'}]), '2026-07-01T00:00:00.000Z');
  const filePath = store.getSessionFilePath(cwd, reference.sessionId);

  fs.writeFileSync(filePath, fs.readFileSync(filePath, 'utf8').trimEnd(), 'utf8');
  const recovered = store.loadSession(cwd, reference.sessionId);
  store.appendSession(cwd, recovered.reference, createAppendRecordsOperation([{role: 'assistant', text: 'continued'}]), '2026-07-01T00:00:01.000Z');

  assert.deepEqual(store.loadSession(cwd, reference.sessionId).session.records, [
    {role: 'user', text: 'saved'},
    {role: 'assistant', text: 'continued'}
  ]);
});

test('createTranscriptStore lists lightweight summaries and loads bounded previews on demand', async () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const cwd = '/tmp/example/project';
  const first = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'first'}]), '2026-07-01T00:00:00.000Z');
  const records = Array.from({length: 25}, (_value, index) => ({
    role: index % 2 === 0 ? 'user' : 'assistant',
    text: `record-${index} ${'x'.repeat(600)}`
  }));
  const second = store.createSession(cwd, createAppendRecordsOperation(records), '2026-07-01T00:00:01.000Z');

  store.appendSession(cwd, second, createSetTodoStateOperation({items: [], updatedAt: '2026-07-01T12:00:00.000Z'}), '2026-07-01T12:00:00.000Z');
  fs.writeFileSync(path.join(path.dirname(store.getSessionFilePath(cwd, first.sessionId)), 'broken.jsonl'), '{not-json', 'utf8');
  fs.writeFileSync(path.join(path.dirname(store.getSessionFilePath(cwd, first.sessionId)), 'legacy.json'), JSON.stringify({sessionId: 'legacy'}), 'utf8');

  const sessions = store.listSessionSummaries(cwd);
  const preview = await store.loadSessionPreview(cwd, second.sessionId);

  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].sessionId, second.sessionId);
  assert.equal(sessions[0].updatedAt, '2026-07-01T12:00:00.000Z');
  assert.equal(sessions[0].messageCount, 25);
  assert.equal(sessions[0].title.startsWith('record-0 '), true);
  assert.equal('previewRecords' in sessions[0], false);
  assert.equal(preview.previewRecords.length, 25);
  assert.equal(preview.previewRecords[0].text.startsWith('record-0 '), true);
  assert.equal(preview.previewRecords[0].text.length, 500);
  assert.equal(sessions[1].sessionId, first.sessionId);
});

test('session preview keeps every visible record beyond the legacy 20 record limit', async () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const cwd = '/tmp/example/preview-full';
  const records = Array.from({length: 45}, (_value, index) => ({
    role: index % 2 === 0 ? 'user' : 'assistant',
    text: `record-${index}`
  }));
  const reference = store.createSession(cwd, createAppendRecordsOperation(records), '2026-07-01T00:00:00.000Z');

  const preview = await store.loadSessionPreview(cwd, reference.sessionId);

  assert.equal(preview.previewRecords.length, 45);
  assert.deepEqual(preview.previewRecords.map((record) => record.text), records.map((record) => record.text));
});

test('session preview compacts one subagent run instead of exposing every process event', async () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const cwd = '/tmp/example/subagent-preview';
  const base = {role: 'subagent', agentName: 'explorer', parentToolCallId: 'outer-1', runId: 'run-1'};
  const reference = store.createSession(cwd, createAppendRecordsOperation([
    {role: 'user', text: 'inspect repository'},
    {...base, text: 'find evidence', event: {kind: 'start', task: 'find evidence'}},
    {...base, text: 'grep', event: {kind: 'tool_call', toolCallId: 'inner-1', toolName: 'grep', argumentsText: '{}'}},
    {...base, text: 'match', event: {kind: 'tool_result', toolCallId: 'inner-1', toolName: 'grep', ok: true, details: {kind: 'generic'}}},
    {...base, text: 'report', event: {kind: 'assistant'}},
    {...base, text: '', event: {kind: 'completed', durationMs: 20}}
  ]), '2026-07-01T00:00:00.000Z');

  const preview = await store.loadSessionPreview(cwd, reference.sessionId);

  assert.deepEqual(preview.previewRecords, [
    {role: 'user', text: 'inspect repository'},
    {role: 'subagent', text: 'explorer · completed · find evidence'}
  ]);
});

test('session summary title and on-demand preview come from replayed final records', async () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const cwd = '/tmp/example/project';
  let reference = store.createSession(cwd, createAppendRecordsOperation([
    {role: 'user', text: 'provider wrapper', displayText: 'Readable title'},
    {role: 'assistant', text: 'discarded answer'}
  ]), '2026-07-01T00:00:00.000Z');
  reference = store.appendSession(cwd, reference, createTruncateRecordsOperation(1));
  store.appendSession(cwd, reference, createAppendRecordsOperation([{role: 'assistant', text: 'final answer'}]));

  const [session] = store.listSessionSummaries(cwd);
  const preview = await store.loadSessionPreview(cwd, reference.sessionId);

  assert.equal(session.title, 'Readable title');
  assert.deepEqual(preview.previewRecords.map((record) => record.text), ['Readable title', 'final answer']);
  assert.equal(preview.previewRecords.some((record) => record.text.includes('discarded')), false);
});

test('createTranscriptStore hides provider-facing mode prompts from session summaries and previews', async () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const cwd = '/tmp/example/project';
  store.createSession(cwd, createAppendRecordsOperation([{
    role: 'user',
    text: '[Interaction Mode Transition]\n[Mode Instructions]\ninternal\n[User Request]\ninspect',
    displayText: 'inspect',
    metadata: {
      interactionMode: 'plan',
      modeTransition: {from: 'normal', to: 'plan'}
    }
  }]), '2026-07-01T00:00:00.000Z');

  const [session] = store.listSessionSummaries(cwd);
  const preview = await store.loadSessionPreview(cwd, session.sessionId);

  assert.equal(session.title, 'inspect');
  assert.deepEqual(preview.previewRecords, [{role: 'user', text: 'inspect'}]);
});

test('createSessionTitle preserves first-user display text, normalization, bounds, and unnamed fallback', () => {
  assert.equal(createSessionTitle([]), '未命名对话');
  assert.equal(createSessionTitle([{role: 'assistant', text: 'not a title'}]), '未命名对话');
  assert.equal(createSessionTitle([{role: 'user', text: ' \n\t '}]), '未命名对话');
  assert.equal(createSessionTitle([
    {role: 'assistant', text: 'ignored'},
    {role: 'user', text: 'provider wrapper', displayText: '  Readable\n title\t '},
    {role: 'user', text: 'later request'}
  ]), 'Readable title');
  assert.equal(createSessionTitle([{role: 'user', text: 'fallback', displayText: ''}]), 'fallback');
  assert.equal(createSessionTitle([{role: 'user', text: 'x'.repeat(100)}]), 'x'.repeat(60));
});

test('session index metadata update preserves full count and cached title without replaying compacted history', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/resume-index-compacted';
  const store = createTranscriptStore({rootDir});
  const records = [
    {role: 'user', text: 'provider wrapper', displayText: 'Original title'},
    {role: 'assistant', text: 'old answer'},
    {role: 'user', text: 'active request'}
  ];
  let reference = store.createSession(cwd, createAppendRecordsOperation(records), '2026-07-01T00:00:00.000Z');
  const title = createSessionTitle(records);
  reference = store.appendSession(cwd, reference, createBatchOperation([
    createSetCompactionOperation({summaryText: 'earlier context', activeStartIndex: 2, createdAt: '2026-07-01T00:00:01.000Z'}),
    createAppendRecordsOperation([{role: 'compaction_notice', text: 'compacted'}])
  ]), '2026-07-01T00:00:01.000Z');
  const journalReads = [];
  const countingFs = Object.create(fs);
  countingFs.readFileSync = (filePath, encoding) => {
    if (String(filePath).endsWith('.jsonl')) journalReads.push(filePath);
    return fs.readFileSync(filePath, encoding);
  };
  const reopened = createTranscriptStore({rootDir, fsImpl: countingFs});

  reopened.updateSessionIndex(cwd, reference, {messageCount: 4, title});
  reference = reopened.appendSession(cwd, reference, createAppendRecordsOperation([{role: 'assistant', text: 'new answer'}]), '2026-07-01T00:00:02.000Z');
  reopened.updateSessionIndex(cwd, reference, {messageCount: 5, title});
  const [summary] = reopened.listSessionSummaries(cwd);

  assert.equal(summary.messageCount, 5);
  assert.equal(summary.title, 'Original title');
  assert.equal(summary.updatedAt, reference.updatedAt);
  const stat = fs.statSync(store.getSessionFilePath(cwd, reference.sessionId));
  assert.deepEqual(summary.fingerprint, {size: stat.size, mtimeMs: stat.mtimeMs});
  assert.deepEqual(journalReads, []);
  assert.equal(JSON.parse(fs.readFileSync(store.getSessionIndexFilePath(cwd), 'utf8')).schemaVersion, 1);
});

test('session index keeps a generated title across journal appends that invalidate the fingerprint', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/resume-index-generated-title';
  const store = createTranscriptStore({rootDir});
  const records = [{role: 'user', text: '原始首条消息'}, {role: 'assistant', text: 'answer'}];
  let reference = store.createSession(cwd, createAppendRecordsOperation(records), '2026-07-01T00:00:00.000Z');
  store.updateSessionIndex(cwd, reference, {
    messageCount: records.length,
    title: '生成的标题',
    titleSource: 'generated'
  });

  // 只追加 journal 而不更新 index，制造指纹失配以触发重建路径。
  reference = store.appendSession(cwd, reference, createAppendRecordsOperation([{role: 'assistant', text: 'later'}]), '2026-07-01T00:00:02.000Z');
  const [summary] = store.listSessionSummaries(cwd);

  assert.equal(summary.title, '生成的标题');
  assert.equal(summary.titleSource, 'generated');
  assert.equal(summary.messageCount, 3);
});

test('session index never lets a derived title update overwrite a generated title', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/resume-index-generated-protect';
  const store = createTranscriptStore({rootDir});
  const records = [{role: 'user', text: '原始首条消息'}];
  const reference = store.createSession(cwd, createAppendRecordsOperation(records), '2026-07-01T00:00:00.000Z');
  store.updateSessionIndex(cwd, reference, {
    messageCount: records.length,
    title: '生成的标题',
    titleSource: 'generated'
  });

  // 调用方只带派生标题、未声明来源时，store 必须保留已有的生成标题。
  store.updateSessionIndex(cwd, reference, {messageCount: records.length, title: '派生候选'});
  const [summary] = store.listSessionSummaries(cwd);

  assert.equal(summary.title, '生成的标题');
  assert.equal(summary.titleSource, 'generated');
});

test('session index rebuild derives count and title from full valid compacted records after truncate', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/resume-index-compacted-rebuild';
  const store = createTranscriptStore({rootDir});
  const records = [{role: 'user', text: 'discarded title'}, {role: 'assistant', text: 'discarded answer'}];
  let reference = store.createSession(cwd, createAppendRecordsOperation(records), '2026-07-01T00:00:00.000Z');
  store.updateSessionIndex(cwd, reference, {messageCount: records.length, title: createSessionTitle(records)});
  reference = store.appendSession(cwd, reference, createBatchOperation([
    createTruncateRecordsOperation(0),
    createAppendRecordsOperation([
      {role: 'user', text: 'wrapper', displayText: 'Replacement title'},
      {role: 'assistant', text: 'replacement answer'},
      {role: 'user', text: 'active request'}
    ]),
    createSetCompactionOperation({summaryText: 'earlier context', activeStartIndex: 2, createdAt: '2026-07-01T00:00:01.000Z'}),
    createAppendRecordsOperation([{role: 'compaction_notice', text: 'compacted'}])
  ]), '2026-07-01T00:00:01.000Z');
  const filePath = store.getSessionFilePath(cwd, reference.sessionId);
  fs.appendFileSync(filePath, '{incomplete', 'utf8');
  const journal = fs.readFileSync(filePath, 'utf8');

  for (const invalidate of [() => {}, () => fs.rmSync(store.getSessionIndexFilePath(cwd))]) {
    invalidate();
    const [summary] = store.listSessionSummaries(cwd);
    assert.equal(summary.messageCount, 4);
    assert.equal(summary.title, 'Replacement title');
    assert.equal(summary.updatedAt, reference.updatedAt);
    assert.equal(fs.readFileSync(filePath, 'utf8'), journal);
  }
});

test('session index fast path sorts summaries without reading journal bodies', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/resume-index-fast';
  const store = createTranscriptStore({rootDir});
  const first = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'first'}]), '2026-07-01T00:00:00.000Z');
  const second = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'second'}]), '2026-07-02T00:00:00.000Z');

  assert.deepEqual(store.listSessionSummaries(cwd).map((session) => session.sessionId), [second.sessionId, first.sessionId]);
  const journalReads = [];
  const countingFs = Object.create(fs);
  countingFs.openSync = (filePath, ...args) => {
    if (String(filePath).endsWith('.jsonl')) journalReads.push(filePath);
    return fs.openSync(filePath, ...args);
  };
  const reopened = createTranscriptStore({rootDir, fsImpl: countingFs});
  const sessions = reopened.listSessionSummaries(cwd);

  assert.deepEqual(sessions.map((session) => session.messageCount), [1, 1]);
  assert.deepEqual(journalReads, []);
  // 反向断言：计数点确实观测到 journal 读取，避免断言恒真。
  reopened.loadSession(cwd, second.sessionId);
  assert.deepEqual(journalReads, [store.getSessionFilePath(cwd, second.sessionId)]);
  assert.equal(fs.existsSync(reopened.getSessionIndexFilePath(cwd)), true);
});

test('session index rebuilds only stale journals and removes invalid or orphan entries', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/resume-index-reconcile';
  const store = createTranscriptStore({rootDir});
  const first = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'first'}]), '2026-07-01T00:00:00.000Z');
  const second = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'second'}]), '2026-07-02T00:00:00.000Z');
  store.listSessionSummaries(cwd);
  store.appendSession(cwd, first, createAppendRecordsOperation([{role: 'assistant', text: 'changed'}]), '2026-07-03T00:00:00.000Z');
  const sessionsDir = path.dirname(store.getSessionFilePath(cwd, first.sessionId));
  fs.writeFileSync(path.join(sessionsDir, 'broken.jsonl'), '{bad json', 'utf8');
  const persisted = JSON.parse(fs.readFileSync(store.getSessionIndexFilePath(cwd), 'utf8'));
  persisted.sessions.push({
    sessionId: 'orphan', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', cwd,
    messageCount: 1, title: 'orphan', fingerprint: {size: 1, mtimeMs: 1}
  });
  fs.writeFileSync(store.getSessionIndexFilePath(cwd), JSON.stringify(persisted), 'utf8');

  const journalReads = [];
  const countingFs = Object.create(fs);
  countingFs.openSync = (filePath, ...args) => {
    if (String(filePath).endsWith('.jsonl')) journalReads.push(path.basename(filePath));
    return fs.openSync(filePath, ...args);
  };
  const reopened = createTranscriptStore({rootDir, fsImpl: countingFs});
  const sessions = reopened.listSessionSummaries(cwd);
  const repaired = JSON.parse(fs.readFileSync(reopened.getSessionIndexFilePath(cwd), 'utf8'));

  assert.deepEqual(sessions.map((session) => session.sessionId), [first.sessionId, second.sessionId]);
  assert.deepEqual(journalReads.sort(), [`${first.sessionId}.jsonl`, 'broken.jsonl'].sort());
  // 反向断言：计数点确实观测到 journal 读取，避免断言恒真。
  reopened.loadSession(cwd, second.sessionId);
  assert.deepEqual(journalReads.sort(), [`${first.sessionId}.jsonl`, `${second.sessionId}.jsonl`, 'broken.jsonl'].sort());
  assert.equal(sessions[0].messageCount, 2);
  assert.deepEqual(repaired.sessions.map((session) => session.sessionId), [first.sessionId, second.sessionId]);
  assert.deepEqual(fs.readdirSync(sessionsDir).filter((name) => name.includes('index.json.tmp-')), []);
});

test('session index recovers from invalid index and ignores legacy JSON sessions', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/resume-index-invalid';
  const store = createTranscriptStore({rootDir});
  const reference = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'saved'}]), '2026-07-01T00:00:00.000Z');
  const sessionsDir = path.dirname(store.getSessionFilePath(cwd, reference.sessionId));
  fs.writeFileSync(store.getSessionIndexFilePath(cwd), JSON.stringify({schemaVersion: 1, sessions: []}), 'utf8');
  fs.writeFileSync(path.join(sessionsDir, 'legacy.json'), JSON.stringify({sessionId: 'legacy'}), 'utf8');

  assert.deepEqual(store.listSessionSummaries(cwd).map((session) => session.sessionId), [reference.sessionId]);
  assert.equal(JSON.parse(fs.readFileSync(store.getSessionIndexFilePath(cwd), 'utf8')).schemaVersion, 1);
});

test('TranscriptContext maintains session index for append, state update, truncate, load, and fork', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/resume-index-context';
  const store = createTranscriptStore({rootDir});
  const context = new TranscriptContext(store, () => cwd);

  context.appendRecord({role: 'user', text: 'hello'});
  const sourceSessionId = context.currentSessionId;
  assert.equal(store.listSessionSummaries(cwd)[0].messageCount, 1);
  context.appendRecord({role: 'assistant', text: 'world'});
  assert.equal(store.listSessionSummaries(cwd)[0].messageCount, 2);
  context.updateTodoState({items: [], updatedAt: '2026-07-01T00:00:00.000Z'});
  assert.equal(store.listSessionSummaries(cwd)[0].messageCount, 2);
  context.restoreToBoundary(1, undefined);
  assert.equal(store.listSessionSummaries(cwd)[0].messageCount, 1);
  assert.ok(context.loadSession(sourceSessionId));
  const fork = context.forkSession();
  assert.equal(fork.ok, true);
  assert.deepEqual(store.listSessionSummaries(cwd).map((session) => session.messageCount), [1, 1]);
});

test('TranscriptContext fork inherits the source session title and its generated marker', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/resume-index-fork-title';
  const store = createTranscriptStore({rootDir});
  const context = new TranscriptContext(store, () => cwd);

  context.appendRecord({role: 'user', text: '派生标题来源'});
  context.applySessionTitle('生成的会话标题');

  const fork = context.forkSession();
  assert.equal(fork.ok, true);

  const summaries = store.listSessionSummaries(cwd);
  const forked = summaries.find((session) => session.sessionId === fork.sessionId);

  assert.equal(forked.title, '生成的会话标题');
  assert.equal(forked.titleSource, 'generated');
  assert.equal(context.getSessionTitle(), '生成的会话标题');
});

test('TranscriptContext fork inherits a derived title without promoting it to generated', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/resume-index-fork-derived';
  const store = createTranscriptStore({rootDir});
  const context = new TranscriptContext(store, () => cwd);

  context.appendRecord({role: 'user', text: '仍然派生的标题'});

  const fork = context.forkSession();
  assert.equal(fork.ok, true);

  const forked = store.listSessionSummaries(cwd).find((session) => session.sessionId === fork.sessionId);

  assert.equal(forked.title, '仍然派生的标题');
  assert.notEqual(forked.titleSource, 'generated');
});

test('TranscriptContext loadSession restores a generated title from the session index', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/resume-title-load';
  const store = createTranscriptStore({rootDir});
  const original = new TranscriptContext(store, () => cwd);

  original.appendRecord({role: 'user', text: '派生标题来源'});
  original.applySessionTitle('生成的会话标题');
  const sessionId = original.currentSessionId;

  const reopened = new TranscriptContext(store, () => cwd);
  assert.equal(reopened.loadSession(sessionId), true);
  assert.equal(reopened.getSessionTitle(), '生成的会话标题');
});

test('TranscriptContext restoreToBoundary keeps a generated title when truncating all records', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/resume-title-truncate';
  const store = createTranscriptStore({rootDir});
  const context = new TranscriptContext(store, () => cwd);

  context.appendRecord({role: 'user', text: '派生标题来源'});
  context.applySessionTitle('生成的会话标题');
  context.appendRecord({role: 'assistant', text: 'answer'});
  context.restoreToBoundary(0, undefined);

  assert.equal(context.getSessionTitle(), '生成的会话标题');
  assert.equal(store.listSessionSummaries(cwd)[0].title, '生成的会话标题');
  assert.equal(store.listSessionSummaries(cwd)[0].titleSource, 'generated');
});

test('createSessionTitle truncates by grapheme without splitting emoji sequences', () => {
  const emojiTitle = '👨‍👩‍👧'.repeat(80);
  const title = createSessionTitle([{role: 'user', text: emojiTitle}]);
  // 用 Intl.Segmenter 作为独立 oracle：不能复用生产 splitGraphemes，否则切分算法坏了两侧一起坏。
  const expected = Array.from(
    new Intl.Segmenter(undefined, {granularity: 'grapheme'}).segment(emojiTitle),
    (entry) => entry.segment
  ).slice(0, 60).join('');

  assert.equal(title, expected);
});

test('session index write failure does not roll back a persisted journal', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/resume-index-write-failure';
  const store = createTranscriptStore({rootDir});
  const context = new TranscriptContext({
    ...store,
    updateSessionIndex() {
      throw new Error('index unavailable');
    }
  }, () => cwd);

  context.appendRecord({role: 'user', text: 'persist me'});

  assert.deepEqual(store.loadSession(cwd, context.currentSessionId).session.records, [{role: 'user', text: 'persist me'}]);
  assert.deepEqual(store.listSessionSummaries(cwd).map((session) => session.messageCount), [1]);
});

test('loading a session does not unconditionally rewrite the complete session index', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/resume-load-no-index-write';
  const store = createTranscriptStore({rootDir});
  const reference = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'saved'}]), '2026-07-01T00:00:00.000Z');
  let indexUpdates = 0;
  const context = new TranscriptContext({
    ...store,
    updateSessionIndex() {
      indexUpdates += 1;
    }
  }, () => cwd);

  assert.ok(context.loadSession(reference.sessionId));
  assert.equal(indexUpdates, 0);
});

test('session index removes its temporary file when atomic rename fails', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/resume-index-rename-failure';
  const store = createTranscriptStore({rootDir});
  const records = [{role: 'user', text: 'saved'}];
  const reference = store.createSession(cwd, createAppendRecordsOperation(records), '2026-07-01T00:00:00.000Z');
  const failingFs = Object.create(fs);
  failingFs.renameSync = (oldPath, newPath) => {
    if (String(newPath).endsWith('index.json')) {
      throw new Error('rename failed');
    }
    return fs.renameSync(oldPath, newPath);
  };
  const failingStore = createTranscriptStore({rootDir, fsImpl: failingFs});

  assert.throws(() => failingStore.updateSessionIndex(cwd, reference, {messageCount: records.length, title: createSessionTitle(records)}), /rename failed/);
  assert.deepEqual(
    fs.readdirSync(path.dirname(store.getSessionFilePath(cwd, reference.sessionId))).filter((name) => name.includes('index.json.tmp-')),
    []
  );
});

test('transcript store deletes only a verified current-project journal and its index entry', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/session-delete';
  const otherCwd = '/tmp/example/session-delete-other';
  const store = createTranscriptStore({rootDir});
  const first = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'keep'}]), '2026-07-01T00:00:00.000Z');
  const second = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'delete'}]), '2026-07-02T00:00:00.000Z');
  store.listSessionSummaries(cwd);

  assert.deepEqual(store.deleteSession(otherCwd, second.sessionId), {ok: false, reason: 'missing'});
  assert.deepEqual(store.deleteSession(cwd, '../outside'), {ok: false, reason: 'missing'});
  assert.deepEqual(store.deleteSession(cwd, second.sessionId), {ok: true, sessionId: second.sessionId});
  assert.equal(fs.existsSync(store.getSessionFilePath(cwd, second.sessionId)), false);
  assert.equal(store.loadSession(cwd, second.sessionId), null);
  assert.deepEqual(store.listSessionSummaries(cwd).map((session) => session.sessionId), [first.sessionId]);
  assert.deepEqual(JSON.parse(fs.readFileSync(store.getSessionIndexFilePath(cwd), 'utf8')).sessions.map((session) => session.sessionId), [first.sessionId]);
});

test('transcript store validates only session_start before deleting without replaying the full journal', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/session-delete-header';
  const store = createTranscriptStore({rootDir});
  const reference = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'delete'}]), '2026-07-01T00:00:00.000Z');
  const guardedFs = Object.create(fs);
  guardedFs.readFileSync = (filePath, encoding) => {
    if (String(filePath).endsWith('.jsonl')) {
      throw new Error('delete must not replay journal');
    }
    return fs.readFileSync(filePath, encoding);
  };
  const headerOnlyStore = createTranscriptStore({rootDir, fsImpl: guardedFs});

  assert.deepEqual(headerOnlyStore.deleteSession(cwd, reference.sessionId), {ok: true, sessionId: reference.sessionId});
  assert.equal(fs.existsSync(store.getSessionFilePath(cwd, reference.sessionId)), false);
});

test('transcript store leaves a journal in place when its session_start does not match the delete cwd', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/session-delete-header-mismatch';
  const store = createTranscriptStore({rootDir});
  const reference = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'keep'}]), '2026-07-01T00:00:00.000Z');
  const filePath = store.getSessionFilePath(cwd, reference.sessionId);
  const lines = fs.readFileSync(filePath, 'utf8').trimEnd().split('\n');
  const start = JSON.parse(lines[0]);
  start.cwd = '/tmp/example/other-project';
  lines[0] = JSON.stringify(start);
  fs.writeFileSync(filePath, `${lines.join('\n')}\n`, 'utf8');

  assert.deepEqual(store.deleteSession(cwd, reference.sessionId), {ok: false, reason: 'missing'});
  assert.equal(fs.existsSync(filePath), true);
});

test('transcript store treats journal removal as committed when index cleanup fails and later enumeration repairs it', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/session-delete-index-failure';
  const store = createTranscriptStore({rootDir});
  const first = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'keep'}]), '2026-07-01T00:00:00.000Z');
  const second = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'delete'}]), '2026-07-02T00:00:00.000Z');
  store.listSessionSummaries(cwd);
  const failingFs = Object.create(fs);
  failingFs.renameSync = (oldPath, newPath) => {
    if (String(newPath).endsWith('index.json')) {
      throw new Error('index unavailable');
    }
    return fs.renameSync(oldPath, newPath);
  };
  const failingStore = createTranscriptStore({rootDir, fsImpl: failingFs});

  assert.deepEqual(failingStore.deleteSession(cwd, second.sessionId), {ok: true, sessionId: second.sessionId});
  assert.equal(fs.existsSync(store.getSessionFilePath(cwd, second.sessionId)), false);
  assert.deepEqual(failingStore.listSessionSummaries(cwd).map((session) => session.sessionId), [first.sessionId]);

  const reopened = createTranscriptStore({rootDir});
  assert.deepEqual(reopened.listSessionSummaries(cwd).map((session) => session.sessionId), [first.sessionId]);
  assert.deepEqual(JSON.parse(fs.readFileSync(reopened.getSessionIndexFilePath(cwd), 'utf8')).sessions.map((session) => session.sessionId), [first.sessionId]);
});

test('TranscriptContext rejects deletion of its current journal and keeps later appends writable', () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/session-delete-current';
  const store = createTranscriptStore({rootDir});
  const context = new TranscriptContext(store, () => cwd);
  context.appendRecord({role: 'user', text: 'keep current'});
  const sessionId = context.getCurrentSessionId();

  assert.deepEqual(context.deleteSession(sessionId), {ok: false, reason: 'current'});
  context.appendRecord({role: 'assistant', text: 'still writable'});
  assert.deepEqual(store.loadSession(cwd, sessionId).session.records.map((record) => record.text), ['keep current', 'still writable']);
});

test('loadSessionPreview asynchronously replays final records without repairing the journal', async () => {
  const rootDir = createTempRoot();
  const cwd = '/tmp/example/resume-preview';
  const store = createTranscriptStore({rootDir});
  let reference = store.createSession(cwd, createAppendRecordsOperation([
    {role: 'user', text: 'kept'},
    {role: 'assistant', text: 'discarded'}
  ]), '2026-07-01T00:00:00.000Z');
  reference = store.appendSession(cwd, reference, createTruncateRecordsOperation(1), '2026-07-01T00:00:01.000Z');
  store.appendSession(cwd, reference, createAppendRecordsOperation([{role: 'assistant', text: 'final'}]), '2026-07-01T00:00:02.000Z');
  const filePath = store.getSessionFilePath(cwd, reference.sessionId);
  fs.appendFileSync(filePath, '{"schemaVersion":1,"seq":4', 'utf8');
  const before = fs.readFileSync(filePath, 'utf8');

  const preview = await store.loadSessionPreview(cwd, reference.sessionId);

  assert.deepEqual(preview.previewRecords.map((record) => record.text), ['kept', 'final']);
  assert.equal(fs.readFileSync(filePath, 'utf8'), before);
});

test('relocateSession moves a journal across partitions and rewrites only the start line', () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const fromCwd = '/tmp/example/relocate-source';
  const toCwd = '/tmp/example/relocate-target';
  const records = [
    {role: 'user', text: '首条消息'},
    {role: 'assistant', text: 'answer'}
  ];
  const reference = store.createSession(fromCwd, createAppendRecordsOperation(records), '2026-07-01T00:00:00.000Z');
  store.updateSessionIndex(fromCwd, reference, {messageCount: records.length, title: '生成的标题', titleSource: 'generated'});
  const sourcePath = store.getSessionFilePath(fromCwd, reference.sessionId);
  const [sourceStart, ...sourceRest] = fs.readFileSync(sourcePath, 'utf8').split('\n');

  const result = store.relocateSession(fromCwd, toCwd, reference.sessionId);

  assert.deepEqual(result, {ok: true, sessionId: reference.sessionId, fromCwd, toCwd});
  assert.equal(fs.existsSync(sourcePath), false);

  const targetPath = store.getSessionFilePath(toCwd, reference.sessionId);
  const [targetStart, ...targetRest] = fs.readFileSync(targetPath, 'utf8').split('\n');
  const start = JSON.parse(targetStart);

  assert.equal(start.cwd, toCwd);
  assert.equal(start.sessionId, reference.sessionId);
  assert.equal(start.createdAt, JSON.parse(sourceStart).createdAt);
  // 除首行外逐字节一致：记录里的历史工作目录属于事实，不能被迁移改写。
  assert.deepEqual(targetRest, sourceRest);
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(store.getProjectDir(toCwd), 'project.json'), 'utf8')),
    store.getProjectMetadata(toCwd)
  );

  const loaded = store.loadSession(toCwd, reference.sessionId);
  assert.equal(loaded.session.sessionId, reference.sessionId);
  assert.equal(loaded.session.cwd, toCwd);
  assert.deepEqual(loaded.session.records, records);
  assert.equal(store.loadSession(fromCwd, reference.sessionId), null);
  assert.deepEqual(store.listSessionSummaries(fromCwd), []);

  const [summary] = store.listSessionSummaries(toCwd);
  assert.equal(summary.sessionId, reference.sessionId);
  assert.equal(summary.cwd, toCwd);
  assert.equal(summary.title, '生成的标题');
  assert.equal(summary.titleSource, 'generated');
  assert.equal(summary.messageCount, records.length);
});

test('relocated session accepts further appends in the target partition only', () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const fromCwd = '/tmp/example/relocate-append-source';
  const toCwd = '/tmp/example/relocate-append-target';
  const reference = store.createSession(fromCwd, createAppendRecordsOperation([{role: 'user', text: 'hello'}]), '2026-07-01T00:00:00.000Z');

  store.relocateSession(fromCwd, toCwd, reference.sessionId);
  const loaded = store.loadSession(toCwd, reference.sessionId);
  const next = store.appendSession(
    toCwd,
    loaded.reference,
    createAppendRecordsOperation([{role: 'assistant', text: 'later'}]),
    '2026-07-01T00:00:02.000Z'
  );

  assert.equal(next.sequence, loaded.reference.sequence + 1);
  assert.deepEqual(
    store.loadSession(toCwd, reference.sessionId).session.records.map((record) => record.text),
    ['hello', 'later']
  );
  assert.equal(store.loadSession(fromCwd, reference.sessionId), null);
  // 用旧分区身份追加必须在落盘前被拒绝，否则会在源分区重建文件。
  assert.throws(
    () => store.appendSession(fromCwd, loaded.reference, createAppendRecordsOperation([{role: 'assistant', text: 'leak'}])),
    /cwd does not match append cwd/
  );
});

test('relocateSession rejects missing, mismatched and conflicting targets without touching files', () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const fromCwd = '/tmp/example/relocate-reject-source';
  const toCwd = '/tmp/example/relocate-reject-target';
  const reference = store.createSession(fromCwd, createAppendRecordsOperation([{role: 'user', text: 'hello'}]), '2026-07-01T00:00:00.000Z');
  const sourcePath = store.getSessionFilePath(fromCwd, reference.sessionId);
  const sourceJournal = fs.readFileSync(sourcePath, 'utf8');

  const occupiedPath = store.getSessionFilePath(toCwd, reference.sessionId);
  fs.mkdirSync(path.dirname(occupiedPath), {recursive: true});
  fs.writeFileSync(occupiedPath, 'occupied', 'utf8');

  assert.deepEqual(store.relocateSession(fromCwd, toCwd, reference.sessionId), {ok: false, reason: 'conflict'});
  assert.equal(fs.readFileSync(occupiedPath, 'utf8'), 'occupied');
  assert.equal(fs.readFileSync(sourcePath, 'utf8'), sourceJournal);

  fs.rmSync(occupiedPath);
  fs.rmSync(sourcePath);
  assert.deepEqual(store.relocateSession(fromCwd, toCwd, reference.sessionId), {ok: false, reason: 'missing'});
  assert.equal(fs.existsSync(store.getSessionFilePath(toCwd, reference.sessionId)), false);

  const other = store.createSession(fromCwd, createAppendRecordsOperation([{role: 'user', text: 'hello'}]), '2026-07-01T00:00:01.000Z');
  // 调用方声明的源分区与 journal 首行不一致时必须拒绝，不能按传入路径搬运。
  assert.deepEqual(store.relocateSession('/tmp/example/relocate-unknown', toCwd, other.sessionId), {ok: false, reason: 'missing'});
  assert.equal(fs.existsSync(store.getSessionFilePath(fromCwd, other.sessionId)), true);

  assert.deepEqual(store.relocateSession(fromCwd, toCwd, '../escape'), {ok: false, reason: 'missing'});
});

test('relocateSession refuses to move a journal inside the same partition', () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const cwd = '/tmp/example/relocate-same';
  const reference = store.createSession(cwd, createAppendRecordsOperation([{role: 'user', text: 'hello'}]), '2026-07-01T00:00:00.000Z');
  const filePath = store.getSessionFilePath(cwd, reference.sessionId);
  const journal = fs.readFileSync(filePath, 'utf8');

  assert.deepEqual(store.relocateSession(cwd, cwd, reference.sessionId), {
    ok: true,
    sessionId: reference.sessionId,
    fromCwd: cwd,
    toCwd: cwd
  });
  assert.equal(fs.readFileSync(filePath, 'utf8'), journal);
});

test('relocateSession restores the source journal when the move fails', () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const fromCwd = '/tmp/example/relocate-atomic-source';
  const toCwd = '/tmp/example/relocate-atomic-target';
  const records = [{role: 'user', text: 'hello'}];
  const reference = store.createSession(fromCwd, createAppendRecordsOperation(records), '2026-07-01T00:00:00.000Z');
  const targetPath = store.getSessionFilePath(toCwd, reference.sessionId);

  // 只让「搬到目标分区」这一步失败，首行改写仍走正常路径。
  const failingFs = {
    ...fs,
    renameSync(from, to) {
      if (path.resolve(to) === path.resolve(targetPath)) {
        throw new Error('EXDEV');
      }

      return fs.renameSync(from, to);
    }
  };
  const failingStore = createTranscriptStore({rootDir, fsImpl: failingFs});

  assert.deepEqual(
    failingStore.relocateSession(fromCwd, toCwd, reference.sessionId),
    {ok: false, reason: 'failed', error: '无法移动到目标会话目录'}
  );
  // 改写已回滚：源 journal 仍能从原分区加载，目标分区没有文件。
  assert.deepEqual(failingStore.loadSession(fromCwd, reference.sessionId).session.records, records);
  assert.equal(fs.existsSync(targetPath), false);
});

test('relocateSession reports an unrecoverable rewrite when the move and rollback both fail', () => {
  const rootDir = createTempRoot();
  const store = createTranscriptStore({rootDir});
  const fromCwd = '/tmp/example/relocate-rollback-source';
  const toCwd = '/tmp/example/relocate-rollback-target';
  const reference = store.createSession(fromCwd, createAppendRecordsOperation([{role: 'user', text: 'hello'}]), '2026-07-01T00:00:00.000Z');
  const targetPath = store.getSessionFilePath(toCwd, reference.sessionId);
  let renames = 0;
  const failingFs = {
    ...fs,
    renameSync(from, to) {
      renames += 1;

      // 第 1 次是首行改写，第 2 次是搬到目标分区，第 3 次是回滚改写。
      if (renames >= 2) {
        throw new Error('EIO');
      }

      return fs.renameSync(from, to);
    }
  };
  const failingStore = createTranscriptStore({rootDir, fsImpl: failingFs});

  assert.deepEqual(
    failingStore.relocateSession(fromCwd, toCwd, reference.sessionId),
    {ok: false, reason: 'failed', error: '会话记录已改写但未能移动，请检查会话分区'}
  );
  assert.equal(fs.existsSync(targetPath), false);
  // 首行已是新 cwd，旧分区不再把它当作自己的会话：这正是调用方必须如实告知用户的状态。
  assert.equal(failingStore.loadSession(fromCwd, reference.sessionId), null);
});
