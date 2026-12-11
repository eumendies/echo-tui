const test = require('node:test');
const assert = require('node:assert/strict');

const {createFullscreenCommandHandlers} = require('../../src/commands/fullscreen');
const {FullscreenUsageCommandHandler} = require('../../src/commands/fullscreen/usage-command-handler');
const {UsageCommandHandler} = require('../../src/commands/usage-command-handler');
const {INPUT_EVENTS} = require('../../src/input/event-types');
const {createTuiTheme} = require('../../src/config/theme-config');
const {createViewCommandPort} = require('../../src/app/command/view-command-port');
const {SurfaceViewStore} = require('../../src/app/command/surface-view-store');
const {calculateCommandSurfaceMaxLines} = require('../../src/render/footer');
const {isPageSurface, pageSurfaceBodyHeight} = require('../../src/render-fullscreen/pages');
const {MIN_TRANSCRIPT_ROWS} = require('../../src/render-fullscreen/frame-layout');
const {resolveUsagePageWindows, usagePageBodyHeight} = require('../../src/render/footer/usage-surface/page-windows');

const theme = createTuiTheme({});
const ROWS = 26;
const COLUMNS = 100;

function createDay(value) {
  return {
    localDay: `2026-06-${String(value).padStart(2, '0')}`,
    inputTokens: 100 + value,
    cacheReadInputTokens: 20,
    cacheCreationInputTokens: 5,
    uncachedInputTokens: 80 + value,
    outputTokens: 40 + value,
    totalTokens: 140 + value * 2,
    hitRate: 0.2,
    eventCount: 1
  };
}

function createModel(index) {
  return {
    providerType: 'openai',
    providerId: 'primary-openai',
    model: `model-${String(index + 1).padStart(2, '0')}`,
    inputTokens: 100,
    cacheReadInputTokens: 20,
    cacheCreationInputTokens: 0,
    uncachedInputTokens: 80,
    outputTokens: 20,
    totalTokens: 120,
    hitRate: 0.2,
    eventCount: 1,
    share: 0.03
  };
}

/**
 * 用真实视图端口 + 页面口径装配 host：这样窗口大小与上界都走生产推导，
 * 测试只替换账本数据与终端尺寸。
 */
function createHarness(options = {}) {
  const store = new SurfaceViewStore();
  const viewPort = createViewCommandPort({
    appContext: {renderContext: {terminal: {getSize: () => ({columns: COLUMNS, rows: ROWS})}, theme}},
    surfaceBodyHeight: (rows, surface) => (isPageSurface(surface.kind)
      ? pageSurfaceBodyHeight(surface, rows)
      : calculateCommandSurfaceMaxLines(rows, MIN_TRANSCRIPT_ROWS)),
    surfacePresentation: (surface) => (isPageSurface(surface.kind) ? 'page' : 'surface'),
    store
  });
  const calls = {closes: 0, dailyQueries: 0, modelUsageQueries: [], renders: 0, updates: 0};
  let activeSession = null;
  const host = {
    usage: {
      listDailyUsage() {
        calls.dailyQueries += 1;
        return (options.dailyUsage || []).map((day) => ({...day}));
      },
      listModelUsage(query) {
        calls.modelUsageQueries.push(query || {});
        return (options.modelUsage || []).map((model) => ({...model}));
      }
    },
    view: viewPort,
    session: {
      open(session) {
        activeSession = session;
      },
      update(patch) {
        activeSession = {...activeSession, ...patch};
        calls.updates += 1;
      },
      close() {
        activeSession = null;
        calls.closes += 1;
      },
      getActive() {
        return activeSession;
      }
    },
    ui: {
      render() {
        calls.renders += 1;
      }
    }
  };
  const handler = new FullscreenUsageCommandHandler();

  return {
    calls,
    handler,
    host,
    start(text = '/usage') {
      handler.start(text, host);
      return host.session.getActive();
    },
    session() {
      return host.session.getActive();
    },
    press(event) {
      handler.handleEvent(host.session.getActive(), event, host);
    }
  };
}

function pageWindows(surface, day) {
  return resolveUsagePageWindows({
    bodyHeight: usagePageBodyHeight(ROWS),
    dayCount: surface.dailyUsage.length,
    modelCount: surface.modelUsage.length,
    selectedDay: day,
    width: COLUMNS
  });
}

