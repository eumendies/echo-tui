const test = require('node:test');
const assert = require('node:assert/strict');

const { createTuiTheme } = require('../../src/config/theme-config');
const { createComposer } = require('../../src/input/composer');
const { DEFAULT_RENDER_PREFERENCES } = require('../../src/config/app-settings-config');
const { displayWidth, safeRenderWidth, stripAnsi } = require('../../src/render/layout');
const { createFullscreenAppRenderer } = require('../../src/render-fullscreen/app-renderer');
const { createFullscreenFramePainter } = require('../../src/render-fullscreen/frame-painter');
const { ActiveInputResolver } = require('../../src/app/active-input-resolver');
const { PointerHandlerRegistry } = require('../../src/app/pointer/handler-registry');
const { PointerRouter } = require('../../src/app/pointer/pointer-router');
const { StatusLinePopoverController } = require('../../src/app/fullscreen/ui-controller/status-line-popover-controller');
const { ContextPopoverController } = require('../../src/app/fullscreen/ui-controller/context-popover-controller');
const { INPUT_EVENTS } = require('../../src/input/event-types');
const { createSurfaceFixtures } = require('../fixtures/command-surfaces');

const theme = createTuiTheme({});
const STATUS_LINE = { projectName: 'echo_tui', model: { label: 'GPT-4o' }, mode: 'idle' };

function createOutput() {
  return {
    writes: [],
    write(chunk) {
      this.writes.push(String(chunk));
    }
  };
}

function createState(overrides = {}) {
  return {
    composer: createComposer('draft'),
    commandSurface: null,
    pending: null,
    working: null,
    statusLine: STATUS_LINE,
    theme,
    renderPreferences: DEFAULT_RENDER_PREFERENCES,
    mouseInteractionEnabled: true,
    rows: 24,
    width: 80,
    ...overrides
  };
}

