const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {calculateFooterMaxLines, calculateCommandSurfaceMaxLines} = require('../../../src/render/footer');
const {createTuiTheme} = require('../../../src/config/theme-config');
const {DEFAULT_RENDER_PREFERENCES} = require('../../../src/config/app-settings-config');
const {createComposer} = require('../../../src/input/composer');
const {createFullscreenFramePainter} = require('../../../src/render-fullscreen/frame-painter');
const clipboard = require('../../../src/app/clipboard');
const {pageSurfaceBodyHeight} = require('../../../src/render-fullscreen/pages');
const {MIN_TRANSCRIPT_ROWS, TAB_BAR_ROWS} = require('../../../src/render-fullscreen/frame-layout');
const {STATUS_SURFACE_MAX_ROWS} = require('../../../src/render-fullscreen/footer/status-surface');
const {createActiveInputRouting} = require('../../../src/app/active-input-resolver');
const {InputEventController} = require('../../../src/app/input-event-controller');
const {INPUT_EVENTS} = require('../../../src/input/event-types');
const {createTranscriptCommandPort} = require('../../../src/app/command/transcript-command-ports');
const {TranscriptContext} = require('../../../src/app/state/transcript-context');
const {createTranscriptStore} = require('../../../src/persistence/transcript-store');
const coordinatorModule = require('../../../src/app/fullscreen/render-coordinator');
const {createFullscreenUiComponents} = require('../../../src/app/fullscreen/ui');
const {FullscreenEffortCommandHandler} = require('../../../src/commands/fullscreen/effort-command-handler');

const PAGE_SURFACE = {kind: 'usage'};
const FOOTER_SURFACE = {kind: 'info'};
const STATUS_SURFACE = {kind: 'status'};
const TAB_FRAME = {tabBar: {items: [{id: 'tab-1', title: '新会话', active: true}], shimmerStep: 0, listOpen: false}, tabOverlay: null};

/**
 * 装配 fullscreen 模式：renderer 走真实实现但只写内存流，其余端口只记录调用；
 * 整帧发布与视口滚动由 同目录的 `render-coordinator.test.js` 覆盖。
 *
 * 协调器替换只在构造期间生效。共享进程下所有测试文件是被 `require` 进来的，
 * 留下模块级替换会让同一进程内的其他测试文件也看到桩。
 */
function createFullscreenHarness(options = {}) {
  const state = {
    activeConsumer: null,
    autoUpdateActive: false,
    candidates: options.candidates || [],
    modalActive: false,
    mouseEnabled: true,
    owner: 'main',
    popoverHandlers: [],
    responding: false,
    sessionGeneration: 0,
    shouldPaint: true,
    stopped: false,
    subagentActive: false,
    tabOverlay: null,
    columns: 80,
    composerText: 'draft',
    rows: 24,
    usage: options.usage || null
  };
  // 协调器计数与会话事务计数同住一份，断言读到的就是这一次装配发生过的事。
  const calls = {clearFooter: 0, newSessions: 0, notices: [], renders: 0, scrolls: [], switched: [], toBottom: 0, workspaces: []};
  const writes = [];
  const output = {
    columns: 80,
    write(chunk) {
      writes.push(String(chunk));
      return true;
    }
  };
  const tabFrame = () => ({...TAB_FRAME, tabOverlay: state.tabOverlay});
  let drag = null;
  const pointerRouter = {
    cancelDrag() {
      if (!drag) return false;
      const captured = drag;
      // 与真实路由端口一致，先释放捕获再同步派发取消。
      drag = null;
      captured.handler.handleSelection('cancel');
      return true;
    }
  };

  /** 模拟路由对已注册处理器派发拖选阶段，结束前先释放捕获。 */
  function routeSelection(handler, phase, point) {
    if (phase === 'start') {
      assert.equal(drag, null);
      drag = {handler};
    } else {
      assert.ok(drag);
      assert.equal(drag.handler, handler);
      if (phase !== 'move') drag = null;
    }
    if (phase === 'recover' || phase === 'cancel') handler.handleSelection(phase);
    else handler.handleSelection(phase, point);
  }

  // 外壳注入进程级依赖，会话内部件由运行时提供：两半分开传入。
  const ports = {
    appContext: {
      getContextUsage: () => state.usage,
      isMouseInteractionEnabled: () => state.mouseEnabled,
      modelContext: {},
      transcriptContext: options.transcriptContext || {
        getCurrentSessionId: () => 'session-a',
        getSessionGeneration: () => state.sessionGeneration,
        listSessionSummaries: () => state.candidates
      },
      turnContext: {
        canInterruptAssistantTurn: () => state.responding,
        get responding() { return state.responding; }
      }
    },
    btwConversation: {},
    getActiveInput: () => state.popoverRouting ?? ({
      createPopoverPointerHandlers: () => state.popoverHandlers,
      getActivePopover: () => null,
      resolve: () => state.activeConsumer
    }),
    getToolApproval: () => null,
    isStopped: () => state.stopped,
    notify: (notice) => calls.notices.push(notice),
    observation: {},
    pointerRouter,
    startNewSession: () => { calls.newSessions += 1; },
    subagentView: {isActive: () => state.subagentActive},
    switchSession: (sessionId) => calls.switched.push(sessionId),
    switchWorkspace: (target) => {
      calls.workspaces.push(target);
      return {ok: true, cwd: target, changed: true, migrated: false};
    },
    terminal: {getSize: () => ({columns: state.columns, rows: state.rows})},
    viewStore: {},
    workspace: () => ({
      getCurrent: () => '/tmp/work',
      isDirectory: () => true,
      listDirectories: (target) => {
        if (target === '/tmp/work') return ['alpha', 'beta'];
        return target === '/tmp/work/alpha' ? ['deep'] : [];
      }
    })
  };

  const received = [];
  const real = coordinatorModule.createFullscreenRenderCoordinator;
  coordinatorModule.createFullscreenRenderCoordinator = (coordinatorOptions) => {
    received.push(coordinatorOptions);
    return {
      disposeHistory() {},
      clearFooter() { calls.clearFooter += 1; },
      currentOwner: () => state.owner,
      handleResize() {},
      render() { calls.renders += 1; },
      renderFullSnapshot() {},
      renderInitial() {},
      renderRecords() {},
      renderResizeRecovery() {},
      renderTimedActivity() {},
      scrollTranscript(direction, step) {
        calls.scrolls.push({direction, step});
        return true;
      },
      toggleTurn(key) { calls.toggled = key; },
      scrollTranscriptToBottom() { calls.toBottom += 1; }
    };
  };

  try {
    const ui = createFullscreenUiComponents({output, tabFrame, painter: options.painter, shouldPaint: () => state.shouldPaint}, ports);
    return {calls, coordinatorOptions: received[0], pointerRouter, routeSelection, state, ui, writes};
  } finally {
    coordinatorModule.createFullscreenRenderCoordinator = real;
  }
}

