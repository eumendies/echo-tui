const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  JOURNAL_READ_CHUNK_BYTES,
  createAppendRecordsOperation,
  createBatchOperation,
  createPopChangeCheckpointOperation: pop,
  createSetChangeHistoryOperation,
  createSetCompactionOperation,
  createTranscriptJournalEntry,
  createTranscriptJournalStart,
  createTruncateRecordsOperation: truncate,
  replayTranscriptJournal
} = require('../src/persistence/transcript-journal');
const {TranscriptJournalReader} = require('../src/persistence/transcript-journal-reader');

const signal = new AbortController().signal;
const header = JSON.stringify(createTranscriptJournalStart('session', '/project', 'now'));

function append(...texts) {
  return createAppendRecordsOperation(texts.map(text => ({role: 'user', text})));
}

function batch(...operations) {
  return createBatchOperation(operations);
}

function compact(activeStartIndex) {
  return createSetCompactionOperation({activeStartIndex, summaryText: '摘要', createdAt: 'now'});
}

function line(operation, sequence) {
  return JSON.stringify(createTranscriptJournalEntry(operation, sequence, 'now'));
}

function journal(...operations) {
  return [header, ...operations.map((op, i) => line(op, i + 1)), ''].join('\n');
}

function fixture(t, text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-pages-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const filePath = path.join(dir, 'session.jsonl');

  fs.writeFileSync(filePath, text);
  return {filePath, reader: new TranscriptJournalReader()};
}

/** 快照与区间期望值都取自现有回放器，避免测试重复实现截断与坏尾规则。 */
function replay(filePath) {
  const {reference, session: {records}} = replayTranscriptJournal(fs.readFileSync(filePath, 'utf8'));
  const snapshot = {
    filePath,
    sessionId: reference.sessionId,
    sequence: reference.sequence,
    recordCount: records.length
  };

  return {snapshot, records};
}

/** 观察真实描述符的读取范围，不向生产接口注入测试参数。 */
function observeReads(t, afterRead) {
  const reads = [];
  const open = fsp.open;

  t.mock.method(fsp, 'open', async (filePath, flags) => {
    assert.equal(flags, 'r');
    const file = await open(filePath, flags);
    const read = file.read.bind(file);

    file.read = async (buffer, offset, length, position) => {
      const result = await read(buffer, offset, length, position);
      reads.push([position, result.bytesRead]);
      afterRead?.(reads.length);
      return result;
    };

    return file;
  });

  return reads;
}

test('all page boundaries match replay across compactions, batches and partial truncation', async t => {
  const {filePath, reader} = fixture(t, journal(
    append('一', '二', '撤销'), compact(2), truncate(2),
    batch(append('三', '四'), append('撤销'), truncate(3), compact(3), append('五', '六')),
    append(), append('七'), compact(5)
  ));
  const {snapshot, records} = replay(filePath);

  const reads = observeReads(t);
  for (let start = 0; start <= records.length; start++) {
    for (let end = start; end <= records.length; end++) {
      assert.deepEqual(await reader.read(snapshot, start, end, signal), records.slice(start, end));
    }
  }

  assert.equal(reads.filter(([position]) => position === 0).length, 1);

  for (const [start, end] of [[-1, 0], [1, 0], [0, 1.5], [0, records.length + 1]]) {
    await assert.rejects(reader.read(snapshot, start, end, signal), RangeError);
  }
});

test('chunked UTF-8 scan followed by a single positional read per matching batch', async t => {
  const prefix = `\n ${header}\r\n\n`;
  const beforeEmoji = prefix + line(append(''), 1).split('"text":"')[0] + '"text":"';
  const padding = 'x'.repeat(JOURNAL_READ_CHUNK_BYTES - Buffer.byteLength(beforeEmoji) - 1);
  const first = prefix + line(append(padding + '🌏'.repeat(25000)), 1) + '\r\n';
  const target = '  ' + line(batch(append('甲'), compact(1), append('乙')), 2) + '\r';

  const {filePath, reader} = fixture(t, first + target + '\n' + line(append('末尾'), 3));
  const {snapshot, records} = replay(filePath);
  const reads = observeReads(t);

  assert.deepEqual(await reader.read(snapshot, 0, 1, signal), records.slice(0, 1));
  assert.ok(reads.length > 2 && reads.every(([, size]) => size <= JOURNAL_READ_CHUNK_BYTES));

  reads.length = 0;
  const page = await reader.read(snapshot, 1, 3, signal);
  assert.deepEqual(page, records.slice(1, 3));
  assert.deepEqual(reads, [[Buffer.byteLength(first), Buffer.byteLength(target)]]);

  page[0].text = '修改返回值';
  assert.deepEqual(await reader.read(snapshot, 1, 2, signal), records.slice(1, 2));
  assert.deepEqual(await reader.read(snapshot, 3, 4, signal), records.slice(3));
});