// 从整段绘制序列里逐行还原「最后一次写出的行内容」，用于断言选区高亮落在哪一行。
function frameRows(writes) {
  const rows = new Map();
  for (const [, row, text] of writes.join('').matchAll(/\x1b\[(\d+);1H\x1b\[0m(.*?)\x1b\[K/g)) {
    rows.set(Number(row), text);
  }
  return rows;
}

// 选区底色来自主题，不硬编码调色板索引。
const selectionColor = theme.footer.colors.selectionBackground;
const SELECTION_BACKGROUND = selectionColor.kind === 'ansi256'
  ? `\x1b[48;5;${selectionColor.ansi256}m`
  : `\x1b[48;2;${selectionColor.value.join(';')}m`;

// 屏幕上当前带选区底色的行号：整帧绘制跳过未变行，累积映射等价于屏幕现状。
function selectionRows(writes) {
  const rows = frameRows(writes);
  return [...rows.keys()].filter((row) => rows.get(row).includes(SELECTION_BACKGROUND)).sort((left, right) => left - right);
}

function renderInFullscreen(renderer, state) {
  return renderer.renderInitial({
    bannerContext: { cwd: '/tmp/echo', nodeVersion: 'v20.0.0', appVersion: '1.5.8', terminalSize: { columns: state.width, rows: state.rows }, mode: 'current terminal' },
    ...state
  });
}

/** 屏幕现状文本：整帧差分只重写变化行，因此累积映射等价于屏幕内容。 */
function screenText(writes) {
  return [...frameRows(writes).values()].map((text) => stripAnsi(text).trimEnd()).join('\n');
}

/**
 * 装配两个渲染器与一个进程级绘制器：这正是多标签外壳的绘制形态，
 * 因此断言的是「两个渲染器的视图状态互不串台」而不是单个 renderer 的行为。
 */
function createTwins() {
  const output = createOutput();
  const painter = createFullscreenFramePainter(output);
  const state = createState({ rows: 16 });
  const rendererA = createFullscreenAppRenderer(output, { painter });
  const rendererB = createFullscreenAppRenderer(output, { painter });
  renderInFullscreen(rendererA, state);
  renderInFullscreen(rendererB, state);

  return { output, rendererA, rendererB, state };
}

test('fullscreen renderer paints exactly rows lines on the initial frame', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const snapshot = renderer.renderInitial({
    bannerContext: { cwd: '/tmp/echo', nodeVersion: 'v20.0.0', appVersion: '1.5.8', terminalSize: { columns: 80, rows: 10 }, mode: 'current terminal' },
    ...createState({ rows: 10 })
  });

  const sequence = output.writes.join('');
  // 初始帧逐行写出，10 行各一次行尾清理。
  assert.equal((sequence.match(/\x1b\[K/g) || []).length, 10);
  assert.ok(sequence.includes('echo_tui'));
  assert.ok(sequence.includes('draft'));
  // footer 坐标仍相对 footer，另附屏幕绝对原点供鼠标换算。
  assert.equal(typeof snapshot.footerCursorRow, 'number');
  assert.ok(snapshot.footerTopRow >= 1 && snapshot.footerTopRow <= 10);
  assert.ok(snapshot.footerTopRow + snapshot.footerCursorRow <= 10);
  assert.deepEqual(
    snapshot.regions.filter((region) => region.space === 'screen').map((region) => region.target),
    [{kind: 'transcript', action: 'select'}, {pane: 'transcript'}]
  );
});

test('fullscreen renderer repaints nothing when the state is unchanged', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState({ rows: 12 });
  renderer.renderInitial({
    bannerContext: { cwd: '/tmp/echo', nodeVersion: 'v20.0.0', appVersion: '1.5.8', terminalSize: { columns: 80, rows: 12 }, mode: 'current terminal' },
    ...state
  });
  const writesAfterInitial = output.writes.length;

  renderer.render(state);
  renderer.render(state);
  assert.equal(output.writes.length, writesAfterInitial);
});

test('fullscreen renderer appends records to the transcript window and keeps the frame height bounded', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState({ rows: 10 });
  renderer.renderInitial({
    bannerContext: { cwd: '/tmp/echo', nodeVersion: 'v20.0.0', appVersion: '1.5.8', terminalSize: { columns: 80, rows: 10 }, mode: 'current terminal' },
    ...state
  });

  renderer.renderRecords({
    records: [
      { role: 'user', text: 'first question' },
      { role: 'assistant', text: 'first answer' }
    ],
    ...state
  });

  const sequence = output.writes.join('');
  assert.ok(sequence.includes('first answer'));
  // 单次写入覆盖的行数不超过终端行数：帧恒为 rows，不会溢出到 scrollback。
  for (const write of output.writes) {
    assert.ok((write.match(/\x1b\[K/g) || []).length <= 10);
  }
  // 每次写入的行内容都是「reset + 内容 + EL」；逐行抽取后必须仍在安全宽度内。
  for (const [, line] of sequence.matchAll(/\x1b\[0m([^\x1b]*)\x1b\[K/g)) {
    assert.ok(displayWidth(line) <= safeRenderWidth(80), `line exceeds safe width: ${JSON.stringify(line)}`);
  }
});

test('fullscreen renderer scrolls the viewport and returns to follow mode', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState({ rows: 8 });
  renderer.renderInitial({
    bannerContext: { cwd: '/tmp/echo', nodeVersion: 'v20.0.0', appVersion: '1.5.8', terminalSize: { columns: 80, rows: 8 }, mode: 'current terminal' },
    ...state
  });
  const records = Array.from({ length: 40 }, (_, index) => ({ role: 'user', text: `message-${index}` }));
  const recordsFrame = renderer.renderRecords({ records, ...state });

  const writesBeforeScroll = output.writes.length;
  const scrollFrame = renderer.scrollViewport('up');
  // 滚动重绘同样产出新帧，路由层据此更新命中区域。
  assert.equal(scrollFrame.version, recordsFrame.version + 1);
  assert.ok(output.writes.length > writesBeforeScroll);

  // 一路滚回底部后恢复跟随，边界处不再产生写入。
  while (renderer.scrollViewport('down')) {
    // drain
  }
  const writesAtBottom = output.writes.length;
  assert.equal(renderer.scrollViewport('down'), null);
  assert.equal(output.writes.length, writesAtBottom);
});

test('transcript scrolling and selection ignore the UI mouse interaction setting', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const snapshot = renderer.renderInitial({
    bannerContext: { cwd: '/tmp/echo', nodeVersion: 'v20.0.0', appVersion: '1.5.8', terminalSize: { columns: 80, rows: 10 }, mode: 'current terminal' },
    ...createState({ rows: 10, mouseInteractionEnabled: false })
  });

  // 滚轮与拖选是基础能力：关闭设置只收走状态栏这类可选交互，其余区域照常产出。
  assert.deepEqual(
    snapshot.regions.map((region) => region.target),
    [{ kind: 'transcript', action: 'select' }, { pane: 'transcript' }]
  );
});

test('a floating notice keeps transcript regions, selection highlight and the cursor', () => {
  const output = createOutput();
  let notice = null;
  const renderer = createFullscreenAppRenderer(output, {getActivePopover() {
    return notice ? {owner: 'notice-popover', instance: 3, snapshot: notice} : null;
  }});
  const state = createState({rows: 20});
  renderer.renderInitial({bannerContext: {cwd: '/tmp', nodeVersion: 'v20', appVersion: '1', terminalSize: {columns: 80, rows: 20}, mode: 'x'}, ...state});
  renderer.renderRecords({records: Array.from({length: 12}, (_value, index) => ({role: 'assistant', text: `line ${index}`})), ...state});

  // 选中一段已提交文本，作为「通知不得抑制选区」的基线。
  const selection = renderer.selection;
  selection.beginSelection(2, 1);
  selection.endSelection(4, 5);
  const withSelection = renderer.render(state);
  const highlightedRow = frameRows(output.writes).get(3);
  assert.ok(highlightedRow.includes(SELECTION_BACKGROUND));

  notice = {kind: 'notice', level: 'success', text: '已复制 2 条消息', detail: '已写入剪贴板。'};
  const withNotice = renderer.render(state);

  // 通知只占卡片自身的点击区域，底层拖选区域与视口滚轮仍存在，输入光标保持可见。
  assert.deepEqual(
    withNotice.regions.filter((region) => region.owner === 'transcript-selection' || region.target.pane === 'transcript').length,
    withSelection.regions.filter((region) => region.owner === 'transcript-selection' || region.target.pane === 'transcript').length
  );
  assert.equal(withNotice.regions.some((region) => region.target.kind === 'popover'), false);
  assert.deepEqual(withNotice.regions.filter((region) => region.owner === 'notice-popover').map((region) => region.target), [
    {kind: 'notice', instance: 3}
  ]);

  // 选区高亮仍然绘制：卡片之外的行保持选中底色。
  const rows = frameRows(output.writes);
  assert.ok(rows.get(3).includes(SELECTION_BACKGROUND));
  assert.equal([...rows.values()].filter((line) => /draft/.test(stripAnsi(line))).length, 1);
  // 帧高始终等于终端行数，卡片不增删行。
  assert.equal(Math.max(...[...rows.keys()]), 20);
});

test('notice card captures clicks above transcript selection but leaves outside selection and wheel intact', () => {
  const popover = {owner: 'custom-notice', instance: 12, snapshot: {kind: 'notice', level: 'info', text: '卡片', detail: '说明'}};
  const renderer = createFullscreenAppRenderer(createOutput(), {getActivePopover: () => popover});
  const state = createState({rows: 20});
  const registry = new PointerHandlerRegistry();
  const calls = [];
  const router = new PointerRouter({registry, requestRender: () => calls.push('redraw'), terminal: {setMouseTracking() {}}});
  registry.register({id: 'custom-notice', handlePointer: (target, phase) => calls.push({target, phase})});
  registry.register({id: 'transcript-selection', handleSelection: (phase, point) => calls.push({phase, point})});
  registry.register({id: 'viewport', handleWheel: (target, direction) => calls.push({target, direction})});
  let frame = renderer.render(state);
  router.update(frame);
  const card = frame.regions.find((region) => region.owner === 'custom-notice');
  const selection = frame.regions.find((region) => region.owner === 'transcript-selection');
  assert.ok(frame.regions.indexOf(card) > frame.regions.indexOf(selection));
  const mouse = (phase, row, column, button = 'left') => router.handleEvent({type: INPUT_EVENTS.MOUSE, phase, button, row, column});

  // 包括留白在内的四角都命中通知；移动只改变内部身份，不派发 hover 或请求重绘。
  mouse('move', card.rowStart, card.columnStart, 'none');
  assert.deepEqual(calls, []);
  for (const [row, column] of [
    [card.rowStart, card.columnStart], [card.rowStart, card.columnEnd],
    [card.rowEnd, card.columnStart], [card.rowEnd, card.columnEnd]
  ]) {
    mouse('down', row, column);
    mouse('up', row, column);
  }
  assert.deepEqual(calls, Array.from({length: 4}, () => ({target: {kind: 'notice', instance: 12}, phase: 'activate'})));
  calls.length = 0;

  router.handleEvent({type: INPUT_EVENTS.MOUSE_WHEEL, direction: 'down', row: card.rowStart, column: card.columnStart});
  assert.deepEqual(calls, [{target: {pane: 'transcript'}, direction: 'down'}]);
  calls.length = 0;

  // 卡片上方、左侧和安全渲染末列之外仍属于会话拖选区。
  for (const [row, column] of [
    [card.rowStart - 1, card.columnStart],
    [card.rowStart, card.columnStart - 1],
    [card.rowStart, card.columnEnd + 1]
  ]) {
    mouse('down', row, column);
    mouse('up', row, column);
    assert.deepEqual(calls.splice(0), [
      {phase: 'start', point: {row, column}},
      {phase: 'end', point: {row, column}}
    ]);
  }

  // 拖拽从卡片外开始后由选区 owner 持有，经过和释放在卡片上也不能派发通知点击。
  mouse('down', card.rowStart, card.columnStart - 1);
  mouse('move', card.rowStart, card.columnStart, 'left');
  mouse('up', card.rowEnd, card.columnEnd);
  assert.deepEqual(calls.splice(0), [
    {phase: 'start', point: {row: card.rowStart, column: card.columnStart - 1}},
    {phase: 'move', point: {row: card.rowStart, column: card.columnStart}},
    {phase: 'end', point: {row: card.rowEnd, column: card.columnEnd}}
  ]);

  // 关掉可选鼠标交互后卡片内部也回到拖选，滚轮不受影响。
  frame = renderer.render({...state, mouseInteractionEnabled: false});
  router.update(frame);
  assert.equal(frame.regions.some((region) => region.owner === 'custom-notice'), false);
  mouse('down', card.rowStart, card.columnStart);
  mouse('up', card.rowStart, card.columnStart);
  router.handleEvent({type: INPUT_EVENTS.MOUSE_WHEEL, direction: 'up', row: card.rowStart, column: card.columnStart});
  assert.deepEqual(calls, [
    {phase: 'start', point: {row: card.rowStart, column: card.columnStart}},
    {phase: 'end', point: {row: card.rowStart, column: card.columnStart}},
    {target: {pane: 'transcript'}, direction: 'up'}
  ]);
  router.dispose();
});

test('notice pointer identity changes with the instance even when its geometry is unchanged', () => {
  let instance = 1;
  const renderer = createFullscreenAppRenderer(createOutput(), {getActivePopover: () => ({
    owner: 'custom-notice', instance, snapshot: {kind: 'notice', level: 'info', text: '相同内容'}
  })});
  const registry = new PointerHandlerRegistry();
  const calls = [];
  registry.register({id: 'custom-notice', handlePointer: (target, phase) => calls.push({target, phase})});
  const router = new PointerRouter({registry, terminal: {setMouseTracking() {}}});
  const state = createState({rows: 20});
  const frame = renderer.render(state);
  router.update(frame);
  const card = frame.regions.find((region) => region.owner === 'custom-notice');
  const mouse = {type: INPUT_EVENTS.MOUSE, phase: 'move', button: 'none', row: card.rowStart, column: card.columnStart};
  router.handleEvent(mouse);
  assert.equal(router.hoveredRegionKey(), 'custom-notice:notice:1');

  instance = 2;
  router.update(renderer.render(state));
  // 高亮按最后一次坐标重新命中：同一位置的新实例直接接管身份。
  assert.equal(router.hoveredRegionKey(), 'custom-notice:notice:2');
  router.handleEvent(mouse);
  assert.equal(router.hoveredRegionKey(), 'custom-notice:notice:2');
  router.handleEvent({...mouse, phase: 'down', button: 'left'});
  assert.deepEqual(calls, [{target: {kind: 'notice', instance: 2}, phase: 'activate'}]);
  router.dispose();
});

test('exclusive tab overlay still masks the transcript and footer above a pending notice', () => {
  const popover = {owner: 'custom-notice', instance: 13, snapshot: {kind: 'notice', level: 'info', text: '隐藏通知'}};
  const renderer = createFullscreenAppRenderer(createOutput(), {getActivePopover: () => popover});
  const state = createState({
    rows: 20,
    tabOverlay: {kind: 'close-confirm', reasons: ['未保存'], focusedAction: 'cancel-close'}
  });
  const frame = renderer.render(state);
  const registry = new PointerHandlerRegistry();
  const calls = [];
  registry.register({id: 'tab-bar', handlePointer: (target) => calls.push(target)});
  registry.register({id: 'transcript-selection', handleSelection: () => assert.fail('独占浮层不得穿透拖选')});
  registry.register({id: 'viewport', handleWheel: () => assert.fail('独占浮层不得穿透滚轮')});
  registry.register({id: 'custom-notice', handlePointer: () => assert.fail('标签浮层应遮住通知')});
  registry.register({id: 'composer', handlePointer: () => assert.fail('浮层遮罩应优先于 footer')});
  const router = new PointerRouter({registry, terminal: {setMouseTracking() {}}});
  router.update(frame);

  assert.equal(frame.regions.some((region) => ['custom-notice', 'transcript-selection', 'viewport'].includes(region.owner)), false);
  for (const row of [2, frame.footerTopRow]) {
    router.handleEvent({type: INPUT_EVENTS.MOUSE, phase: 'down', button: 'left', row, column: 1});
    router.handleEvent({type: INPUT_EVENTS.MOUSE_WHEEL, direction: 'down', row, column: 1});
  }
  assert.deepEqual(calls, [{kind: 'tab', action: 'dismiss'}, {kind: 'tab', action: 'dismiss'}]);
  router.dispose();
});

test('paint feedback is emitted after successful paint including unchanged frames, but never for background frames', () => {
  const events = [];
  const output = {write() {events.push('write');}};
  const notice = {owner: 'notice-popover', instance: 44, snapshot: {kind: 'notice', level: 'success', text: '可见通知'}};
  let active = false;
  let reads = 0;
  const renderer = createFullscreenAppRenderer(output, {
    getActivePopover() {reads += 1; return notice;},
    shouldPaint: () => active,
    onPopoverPainted: (popover) => events.push(popover)
  });
  const state = createState({rows: 20});

  assert.equal(renderInFullscreen(renderer, state), null);
  assert.equal(renderer.render(state), null);
  assert.equal(reads, 0);
  assert.deepEqual(events, []);

  active = true;
  const first = renderer.render(state);
  assert.ok(first);
  assert.equal(reads, 1);
  assert.deepEqual(events, ['write', notice]);
  assert.strictEqual(events[1], notice);

  // 完全相同的帧没有字节输出，但 painter 成功返回后仍应回报。
  renderer.render(state);
  assert.equal(reads, 2);
  assert.deepEqual(events, ['write', notice, notice]);

  active = false;
  assert.equal(renderer.render(state), null);
  assert.equal(reads, 2);
  assert.deepEqual(events, ['write', notice, notice]);
});

test('paint feedback reports only the actual session popover after layout gates and tab precedence', () => {
  const notice = {owner: 'notice-popover', instance: 4, snapshot: {kind: 'notice', level: 'info', text: '测试通知'}};
  const menu = {owner: 'status-line-popover', snapshot: {kind: 'list-picker', title: '模型', items: [{label: '模型一'}], selectedIndex: 0}};
  const emptyMenu = {...menu, snapshot: {...menu.snapshot, items: []}};
  const tabList = {kind: 'tab-list', items: [{id: '1', title: '当前', active: true, running: false, unread: false, waiting: false}], selectedIndex: 0};
  const fixtures = createSurfaceFixtures();
  const seen = [];
  let candidate = notice;
  const renderer = createFullscreenAppRenderer(createOutput(), {
    getActivePopover: () => candidate,
    onPopoverPainted: (popover) => seen.push(popover)
  });
  const state = createState({rows: 20});
  const cases = [
    ['notice', notice, state, notice],
    ['mouse disabled still paints', notice, {...state, mouseInteractionEnabled: false}, notice],
    ['notice too narrow', notice, {...state, width: 6}, null],
    ['notice too short', notice, {...state, rows: 1}, null],
    ['exclusive footer', notice, {...state, commandSurface: fixtures.effort[0]}, null],
    ['page', notice, {...state, commandSurface: fixtures.confirm[0]}, null],
    ['tab over session', notice, {...state, tabOverlay: tabList}, null],
    ['tab over session on page', notice, {...state, tabOverlay: tabList, commandSurface: fixtures.confirm[0]}, null],
    // 标签菜单本身太窄而未画时，也不能把可画的通知当作已绘制。
    ['undrawable tab still blocks notice', notice, {...state, width: 12, tabOverlay: tabList}, null],
    ['menu', menu, state, menu],
    ['empty menu', emptyMenu, state, null],
    ['menu hidden by command surface', menu, {...state, commandSurface: fixtures.info[0]}, null],
    ['no popover', null, state, null]
  ];

  for (const [label, current, frameState, expected] of cases) {
    candidate = current;
    const before = seen.length;
    assert.ok(renderer.render(frameState), label);
    assert.equal(seen.length, before + 1, label);
    assert.strictEqual(seen.at(-1), expected, label);
  }
});

test('paint feedback retains the rendered popover if the candidate changes during output', () => {
  const first = {owner: 'notice-popover', instance: 1, snapshot: {kind: 'notice', level: 'info', text: '第一条'}};
  const second = {owner: 'notice-popover', instance: 2, snapshot: {kind: 'notice', level: 'info', text: '第二条'}};
  let candidate = first;
  let reads = 0;
  const seen = [];
  const output = {write() {candidate = second;}};
  const renderer = createFullscreenAppRenderer(output, {
    getActivePopover() {reads += 1; return candidate;},
    onPopoverPainted: (popover) => seen.push(popover)
  });

  renderer.render(createState());
  assert.equal(reads, 1);
  assert.strictEqual(seen[0], first);
  renderer.render(createState());
  assert.equal(reads, 2);
  assert.strictEqual(seen[1], second);
});

test('every renderer paint path reports its actual popover, including viewport scrolling', () => {
  const notice = {owner: 'notice-popover', instance: 9, snapshot: {kind: 'notice', level: 'info', text: '绘制'}};
  const seen = [];
  const renderer = createFullscreenAppRenderer(createOutput(), {getActivePopover: () => notice, onPopoverPainted: (value) => seen.push(value)});
  const state = createState({rows: 10});
  const bannerContext = {cwd: '/tmp', nodeVersion: 'v20', appVersion: '1', terminalSize: {columns: 80, rows: 10}, mode: 'x'};
  const records = Array.from({length: 25}, (_value, index) => ({role: 'user', text: `record ${index}`}));

  renderer.renderInitial({bannerContext, ...state});
  renderer.renderRecords({records, ...state});
  renderer.render(state);
  renderer.renderDestructive({bannerContext, records, ...state});
  assert.ok(renderer.scrollViewport('up'));
  assert.ok(renderer.scrollViewportToBottom());
  assert.equal(renderer.scrollViewportToBottom(), null);
  assert.equal(seen.length, 6);
  assert.ok(seen.every((value) => value === notice));
});

test('paint feedback is not emitted when terminal output throws', () => {
  const error = new Error('write failed');
  const output = {write() {throw error;}};
  const seen = [];
  const notice = {owner: 'notice-popover', instance: 1, snapshot: {kind: 'notice', level: 'info', text: '绘制'}};
  const renderer = createFullscreenAppRenderer(output, {getActivePopover: () => notice, onPopoverPainted: (value) => seen.push(value)});

  assert.throws(() => renderer.render(createState()), (caught) => caught === error);
  assert.deepEqual(seen, []);
});

test('wheel events navigate the open popover across visible pages without scrolling the transcript', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output, {getActivePopover: () => controller.isActive() ? {owner: 'popover', snapshot: controller.getView()} : null});
  const state = createState({rows: 12});
  const registry = new PointerHandlerRegistry();
  const router = new PointerRouter({registry, terminal: {setMouseTracking() {}}});
  const models = Array.from({length: 12}, (_, index) => ({id: `m-${index}`, model: `model-${index}`}));
  let snapshot;
  const submitted = [];
  const controller = new StatusLinePopoverController({
    modelContext: {
      createModelCommandInfo: () => ({models, selectedIndex: 0}),
      selectModel: (id) => {submitted.push(id); return {ok: true};}
    },
    onChange() {
      snapshot = renderer.render(state);
      router.update(snapshot);
    },
    onError: assert.fail
  });
  registry.register({id: 'popover', handleWheel(target, direction) {
    if (target.pane === 'popover') controller.handleWheel(target, direction);
  }});
  registry.register({id: 'viewport', handleWheel() {assert.fail('popover must not scroll transcript');}});
  const wheelRegions = () => snapshot.regions.filter((region) => region.kind === 'wheel');
  const visibleIndices = () => snapshot.regions.filter((region) => region.target.action === 'select').map((region) => region.target.index);

  controller.open('model');
  assert.deepEqual(wheelRegions().map((region) => region.target.pane), ['popover']);
  const [wheel] = wheelRegions();
  const visibleCount = visibleIndices().length;
  const footerTopRow = snapshot.footerTopRow;
  const scroll = (direction, row, column = 1) => router.handleEvent({type: INPUT_EVENTS.MOUSE_WHEEL, direction, row, column});
  scroll('down', wheel.rowStart - 1);
  scroll('down', wheel.rowEnd + 1);
  scroll('down', wheel.rowStart, wheel.columnEnd + 1);
  assert.equal(controller.getView().selectedIndex, 0);

  for (let step = 0; step < visibleCount; step += 1) scroll('down', wheel.rowStart);
  assert.equal(controller.getView().selectedIndex, visibleCount);
  assert.equal(visibleIndices()[0], 1);
  assert.equal(snapshot.footerTopRow, footerTopRow);
  assert.deepEqual(submitted, []);
  assert.match(stripAnsi(output.writes.at(-1)), new RegExp(`▌ model-${visibleCount}`));

  controller.handleEvent({type: INPUT_EVENTS.SUBMIT});
  assert.deepEqual(submitted, [`m-${visibleCount}`]);
  assert.deepEqual(wheelRegions().map((region) => region.target.pane), ['transcript']);
});