/** 用真实 renderer 完成一帧，使通知计时读取实际绘制结果，而不是测试专用入口。 */
function paint(harness, initial = true) {
  const {state, coordinatorOptions} = harness;
  const bannerContext = {cwd: '/tmp', nodeVersion: 'v20', appVersion: '1', terminalSize: {columns: state.columns, rows: state.rows}, mode: 'x'};
  const renderState = {
    composer: createComposer(state.composerText),
    commandSurface: null,
    pending: null,
    working: null,
    statusLine: {projectName: 'echo_tui', model: {label: 'GPT-4o'}, mode: 'idle'},
    theme: createTuiTheme({}),
    renderPreferences: DEFAULT_RENDER_PREFERENCES,
    mouseInteractionEnabled: state.mouseEnabled,
    rows: state.rows,
    width: state.columns,
    tabBar: TAB_FRAME.tabBar,
    ...(state.tabOverlay ? {tabOverlay: state.tabOverlay} : {})
  };
  return initial
    ? coordinatorOptions.renderer.renderInitial({bannerContext, ...renderState})
    : coordinatorOptions.renderer.render(renderState);
}

/** 用真实 resolver 装配共享优先级，验证模式消费者被插在固定位置。 */
function createRouting(popoverConsumers, state) {
  return createActiveInputRouting({
    appContext: {
      conversationReferenceContext: {isPreparing: () => false},
      getMcpBootstrapStatus: () => 'idle',
      // 建议状态现在是独立 context，resolver 直接读它的三个能力。
      slashSuggestionContext: {
        getState: () => null,
        isVisible: () => false,
        handleEvent: () => false,
        handlePointer: () => false
      }
    },
    autoUpdate: {id: 'auto-update', isModal: true, getView: () => null, handleEvent: () => true, isActive: () => state.autoUpdateActive},
    cancelReferencePreparation() {},
    command: {getSurface: () => null, handleEvent: () => undefined, hasActiveSession: () => false},
    dispatchPendingMessage: async () => {},
    exit() {},
    filePicker: {id: 'file-picker', isModal: true, getView: () => null, handleEvent: () => true, isActive: () => false},
    localSurface: {dismiss() {}, getSurface: () => null},
    popoverConsumers,
    render() {},
    subagentView: {id: 'subagent-view', viewKind: 'session-view', getView: () => null, handleEvent: () => true, isActive: () => state.subagentActive},
    toolApproval: {id: 'tool-approval', isModal: true, getView: () => null, handleEvent: () => true, isActive: () => false},
    userQuestion: {
      id: 'user-question', isModal: true,
      getView: () => null,
      handleEvent: () => true,
      isActive: () => state.modalActive
    }
  });
}

function createRegistry() {
  const handlers = new Map();
  return {
    handlers,
    registry: {
      register(handler) {
        handlers.set(handler.id, handler);
        return () => handlers.delete(handler.id);
      }
    }
  };
}