test('连续追加的命中行合并读取，不越过撤销区间或请求末尾', async t => {
  const prefix = journal(append('first'), append('second'));
  const gap = line(append('discarded'), 3) + '\n' + line(truncate(2), 4) + '\n';
  const suffix = line(append('third'), 5) + '\n' + line(append('fourth'), 6);
  const {filePath, reader} = fixture(t, prefix + gap + suffix + '\n' + line(append('later'), 7) + '\n');
  const {snapshot, records} = replay(filePath);
  await reader.read(snapshot, 0, 1, signal);
  const reads = observeReads(t);

  assert.deepEqual(await reader.read(snapshot, 0, 4, signal), records.slice(0, 4));
  const first = Buffer.byteLength(header + '\n');
  assert.deepEqual(reads, [
    [first, Buffer.byteLength(prefix) - first - 1],
    [Buffer.byteLength(prefix + gap), Buffer.byteLength(suffix)]
  ]);
});

test('append catches up from the old EOF including checkpoint depth and truncates old intervals', async t => {
  const checkpoint = {
    id: 'c',
    createdAt: 'now',
    cwd: '/',
    transcriptStartIndex: 0,
    files: [],
    status: 'ready'
  };
  const prefix = journal(append('旧', '撤销'), append('撤销'), createSetChangeHistoryOperation([checkpoint]));
  const {filePath, reader} = fixture(t, prefix);

  await reader.read(replay(filePath).snapshot, 1, 2, signal);
  const reads = observeReads(t);

  fs.appendFileSync(filePath, line(batch(pop(), truncate(1), append('新', '增')), 4) + '\n');
  const {snapshot, records} = replay(filePath);

  assert.deepEqual(await reader.read(snapshot, 1, 3, signal), records.slice(1));
  assert.ok(reads.length && reads.every(([position]) => position >= Buffer.byteLength(prefix)));
  assert.deepEqual(records.map(record => record.text), ['旧', '新', '增']);
  assert.deepEqual(await reader.read(snapshot, 0, 3, signal), records);

  fs.appendFileSync(filePath, line(truncate(0), 5) + '\n');
  assert.deepEqual(await reader.read(replay(filePath).snapshot, 0, 0, signal), []);
  await assert.rejects(reader.read(replay(filePath).snapshot, 0, 1, signal), RangeError);
});

test('rebuilds after atomic replacement, in-place rewrite and physical truncation', async t => {
  const {filePath, reader} = fixture(t, journal(append('a'), append('b', 'c')));
  const {snapshot} = replay(filePath);
  await reader.read(snapshot, 0, 3, signal);

  fs.writeFileSync(filePath + '.tmp', journal(append('d', 'e'), append('f')));
  fs.renameSync(filePath + '.tmp', filePath);
  assert.deepEqual(await reader.read(snapshot, 0, 3, signal), replay(filePath).records);

  const prefix = journal(append('longer'));
  fs.writeFileSync(filePath, prefix + line(append('g', 'h'), 2) + '\n');
  assert.deepEqual(await reader.read(snapshot, 1, 3, signal), replay(filePath).records.slice(1));

  fs.truncateSync(filePath, Buffer.byteLength(prefix));
  const shorter = replay(filePath);
  assert.deepEqual(await reader.read(shorter.snapshot, 0, 1, signal), shorter.records);
  await assert.rejects(reader.read(shorter.snapshot, 1, 2, signal), RangeError);
});

