const test = require('node:test');
const assert = require('node:assert/strict');

const { createNoticeEmitter } = require('../../src/app/notice-emitter');
const { createBackgroundTaskNotice } = require('../../src/tools/background-bash');

function createHarness(options = {}) {
  const appended = [];
  const renderCalls = [];
  const shown = [];
  const context = {
    transcriptContext: {
      appendRecord(record) {
        appended.push(record);
        return record;
      },
      appendRecords(records) {
        appended.push(...records);
        return records;
      },
      getCurrentSessionId() {
        return options.sessionId === undefined ? 'session-a' : options.sessionId;
      }
    },
    turnContext: { responding: false }
  };
  const emitter = createNoticeEmitter({
    appContext: context,
    renderRecords(records) {
      renderCalls.push(records.map((record) => record.text));
    },
    noticeSink: options.noticeSink === undefined
      ? {show: (notice) => shown.push(notice)}
      : options.noticeSink
  });

  return { appended, context, emitter, renderCalls, shown };
}

test('notice is written immediately when the response lock is free', () => {
  const harness = createHarness();
  harness.emitter.record('后台任务 bash-1 已完成 (exit 0)。');

  assert.deepEqual(harness.appended, [{ role: 'local_notice', text: '后台任务 bash-1 已完成 (exit 0)。' }]);
  assert.equal(harness.renderCalls.length, 1);
});

test('notice is queued while any response consumer holds the lock', () => {
  // assistant turn、shell 执行与手动压缩都会占用同一把响应锁。
  for (const owner of ['assistant', 'shell', 'compaction']) {
    const harness = createHarness();
    harness.context.turnContext.responding = true;

    harness.emitter.record(`通知 ${owner}`);

    assert.deepEqual(harness.appended, [], owner);
    assert.equal(harness.renderCalls.length, 0, owner);
  }
});

test('drain stays queued while the lock is still held', () => {
  const harness = createHarness();
  harness.context.turnContext.responding = true;
  harness.emitter.record('通知');

  harness.emitter.drain();

  assert.deepEqual(harness.appended, []);
});

test('drain flushes queued notices in order as one batch once the lock is released', () => {
  const harness = createHarness();
  harness.context.turnContext.responding = true;
  harness.emitter.record('第一条');
  harness.emitter.record('第二条');
  harness.context.turnContext.responding = false;

  harness.emitter.drain();

  assert.deepEqual(harness.appended.map((record) => record.text), ['第一条', '第二条']);
  assert.deepEqual(harness.renderCalls, [['第一条', '第二条']]);
});

test('a new notice never jumps ahead of notices queued earlier', () => {
  const harness = createHarness();
  harness.context.turnContext.responding = true;
  harness.emitter.record('积压通知');

  // 响应锁释放后直接来一条新通知:必须排在积压通知之后。
  harness.context.turnContext.responding = false;
  harness.emitter.record('新通知');

  assert.deepEqual(harness.appended.map((record) => record.text), ['积压通知', '新通知']);
});

test('drain is a no-op when nothing is queued', () => {
  const harness = createHarness();
  harness.emitter.drain();

  assert.deepEqual(harness.appended, []);
  assert.equal(harness.renderCalls.length, 0);
});

test('notice detail is never collapsed away, including error text', () => {
  const harness = createHarness();
  harness.context.turnContext.responding = true;

  for (let index = 1; index <= 12; index += 1) {
    harness.emitter.record(`通知 ${index}`);
  }
  harness.emitter.record('写入失败: EACCES /path/status.json', 'error');
  harness.context.turnContext.responding = false;
  harness.emitter.drain();

  assert.equal(harness.appended.length, 13);
  assert.equal(harness.appended.at(-1).role, 'error');
  assert.equal(harness.appended.at(-1).text, '写入失败: EACCES /path/status.json');
});