test('clicking the model status segment immediately reopens the picker after selecting a model', () => {
  const renderer = createFullscreenAppRenderer(createOutput(), {getActivePopover: () => controller.isActive() ? {owner: 'popover', snapshot: controller.getView()} : null});
  const registry = new PointerHandlerRegistry();
  const models = [{id: 'first', model: 'GPT-4o'}, {id: 'second', model: 'Another model'}];
  let selectedIndex = 0;
  let snapshot;
  const router = new PointerRouter({registry, requestRender: render, terminal: {setMouseTracking() {}}});
  const controller = new StatusLinePopoverController({
    modelContext: {
      createModelCommandInfo: () => ({models, selectedIndex}),
      selectModel(id) {
        selectedIndex = models.findIndex((model) => model.id === id);
        return {ok: true};
      }
    },
    onChange: render,
    onError: assert.fail
  });

  function render() {
    snapshot = renderer.render(createState({
      statusLine: {...STATUS_LINE, model: {label: models[selectedIndex].model}},
      hoveredRegionId: router.hoveredRegionKey()
    }));
    router.update(snapshot);
  }

  registry.register({id: 'composer', handlePointer(target, phase) {
    if (phase === 'activate' && target.control === 'model') controller.open('model');
  }});
  registry.register({id: 'popover', handlePointer(target, phase) {
    if (phase === 'activate' && target.action === 'select') controller.activate(target.index);
  }});
  const click = (region) => {
    assert.ok(region);
    const row = region.rowStart + (region.space === 'footer' ? snapshot.footerTopRow : 0);
    router.handleEvent({type: INPUT_EVENTS.MOUSE, phase: 'down', button: 'left', row, column: region.columnStart});
  };
  const modelSegment = () => snapshot.regions.find((region) => region.target.control === 'model');

  render();
  click(modelSegment());
  click(snapshot.regions.find((region) => region.target.action === 'select' && region.target.index === 1));
  assert.equal(selectedIndex, 1);
  assert.equal(controller.isActive(), false);

  // 不发送移动事件，也不补一次重绘：选项消失触发的嵌套重绘必须保留最新命中坐标。
  click(modelSegment());
  assert.equal(controller.getView()?.title, '选择模型');
  assert.equal(controller.getView()?.selectedIndex, 1);
});