test('fullscreen 装配提供专属交互、命令覆盖与页面预算', () => {
  const {calls, coordinatorOptions, state, ui, writes} = createFullscreenHarness();

  assert.notEqual(ui.notices.sink, null);
  const identities = [...ui.interaction.inputConsumers, ui.notices.sink].map((controller) => controller.id);
  const otherUi = createFullscreenHarness().ui;
  assert.ok(identities.every((id) => typeof id === 'string' && id.trim() !== ''));
  assert.equal(new Set(identities).size, identities.length);
  assert.deepEqual(identities, [...otherUi.interaction.inputConsumers, otherUi.notices.sink].map((controller) => controller.id));
  for (const controller of ui.interaction.inputConsumers) {
    assert.equal(controller.viewKind, 'popover');
    assert.equal(typeof controller.getView, 'function');
    assert.equal(typeof controller.handleEvent, 'function');
    assert.equal(typeof controller.handlePointer, 'function');
    assert.equal(controller.isModal, undefined);
  }
  assert.equal(ui.interaction.inputConsumers[1].handleWheel, undefined);
  assert.equal(typeof ui.interaction.inputConsumers[0].handleWheel, 'function');
  assert.equal(typeof ui.interaction.inputConsumers[2].handleWheel, 'function');
  assert.equal(ui.notices.sink.handleEvent, undefined);

  // 呈现形态与可用高度都来自 fullscreen 自己的判定：页面用整屏主体，footer surface 让出会话窗口预留行。
  assert.equal(ui.surfaces.policy.presentation(PAGE_SURFACE), 'page');
  assert.equal(ui.surfaces.policy.presentation(FOOTER_SURFACE), 'surface');
  assert.equal(ui.surfaces.policy.bodyHeight(24, PAGE_SURFACE), pageSurfaceBodyHeight(PAGE_SURFACE, 24 - TAB_BAR_ROWS));
  assert.equal(ui.surfaces.policy.bodyHeight(24, FOOTER_SURFACE), calculateCommandSurfaceMaxLines(24 - TAB_BAR_ROWS, MIN_TRANSCRIPT_ROWS));
  assert.equal(ui.surfaces.policy.bodyHeight(24, STATUS_SURFACE), Math.min(STATUS_SURFACE_MAX_ROWS, calculateFooterMaxLines(24 - TAB_BAR_ROWS, MIN_TRANSCRIPT_ROWS)));
  assert.equal(typeof ui.surfaces.policy.scrollMetrics, 'function');
  const statusMetrics = ui.surfaces.policy.scrollMetrics({
    kind: 'status',
    page: 'compaction',
    title: 'Status',
    snapshot: {
      compaction: {summaryText: Array.from({length: 40}, (_value, index) => `line ${index}`).join('\n'), activeStartIndex: 1, createdAt: '2026-11-26T08:00:00.000Z'},
      todoState: {items: [], updatedAt: ''}
    },
    usage: {status: 'not_applicable'},
    deepseekBalance: {status: 'not_applicable'},
    opencodeUsage: {status: 'not_applicable'}
  }, {width: 80, bodyHeight: 18, presentation: 'surface'});
  assert.equal(statusMetrics.domain, 'compaction');
  assert.ok(statusMetrics.maxScroll > 0);
  assert.ok(statusMetrics.windowSize > 0);

  // 命令覆盖只替换有整屏实现的命令，其余 handler 实例原样保留。
  const defaults = [{name: 'help'}, {name: 'usage'}, {name: 'effort'}];
  const selected = ui.surfaces.selectCommandHandlers(defaults);
  assert.equal(selected[0], defaults[0]);
  assert.notEqual(selected[1], defaults[1]);
  assert.equal(selected[1].name, 'usage');
  assert.equal(selected[2] instanceof FullscreenEffortCommandHandler, true);

  // 协调器拿到的正是本外壳的标签快照与本会话的整帧 renderer；视口就是 renderer 的滚动端口。
  assert.deepEqual(coordinatorOptions.tabFrame(), TAB_FRAME);
  assert.equal(typeof coordinatorOptions.renderer.scrollViewport, 'function');
  assert.equal(typeof coordinatorOptions.renderer.selection.hasSelection, 'function');
  assert.equal(typeof coordinatorOptions.viewport.scroll, 'function');
  assert.equal(typeof coordinatorOptions.viewport.toBottom, 'function');
  assert.deepEqual(coordinatorOptions.viewport.scroll('up'), null);
  assert.deepEqual(coordinatorOptions.viewport.toBottom(), null);
  // 还没有绘制过任何一帧，因此没有写入过终端。
  assert.deepEqual(writes, []);

  // 专属指针处理只在 fullscreen 注册；浮层处理由 resolver 按消费者身份产出。
  state.popoverHandlers = [{id: 'session-picker'}];
  const {handlers, registry} = createRegistry();
  ui.interaction.registerPointerHandlers(registry);
  assert.deepEqual([...handlers.keys()], ['viewport', 'transcript-selection', 'transcript-fold', 'composer', 'session-picker', 'notice-popover']);

  // 会话窗口滚轮与「回到底部」都走协调器的帧发布路径，而不是自己写终端。
  handlers.get('viewport').handleWheel({pane: 'transcript'}, 'down');
  handlers.get('viewport').handleWheel({pane: 'footer'}, 'down');
  assert.deepEqual(calls.scrolls, [{direction: 'down', step: undefined}]);

  assert.equal(ui.interaction.clearSelection(), false);
  assert.equal(calls.clearFooter, 0);
  ui.renderer.clearFooter();
  assert.equal(calls.clearFooter, 1);
});

test('fullscreen 通知仅在真实绘制后计时，输入接管时冻结并恢复剩余时间', () => {
  const harness = createFullscreenHarness();
  const {calls, state, ui} = harness;

  ui.notices.sink.show({level: 'success', text: '已复制选区'});
  assert.equal(calls.renders, 1);

  ui.notices.tick(10_000);
  assert.equal(calls.renders, 1);
  assert.ok(paint(harness));
  ui.notices.tick(1000);

  // 更高优先级消费者接管：驻留计时冻结在剩余时长上，不请求重绘。
  state.activeConsumer = {id: 'user-question'};
  ui.notices.tick(10_000);
  assert.equal(calls.renders, 1);

  // 回到普通输入态后剩余时长继续有效，到期时才请求一次重绘。
  state.activeConsumer = null;
  paint(harness);
  ui.notices.tick(1_800);
  assert.equal(calls.renders, 2);
});

test('标签浮层和尺寸不足时不扣时，恢复后继续剩余时长', () => {
  const h = createFullscreenHarness();
  h.ui.notices.sink.show({level: 'success', text: '通知'});
  paint(h);
  h.ui.notices.tick(1000);

  h.state.tabOverlay = {kind: 'close-confirm', reasons: ['运行中'], focusedAction: 'cancel-close'};
  // 即使浮层刚打开尚未发出新帧，也不能继续消费旧通知帧的驻留时间。
  h.ui.notices.tick(10000);
  assert.equal(h.calls.renders, 1);
  paint(h);
  h.ui.notices.tick(10000);
  assert.equal(h.calls.renders, 1);
  h.state.tabOverlay = null;
  h.state.rows = 2;
  paint(h);
  h.ui.notices.tick(10000);
  assert.equal(h.calls.renders, 1);
  h.state.rows = 24;
  paint(h);
  h.ui.notices.tick(1799);
  assert.equal(h.calls.renders, 1);
  h.ui.notices.tick(1);
  assert.equal(h.calls.renders, 2);
});

test('无差分成功帧和普通 composer 输入都维持可见通知计时', () => {
  const h = createFullscreenHarness();
  h.ui.notices.sink.show({level: 'success', text: '通知'});
  paint(h);
  const writesBefore = h.writes.length;
  assert.ok(paint(h, false));
  assert.equal(h.writes.length, writesBefore, '画面未改变时不需要输出差分字节');
  h.ui.notices.tick(1000);

  h.state.composerText = '普通输入';
  paint(h, false);
  h.ui.notices.tick(1799);
  assert.equal(h.calls.renders, 1);
  h.ui.notices.tick(1);
  assert.equal(h.calls.renders, 2);
});

test('共享 painter 的其他标签绘制会使旧可见帧失效，返回后须重新绘制', () => {
  const painter = createFullscreenFramePainter({write() { return true; }});
  const first = createFullscreenHarness({painter});
  const second = createFullscreenHarness({painter});
  first.ui.notices.sink.show({level: 'success', text: '第一标签'});
  paint(first);
  first.ui.notices.tick(1000);
  first.state.shouldPaint = false;
  assert.equal(paint(first), null);
  paint(second);
  first.state.shouldPaint = true;
  first.ui.notices.tick(10000);
  assert.equal(first.calls.renders, 1);
  paint(first);
  first.ui.notices.tick(1800);
  assert.equal(first.calls.renders, 2);
});