test('opening the page prefetches the latest day and starts on the date pane', () => {
  const dailyUsage = Array.from({length: 20}, (_value, index) => createDay(index + 1));
  const harness = createHarness({dailyUsage, modelUsage: [createModel(0)]});
  const session = harness.start();
  const windows = pageWindows(session.surface, dailyUsage[19]);

  assert.equal(session.surface.kind, 'usage');
  assert.equal(session.surface.view, 'daily');
  assert.equal(session.surface.title, 'Token 用量');
  assert.equal(session.surface.selectedIndex, 19);
  // 日期窗口停在含选中项的最末一页，模型窗口从首行开始。
  assert.equal(session.surface.offset, windows.dayMaxOffset);
  assert.equal(session.surface.modelOffset, 0);
  assert.deepEqual(harness.calls.modelUsageQueries, [{fromDay: '2026-06-20', toDay: '2026-06-20'}]);
});

test('drilling in only switches the active pane; the models are already loaded', () => {
  const dailyUsage = Array.from({length: 20}, (_value, index) => createDay(index + 1));
  const harness = createHarness({dailyUsage, modelUsage: [createModel(0)]});
  let session = harness.start();
  const offsetBefore = session.surface.offset;

  harness.press({type: INPUT_EVENTS.SUBMIT});
  session = harness.session();
  assert.equal(session.surface.view, 'dayModels');
  assert.equal(session.surface.offset, offsetBefore);
  assert.deepEqual(harness.calls.modelUsageQueries, [{fromDay: '2026-06-20', toDay: '2026-06-20'}]);

  // Tab / Shift+Tab 与 Enter/Esc 等价地换栏，且不产生账本查询。
  harness.press({type: INPUT_EVENTS.TAB});
  assert.equal(harness.session().surface.view, 'daily');
  harness.press({type: INPUT_EVENTS.SHIFT_TAB});
  assert.equal(harness.session().surface.view, 'dayModels');
  assert.equal(harness.calls.modelUsageQueries.length, 1);
});

test('the model pane pages with the page window and keeps the date selection', () => {
  const dailyUsage = Array.from({length: 20}, (_value, index) => createDay(index + 1));
  const modelUsage = Array.from({length: 30}, (_value, index) => createModel(index));
  const harness = createHarness({dailyUsage, modelUsage});
  let session = harness.start();
  const windows = pageWindows(session.surface, dailyUsage[19]);

  harness.press({type: INPUT_EVENTS.SUBMIT});
  harness.press({type: INPUT_EVENTS.PAGE_DOWN});
  session = harness.session();
  assert.equal(session.surface.modelOffset, windows.modelMaxOffset);
  assert.equal(session.surface.selectedIndex, 19);

  harness.press({type: INPUT_EVENTS.MOVE_END});
  assert.equal(harness.session().surface.modelOffset, windows.modelMaxOffset);

  harness.press({type: INPUT_EVENTS.MOVE_HOME});
  assert.equal(harness.session().surface.modelOffset, 0);

  // 回到日期栏保留模型窗口的阅读位置，再进模型栏仍停在原处。
  harness.press({type: INPUT_EVENTS.ESCAPE});
  assert.equal(harness.session().surface.view, 'daily');
  harness.press({type: INPUT_EVENTS.PAGE_DOWN});
  assert.equal(harness.session().surface.view, 'daily');
});

test('changing the date refreshes the models and resets the model window', () => {
  const dailyUsage = Array.from({length: 20}, (_value, index) => createDay(index + 1));
  const modelUsage = Array.from({length: 30}, (_value, index) => createModel(index));
  const harness = createHarness({dailyUsage, modelUsage});
  let session = harness.start();

  harness.press({type: INPUT_EVENTS.SUBMIT});
  harness.press({type: INPUT_EVENTS.PAGE_DOWN});
  assert.equal(harness.session().surface.modelOffset, pageWindows(session.surface, dailyUsage[19]).modelMaxOffset);

  harness.press({type: INPUT_EVENTS.ESCAPE});
  harness.press({type: INPUT_EVENTS.MOVE_UP});
  session = harness.session();
  assert.equal(session.surface.selectedIndex, 18);
  assert.equal(session.surface.modelOffset, 0);
  assert.deepEqual(harness.calls.modelUsageQueries.at(-1), {fromDay: '2026-06-19', toDay: '2026-06-19'});
});