test('clicking the ctx segment opens the read-only card and any click on it closes it', () => {
  const output = createOutput();
  const usage = {
    usedTokens: 48000,
    contextWindow: 128000,
    source: 'provider',
    segments: [{ category: 'messages', tokens: 48000 }]
  };
  const registry = new PointerHandlerRegistry();
  let snapshot;
  const controller = new ContextPopoverController({ getUsage: () => usage, onChange: render });
  const renderer = createFullscreenAppRenderer(output, {
    getActivePopover() {
      const card = controller.getView();
      return card ? { owner: 'context-popover', snapshot: card } : null;
    }
  });
  const router = new PointerRouter({ registry, requestRender: render, terminal: { setMouseTracking() {} } });

  function render() {
    snapshot = renderer.render(createState({
      statusLine: { ...STATUS_LINE, contextUsage: { usedTokens: 48000, contextWindow: 128000 } },
      hoveredRegionId: router.hoveredRegionKey()
    }));
    router.update(snapshot);
  }

  registry.register({ id: 'composer', handlePointer(target, phase) {
    if (phase === 'activate' && target.control === 'context') controller.open();
  } });
  registry.register({ id: 'context-popover', handlePointer(_target, phase) {
    if (phase === 'activate') controller.close();
  } });
  const click = (region) => {
    assert.ok(region);
    const row = region.rowStart + (region.space === 'footer' ? snapshot.footerTopRow : 0);
    router.handleEvent({ type: INPUT_EVENTS.MOUSE, phase: 'down', button: 'left', row, column: region.columnStart });
  };
  const ctxRegion = () => snapshot.regions.find((region) => region.target.kind === 'composer' && region.target.control === 'context');
  const cardRegion = () => snapshot.regions.find((region) => region.owner === 'context-popover');

  render();
  assert.ok(ctxRegion());
  assert.equal(cardRegion(), undefined);

  click(ctxRegion());
  assert.equal(controller.isActive(), true);
  assert.match(stripAnsi(output.writes.at(-1)), /上下文占用/);
  // 遮挡型：遮罩排在 footer 控件之后，倒序命中时优先，点击因此不会落到底层控件。
  assert.deepEqual(cardRegion().target, { kind: 'popover', action: 'dismiss' });
  const dismissIndex = snapshot.regions.indexOf(cardRegion());
  const lastComposerIndex = snapshot.regions.map((region) => region.target.kind).lastIndexOf('composer');
  assert.ok(dismissIndex > lastComposerIndex);

  click(cardRegion());
  assert.equal(controller.isActive(), false);
  assert.equal(cardRegion(), undefined);
  assert.ok(ctxRegion());
});