test('通知旧区域必须校验鼠标设置、优先级、尺寸、通知代次与会话归属', () => {
  const h = createFullscreenHarness();
  const {handlers, registry} = createRegistry();
  h.ui.interaction.registerPointerHandlers(registry);
  const handler = handlers.get('notice-popover');
  h.ui.notices.sink.show({level: 'success', text: '第一条'});
  const firstFrame = paint(h);
  const first = firstFrame.regions.find((region) => region.owner === 'notice-popover').target;
  const click = (target = first) => handler.handlePointer(target, 'activate');
  const currentText = () => h.ui.notices.sink.getView()?.snapshot.text;

  h.state.mouseEnabled = false;
  click();
  assert.equal(currentText(), '第一条');
  assert.equal(paint(h).regions.some((region) => region.owner === 'notice-popover'), false);
  h.state.mouseEnabled = true;
  paint(h);
  h.state.activeConsumer = {id: 'user-question'};
  click();
  assert.equal(currentText(), '第一条');
  h.state.activeConsumer = null;
  h.state.tabOverlay = {kind: 'close-confirm', reasons: ['运行中'], focusedAction: 'cancel-close'};
  click();
  assert.equal(currentText(), '第一条');
  h.state.tabOverlay = null;
  h.state.columns = 81;
  click();
  assert.equal(currentText(), '第一条');
  h.state.columns = 80;

  h.ui.notices.sink.show({level: 'warning', text: '替换通知'});
  const second = {kind: 'notice', instance: h.ui.notices.sink.getView().instance};
  click(first);
  click(second); // 第二条尚未画出。
  assert.equal(currentText(), '替换通知');
  paint(h);
  click(first);
  assert.equal(currentText(), '替换通知');
  click(second);
  assert.equal(currentText(), undefined);

  h.ui.notices.sink.show({level: 'info', text: '旧会话'});
  paint(h);
  h.state.sessionGeneration += 1;
  assert.equal(currentText(), undefined);
  h.ui.notices.sink.show({level: 'info', text: '新会话'});
  h.ui.notices.tick(10000);
  assert.equal(currentText(), '新会话');
});

test('关闭可选鼠标交互后会话滚轮与选区仍能执行', async () => {
  const original = clipboard.writeClipboardText;
  const copies = [];
  clipboard.writeClipboardText = async (text) => { copies.push(text); return {ok: true}; };
  try {
    const h = createFullscreenHarness();
    h.state.mouseEnabled = false;
    const {handlers, registry} = createRegistry();
    h.ui.interaction.registerPointerHandlers(registry);
    const frame = paint(h);
    assert.ok(frame.regions.some((region) => region.owner === 'viewport'));
    assert.ok(frame.regions.some((region) => region.owner === 'transcript-selection'));

    handlers.get('viewport').handleWheel({pane: 'transcript'}, 'up');
    assert.deepEqual(h.calls.scrolls, [{direction: 'up', step: undefined}]);
    const selection = handlers.get('transcript-selection');
    h.routeSelection(selection, 'start', {row: 2, column: 1});
    h.routeSelection(selection, 'move', {row: 8, column: 79});
    h.routeSelection(selection, 'end', {row: 8, column: 79});
    assert.equal(copies.length, 1);
    assert.notEqual(copies[0], '');
    await Promise.resolve();
  } finally {
    clipboard.writeClipboardText = original;
  }
});

test('释放缺失后的恢复保留已记录范围、停止自动滚动并按原流程复制', async (t) => {
  t.mock.timers.enable({apis: ['setInterval']});
  const original = clipboard.writeClipboardText;
  const copies = [];
  clipboard.writeClipboardText = async (text) => { copies.push(text); return {ok: true}; };
  try {
    const start = {row: 2, column: 1};
    const edge = {row: 24, column: 79};
    const baseline = createFullscreenHarness();
    const baselineRegistry = createRegistry();
    baseline.ui.interaction.registerPointerHandlers(baselineRegistry.registry);
    paint(baseline);
    const baselineHandler = baselineRegistry.handlers.get('transcript-selection');
    baseline.routeSelection(baselineHandler, 'start', start);
    baseline.routeSelection(baselineHandler, 'move', edge);
    baseline.routeSelection(baselineHandler, 'end', edge);
    assert.equal(copies.length, 1);
    const expected = copies.pop();
    assert.notEqual(expected, '');
    await Promise.resolve();

    const h = createFullscreenHarness();
    const {handlers, registry} = createRegistry();
    h.ui.interaction.registerPointerHandlers(registry);
    paint(h);
    const handler = handlers.get('transcript-selection');
    h.routeSelection(handler, 'start', start);
    h.routeSelection(handler, 'move', edge);
    // 鼠标保持静止且没有新报告时，边缘滚动仍按节奏持续，不能用超时推断释放。
    t.mock.timers.tick(50);
    t.mock.timers.tick(50);
    t.mock.timers.tick(50);
    assert.deepEqual(h.calls.scrolls, Array(3).fill({direction: 'down', step: 1}));

    const rendersBefore = h.calls.renders;
    // 恢复不传坐标，沿用自动滚动前后已经记录的范围。
    h.routeSelection(handler, 'recover');
    assert.equal(h.calls.renders, rendersBefore + 1);
    assert.deepEqual(copies, [expected]);
    assert.equal(h.coordinatorOptions.renderer.selection.hasSelection(), true);
    t.mock.timers.tick(200);
    assert.equal(h.calls.scrolls.length, 3);
    await Promise.resolve();
    assert.deepEqual(h.calls.notices, [{level: 'success', text: '已复制选区', detail: `${expected.split('\n').length} 行已写入剪贴板。`}]);
  } finally {
    clipboard.writeClipboardText = original;
  }
});