test('broken tail and structurally invalid batch are ignored atomically without repair', async t => {
  const prefix = journal(append('有效'));
  const {filePath, reader} = fixture(t, prefix);

  for (const tail of ['{"op":', line(batch(append('不可见'), {op: 'unknown'}), 2) + '\n  \n']) {
    fs.writeFileSync(filePath, prefix + tail);
    const {snapshot, records} = replay(filePath);

    assert.deepEqual(await reader.read(snapshot, 0, 1, signal), records);
    assert.equal(fs.readFileSync(filePath, 'utf8'), prefix + tail);
    await assert.rejects(reader.read(snapshot, 0, 2, signal), RangeError);

    fs.appendFileSync(filePath, '\n' + line(append('后续'), 2));
    assert.equal(replayTranscriptJournal(fs.readFileSync(filePath, 'utf8')), null);
    await assert.rejects(reader.read({...snapshot, sequence: 2, recordCount: 2}, 0, 1, signal), /Corrupt/);
  }

  assert.deepEqual(fs.readdirSync(path.dirname(filePath)), ['session.jsonl']);
});

test('bad sequence, out-of-bounds truncation and empty pop reject even on the last line', async t => {
  const prefix = journal(append('有效'));
  const {filePath, reader} = fixture(t, prefix);
  const {snapshot} = replay(filePath);

  for (const [tail, reason] of [
    [line(append(), 3), /sequence/],
    [line(batch(append('半行'), truncate(3)), 2), /truncation/],
    [line(batch(truncate(0), pop()), 2), /checkpoint/]
  ]) {
    fs.writeFileSync(filePath, prefix);
    await reader.read(snapshot, 0, 1, signal);

    fs.appendFileSync(filePath, tail);
    assert.equal(replayTranscriptJournal(prefix + tail), null);
    await assert.rejects(reader.read({...snapshot, sequence: 2}, 0, 1, signal), reason);
  }
});

test('invalid header or stale snapshot cannot use a warm index', async t => {
  const {filePath, reader} = fixture(t, journal(append('a')));
  const {snapshot} = replay(filePath);
  for (const change of [{sessionId: 'other'}, {sequence: 2}, {recordCount: 2}]) {
    await reader.read(snapshot, 0, 1, signal);
    await assert.rejects(reader.read({...snapshot, ...change}, 0, 1, signal), /header|snapshot/);
    assert.deepEqual(await reader.read(snapshot, 0, 1, signal), replay(filePath).records);
  }

  fs.writeFileSync(filePath, '{}\n');
  await assert.rejects(reader.read(snapshot, 0, 1, signal), /header/);

  fs.unlinkSync(filePath);
  await assert.rejects(reader.read(snapshot, 0, 1, signal), {code: 'ENOENT'});
  assert.ok(!fs.existsSync(filePath));
});

test('abort before opening or during a chunk stops I/O without publishing a partial index', async t => {
  const {filePath, reader} = fixture(t, journal(append('a'), append('b'.repeat(200000))));
  const {snapshot, records} = replay(filePath);
  const controller = new AbortController();
  const reads = observeReads(t, count => {
    if (count === 2) {
      controller.abort();
    }
  });

  await assert.rejects(reader.read(snapshot, 0, 1, AbortSignal.abort()), {name: 'AbortError'});
  assert.equal(reads.length, 0);

  await assert.rejects(reader.read(snapshot, 0, 1, controller.signal), {name: 'AbortError'});
  assert.equal(reads.length, 2);
  assert.deepEqual(await reader.read(snapshot, 0, 1, signal), records.slice(0, 1));
  assert.equal(reads[2][0], 0);
});

test('replacement while reading a cached page rejects the result and discards the index', async t => {
  const {filePath, reader} = fixture(t, journal(append('old')));
  const {snapshot} = replay(filePath);
  await reader.read(snapshot, 0, 1, signal);

  fs.writeFileSync(filePath + '.tmp', journal(append('new')));
  observeReads(t, count => {
    if (count === 1) {
      fs.renameSync(filePath + '.tmp', filePath);
    }
  });

  await assert.rejects(reader.read(snapshot, 0, 1, signal), /changed/);

  assert.deepEqual(await reader.read(snapshot, 0, 1, signal), replay(filePath).records);
});