test('fullscreen reads one active popover per frame and a modal blocks stale popover clicks and wheel events', () => {
  let modalActive = false;
  let reads = 0;
  const calls = [];
  const output = createOutput();
  const state = createState({rows: 12});
  const resolver = new ActiveInputResolver([
    {id: 'approval', isActive: () => modalActive, handleEvent: () => true, isModal: true},
    {
      id: 'status-line-popover',
      viewKind: 'popover',
      isActive: () => true,
      handleEvent: () => true,
      getView: () => ({
        kind: 'list-picker', title: '选择模型', selectedIndex: 0,
        items: Array.from({length: 12}, (_, index) => ({label: `picker-option-${index}`}))
      }),
      handlePointer: (target) => calls.push(target.action),
      handleWheel: (_target, direction) => calls.push(direction)
    }
  ]);
  const renderer = createFullscreenAppRenderer(output, {getActivePopover() {
    reads += 1;
    return resolver.getActivePopover();
  }});
  const registry = new PointerHandlerRegistry();
  for (const handler of resolver.createPopoverPointerHandlers(() => true)) registry.register(handler);
  registry.register({id: 'composer', handlePointer() {assert.fail('stale popover clicks must not fall through');}});
  const router = new PointerRouter({registry, terminal: {setMouseTracking() {}}});
  const visible = renderer.render(state);
  router.update(visible);
  assert.equal(reads, 1);
  const option = visible.regions.find(({owner, target}) => owner === 'status-line-popover' && target.action === 'select');
  const wheel = visible.regions.find(({owner, kind}) => owner === 'status-line-popover' && kind === 'wheel');
  assert.match(stripAnsi(output.writes.at(-1)), /picker-option-0/);
  const click = (row, column) => router.handleEvent({type: INPUT_EVENTS.MOUSE, phase: 'down', button: 'left', row, column});
  const scroll = () => router.handleEvent({type: INPUT_EVENTS.MOUSE_WHEEL, direction: 'down', row: wheel.rowStart, column: wheel.columnStart});
  click(option.rowStart, option.columnStart);
  scroll();
  assert.deepEqual(calls, ['select', 'down']);

  modalActive = true;
  click(option.rowStart, option.columnStart);
  const model = visible.regions.find(({target}) => target.control === 'model');
  click(visible.footerTopRow + model.rowStart, model.columnStart);
  scroll();
  assert.deepEqual(calls, ['select', 'down']);
  const covered = renderer.render(state);
  assert.equal(reads, 2);
  assert.ok(covered.regions.every(({owner}) => owner !== 'status-line-popover'));

  modalActive = false;
  assert.ok(renderer.render(state).regions.some(({owner}) => owner === 'status-line-popover'));
  assert.equal(reads, 3);
});