test('恢复空选区不需要坐标，也不会复制', async () => {
  const original = clipboard.writeClipboardText;
  const copies = [];
  clipboard.writeClipboardText = async (text) => { copies.push(text); return {ok: true}; };
  try {
    const h = createFullscreenHarness();
    const {handlers, registry} = createRegistry();
    h.ui.interaction.registerPointerHandlers(registry);
    paint(h);
    const handler = handlers.get('transcript-selection');
    const point = {row: 2, column: 1};
    h.routeSelection(handler, 'start', point);
    h.routeSelection(handler, 'recover');
    assert.equal(h.coordinatorOptions.renderer.selection.hasSelection(), false);
    assert.equal(h.ui.interaction.clearSelection(), false);
    await Promise.resolve();
    assert.deepEqual(copies, []);
    assert.deepEqual(h.calls.notices, []);
  } finally {
    clipboard.writeClipboardText = original;
  }
});

test('恢复复制失败仍走警告通知，切换会话后的迟到结果不投递', async () => {
  const original = clipboard.writeClipboardText;
  const pending = [];
  clipboard.writeClipboardText = (text) => new Promise((resolve) => pending.push({text, resolve}));
  try {
    const h = createFullscreenHarness();
    const {handlers, registry} = createRegistry();
    h.ui.interaction.registerPointerHandlers(registry);
    paint(h);
    const handler = handlers.get('transcript-selection');
    const recover = () => {
      h.routeSelection(handler, 'start', {row: 2, column: 1});
      h.routeSelection(handler, 'move', {row: 8, column: 20});
      h.routeSelection(handler, 'recover');
    };

    recover();
    assert.equal(pending.length, 1);
    h.state.sessionGeneration += 1;
    pending.shift().resolve({ok: true});
    await Promise.resolve();
    assert.deepEqual(h.calls.notices, []);

    recover();
    assert.equal(pending.length, 1);
    pending.shift().resolve({ok: false, error: '不可用'});
    await Promise.resolve();
    assert.deepEqual(h.calls.notices, [{level: 'warning', text: '剪贴板不可用', detail: '复制选区失败：不可用'}]);
  } finally {
    clipboard.writeClipboardText = original;
  }
});

test('路由取消和清除活动拖选都停止自动滚动且不复制', async (t) => {
  t.mock.timers.enable({apis: ['setInterval']});
  const original = clipboard.writeClipboardText;
  const copies = [];
  clipboard.writeClipboardText = async (text) => { copies.push(text); return {ok: true}; };
  try {
    const h = createFullscreenHarness();
    const {handlers, registry} = createRegistry();
    h.ui.interaction.registerPointerHandlers(registry);
    paint(h);
    const handler = handlers.get('transcript-selection');
    const start = {row: 2, column: 1};
    const edge = {row: 24, column: 79};
    const begin = () => {
      h.routeSelection(handler, 'start', start);
      h.routeSelection(handler, 'move', edge);
      assert.equal(h.coordinatorOptions.renderer.selection.hasSelection(), true);
      t.mock.timers.tick(50);
    };

    begin();
    assert.equal(h.calls.scrolls.length, 1);
    const rendersBefore = h.calls.renders;
    assert.equal(h.pointerRouter.cancelDrag(), true);
    assert.equal(h.calls.renders, rendersBefore + 1);
    assert.equal(h.coordinatorOptions.renderer.selection.hasSelection(), false);
    assert.equal(h.pointerRouter.cancelDrag(), false);
    t.mock.timers.tick(200);
    assert.equal(h.calls.scrolls.length, 1);

    begin();
    assert.equal(h.calls.scrolls.length, 2);
    assert.equal(h.ui.interaction.clearSelection(), true);
    assert.equal(h.pointerRouter.cancelDrag(), false);
    assert.equal(h.coordinatorOptions.renderer.selection.hasSelection(), false);
    assert.equal(h.ui.interaction.clearSelection(), false);
    t.mock.timers.tick(200);
    assert.equal(h.calls.scrolls.length, 2);
    await Promise.resolve();
    assert.deepEqual(copies, []);
    assert.deepEqual(h.calls.notices, []);
  } finally {
    clipboard.writeClipboardText = original;
  }
});

test('清除已完成选区不再复制，空状态返回 false', async () => {
  const original = clipboard.writeClipboardText;
  const copies = [];
  clipboard.writeClipboardText = async (text) => { copies.push(text); return {ok: true}; };
  try {
    const h = createFullscreenHarness();
    const {handlers, registry} = createRegistry();
    h.ui.interaction.registerPointerHandlers(registry);
    paint(h);
    const handler = handlers.get('transcript-selection');
    assert.equal(h.ui.interaction.clearSelection(), false);
    h.routeSelection(handler, 'start', {row: 2, column: 1});
    h.routeSelection(handler, 'end', {row: 8, column: 20});
    assert.equal(copies.length, 1);
    assert.equal(h.coordinatorOptions.renderer.selection.hasSelection(), true);

    assert.equal(h.ui.interaction.clearSelection(), true);
    assert.equal(h.coordinatorOptions.renderer.selection.hasSelection(), false);
    assert.equal(h.ui.interaction.clearSelection(), false);
    await Promise.resolve();
    assert.equal(copies.length, 1);
    assert.equal(h.calls.notices.length, 1);
  } finally {
    clipboard.writeClipboardText = original;
  }
});

