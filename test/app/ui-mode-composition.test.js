const assert = require('node:assert/strict');
const test = require('node:test');

const {FOOTER_TOP_PADDING_LINES, calculateCommandSurfaceMaxLines, calculateFooterMaxLines} = require('../../src/render/footer');
const {pageSurfaceBodyHeight} = require('../../src/render-fullscreen/pages');
const {MIN_TRANSCRIPT_ROWS} = require('../../src/render-fullscreen/frame-layout');
const {STATUS_SURFACE_MAX_ROWS} = require('../../src/render-fullscreen/footer/status-surface');
const {createActiveInputRouting} = require('../../src/app/active-input-resolver');
const {createInlineUi} = require('../../src/app/ui/inline');
const {createFullscreenUi} = require('../../src/app/ui/fullscreen');
const {FullscreenEffortCommandHandler} = require('../../src/commands/fullscreen/effort-command-handler');

const PAGE_SURFACE = {kind: 'usage'};
const FOOTER_SURFACE = {kind: 'info'};
const STATUS_SURFACE = {kind: 'status'};

/**
 * 装配 fullscreen 模式：renderer 走真实实现但只写内存流，共享回调只记录调用。
 * 输入仲裁、通知与视口都是真实对象，因此断言的是装配结果而不是替身行为。
 */
function createFullscreenHarness(options = {}) {
  const calls = {notices: [], newSessions: 0, renders: 0, scrolls: [], switched: [], toBottom: 0};
  const state = {
    activeConsumer: null,
    autoUpdateActive: false,
    candidates: options.candidates || [],
    popoverHandlers: [],
    subagentActive: false,
    modalActive: false,
    usage: options.usage || null
  };
  const ui = createFullscreenUi({
    appContext: {
      getContextUsage: () => state.usage,
      modelContext: {},
      transcriptContext: {
        getCurrentSessionId: () => 'session-a',
        listSessionSummaries: () => state.candidates
      },
      turnContext: {responding: false}
    },
    getActiveInput: () => ({
      createPopoverPointerHandlers: () => state.popoverHandlers,
      getActivePopover: () => null,
      resolve: () => state.activeConsumer
    }),
    notify: (notice) => calls.notices.push(notice),
    output: {write: () => true},
    render: () => { calls.renders += 1; },
    scrollTranscript: (direction, step) => {
      calls.scrolls.push({direction, step});
      return true;
    },
    scrollTranscriptToBottom: () => { calls.toBottom += 1; },
    subagentView: {isActive: () => state.subagentActive},
    switchSession: (sessionId) => calls.switched.push(sessionId),
    startNewSession: () => { calls.newSessions += 1; }
  });

  return {calls, state, ui};
}

