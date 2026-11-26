const test = require('node:test');
const assert = require('node:assert/strict');

const { createTuiTheme } = require('../../src/config/theme-config');
const { createComposer } = require('../../src/input/composer');
const { DEFAULT_RENDER_PREFERENCES } = require('../../src/config/app-settings-config');
const { displayWidth, safeRenderWidth, stripAnsi } = require('../../src/render/layout');
const { createFullscreenAppRenderer } = require('../../src/render-fullscreen/app-renderer');
const { ActiveInputResolver } = require('../../src/app/active-input-resolver');
const { createPointerHandlerRegistry } = require('../../src/app/pointer/handler-registry');
const { PointerRouter } = require('../../src/app/pointer/pointer-router');
const { StatusLinePopoverController } = require('../../src/app/modal/status-line-popover-controller');
const { INPUT_EVENTS } = require('../../src/input/event-types');

const theme = createTuiTheme({});
const STATUS_LINE = { projectName: 'echo_tui', model: { kind: 'default', label: 'GPT-4o' }, mode: 'idle' };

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
    [{pane: 'transcript'}]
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

test('fullscreen renderer does not expose viewport wheel regions when mouse interaction is off', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const snapshot = renderer.renderInitial({
    bannerContext: { cwd: '/tmp/echo', nodeVersion: 'v20.0.0', appVersion: '1.5.8', terminalSize: { columns: 80, rows: 10 }, mode: 'current terminal' },
    ...createState({ rows: 10, mouseInteractionEnabled: false })
  });

  assert.deepEqual(snapshot.regions.filter((region) => region.space === 'screen'), []);
});

test('wheel events navigate the open popover across visible pages without scrolling the transcript', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output, {getActivePopover: () => controller.isActive() ? {owner: 'popover', snapshot: controller.getSnapshot()} : null});
  const state = createState({rows: 12});
  const registry = createPointerHandlerRegistry();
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
    if (target.pane === 'popover') controller.handleWheel(direction);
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
  assert.equal(controller.getSnapshot().selectedIndex, 0);

  for (let step = 0; step < visibleCount; step += 1) scroll('down', wheel.rowStart);
  assert.equal(controller.getSnapshot().selectedIndex, visibleCount);
  assert.equal(visibleIndices()[0], 1);
  assert.equal(snapshot.footerTopRow, footerTopRow);
  assert.deepEqual(submitted, []);
  assert.match(stripAnsi(output.writes.at(-1)), new RegExp(`▌ model-${visibleCount}`));

  controller.handleEvent({type: INPUT_EVENTS.SUBMIT});
  assert.deepEqual(submitted, [`m-${visibleCount}`]);
  assert.deepEqual(wheelRegions().map((region) => region.target.pane), ['transcript']);
});

test('clicking the model status segment immediately reopens the picker after selecting a model', () => {
  const renderer = createFullscreenAppRenderer(createOutput(), {getActivePopover: () => controller.isActive() ? {owner: 'popover', snapshot: controller.getSnapshot()} : null});
  const registry = createPointerHandlerRegistry();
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
      statusLine: {...STATUS_LINE, model: {kind: 'default', label: models[selectedIndex].model}},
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
  assert.equal(controller.getSnapshot()?.menu, 'model');
  assert.equal(controller.getSnapshot()?.selectedIndex, 1);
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
      isActive: () => true,
      handleEvent: () => true,
      popover: {
        getSnapshot: () => ({
          kind: 'status-line-picker', menu: 'model', selectedIndex: 0,
          items: Array.from({length: 12}, (_, index) => ({label: `picker-option-${index}`}))
        }),
        handleClick: (target) => calls.push(target.action),
        handleWheel: (direction) => calls.push(direction)
      }
    }
  ]);
  const renderer = createFullscreenAppRenderer(output, {getActivePopover() {
    reads += 1;
    return resolver.getActivePopover();
  }});
  const registry = createPointerHandlerRegistry();
  for (const handler of resolver.createPopoverPointerHandlers()) registry.register(handler);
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

test('fullscreen renderer keeps the scroll-bottom control visible but inert when mouse interaction is off', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState({ rows: 10, mouseInteractionEnabled: false });
  renderer.renderInitial({
    bannerContext: { cwd: '/tmp/echo', nodeVersion: 'v20.0.0', appVersion: '1.5.8', terminalSize: { columns: 80, rows: 10 }, mode: 'current terminal' },
    ...state
  });
  const records = Array.from({ length: 40 }, (_, index) => ({ role: 'user', text: `message-${index}` }));
  renderer.renderRecords({ records, ...state });
  const scrollFrame = renderer.scrollViewport('up');

  assert.ok(scrollFrame);
  assert.equal(stripAnsi(output.writes.join('')).includes('回到底部'), true);
  assert.equal(scrollFrame.regions.some((region) => region.owner === 'composer'), false);
});