test('Esc 保持既有优先级并优先取消零长度拖选，不复制或中断', async () => {
  const original = clipboard.writeClipboardText;
  const copies = [];
  clipboard.writeClipboardText = async (text) => { copies.push(text); return {ok: true}; };
  try {
    const h = createFullscreenHarness();
    const {handlers, registry} = createRegistry();
    h.ui.interaction.registerPointerHandlers(registry);
    paint(h);
    const handler = handlers.get('transcript-selection');
    const point = {row: 2, column: 1};
    h.routeSelection(handler, 'start', point);
    assert.equal(h.coordinatorOptions.renderer.selection.hasSelection(), false);
    assert.equal(h.ui.interaction.clearSelection(), true);
    assert.equal(h.pointerRouter.cancelDrag(), false);
    assert.equal(h.ui.interaction.clearSelection(), false);
    h.routeSelection(handler, 'start', point);

    const calls = [];
    let overlayActive = true;
    let modalActive = true;
    let pendingMessage = true;
    let pendingReference = true;
    const controller = new InputEventController({
      exit() {},
      overlay: () => {
        if (!overlayActive) return false;
        calls.push('overlay');
        overlayActive = false;
        return true;
      },
      ports: () => ({
        appContext: {
          composerContext: {composer: createComposer('')},
          pendingMessageContext: {
            getPending: () => pendingMessage,
            clear() { calls.push('message'); pendingMessage = false; }
          },
          conversationReferenceContext: {
            getPending: () => pendingReference,
            clearPending() { calls.push('reference'); pendingReference = false; }
          }
        },
        resolver: {resolve: () => modalActive ? {
          handleEvent() { calls.push('modal'); modalActive = false; }
        } : null},
        clearTranscriptSelection: h.ui.interaction.clearSelection,
        interruptActiveShellCommand() { calls.push('shell'); return false; },
        interruptActiveTurn() { calls.push('turn'); return true; },
        render() { calls.push('render'); }
      })
    });
    const escape = () => controller.handleEvent({type: INPUT_EVENTS.ESCAPE});
    escape();
    h.routeSelection(handler, 'move', point);
    escape();
    h.routeSelection(handler, 'move', point);
    escape();
    h.routeSelection(handler, 'move', point);
    escape();
    h.routeSelection(handler, 'move', point);
    escape();
    assert.equal(h.pointerRouter.cancelDrag(), false);
    assert.equal(h.ui.interaction.clearSelection(), false);
    assert.deepEqual(calls, ['overlay', 'modal', 'message', 'render', 'reference', 'render', 'render']);
    await Promise.resolve();
    assert.deepEqual(copies, []);
    assert.deepEqual(h.calls.notices, []);

    h.routeSelection(handler, 'start', point);
    h.routeSelection(handler, 'move', {row: 8, column: 20});
    escape();
    assert.equal(h.pointerRouter.cancelDrag(), false);
    assert.deepEqual(copies, []);
    assert.deepEqual(calls, ['overlay', 'modal', 'message', 'render', 'reference', 'render', 'render', 'render']);
    escape();
    assert.deepEqual(calls, ['overlay', 'modal', 'message', 'render', 'reference', 'render', 'render', 'render', 'shell', 'turn']);
  } finally {
    clipboard.writeClipboardText = original;
  }
});

test('选区复制的异步结果只投递到发起时仍存在的会话', async () => {
  const original = clipboard.writeClipboardText;
  const pending = [];
  clipboard.writeClipboardText = (text) => new Promise((resolve) => pending.push({text, resolve}));
  try {
    const h = createFullscreenHarness();
    const {handlers, registry} = createRegistry();
    h.ui.interaction.registerPointerHandlers(registry);
    paint(h);
    const selection = handlers.get('transcript-selection');
    const copy = () => {
      h.routeSelection(selection, 'start', {row: 2, column: 1});
      h.routeSelection(selection, 'end', {row: 8, column: 79});
    };

    copy();
    assert.equal(pending.length, 1);
    h.state.sessionGeneration += 1;
    pending.shift().resolve({ok: true});
    await Promise.resolve();
    assert.deepEqual(h.calls.notices, []);

    copy();
    assert.equal(pending.length, 1);
    pending.shift().resolve({ok: true});
    await Promise.resolve();
    assert.equal(h.calls.notices[0].text, '已复制选区');

    copy();
    assert.equal(pending.length, 1);
    h.state.stopped = true;
    pending.shift().resolve({ok: true});
    await Promise.resolve();
    assert.equal(h.calls.notices.length, 1);
  } finally {
    clipboard.writeClipboardText = original;
  }
});

test('真实会话命令切换或新建时淘汰旧通知，失败和首次落盘不误清', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-notice-session-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const transcript = new TranscriptContext(createTranscriptStore({rootDir: path.join(root, 'store')}), () => root);
  const h = createFullscreenHarness({transcriptContext: transcript});
  let claim = false;
  const port = createTranscriptCommandPort({
    appContext: {
      transcriptContext: transcript,
      clearTranscriptRecords: () => transcript.clearRecords(),
      clearContextUsage() {},
      forkTranscriptSession: () => transcript.forkSession(),
      loadTranscriptSession: (id) => transcript.loadSession(id)
    },
    claimSession: () => claim,
    renderRecords() {},
    renderResizeRecovery() {}
  });
  const show = (text) => h.ui.notices.sink.show({level: 'info', text});
  const currentText = () => h.ui.notices.sink.getView()?.snapshot.text;

  show('空白会话');
  transcript.appendRecord({role: 'user', text: '首条消息'});
  const sourceId = transcript.getCurrentSessionId();
  assert.equal(currentText(), '空白会话');
  assert.equal(port.loadSession('missing'), 'failed');
  assert.equal(currentText(), '空白会话');
  claim = true;
  assert.equal(port.loadSession('already-open-in-another-tab'), 'claimed');
  assert.equal(currentText(), '空白会话');
  claim = false;

  assert.equal(port.forkSession().ok, true);
  assert.equal(currentText(), undefined);
  show('分支通知');
  assert.equal(port.loadSession(sourceId), 'loaded');
  assert.equal(currentText(), undefined);
  show('加载后通知');
  assert.equal(port.loadSession(sourceId), 'loaded');
  assert.equal(currentText(), '加载后通知');
  port.clear();
  assert.equal(currentText(), undefined);
  show('另一个空白会话');
  port.clear();
  assert.equal(currentText(), undefined);
});