test('queued notices from an abandoned session never enter the new session', () => {
  const harness = createHarness({ sessionId: 'session-a' });
  harness.context.turnContext.responding = true;
  harness.emitter.record('旧会话通知');

  // 会话切换:旧任务已被清理,它的迟到通知不得写进新会话。
  harness.context.transcriptContext.getCurrentSessionId = () => 'session-b';
  harness.context.turnContext.responding = false;
  harness.emitter.drain();

  assert.deepEqual(harness.appended, []);

  harness.emitter.record('新会话通知');
  assert.deepEqual(harness.appended.map((record) => record.text), ['新会话通知']);
});

test('transient notice goes to the popover sink and never enters the transcript', () => {
  const harness = createHarness();
  harness.context.turnContext.responding = true;

  // 瞬时通知不参与排队：响应占用期间也必须立即投影。
  harness.emitter.notify({level: 'success', text: '已复制 2 条消息', detail: '已写入剪贴板。'});

  assert.deepEqual(harness.shown, [{level: 'success', text: '已复制 2 条消息', detail: '已写入剪贴板。'}]);
  assert.deepEqual(harness.appended, []);
  assert.equal(harness.renderCalls.length, 0);
});

test('background task completion goes to the notice sink without a transcript record', () => {
  const harness = createHarness();
  harness.context.turnContext.responding = true;

  // 任务终态可能在任何时刻到达：即使响应占用，也只投影卡片，不进入排队记录。
  harness.emitter.notify(createBackgroundTaskNotice({
    command: 'npm run dev',
    state: 'exited',
    exitCode: 0,
    reason: null
  }));

  assert.deepEqual(harness.shown, [{
    level: 'success',
    text: '后台任务完成 · npm run dev',
    detail: 'exit 0 · 用 /tasks 查看'
  }]);
  assert.deepEqual(harness.appended, []);
  assert.equal(harness.renderCalls.length, 0);
});

test('transient notice falls back to a durable record without a popover sink', () => {
  const harness = createHarness({noticeSink: null});

  harness.emitter.notify({level: 'success', text: '已复制 2 条消息'});
  assert.deepEqual(harness.appended, [{role: 'local_notice', text: '已复制 2 条消息'}]);
  assert.deepEqual(harness.shown, []);
});

test('background task completion falls back to one durable record without a popover sink', () => {
  const harness = createHarness({noticeSink: null});

  harness.emitter.notify(createBackgroundTaskNotice({
    command: 'npm run dev',
    state: 'exited',
    exitCode: 0,
    reason: null
  }));

  assert.deepEqual(harness.appended, [{
    role: 'local_notice',
    text: '后台任务完成 · npm run dev：exit 0 · 用 /tasks 查看'
  }]);
});

test('failed transient notice keeps error semantics when it falls back', () => {
  const harness = createHarness({noticeSink: null});

  harness.emitter.notify({level: 'error', text: '切换模型失败'});

  assert.deepEqual(harness.appended, [{role: 'error', text: '切换模型失败'}]);
});

test('fallback keeps the detail text and never downgrades a warning', () => {
  const harness = createHarness({noticeSink: null});

  harness.emitter.notify({level: 'warning', text: '剪贴板不可用', detail: '复制选区失败：未找到可用的剪贴板命令'});

  // detail 是失败原因的主要载体；warning 也必须按错误语义落盘。
  assert.deepEqual(harness.appended, [{role: 'error', text: '剪贴板不可用：复制选区失败：未找到可用的剪贴板命令'}]);
});

test('fallback notices from an abandoned session still respect session ownership', () => {
  const harness = createHarness({sessionId: 'session-a', noticeSink: null});
  harness.context.turnContext.responding = true;
  harness.emitter.notify({level: 'warning', text: '剪贴板不可用'});

  harness.context.transcriptContext.getCurrentSessionId = () => 'session-b';
  harness.context.turnContext.responding = false;
  harness.emitter.drain();

  assert.deepEqual(harness.appended, []);
});