test('fullscreen history uses resident references and joins a compressed prefix without changing context', async t => {
  const {TranscriptHistorySource} = require('../src/app/fullscreen/transcript-history-source');
  const {filePath} = fixture(t, journal(append('old', 'recent', 'latest'), compact(1)));
  const records = [{role: 'user', text: 'recent'}, {role: 'user', text: 'latest'}];

  const context = {
    baseRecordIndex: 1,
    currentSession: {sessionId: 'session', sequence: 2},
    getSessionGeneration: () => 0,
    getRecordCount: () => 3,
    getResidentRecords: () => records,
    getCurrentSessionJournalPath: () => assert.fail('resident range must not access disk')
  };

  const source = new TranscriptHistorySource(context);
  assert.equal((await source.read(1, 3, signal))[1], records[1]);

  context.getCurrentSessionJournalPath = () => filePath;
  const history = await source.read(0, 3, signal);

  assert.deepEqual(history.map(r => r.text), ['old', 'recent', 'latest']);
  assert.equal(history[1], records[0]);
  assert.equal(context.baseRecordIndex, 1);
  assert.deepEqual(records.map(r => r.text), ['recent', 'latest']);
});

function compressedSource(filePath) {
  const {TranscriptHistorySource} = require('../src/app/fullscreen/transcript-history-source');
  let generation = 0;
  const session = {sessionId: 'session', sequence: 1};
  const source = new TranscriptHistorySource({
    baseRecordIndex: 1,
    currentSession: session,
    getSessionGeneration: () => generation,
    getRecordCount: () => session.sequence,
    getCurrentSessionJournalPath: () => filePath
  });

  return {
    source,
    switchSession() {
      generation++;
      source.syncSession();
    },
    commit() {
      fs.appendFileSync(filePath, line(append('next'), ++session.sequence) + '\n');
    }
  };
}

test('同会话重建复用索引，代次更换或关闭后重新定位', async t => {
  const {filePath} = fixture(t, journal(append('old')));
  const {source, switchSession} = compressedSource(filePath);
  const reads = observeReads(t);
  const read = () => source.read(0, 1, signal);

  await read();
  source.syncSession();
  await read();
  assert.equal(reads.filter(([offset]) => offset === 0).length, 1);

  switchSession();
  await read();
  source.reset();
  await read();
  assert.equal(reads.filter(([offset]) => offset === 0).length, 3);
});

test('冷读期间连续追加只从文件头扫描一次，重试耗尽后下次主动读取可恢复', async t => {
  const {filePath} = fixture(t, journal(append('old')));
  const {source, commit} = compressedSource(filePath);
  const prefix = Buffer.byteLength(header + '\n');
  let remaining = 5;
  const reads = observeReads(t, () => {
    if (remaining && reads.at(-1)[0] === prefix) {
      remaining--;
      commit();
    }
  });

  await assert.rejects(source.read(0, 1, signal), /持续变化/);
  assert.equal(remaining, 2);
  assert.equal((await source.read(0, 1, signal))[0].text, 'old');
  assert.equal(remaining, 0);
  assert.equal(reads.filter(([offset]) => offset === 0).length, 1);
});

test('打开前快照已过时不返回正文，新快照可复用已解析的索引', async t => {
  const {filePath, reader} = fixture(t, journal(append('old')));
  const {snapshot} = replay(filePath);
  fs.appendFileSync(filePath, line(batch(truncate(0), append('new')), 2) + '\n');
  const reads = observeReads(t);

  await assert.rejects(reader.read(snapshot, 0, 1, signal), /snapshot/);
  assert.equal((await reader.read(replay(filePath).snapshot, 0, 1, signal))[0].text, 'new');
  assert.equal(reads.filter(([offset]) => offset === 0).length, 1);
});

test('过程栏的位置索引遵循批内截断和后续撤销，不查阅已删除的记录', async t => {
  const run = {role: 'subagent', runId: 'r', agentName: 'explorer', parentToolCallId: 'outer'};
  const events = createAppendRecordsOperation([
    {...run, text: 'task', event: {kind: 'start', task: 'task'}},
    {...run, text: 'report', event: {kind: 'assistant'}}
  ]);
  const {filePath, reader} = fixture(t, journal(append('question'), batch(events, truncate(2), append('new'))));
  const ids = new Set(['outer']);
  await reader.read(replay(filePath).snapshot, 0, 1, signal);
  assert.equal(reader.mayHaveSubagentRecords(ids, 1, 2, 2), true);
  assert.equal(reader.mayHaveSubagentRecords(ids, 2, 3, 2), false);

  fs.appendFileSync(filePath, line(batch(truncate(1), append('replacement')), 3) + '\n');
  await reader.read(replay(filePath).snapshot, 0, 1, signal);
  assert.equal(reader.mayHaveSubagentRecords(ids, 0, 2, 3), false);
});