test('fullscreen popover pointer and wheel rejections reach the real pointer router', async () => {
  const handled = [];
  const pending = [];
  const rejectLater = (kind) => {
    const promise = new Promise((_resolve, reject) => setImmediate(() => reject(new Error(kind))));
    const catchError = promise.catch.bind(promise);
    promise.catch = (handler) => {
      handled.push(kind);
      return catchError(handler);
    };
    pending.push(promise);
    return promise;
  };
  const controller = {
    id: 'async-popover', viewKind: 'popover', isActive: () => true, handleEvent: () => true,
    getView: () => ({
      kind: 'list-picker', title: '异步菜单', selectedIndex: 0,
      items: Array.from({length: 12}, (_, index) => ({label: `option-${index}`}))
    }),
    handlePointer: () => rejectLater('click'),
    handleWheel: () => rejectLater('wheel')
  };
  const resolver = new ActiveInputResolver([controller]);
  const registry = new PointerHandlerRegistry();
  for (const handler of resolver.createPopoverPointerHandlers(() => true)) registry.register(handler);
  const router = new PointerRouter({registry, terminal: {setMouseTracking() {}}});
  const renderer = createFullscreenAppRenderer(createOutput(), {getActivePopover: () => resolver.getActivePopover()});
  const frame = renderer.render(createState({rows: 12}));
  router.update(frame);
  const option = frame.regions.find(({owner, target}) => owner === controller.id && target.action === 'select');
  const wheel = frame.regions.find(({owner, kind}) => owner === controller.id && kind === 'wheel');
  assert.ok(option);
  assert.ok(wheel);
  router.handleEvent({type: INPUT_EVENTS.MOUSE, phase: 'down', button: 'left', row: option.rowStart, column: option.columnStart});
  router.handleEvent({type: INPUT_EVENTS.MOUSE_WHEEL, direction: 'down', row: wheel.rowStart, column: wheel.columnStart});
  const results = await Promise.allSettled(pending);
  assert.deepEqual(results.map(({status}) => status), ['rejected', 'rejected']);
  assert.deepEqual(handled, ['click', 'wheel']);
  router.dispose();
});

test('fullscreen renderer swaps the footer spacer for the scroll-bottom control while scrolled back', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState({ rows: 10 });
  renderer.renderInitial({
    bannerContext: { cwd: '/tmp/echo', nodeVersion: 'v20.0.0', appVersion: '1.5.8', terminalSize: { columns: 80, rows: 10 }, mode: 'current terminal' },
    ...state
  });
  const records = Array.from({ length: 40 }, (_, index) => ({ role: 'user', text: `message-${index}` }));
  const followFrame = renderer.renderRecords({ records, ...state });
  const slotRegions = (frame) => frame.regions.filter(
    (region) => region.target.kind === 'composer' && region.target.control === 'scroll_bottom'
  );

  assert.deepEqual(slotRegions(followFrame), []);
  assert.equal(stripAnsi(output.writes.join('')).includes('回到底部'), false);

  const scrollFrame = renderer.scrollViewport('up');
  const composerRegions = slotRegions(scrollFrame);
  assert.deepEqual(composerRegions.map((region) => region.target), [{ kind: 'composer', control: 'scroll_bottom' }]);
  assert.equal(composerRegions[0].hover, 'highlight');
  assert.equal(stripAnsi(output.writes.join('')).includes('回到底部'), true);

  const bottomFrame = renderer.scrollViewportToBottom();
  assert.ok(bottomFrame);
  assert.deepEqual(slotRegions(bottomFrame), []);
  // 已在跟随态：不重绘也不发布新帧。
  assert.equal(renderer.scrollViewportToBottom(), null);
});

