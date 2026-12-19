const test = require('node:test');
const assert = require('node:assert/strict');
const {createFullscreenRenderCoordinator} = require('../../../src/app/fullscreen/render-coordinator');
const {createCoordinatorHarness} = require('../render-coordinator-harness');

const TAB_BAR = {items: [{id: 'tab-1', title: '新会话', active: true}], shimmerStep: 0, listOpen: false};

function createCoordinator(harness, options = {}) {
  const scrolls = [];
  const viewport = {
    scroll(direction, step) {
      scrolls.push({direction, step});
      return options.scrollReturnsNull ? null : {version: scrolls.length, kind: 'scroll'};
    },
    toBottom() {
      scrolls.push({direction: 'bottom'});
      return options.toBottomReturnsNull ? null : {version: scrolls.length, kind: 'scroll-bottom'};
    }
  };
  let tabOverlay = options.tabOverlay || null;
  const tabFrame = () => ({tabBar: TAB_BAR, tabOverlay});

  return {
    coordinator: createFullscreenRenderCoordinator({...harness.projection, tabFrame, viewport}),
    scrolls,
    setTabOverlay: (value) => { tabOverlay = value; }
  };
}

test('fullscreen 协调器每帧并入标签快照与 hover 身份', () => {
  const harness = createCoordinatorHarness();
  const {coordinator, setTabOverlay} = createCoordinator(harness);

  coordinator.renderInitial();
  assert.strictEqual(harness.frames.at(-1).options.tabBar, TAB_BAR);
  assert.equal(harness.frames.at(-1).options.tabOverlay, undefined);
  assert.equal(harness.frames.at(-1).options.hoveredRegionId, undefined);

  // hover 身份来自指针路由：自绘控件据此加高亮，其他渲染路径忽略。
  harness.setHoveredRegionKey('tab:tab-1');
  coordinator.render();
  assert.equal(harness.frames.at(-1).options.hoveredRegionId, 'tab:tab-1');

  // 标签浮层优先于会话浮层：打开时每帧都要带给整帧布局。
  const overlay = {kind: 'tab-list', items: [], selectedIndex: 0};
  setTabOverlay(overlay);
  coordinator.renderResizeRecovery();
  assert.strictEqual(harness.frames.at(-1).options.tabOverlay, overlay);
  assert.strictEqual(harness.frames.at(-1).options.tabBar, TAB_BAR);
});

test('fullscreen 仅在模型轮次执行时保留过程原文，手动压缩等占用响应锁不影响历史', () => {
  const harness = createCoordinatorHarness();
  const {coordinator} = createCoordinator(harness);
  const {turnContext} = harness.appContext;
  turnContext.responding = true;
  coordinator.render();
  assert.equal(harness.frames.at(-1).options.mainTurnActive, false);
  turnContext.canInterruptAssistantTurn = () => true;
  turnContext.activeAssistantTurn = {userRecordIndex: 23};
  coordinator.renderResizeRecovery();
  assert.equal(harness.frames.at(-1).options.mainTurnActive, true);
  assert.equal(harness.frames.at(-1).options.mainTurnStartIndex, 23);
});

test('fullscreen 协调器按 owner 路由记录，只收尾可见 owner 的流式记录', () => {
  const harness = createCoordinatorHarness();
  const {coordinator} = createCoordinator(harness);
  const {frames, observedBatches} = harness;
  coordinator.renderInitial();
  assert.equal(frames[0].options.commandSurface.title, 'main');

  harness.setBtwActive(true);
  coordinator.render({role: 'assistant', text: 'main response'}, 'main');
  assert.equal(frames.at(-1).finalized, undefined);
  coordinator.renderRecords([{role: 'user', text: 'side question'}], 'btw');
  assert.equal(frames.at(-1).options.streamingOwner, 'btw');
  assert.equal(observedBatches.length, 0);

  harness.setViewActive(true);
  coordinator.renderRecords([{role: 'subagent', runId: 'run-1'}], 'main');
  assert.equal(frames.at(-1).kind, 'footer');
  assert.equal(frames.at(-1).options.subagentView.selectedRun.runId, 'run-1');
});