test('clicking a visible date row selects it without drilling', () => {
  const dailyUsage = Array.from({length: 20}, (_value, index) => createDay(index + 1));
  const harness = createHarness({dailyUsage, modelUsage: [createModel(0)]});
  harness.start();
  const session = harness.session();

  // hover 只做视觉：点击未选中日期只切选中与模型栏。
  harness.handler.handlePointer(session, {kind: 'command_usage_day', id: '2026-06-05'}, true, harness.host);
  assert.equal(harness.session().surface.selectedIndex, 4);
  assert.equal(harness.session().surface.view, 'daily');

  // 再点同一行才下钻。
  harness.handler.handlePointer(harness.session(), {kind: 'command_usage_day', id: '2026-06-05'}, true, harness.host);
  assert.equal(harness.session().surface.selectedIndex, 4);
  assert.equal(harness.session().surface.view, 'dayModels');

  // 失效命中（账本已无该日）不改动选择，也不重绘。
  const updates = harness.calls.updates;
  harness.handler.handlePointer(harness.session(), {kind: 'command_usage_day', id: '2026-05-01'}, true, harness.host);
  assert.equal(harness.session().surface.selectedIndex, 4);
  assert.equal(harness.calls.updates, updates);
});

test('page clicks select the date first and drill only on the same row', () => {
  const dailyUsage = Array.from({length: 20}, (_value, index) => createDay(index + 1));
  const harness = createHarness({dailyUsage, modelUsage: [createModel(0)]});
  harness.start();
  const session = harness.session();
  assert.equal(session.surface.selectedIndex, 19);

  // 一级点击：选中另一天并刷新模型栏，视图留在日期列表。
  harness.handler.handlePointer(session, {kind: 'command_usage_day', id: '2026-06-05'}, true, harness.host);
  assert.equal(harness.session().surface.selectedIndex, 4);
  assert.equal(harness.session().surface.view, 'daily');

  // 二级点击：同一行再点，下钻到当日模型。
  harness.handler.handlePointer(harness.session(), {kind: 'command_usage_day', id: '2026-06-05'}, true, harness.host);
  assert.equal(harness.session().surface.view, 'dayModels');
  assert.equal(harness.session().surface.selectedIndex, 4);

  // 再次点击同一行：收起回日期视图。
  harness.handler.handlePointer(harness.session(), {kind: 'command_usage_day', id: '2026-06-05'}, true, harness.host);
  assert.equal(harness.session().surface.view, 'daily');
  assert.equal(harness.session().surface.selectedIndex, 4);
});

test('the date column wheel moves the selected day and refreshes its models', () => {
  const dailyUsage = Array.from({length: 20}, (_value, index) => createDay(index + 1));
  const harness = createHarness({dailyUsage, modelUsage: [createModel(0)]});
  harness.start();

  // 先进入模型栏，确认列表滚轮会把活动栏带回日期视图而不下钻。
  harness.press({type: INPUT_EVENTS.SUBMIT});
  assert.equal(harness.session().surface.view, 'dayModels');

  harness.handler.handleWheel(harness.session(), 'list', 'up', harness.host);
  const session = harness.session();
  assert.equal(session.surface.selectedIndex, 18);
  assert.equal(session.surface.view, 'daily');
  assert.equal(session.surface.modelOffset, 0);
  assert.deepEqual(harness.calls.modelUsageQueries.at(-1), {fromDay: '2026-06-19', toDay: '2026-06-19'});
});

test('the date column wheel is inert at the ledger boundary', () => {
  const dailyUsage = Array.from({length: 3}, (_value, index) => createDay(index + 1));
  const harness = createHarness({dailyUsage, modelUsage: [createModel(0)]});
  harness.start();

  // 向上滚到最早一天（每次移动都回到日期视图）。
  harness.handler.handleWheel(harness.session(), 'list', 'up', harness.host);
  harness.handler.handleWheel(harness.session(), 'list', 'up', harness.host);
  assert.equal(harness.session().surface.selectedIndex, 0);
  assert.equal(harness.session().surface.view, 'daily');

  // 下钻后再越过边界：不得切回日期视图，也不得写 session。
  harness.press({type: INPUT_EVENTS.SUBMIT});
  assert.equal(harness.session().surface.view, 'dayModels');
  const atBoundary = harness.session().data;

  harness.handler.handleWheel(harness.session(), 'list', 'up', harness.host);
  assert.equal(harness.session().surface.view, 'dayModels', '边界不切视图');
  assert.strictEqual(harness.session().data, atBoundary, '边界不写 session');
});