test('fullscreen context 卡片由 ctx 段打开，任意弹出层点击关闭且不越过更高优先级消费者', () => {
  const usage = {usedTokens: 48000, contextWindow: 128000, source: 'provider', segments: []};
  const {state, ui} = createFullscreenHarness({usage});
  const {handlers, registry} = createRegistry();
  ui.interaction.registerPointerHandlers(registry);
  const routing = createRouting(ui.interaction.inputConsumers, state);
  const context = ui.interaction.inputConsumers[1];
  const contextId = context.id;

  // ctx 段只在有 provider usage 时可打开；快照走只读浮层端口。
  handlers.get('composer').handlePointer({kind: 'composer', control: 'context'}, 'activate');
  assert.strictEqual(routing.resolve(), context);
  assert.deepEqual(routing.getActivePopover(), {
    owner: context.id,
    snapshot: {kind: 'context-usage', title: '上下文占用', usage}
  });

  // 更高优先级提示接管：键盘交给模态，旧区域不可执行也未穿透。
  state.modalActive = true;
  state.activeConsumer = {id: 'user-question', isModal: true};
  assert.equal(routing.resolve().id, 'user-question');
  assert.equal(routing.getActivePopover(), null);
  const popoverHandler = routing.createPopoverPointerHandlers(() => true).find((handler) => handler.id === context.id);
  popoverHandler.handlePointer({kind: 'popover', action: 'dismiss'}, 'activate');
  assert.equal(popoverHandler.handleWheel, undefined);
  assert.equal(routing.resolve().id, 'user-question');

  // 回到普通输入态：只读卡片没有选项，任何弹出层点击都只表示关闭。
  state.modalActive = false;
  state.activeConsumer = null;
  assert.strictEqual(routing.resolve(), context);
  popoverHandler.handlePointer({kind: 'popover', action: 'dismiss'}, 'activate');
  assert.equal(routing.resolve(), null);
  assert.equal(context.id, contextId);

  // 没有 provider usage 时点击不进入输入链。
  state.usage = null;
  handlers.get('composer').handlePointer({kind: 'composer', control: 'context'}, 'activate');
  assert.equal(routing.resolve(), null);
});

test('关闭鼠标设置后旧状态栏和会话浮层区域不能执行业务动作，键盘仍可关闭', () => {
  const usage = {usedTokens: 1, contextWindow: 2, source: 'provider'};
  const harness = createFullscreenHarness({usage, candidates: [
    {sessionId: 'session-b', title: '另一会话', updatedAt: '2026-11-26T14:00:00.000Z'}
  ]});
  const {calls, state, ui} = harness;
  const routing = createRouting(ui.interaction.inputConsumers, state);
  state.popoverRouting = routing;
  const {handlers, registry} = createRegistry();
  ui.interaction.registerPointerHandlers(registry);
  const composer = handlers.get('composer');
  const context = ui.interaction.inputConsumers[1];

  composer.handlePointer({kind: 'composer', control: 'context'}, 'activate');
  assert.strictEqual(routing.resolve(), context);
  paint(harness);
  state.mouseEnabled = false;
  handlers.get(context.id).handlePointer({kind: 'popover', action: 'dismiss'}, 'activate');
  assert.strictEqual(routing.resolve(), context);
  routing.resolve().handleEvent({type: 'escape'});
  assert.equal(routing.resolve(), null);
  composer.handlePointer({kind: 'composer', control: 'session'}, 'activate');
  composer.handlePointer({kind: 'composer', control: 'scroll_bottom'}, 'activate');
  assert.equal(routing.resolve(), null);
  assert.equal(calls.toBottom, 0);

  state.mouseEnabled = true;
  composer.handlePointer({kind: 'composer', control: 'session'}, 'activate');
  const picker = routing.resolve();
  const selected = picker.getView().selectedIndex;
  paint(harness);
  state.mouseEnabled = false;
  handlers.get(picker.id).handlePointer({kind: 'popover', action: 'select', index: 1}, 'activate');
  handlers.get(picker.id).handleWheel({pane: 'popover'}, 'down');
  assert.strictEqual(routing.resolve(), picker);
  assert.equal(picker.getView().selectedIndex, selected);
  assert.deepEqual(calls.switched, []);
  assert.equal(calls.newSessions, 0);
  picker.handleEvent({type: 'escape'});
  assert.equal(routing.resolve(), null);
});

test('会话浮层必须实际绘制且未被标签遮挡，旧区域才能派发', () => {
  const usage = {usedTokens: 1, contextWindow: 2, source: 'provider'};
  const harness = createFullscreenHarness({usage});
  const {state, ui} = harness;
  const routing = createRouting(ui.interaction.inputConsumers, state);
  state.popoverRouting = routing;
  const {handlers, registry} = createRegistry();
  ui.interaction.registerPointerHandlers(registry);
  handlers.get('composer').handlePointer({kind: 'composer', control: 'context'}, 'activate');
  const context = ui.interaction.inputConsumers[1];
  const click = () => handlers.get(context.id).handlePointer({kind: 'popover', action: 'dismiss'}, 'activate');
  click(); // 快照存在但尚未绘制。
  assert.strictEqual(routing.resolve(), context);
  paint(harness);

  state.tabOverlay = {kind: 'close-confirm', reasons: ['运行中'], focusedAction: 'cancel-close'};
  click(); // 标签浮层刚打开，旧帧也不能执行。
  assert.strictEqual(routing.resolve(), context);
  paint(harness);
  state.tabOverlay = null;
  click(); // 标签浮层关闭后必须先重新画出会话浮层。
  assert.strictEqual(routing.resolve(), context);
  paint(harness);

  state.rows = 2;
  click(); // 终端几何改变时旧帧失效。
  assert.strictEqual(routing.resolve(), context);
  paint(harness);
  state.rows = 24;
  click(); // 空间不足的帧未画浮层，恢复尺寸后仍须重绘。
  assert.strictEqual(routing.resolve(), context);
  paint(harness);
  state.shouldPaint = false;
  click(); // 后台标签不能复用曾经的帧。
  assert.strictEqual(routing.resolve(), context);
  state.shouldPaint = true;
  click();
  assert.equal(routing.resolve(), null);
});