test('fullscreen 协调器发布视口滚动产生的帧并校准终端尺寸', () => {
  const harness = createCoordinatorHarness();
  const {frames, pointerFrames, recoveredSizes, size} = harness;
  const {coordinator, scrolls} = createCoordinator(harness);
  coordinator.renderInitial();
  const before = pointerFrames.length;

  // 返回值即「是否真的滚动了」，拖拽边界自动滚动靠它判断是否已经到缓冲边界。
  assert.equal(coordinator.scrollTranscript('up'), true);
  assert.deepEqual(scrolls.at(-1), {direction: 'up', step: undefined});
  assert.equal(pointerFrames.length, before + 1);
  // 发布的是滚动重绘的帧，而不是上一条普通绘制留下的帧。
  assert.equal(pointerFrames.at(-1).kind, 'scroll');

  // 已到边界时 renderer 不重绘，协调器也不得发布空帧。
  const boundary = createCoordinator(harness, {scrollReturnsNull: true});
  boundary.coordinator.renderInitial();
  const atBoundary = pointerFrames.length;
  assert.equal(boundary.coordinator.scrollTranscript('up'), false);
  assert.equal(pointerFrames.length, atBoundary);

  // 尺寸变化触发破坏性重建，同样要发布新帧，否则命中区域会留在旧几何上。
  size.rows = 20;
  coordinator.handleResize();
  assert.equal(frames.at(-1).kind, 'destructive');
  assert.equal(harness.appContext.renderContext.previousRows, 20);
  assert.deepEqual(recoveredSizes, [{columns: 80, rows: 20}]);

  // 模态接管 footer 时仍按计时活动重绘：标签栏亮带与外壳 tick 共用这条帧路径，
  // 因此阻塞式提示不再整体冻结活动标签的周期重绘。
  harness.setModalActive(true);
  const beforeModal = frames.length;
  const paintedBeforeModal = pointerFrames.length;
  coordinator.renderTimedActivity();
  assert.equal(frames.length, beforeModal + 1);
  // 模态期间的重绘同样是完整帧：命中区域与帧版本不能落后于屏幕。
  assert.equal(pointerFrames.length, paintedBeforeModal + 1);

  // 退出后任何迟到回调都不得再写终端，也不得发布帧。
  harness.setModalActive(false);
  const paintedBeforeStop = pointerFrames.length;
  harness.stop();
  coordinator.render();
  coordinator.renderResizeRecovery();
  coordinator.scrollTranscript('down');
  coordinator.scrollTranscriptToBottom();
  assert.equal(pointerFrames.length, paintedBeforeStop);
});

test('fullscreen 协调器发布回到跟随态产生的帧', () => {
  const harness = createCoordinatorHarness();
  const {pointerFrames} = harness;
  const {coordinator} = createCoordinator(harness);
  coordinator.renderInitial();
  const before = pointerFrames.length;

  coordinator.scrollTranscriptToBottom();
  assert.equal(pointerFrames.length, before + 1);
  assert.equal(pointerFrames.at(-1).kind, 'scroll-bottom');

  // 已在跟随态：renderer 不重绘，协调器也不得发布空帧。
  const following = createCoordinator(harness, {toBottomReturnsNull: true});
  following.coordinator.renderInitial();
  const afterInit = pointerFrames.length;
  following.coordinator.scrollTranscriptToBottom();
  assert.equal(pointerFrames.length, afterInit);
});

test('后台标签的空帧不刷新尺寸记账，切回时仍会判定需要恢复', () => {
  const harness = createCoordinatorHarness();
  const {coordinator} = createCoordinator(harness);
  coordinator.renderInitial();
  assert.equal(harness.appContext.renderContext.previousRows, 24);

  // 后台标签：绘制被抑制返回 null，屏幕没有按新尺寸重排，记账必须保持旧值。
  harness.projection.renderer.renderDestructive = () => null;
  harness.size.rows = 18;
  coordinator.handleResize();
  assert.equal(harness.appContext.renderContext.previousRows, 24);
  assert.equal(harness.appContext.renderContext.previousColumns, 80);

  // 切回前台后同一尺寸仍被判为「变了」，因此会真的重建一次。
  harness.projection.renderer.renderDestructive = () => ({version: 99});
  coordinator.handleResize();
  assert.equal(harness.appContext.renderContext.previousRows, 18);
});

test('fullscreen 正文恢复只读取一次窗口快照，并从同一快照取得记录与草稿', () => {
  const harness = createCoordinatorHarness();
  const run = {runId: 'one', start: null, terminal: null, activity: {agentName: 'worker', task: 'one', phase: 'streaming', elapsedMs: 10, draft: 'draft-one'}};
  const view = {selectedRun: run, runs: [run], records: [{role: 'subagent', runId: 'one'}]};
  let reads = 0;
  harness.projection.subagentView = {
    isActive: () => true, getView() { reads += 1; return view; }, hasTimedActivity: () => true
  };
  createCoordinator(harness).coordinator.renderResizeRecovery();
  const options = harness.frames.at(-1).options;
  assert.equal(reads, 1);
  assert.strictEqual(options.subagentView, view);
  assert.strictEqual(options.records, view.records);
  assert.equal(options.pending.runId, 'one');
  assert.equal(options.pending.draft, 'draft-one');
});

test('fullscreen 整屏快照不记 resize 事实，resize 恢复会记', () => {
  const harness = createCoordinatorHarness();
  const {coordinator} = createCoordinator(harness);

  // 启动首帧只有一个形态：banner 与 footer。
  coordinator.renderInitial();
  assert.equal(harness.frames.at(-1).kind, 'initial');

  // 恢复出的历史由外壳显式要求整屏重建；此刻没有尺寸变化，不得记成 resize 恢复。
  coordinator.renderFullSnapshot();
  assert.equal(harness.frames.at(-1).kind, 'destructive');
  assert.deepEqual(harness.frames.at(-1).options.records, harness.projection.appContext.transcriptContext.getResidentRecords());
  assert.deepEqual(harness.recoveredSizes, []);

  // 真正变化尺寸时两条都发生：既重建，也记一条 resize 事实。
  harness.size.rows = 18;
  coordinator.handleResize();
  assert.equal(harness.frames.at(-1).kind, 'destructive');
  assert.deepEqual(harness.recoveredSizes, [{columns: 80, rows: 18}]);
});