test('the wheel scrolls the model pane and takes the active pane with it', () => {
  const dailyUsage = Array.from({length: 20}, (_value, index) => createDay(index + 1));
  const modelUsage = Array.from({length: 30}, (_value, index) => createModel(index));
  const harness = createHarness({dailyUsage, modelUsage});
  harness.start();

  harness.handler.handleWheel(harness.session(), 'secondary', 'down', harness.host);
  assert.equal(harness.session().surface.view, 'dayModels');
  assert.equal(harness.session().surface.modelOffset, 1);
  assert.equal(harness.session().surface.selectedIndex, 19);

  harness.press({type: INPUT_EVENTS.MOVE_HOME});
  assert.equal(harness.session().surface.modelOffset, 0);
  // 已在首行且活动栏就是模型栏时，滚轮不再产生更新。
  const updates = harness.calls.updates;
  harness.handler.handleWheel(harness.session(), 'secondary', 'up', harness.host);
  assert.equal(harness.calls.updates, updates);
});

test('an empty ledger opens the shared unavailable info surface', () => {
  const harness = createHarness({dailyUsage: []});
  const session = harness.start();

  assert.equal(session.surface.kind, 'info');
  assert.match(session.surface.lines.join('\n'), /暂无 token usage/);
  harness.press({type: INPUT_EVENTS.SUBMIT});
  assert.equal(harness.calls.closes, 1);
});

test('q closes from either pane, Backspace returns, and EXIT is ignored', () => {
  const dailyUsage = Array.from({length: 5}, (_value, index) => createDay(index + 1));
  const harness = createHarness({dailyUsage, modelUsage: [createModel(0)]});
  harness.start();

  // 日期栏的 Backspace 不是「返回」，不该改变视图或关闭。
  harness.press({type: INPUT_EVENTS.BACKSPACE});
  assert.equal(harness.session().surface.view, 'daily');
  assert.equal(harness.calls.closes, 0);

  // 模型栏的 Backspace 与 Esc 等价：回到日期栏。
  harness.press({type: INPUT_EVENTS.SUBMIT});
  assert.equal(harness.session().surface.view, 'dayModels');
  harness.press({type: INPUT_EVENTS.BACKSPACE});
  assert.equal(harness.session().surface.view, 'daily');
  assert.equal(harness.calls.closes, 0);

  // EXIT（Ctrl+C / Ctrl+D）由 app 层处理，页面自己不关闭。
  harness.press({type: INPUT_EVENTS.EXIT});
  assert.equal(harness.calls.closes, 0);

  // q 在两栏都直接关闭。
  harness.press({type: INPUT_EVENTS.SUBMIT});
  harness.press({type: INPUT_EVENTS.TEXT, value: 'q'});
  assert.equal(harness.calls.closes, 1);

  harness.start();
  harness.press({type: INPUT_EVENTS.TEXT, value: 'q'});
  assert.equal(harness.calls.closes, 2);
});

test('the fullscreen handler set replaces only the commands whose interaction changed', () => {
  const shared = [new UsageCommandHandler(), {name: 'help', description: '帮助', match: () => false, start() {}}];
  const fullscreen = createFullscreenCommandHandlers(shared);

  assert.equal(fullscreen[1], shared[1]);
  assert.equal(fullscreen[0] instanceof FullscreenUsageCommandHandler, true);
  assert.equal(fullscreen[0].name, 'usage');
  assert.equal(fullscreen[0].description, '查看每日 token 用量与当日模型明细');
  assert.equal(fullscreen[0].allowDuringAssistantTurn, true);
  assert.equal(fullscreen[0].match('/usage'), true);
  assert.equal(fullscreen[0].match('/usage today'), false);
});