/** 用真实 resolver 装配共享优先级，验证模式消费者被插在固定位置。 */
function createRouting(popoverConsumers, state) {
  return createActiveInputRouting({
    appContext: {
      conversationReferenceContext: {isPreparing: () => false},
      modelTuningContext: {isActive: () => false},
      getMcpBootstrapStatus: () => 'idle',
      handleModelTuningEvent: () => false,
      // 建议状态现在是独立 context，resolver 直接读它的三个能力。
      slashSuggestionContext: {
        getState: () => null,
        isVisible: () => false,
        handleEvent: () => false,
        handlePointer: () => false
      }
    },
    autoUpdate: {getSurface: () => null, handleEvent: () => true, hasActiveRequest: () => state.autoUpdateActive},
    cancelReferencePreparation() {},
    command: {getSurface: () => null, handleEvent: () => undefined, hasActiveSession: () => false},
    dispatchPendingMessage: async () => {},
    exit() {},
    filePicker: {getSurface: () => null, handleEvent: () => true, handlePointerEntry: () => false, hasActiveRequest: () => false},
    localSurface: {dismiss() {}, getSurface: () => null},
    popoverConsumers,
    render() {},
    subagentView: {handleEvent: () => true, isActive: () => state.subagentActive},
    toolApproval: {getSurface: () => null, handleEvent: () => true, handlePointerOption: () => false, hasActiveRequest: () => false},
    userQuestion: {
      getSurface: () => null,
      handleEvent: () => true,
      handlePointerOption: () => false,
      handlePointerTab: () => false,
      hasActiveRequest: () => state.modalActive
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

test('inline 装配只提供 inline 能力', () => {
  const ui = createInlineUi({output: {write: () => true}});

  assert.equal(ui.id, 'inline');
  assert.equal(ui.renderer.selection, undefined);
  assert.equal(ui.noticeSink, null);
  assert.deepEqual(ui.inputConsumers, []);
  assert.equal(ui.viewport, undefined);
  assert.equal(ui.exit.writeFinalNewline, true);
  // 默认命令表按引用沿用：inline 不做任何覆盖。
  const defaults = [{name: 'usage'}, {name: 'help'}];
  assert.equal(ui.selectCommandHandlers(defaults), defaults);

  assert.equal(ui.surfacePolicy.presentation(PAGE_SURFACE), 'surface');
  assert.equal(ui.surfacePolicy.presentation(FOOTER_SURFACE), 'surface');
  assert.equal(ui.surfacePolicy.bodyHeight(24, PAGE_SURFACE), calculateCommandSurfaceMaxLines(24, FOOTER_TOP_PADDING_LINES));
  assert.equal(ui.surfacePolicy.bodyHeight(36, FOOTER_SURFACE), calculateCommandSurfaceMaxLines(36, FOOTER_TOP_PADDING_LINES));
  assert.equal(ui.surfacePolicy.scrollMetrics, undefined);

  // 没有 fullscreen 专属交互：不注册任何指针 owner，Esc 也没有选区可清。
  const {handlers, registry} = createRegistry();
  ui.registerPointerHandlers(registry);
  assert.deepEqual([...handlers.keys()], []);
  assert.equal(ui.clearSelection(), false);
  ui.tickNotices(60_000);
  ui.stopInteractions();
});

test('fullscreen 装配提供专属交互、命令覆盖与页面预算', () => {
  const {ui, state} = createFullscreenHarness();

  assert.equal(ui.id, 'fullscreen');
  assert.equal(typeof ui.renderer.selection.hasSelection, 'function');
  assert.equal(ui.exit.writeFinalNewline, false);
  assert.notEqual(ui.noticeSink, null);
  assert.deepEqual(ui.inputConsumers.map((consumer) => consumer.id), ['status-line-popover', 'context-popover', 'session-picker']);

  // 呈现形态与可用高度都来自 fullscreen 自己的判定：页面用整屏主体，footer surface 让出会话窗口预留行。
  assert.equal(ui.surfacePolicy.presentation(PAGE_SURFACE), 'page');
  assert.equal(ui.surfacePolicy.presentation(FOOTER_SURFACE), 'surface');
  assert.equal(ui.surfacePolicy.bodyHeight(24, PAGE_SURFACE), pageSurfaceBodyHeight(PAGE_SURFACE, 24));
  assert.equal(ui.surfacePolicy.bodyHeight(24, FOOTER_SURFACE), calculateCommandSurfaceMaxLines(24, MIN_TRANSCRIPT_ROWS));
  assert.equal(ui.surfacePolicy.bodyHeight(24, STATUS_SURFACE), Math.min(STATUS_SURFACE_MAX_ROWS, calculateFooterMaxLines(24, MIN_TRANSCRIPT_ROWS)));
  assert.equal(typeof ui.surfacePolicy.scrollMetrics, 'function');
  const statusMetrics = ui.surfacePolicy.scrollMetrics({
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
  const selected = ui.selectCommandHandlers(defaults);
  assert.equal(selected[0], defaults[0]);
  assert.notEqual(selected[1], defaults[1]);
  assert.equal(selected[1].name, 'usage');
  assert.equal(selected[2] instanceof FullscreenEffortCommandHandler, true);

  // 专属指针处理只在 fullscreen 注册；浮层处理由 resolver 按消费者身份产出。
  state.popoverHandlers = [{id: 'session-picker'}];
  const {handlers, registry} = createRegistry();
  ui.registerPointerHandlers(registry);
  assert.deepEqual([...handlers.keys()], ['viewport', 'transcript-selection', 'composer', 'session-picker']);

  // 视口端口只是 renderer 的转发：没有可滚动内容时不产生新帧，协调器也就不会发布。
  assert.equal(ui.viewport.scroll('up'), null);
  assert.equal(ui.viewport.toBottom(), null);
  assert.equal(ui.clearSelection(), false);
});

test('fullscreen 输入被接管时冻结通知计时，回到普通输入态后继续', () => {
  const {ui, calls, state} = createFullscreenHarness();

  ui.noticeSink.show({level: 'success', text: '已复制选区'});
  assert.equal(calls.renders, 1);

  // 更高优先级消费者接管：驻留计时冻结在剩余时长上，不请求重绘。
  state.activeConsumer = {id: 'user-question'};
  ui.tickNotices(10_000);
  assert.equal(calls.renders, 1);

  // 回到普通输入态后剩余时长继续有效，到期时才请求一次重绘。
  state.activeConsumer = null;
  ui.tickNotices(2_800);
  assert.equal(calls.renders, 2);
});

test('fullscreen context 卡片由 ctx 段打开，任意弹出层点击关闭且不越过更高优先级消费者', () => {
  const usage = {usedTokens: 48000, contextWindow: 128000, source: 'provider', segments: []};
  const {ui, state} = createFullscreenHarness({usage});
  const {handlers, registry} = createRegistry();
  ui.registerPointerHandlers(registry);
  const routing = createRouting(ui.inputConsumers, state);

  // ctx 段只在有 provider usage 时可打开；快照走只读浮层端口。
  handlers.get('composer').handlePointer({kind: 'composer', control: 'context'}, 'activate');
  assert.equal(routing.resolve().id, 'context-popover');
  assert.deepEqual(routing.getActivePopover(), {
    owner: 'context-popover',
    snapshot: {kind: 'context-usage', title: '上下文占用', usage}
  });

  // 更高优先级提示接管：键盘交给模态，旧区域不可执行也未穿透。
  state.modalActive = true;
  state.activeConsumer = {id: 'user-question', isModal: true};
  assert.equal(routing.resolve().id, 'user-question');
  assert.equal(routing.getActivePopover(), null);
  const popoverHandler = routing.createPopoverPointerHandlers().find((handler) => handler.id === 'context-popover');
  popoverHandler.handlePointer({kind: 'popover', action: 'dismiss'}, 'activate');
  popoverHandler.handleWheel({pane: 'popover'}, 'down');
  assert.equal(routing.resolve().id, 'user-question');

  // 回到普通输入态：只读卡片没有选项，任何弹出层点击都只表示关闭。
  state.modalActive = false;
  state.activeConsumer = null;
  assert.equal(routing.resolve().id, 'context-popover');
  popoverHandler.handlePointer({kind: 'popover', action: 'dismiss'}, 'activate');
  assert.equal(routing.resolve(), null);

  // 没有 provider usage 时点击不进入输入链。
  state.usage = null;
  handlers.get('composer').handlePointer({kind: 'composer', control: 'context'}, 'activate');
  assert.equal(routing.resolve(), null);
});

test('fullscreen 浮层接管固定优先级位置，被更高层接管时不可操作', () => {
  const candidates = [
    {sessionId: 'session-a', title: '当前对话', updatedAt: '2026-11-26T15:42:00.000Z'},
    {sessionId: 'session-b', title: '上一条对话', updatedAt: '2026-11-26T14:00:00.000Z'}
  ];
  const {ui, calls, state} = createFullscreenHarness({candidates});
  const {handlers, registry} = createRegistry();
  ui.registerPointerHandlers(registry);
  const routing = createRouting(ui.inputConsumers, state);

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
  const popoverHandler = routing.createPopoverPointerHandlers().find((handler) => handler.id === 'session-picker');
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
  routing.createPopoverPointerHandlers()
    .find((handler) => handler.id === 'session-picker')
    .handlePointer({kind: 'popover', action: 'select', index: 2}, 'activate');
  assert.deepEqual(calls.switched, ['session-b']);

  handlers.get('composer').handlePointer({kind: 'composer', control: 'session'}, 'activate');
  routing.createPopoverPointerHandlers()
    .find((handler) => handler.id === 'session-picker')
    .handlePointer({kind: 'popover', action: 'select', index: 0}, 'activate');
  assert.equal(calls.newSessions, 1);
  assert.deepEqual(calls.switched, ['session-b']);
});