test('fullscreen 浮层接管固定优先级位置，被更高层接管时不可操作', () => {
  const candidates = [
    {sessionId: 'session-a', title: '当前对话', updatedAt: '2026-11-26T15:42:00.000Z'},
    {sessionId: 'session-b', title: '上一条对话', updatedAt: '2026-11-26T14:00:00.000Z'}
  ];
  const {calls, state, ui} = createFullscreenHarness({candidates});
  const {handlers, registry} = createRegistry();
  ui.interaction.registerPointerHandlers(registry);
  const routing = createRouting(ui.interaction.inputConsumers, state);

  // 状态栏会话标题是打开浮层的唯一入口，浮层与状态行浮层共用列表快照协议。
  handlers.get('composer').handlePointer({kind: 'composer', control: 'session'}, 'activate');
  assert.equal(routing.resolve().id, 'session-picker');
  assert.equal(routing.getActivePopover().snapshot.title, '切换会话');
  // 首行固定是新建动作行，其后才是会话行；快照下标与会话行偏移一位。
  assert.equal(routing.getActivePopover().snapshot.items[0].label, '＋ 新建会话');

  // 位置固定在更新提示之后：更低的更新 modal 与子 Agent 视图都不能越过它。
  state.autoUpdateActive = true;
  assert.equal(routing.resolve().id, 'auto-update');
  state.autoUpdateActive = false;
  state.subagentActive = true;
  assert.equal(routing.resolve().id, 'session-picker');
  state.subagentActive = false;

  // 更高优先级提示接管：键盘交给当前消费者，旧浮层区域的命中既不执行动作也不穿透到底层控件。
  state.modalActive = true;
  state.activeConsumer = {id: 'user-question', isModal: true};
  assert.equal(routing.resolve().id, 'user-question');
  assert.equal(routing.getActivePopover(), null);
  const rendersBeforeClick = calls.renders;
  const popoverHandler = routing.createPopoverPointerHandlers(() => true).find((handler) => handler.id === 'session-picker');
  popoverHandler.handlePointer({kind: 'popover', action: 'select', index: 2}, 'activate');
  popoverHandler.handlePointer({kind: 'popover', action: 'dismiss'}, 'activate');
  popoverHandler.handlePointer({kind: 'popover', action: 'select', index: 0}, 'activate');
  popoverHandler.handleWheel({pane: 'popover'}, 'down');
  handlers.get('composer').handlePointer({kind: 'composer', control: 'session'}, 'activate');
  assert.deepEqual(calls.switched, []);
  assert.equal(calls.newSessions, 0);
  assert.equal(calls.renders, rendersBeforeClick);

  // 回到普通输入态后浮层恢复可操作：会话行走组合根的切换事务，动作行走新建事务。
  state.modalActive = false;
  state.activeConsumer = null;
  routing.createPopoverPointerHandlers(() => true)
    .find((handler) => handler.id === 'session-picker')
    .handlePointer({kind: 'popover', action: 'select', index: 2}, 'activate');
  assert.deepEqual(calls.switched, ['session-b']);

  handlers.get('composer').handlePointer({kind: 'composer', control: 'session'}, 'activate');
  routing.createPopoverPointerHandlers(() => true)
    .find((handler) => handler.id === 'session-picker')
    .handlePointer({kind: 'popover', action: 'select', index: 0}, 'activate');
  assert.equal(calls.newSessions, 1);
  assert.deepEqual(calls.switched, ['session-b']);
});

test('目录段打开目录浮层，提交走工作目录端口并按运行态与 btw 视图门控', () => {
  const {calls, state, ui} = createFullscreenHarness();
  const {handlers, registry} = createRegistry();
  ui.interaction.registerPointerHandlers(registry);
  const routing = createRouting(ui.interaction.inputConsumers, state);
  state.popoverRouting = routing;
  const composer = handlers.get('composer');

  // 打开：浏览起点是当前工作目录，首行是动作行，焦点落在第一个子目录。
  composer.handlePointer({kind: 'composer', control: 'dir'}, 'activate');
  assert.equal(routing.resolve().id, 'dir-picker');
  assert.equal(routing.getActivePopover().snapshot.title, '选择目录 · /tmp/work');
  assert.deepEqual(routing.getActivePopover().snapshot.items, [
    {label: '切换到此目录'}, {label: '../'}, {label: 'alpha/'}, {label: 'beta/'}
  ]);
  assert.equal(routing.getActivePopover().snapshot.selectedIndex, 2);

  // 点击子目录只下钻：浏览路径变化，工作目录不动。
  routing.resolve().handlePointer({kind: 'popover', action: 'select', index: 2}, 'activate');
  assert.equal(routing.resolve().getView().title, '选择目录 · /tmp/work/alpha');
  assert.deepEqual(routing.resolve().getView().items, [
    {label: '切换到此目录'}, {label: '../'}, {label: 'deep/'}
  ]);
  assert.deepEqual(calls.workspaces, []);

  // 点击动作行才提交：工作目录事务由组合根执行，浮层关闭。
  routing.resolve().handlePointer({kind: 'popover', action: 'select', index: 0}, 'activate');
  assert.deepEqual(calls.workspaces, ['/tmp/work/alpha']);
  assert.equal(routing.resolve(), null);

  // 运行中点击只提示，不打开浮层、不打断回合。
  state.responding = true;
  composer.handlePointer({kind: 'composer', control: 'dir'}, 'activate');
  assert.equal(routing.resolve(), null);
  assert.equal(calls.notices.at(-1).text, '正在生成回答，稍后再切换目录');

  // btw 视图复用同一份 status line 投影，但不响应目录入口。
  state.responding = false;
  state.owner = 'btw';
  composer.handlePointer({kind: 'composer', control: 'dir'}, 'activate');
  assert.equal(routing.resolve(), null);
  state.owner = 'main';

  // 回到主会话后入口恢复可用。
  composer.handlePointer({kind: 'composer', control: 'dir'}, 'activate');
  assert.equal(routing.resolve().id, 'dir-picker');
});

test('运行过程点击只委托给活动主会话，忽略被阻止的旧帧', () => {
  const {ui, calls, state} = createFullscreenHarness();
  const {registry, handlers} = createRegistry();
  ui.interaction.registerPointerHandlers(registry);
  const click = handlers.get('transcript-fold');
  const target = {kind: 'transcript', action: 'toggle_collapse', key: '7:9'};
  click.handlePointer(target, 'hover');
  assert.equal(calls.toggled, undefined);
  click.handlePointer(target, 'activate');
  assert.equal(calls.toggled, target.key);
  for (const [name, value] of [['shouldPaint', false], ['mouseEnabled', false], ['owner', 'btw'], ['tabOverlay', {}]]) {
    const original = state[name];
    state[name] = value;
    click.handlePointer({...target, key: 'stale'}, 'activate');
    assert.equal(calls.toggled, target.key);
    state[name] = original;
  }
});