test('the scroll-bottom control is hidden when mouse interaction is off', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState({ rows: 10, mouseInteractionEnabled: false });
  renderer.renderInitial({
    bannerContext: { cwd: '/tmp/echo', nodeVersion: 'v20.0.0', appVersion: '1.5.8', terminalSize: { columns: 80, rows: 10 }, mode: 'current terminal' },
    ...state
  });
  const records = Array.from({ length: 40 }, (_, index) => ({ role: 'user', text: `message-${index}` }));
  renderer.renderRecords({ records, ...state });
  // 滚轮不受设置限制，仍然可以进入回看态。
  const scrollFrame = renderer.scrollViewport('up');

  assert.ok(scrollFrame);
  // 但「回到底部」是可点击控件，按设置整体隐藏。
  assert.equal(stripAnsi(output.writes.join('')).includes('回到底部'), false);
  assert.equal(scrollFrame.regions.some((region) => region.target.kind === 'composer'), false);
});

test('fullscreen selection copies the dragged row and highlights exactly that row', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState({ rows: 12 });
  renderInFullscreen(renderer, state);
  const records = Array.from({ length: 20 }, (_, index) => ({ role: 'user', text: `message-${index}` }));
  const snapshot = renderer.renderRecords({ records, ...state });

  const windowRows = snapshot.regions.find((region) => region.target.action === 'select').rowEnd;
  const rows = frameRows(output.writes);
  const targetRow = [...rows.keys()].find((row) => row <= windowRows && stripAnsi(rows.get(row)).includes('message-19'));
  assert.ok(targetRow);
  const expected = stripAnsi(rows.get(targetRow)).trimEnd();

  renderer.selection.beginSelection(targetRow, 1);
  // 按下只是定位锚点：单击本身不构成可复制的选区。
  assert.equal(renderer.selection.hasSelection(), false);
  // 列号超出宽度时钳制到窗口最后一列，复制整行。
  assert.equal(renderer.selection.endSelection(targetRow, 200), expected);
  assert.equal(renderer.selection.hasSelection(), true);

  renderer.render(state);
  const painted = frameRows(output.writes).get(targetRow);
  assert.ok(painted.includes(SELECTION_BACKGROUND));
  // 高亮只加背景，不改动文本与行尾。
  assert.equal(stripAnsi(painted).trimEnd(), expected);
});

test('fullscreen selection copies hyperlink text without OSC sequences', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState({rows: 12});
  renderInFullscreen(renderer, state);
  const snapshot = renderer.renderRecords({
    records: [{role: 'assistant', text: 'see [docs](https://example.com/docs) now'}],
    ...state
  });

  const windowRows = snapshot.regions.find((region) => region.target.action === 'select').rowEnd;
  const rows = frameRows(output.writes);
  const targetRow = [...rows.keys()].find((row) => row <= windowRows && stripAnsi(rows.get(row)).includes('docs (https://example.com/docs)'));
  assert.ok(targetRow);
  assert.ok(rows.get(targetRow).includes('\x1b]8;;https://example.com/docs\x1b\\'));

  const expected = stripAnsi(rows.get(targetRow)).trimEnd();
  renderer.selection.beginSelection(targetRow, 1);
  const copied = renderer.selection.endSelection(targetRow, 200);

  assert.equal(copied, expected);
  assert.ok(!copied.includes('\x1b]8;'));
});

test('fullscreen selection keeps covering the same text after scrolling back', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState({ rows: 20 });
  const initial = renderInFullscreen(renderer, state);
  renderer.renderRecords({ records: Array.from({ length: 40 }, (_, index) => ({ role: 'user', text: `message-${index}` })), ...state });
  const windowRows = initial.regions.find((region) => region.target.action === 'select').rowEnd;
  const rows = frameRows(output.writes);
  // 选一条离窗口底部至少 4 行的消息行：向上滚 3 行后它仍留在窗口内。
  // 只选非空行：空行滚动后内容不变，整帧 diff 不会重写它。
  const targetRow = [...rows.keys()]
    .filter((row) => row <= windowRows - 4 && /message-\d+/.test(stripAnsi(rows.get(row))))
    .pop();
  assert.ok(targetRow);
  const expected = stripAnsi(rows.get(targetRow)).trimEnd();

  renderer.selection.beginSelection(targetRow, 1);
  renderer.selection.endSelection(targetRow, 200);
  renderer.render(state);

  assert.ok(renderer.scrollViewport('up'));
  const moved = [...frameRows(output.writes).entries()].filter(([, text]) => stripAnsi(text).trimEnd() === expected);
  // 选区绑定缓冲行：视口上移 3 行后同一段文本下移 3 行，高亮跟着它走。
  assert.equal(moved.length, 1);
  assert.equal(moved[0][0], targetRow + 3);
  assert.ok(moved[0][1].includes(SELECTION_BACKGROUND));
  assert.equal(renderer.selection.hasSelection(), true);
});

test('fullscreen selection cannot start inside the streaming pending tail', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState({
    rows: 10,
    pending: { kind: 'streaming', text: Array.from({ length: 12 }, (_, index) => `pending-${index}`).join('\n') }
  });
  const snapshot = renderInFullscreen(renderer, state);
  const windowRows = snapshot.regions.find((region) => region.target.action === 'select').rowEnd;
  assert.ok(windowRows > 0);

  // 窗口已被未提交尾部占满：按下不建立锚点，松开也没有可复制内容。
  renderer.selection.beginSelection(2, 1);
  assert.equal(renderer.selection.hasSelection(), false);
  assert.equal(renderer.selection.endSelection(windowRows, 20), null);
  assert.equal(frameRows(output.writes).get(2).includes(SELECTION_BACKGROUND), false);
});

