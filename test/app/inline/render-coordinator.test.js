const test = require('node:test');
const assert = require('node:assert/strict');
const {createInlineRenderCoordinator} = require('../../../src/app/inline/render-coordinator');
const {createCoordinatorHarness} = require('../render-coordinator-harness');

function createCoordinator(harness) {
  return createInlineRenderCoordinator(harness.projection);
}

test('inline 协调器按 owner 路由记录，只收尾可见 owner 的流式记录', () => {
  const harness = createCoordinatorHarness();
  const coordinator = createCoordinator(harness);
  const {frames, observedBatches} = harness;
  coordinator.renderInitial();
  assert.equal(frames[0].options.commandSurface.title, 'main');
  assert.equal(frames[0].options.footerInteractionId, 'pointer');

  harness.setBtwActive(true);
  const finalized = {role: 'assistant', text: 'main response'};
  coordinator.render(finalized, 'main');
  assert.equal(frames.at(-1).finalized, undefined);
  coordinator.renderRecords([{role: 'user', text: 'main question'}], 'main');
  assert.equal(frames.at(-1).kind, 'footer');
  assert.equal(observedBatches.length, 1);
  coordinator.renderRecords([{role: 'user', text: 'side question'}], 'btw');
  assert.equal(frames.at(-1).kind, 'records');
  assert.equal(frames.at(-1).options.streamingOwner, 'btw');

  harness.setViewActive(true);
  coordinator.renderRecords([{role: 'subagent', runId: 'run-1'}], 'main');
  assert.equal(frames.at(-1).kind, 'destructive');
  assert.equal(frames.at(-1).options.streamingOwner, 'view');
  assert.equal(frames.at(-1).options.skipParallelSubagentFilter, true);
  const otherRun = [{role: 'subagent', runId: 'run-2'}];
  coordinator.renderRecords(otherRun, 'main');
  assert.equal(frames.at(-1).kind, 'footer');
  assert.strictEqual(harness.viewBatches.at(-1), otherRun);
  const beforeSide = harness.viewBatches.length;
  coordinator.renderRecords([{role: 'subagent', runId: 'run-1'}], 'btw');
  assert.equal(frames.at(-1).kind, 'footer');
  assert.equal(harness.viewBatches.length, beforeSide);
});

test('inline 协调器只把驻留后缀传给主投影，不泄进 BTW 与子 Agent 窗口', () => {
  const harness = createCoordinatorHarness();
  const {appContext, frames, syncedMain} = harness;
  const coordinator = createCoordinator(harness);
  const transcript = appContext.transcriptContext;
  transcript.baseRecordIndex = 800;
  transcript.compaction = {activeStartIndex: 800, summaryText: 'summary', createdAt: 'now'};
  coordinator.render();
  assert.equal(frames.at(-1).kind, 'footer');
  assert.equal(syncedMain.length, 1);
  assert.deepEqual(frames.at(-1).options.mainTranscript, {
    baseRecordIndex: 800, compaction: transcript.compaction
  });
  assert.strictEqual(syncedMain.at(-1).snapshot.records, transcript.records);
  coordinator.renderResizeRecovery();
  assert.equal(syncedMain.length, 2);
  assert.equal(frames.at(-1).options.records, transcript.records);
  assert.equal(harness.recoveredCounts.at(-1), 801);

  harness.setBtwActive(true);
  transcript.baseRecordIndex = 900;
  coordinator.renderResizeRecovery();
  assert.equal(frames.at(-1).options.mainTranscript, undefined);
  assert.equal(frames.at(-1).options.records[0].text, 'btw');
  assert.equal(syncedMain.at(-1).snapshot.baseRecordIndex, 900);

  harness.setViewActive(true);
  coordinator.renderResizeRecovery();
  assert.equal(frames.at(-1).options.mainTranscript, undefined);
  assert.equal(frames.at(-1).options.records[0].runId, 'run-1');
  harness.setViewActive(false);
  harness.setBtwActive(false);
  coordinator.renderResizeRecovery();
  assert.equal(frames.at(-1).options.mainTranscript.baseRecordIndex, 900);
  assert.equal(frames.at(-1).options.records, transcript.records);
});

test('inline 协调器每帧发布 footer 命中区域并校准终端尺寸', () => {
  const harness = createCoordinatorHarness();
  const coordinator = createCoordinator(harness);
  const {appContext, frames, pointerFrames, recoveredSizes, size} = harness;
  coordinator.renderInitial();
  assert.equal(appContext.renderContext.previousRows, 24);
  coordinator.renderTimedActivity();
  assert.equal(frames.at(-1).kind, 'footer');
  harness.setModalActive(true);
  const beforeModalTick = frames.length;
  coordinator.renderTimedActivity();
  assert.equal(frames.length, beforeModalTick);

  size.rows = 20;
  coordinator.handleResize();
  assert.equal(frames.at(-1).kind, 'destructive');
  assert.equal(appContext.renderContext.previousRows, 20);
  assert.deepEqual(recoveredSizes, [{columns: 80, rows: 20}]);
  assert.equal(pointerFrames.length, frames.length);

  harness.stop();
  coordinator.render();
  coordinator.renderInitial();
  coordinator.renderResizeRecovery();
  coordinator.handleResize();
  coordinator.renderTimedActivity();
  assert.equal(pointerFrames.length, frames.length);
});

test('inline 协调器把 hover 身份交给 footer 面板，列表行据此加高亮', () => {
  const harness = createCoordinatorHarness();
  const coordinator = createCoordinator(harness);
  harness.setHoveredRegionKey('status:model');
  coordinator.render();

  assert.equal(harness.frames.at(-1).options.hoveredRegionId, 'status:model');
});

test('inline 正文恢复只读取一次窗口快照，并从同一快照取得记录与草稿', () => {
  const harness = createCoordinatorHarness();
  const run = {runId: 'one', start: null, terminal: null, activity: {agentName: 'worker', task: 'one', phase: 'streaming', elapsedMs: 10, draft: 'draft-one'}};
  const view = {selectedRun: run, runs: [run], records: [{role: 'subagent', runId: 'one'}]};
  let reads = 0;
  harness.projection.subagentView = {
    isActive: () => true, getView() { reads += 1; return view; }, hasTimedActivity: () => true
  };
  createCoordinator(harness).renderResizeRecovery();
  const options = harness.frames.at(-1).options;
  assert.equal(reads, 1);
  assert.strictEqual(options.subagentView, view);
  assert.strictEqual(options.records, view.records);
  assert.equal(options.pending.runId, 'one');
  assert.equal(options.pending.draft, 'draft-one');
});