test('fullscreen selection is hidden while an overlay is open and restored with it', () => {
  const output = createOutput();
  let popoverActive = false;
  const renderer = createFullscreenAppRenderer(output, {getActivePopover: () => popoverActive ? {
    owner: 'status-line-popover',
    snapshot: { kind: 'list-picker', title: '选择模型', selectedIndex: 0, items: [{ label: 'picker-option' }] }
  } : null});
  const state = createState({ rows: 14 });
  renderInFullscreen(renderer, state);
  renderer.renderRecords({ records: Array.from({ length: 20 }, (_, index) => ({ role: 'user', text: `message-${index}` })), ...state });
  renderer.selection.beginSelection(2, 1);
  renderer.selection.endSelection(2, 200);
  // 只检查本帧新写出的行：面板自身的选中项也用同一个主题背景色。
  let marked = output.writes.length;
  renderer.render(state);
  assert.ok((frameRows(output.writes.slice(marked)).get(2) ?? '').includes(SELECTION_BACKGROUND));

  popoverActive = true;
  marked = output.writes.length;
  const coveredFrame = renderer.render(state);
  assert.ok(coveredFrame.regions.some((region) => region.owner === 'status-line-popover'));
  // 浮层打开：窗口行按原样重绘，选区高亮全部撤掉。
  assert.equal((frameRows(output.writes.slice(marked)).get(2) ?? '').includes(SELECTION_BACKGROUND), false);

  popoverActive = false;
  marked = output.writes.length;
  renderer.render(state);
  assert.ok((frameRows(output.writes.slice(marked)).get(2) ?? '').includes(SELECTION_BACKGROUND));
});

test('destructive rebuild clears the selection so stale buffer lines cannot be copied', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState({ rows: 12 });
  const bannerContext = { cwd: '/tmp/echo', nodeVersion: 'v20.0.0', appVersion: '1.5.8', terminalSize: { columns: 80, rows: 12 }, mode: 'current terminal' };
  renderInFullscreen(renderer, state);
  const records = Array.from({ length: 10 }, (_, index) => ({ role: 'user', text: `message-${index}` }));
  renderer.renderRecords({ records, ...state });
  renderer.selection.beginSelection(2, 1);
  renderer.selection.endSelection(2, 200);
  assert.equal(renderer.selection.hasSelection(), true);

  renderer.renderDestructive({ bannerContext, records, ...state });
  assert.equal(renderer.selection.hasSelection(), false);
  assert.equal(frameRows(output.writes).get(2).includes(SELECTION_BACKGROUND), false);
});

test('scrolling while the pointer is outside re-clamps the selection head to the new edge', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState({ rows: 16 });
  const initial = renderInFullscreen(renderer, state);
  renderer.renderRecords({ records: Array.from({ length: 40 }, (_, index) => ({ role: 'user', text: `message-${index}` })), ...state });
  const hitArea = initial.regions.find((region) => region.target.action === 'select');
  const windowRows = hitArea.rowEnd;
  // 会话窗口的屏幕现状：整帧差分只重写变化行，因此累积映射等价于屏幕内容。
  const windowContent = () => [...frameRows(output.writes)]
    .filter(([row]) => row >= hitArea.rowStart && row <= hitArea.rowEnd)
    .map(([, text]) => text);

  // 从窗口底部拖到顶部之外：选区覆盖整个窗口。
  renderer.selection.beginSelection(windowRows, 1);
  assert.equal(renderer.selection.updateSelection(0, 1), 'up');
  renderer.render(state);
  const before = windowContent();
  assert.equal(selectionRows(output.writes)[0], hitArea.rowStart);

  // 自动滚动一行：新的窗口首行此前在窗口之外，未参与选区；重钳制后它必须被选中。
  assert.ok(renderer.scrollViewport('up', 1));
  assert.notDeepEqual(windowContent(), before);
  assert.equal(selectionRows(output.writes)[0], hitArea.rowStart);
});

test('selection stops following the window once the drag is released', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState({ rows: 16 });
  const initial = renderInFullscreen(renderer, state);
  renderer.renderRecords({ records: Array.from({ length: 40 }, (_, index) => ({ role: 'user', text: `message-${index}` })), ...state });
  const windowRows = initial.regions.find((region) => region.target.action === 'select').rowEnd;

  renderer.selection.beginSelection(windowRows, 1);
  renderer.selection.updateSelection(0, 1);
  const copied = renderer.selection.endSelection(0, 1);
  assert.ok(copied.split('\n').length > 1);

  renderer.render(state);
  assert.equal(selectionRows(output.writes)[0], 2);
  assert.ok(renderer.scrollViewport('up', 1));

  // 释放后高亮仍按缓冲行跟随文本，整体下移一行，但不再把头部拉到新的窗口首行。
  assert.equal(selectionRows(output.writes)[0], 3);
});

test('两个渲染器共用一个整帧绘制器且内容互不串台', () => {
  const { output, rendererA, rendererB, state } = createTwins();

  rendererA.renderRecords({ records: [{ role: 'user', text: 'alpha-question' }], ...state });
  rendererB.renderRecords({ records: [{ role: 'user', text: 'beta-question' }], ...state });

  let screen = screenText(output.writes);
  assert.ok(screen.includes('beta-question'));
  assert.equal(screen.includes('alpha-question'), false);

  // 切回 A 只是用 A 自己的视图再画一帧完整帧，不重放任何 records。
  const writesBefore = output.writes.length;
  rendererA.render(state);
  assert.ok(output.writes.length > writesBefore);
  screen = screenText(output.writes);
  assert.ok(screen.includes('alpha-question'));
  assert.equal(screen.includes('beta-question'), false);
});

test('每个渲染器独立保留视口偏移', () => {
  const { output, rendererA, rendererB, state } = createTwins();
  const records = Array.from({ length: 40 }, (_value, index) => ({ role: 'user', text: `message-${index}` }));
  rendererA.renderRecords({ records, ...state });
  rendererB.renderRecords({ records, ...state });

  // A 回看历史，B 仍在跟随尾部：回看槽位只属于 A 的视图。
  assert.ok(rendererA.scrollViewport('up'));
  assert.equal(screenText(output.writes).includes('回到底部'), true);

  rendererB.render(state);
  assert.equal(screenText(output.writes).includes('回到底部'), false);

  rendererA.render(state);
  assert.equal(screenText(output.writes).includes('回到底部'), true);
  // 回到跟随态同样是每个渲染器各自的决定。
  assert.ok(rendererA.scrollViewportToBottom());
  assert.equal(screenText(output.writes).includes('回到底部'), false);
});
