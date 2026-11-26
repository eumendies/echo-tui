const assert = require('node:assert/strict');
const test = require('node:test');

const {createPointerHandlerRegistry} = require('../../src/app/pointer/handler-registry');
const {PointerRouter} = require('../../src/app/pointer/pointer-router');
const {INPUT_EVENTS} = require('../../src/input/event-types');

function mouse(phase, row, column, button = 'left') {
  return {type: INPUT_EVENTS.MOUSE, phase, row, column, button, shift: false, alt: false, ctrl: false};
}

function wheel(direction, row, column) {
  return {type: INPUT_EVENTS.MOUSE_WHEEL, direction, row, column};
}

function commandRegion(owner, index = 2, overrides = {}) {
  return {
    kind: 'click',
    space: 'footer',
    owner,
    target: {kind: 'command', target: {kind: 'choice_option', index, inlineInput: false}},
    rowStart: 1,
    rowEnd: 1,
    columnStart: 1,
    columnEnd: 20,
    hover: 'select',
    ...overrides
  };
}

function footerWheelRegion(owner, overrides = {}) {
  return {
    kind: 'wheel',
    space: 'footer',
    owner,
    target: {pane: 'secondary'},
    rowStart: 1,
    rowEnd: 3,
    columnStart: 16,
    columnEnd: 30,
    ...overrides
  };
}

function composerRegion(overrides = {}) {
  return {
    kind: 'click',
    space: 'footer',
    owner: 'composer',
    target: {kind: 'composer', control: 'scroll_bottom'},
    rowStart: 0,
    rowEnd: 0,
    columnStart: 10,
    columnEnd: 20,
    hover: 'highlight',
    ...overrides
  };
}

function frame(overrides = {}) {
  return {
    version: 1,
    footerCursorRow: 3,
    footerCursorColumn: 0,
    footerTopStable: false,
    regions: [],
    ...overrides
  };
}

function viewportWheelRegion(overrides = {}) {
  return {
    kind: 'wheel',
    space: 'screen',
    owner: 'viewport',
    target: {pane: 'transcript'},
    rowStart: 1,
    rowEnd: 5,
    columnStart: 1,
    columnEnd: 80,
    ...overrides
  };
}

function transcriptSelectRegion(overrides = {}) {
  return {
    kind: 'click',
    space: 'screen',
    owner: 'transcript-selection',
    target: {kind: 'transcript', action: 'select'},
    rowStart: 1,
    rowEnd: 5,
    columnStart: 1,
    columnEnd: 80,
    ...overrides
  };
}

function createHarness(options = {}) {
  const calls = [];
  const terminal = {
    mouse: [],
    setMouseTracking(mode) { this.mouse.push(mode); },
    requestCursorPosition() { calls.push('cpr'); return options.cursorPositionAvailable !== false; }
  };
  const registry = createPointerHandlerRegistry();
  const router = new PointerRouter({
    registry,
    requestRender: () => calls.push('render'),
    terminal
  });

  return {calls, registry, router, terminal};
}

test('PointerRouter calibrates once, deduplicates hover, and routes a click to its owner', () => {
  const {calls, registry, router, terminal} = createHarness();
  registry.register({
    id: 'session-1',
    handlePointer(target, phase) {
      calls.push(`${phase}:${target.kind}:${target.target.index}`);
    }
  });

  router.update(frame({regions: [commandRegion('session-1')]}));
  // 校准前不命中 footer 区域。
  router.handleEvent(mouse('down', 10, 4));
  assert.deepEqual(calls, ['cpr']);

  router.handleEvent({type: INPUT_EVENTS.CURSOR_POSITION, row: 12, column: 1});
  router.handleEvent(mouse('move', 10, 4, 'other'));
  router.handleEvent(mouse('move', 10, 4, 'other'));
  router.handleEvent(mouse('down', 10, 4));

  assert.deepEqual(calls, ['cpr', 'hover:command:2', 'activate:command:2']);
  assert.deepEqual(terminal.mouse, ['move']);
});

test('PointerRouter reuses calibration only for position-stable redraws', () => {
  const {calls, registry, router} = createHarness();
  const dispatched = [];
  registry.register({id: 'session-1', handlePointer(target, phase) { dispatched.push(`${phase}:${target.target.index}`); }});

  router.update(frame({regions: [commandRegion('session-1')]}));
  router.handleEvent({type: INPUT_EVENTS.CURSOR_POSITION, row: 12, column: 1});
  router.handleEvent(mouse('down', 10, 4));

  // 原位重绘复用校准：不再请求 CPR。
  router.update(frame({version: 2, footerTopStable: true, regions: [commandRegion('session-1')]}));
  router.handleEvent(mouse('down', 10, 4));

  assert.equal(calls.filter((call) => call === 'cpr').length, 1);
  assert.deepEqual(dispatched, ['activate:2', 'activate:2']);

  // 位置可能变化的重绘重新请求定位。
  router.update(frame({version: 3, regions: [commandRegion('session-1')]}));
  assert.equal(calls.filter((call) => call === 'cpr').length, 2);
});

test('PointerRouter trusts the absolute footer origin and skips cursor position queries', () => {
  const {calls, registry, router} = createHarness();
  registry.register({id: 'session-1', handlePointer(target, phase) { calls.push(`${phase}:${target.target.index}`); }});

  router.update(frame({footerTopRow: 8, regions: [commandRegion('session-1')]}));
  router.handleEvent(mouse('down', 9, 4));

  assert.deepEqual(calls, ['activate:2']);
  assert.equal(calls.includes('cpr'), false);
});

test('PointerRouter ignores regions whose owner has no handler and disables tracking', () => {
  const {router, terminal} = createHarness();
  router.update(frame({regions: [commandRegion('orphan')]}));

  assert.deepEqual(terminal.mouse, ['off']);
  assert.equal(router.hoveredRegionKey(), null);
});

test('PointerRouter disables tracking when the interactive regions disappear', () => {
  const {registry, router, terminal} = createHarness();
  registry.register({id: 'session-1', handlePointer() {}});

  router.update(frame({regions: [commandRegion('session-1')]}));
  router.update(frame({version: 2}));

  assert.deepEqual(terminal.mouse, ['move', 'off']);
});

test('PointerRouter derives basic wheel reporting when only wheel regions remain', () => {
  const {registry, router, terminal} = createHarness();
  registry.register({id: 'viewport', handleWheel() {}});

  router.update(frame({regions: [viewportWheelRegion()]}));

  assert.deepEqual(terminal.mouse, ['buttons']);
});

test('PointerRouter routes screen wheel regions without any footer calibration', () => {
  const {calls, registry, router} = createHarness();
  registry.register({id: 'viewport', handleWheel(target, direction) { calls.push(`screen:${direction}`); }});

  // 只有屏幕绝对区域：没有 footer 可校准，也不该请求定位。
  router.update(frame({regions: [viewportWheelRegion()]}));
  router.handleEvent(wheel('up', 3, 5));

  assert.deepEqual(calls, ['screen:up']);
  assert.equal(calls.includes('cpr'), false);
});

test('PointerRouter keeps footer wheel regions unreachable until calibration matches the frame', () => {
  const {calls, registry, router} = createHarness({cursorPositionAvailable: false});
  registry.register({id: 'session-1', handleWheel(target, direction) { calls.push(`footer:${direction}`); }});
  registry.register({id: 'viewport', handleWheel(target, direction) { calls.push(`screen:${direction}`); }});

  router.update(frame({regions: [footerWheelRegion('session-1'), viewportWheelRegion({rowEnd: 1})]}));

  // 定位缺失时 footer 滚轮不可命中，屏幕绝对区域仍可命中。
  router.handleEvent(wheel('up', 2, 20));
  router.handleEvent(wheel('down', 1, 5));

  // 只为 footer 区域请求过一次定位，且没有 footer 派发。
  assert.deepEqual(calls, ['cpr', 'screen:down']);
});

test('PointerRouter routes wheel to footer regions before screen regions', () => {
  const {calls, registry, router} = createHarness();
  registry.register({
    id: 'session-1',
    handleWheel(target, direction) { calls.push(`footer:${direction}`); }
  });
  registry.register({
    id: 'viewport',
    handleWheel(target, direction) { calls.push(`screen:${direction}`); }
  });

  router.update(frame({
    footerTopRow: 10,
    regions: [footerWheelRegion('session-1'), viewportWheelRegion({rowEnd: 9})]
  }));

  router.handleEvent(wheel('up', 11, 20));
  router.handleEvent(wheel('down', 5, 5));
  // 都未命中：消费但不派发。
  router.handleEvent(wheel('down', 40, 5));

  assert.deepEqual(calls, ['footer:up', 'screen:down']);
});

test('PointerRouter treats highlight hover as visual-only and requests a repaint', () => {
  const {calls, registry, router} = createHarness();
  let dispatched = 0;
  registry.register({id: 'composer', handlePointer() { dispatched += 1; }});

  router.update(frame({
    footerTopRow: 5,
    regions: [composerRegion({rowStart: 1, rowEnd: 1})]
  }));

  router.handleEvent(mouse('move', 6, 12, 'other'));
  assert.equal(dispatched, 0);
  assert.equal(calls.includes('render'), true);
  assert.equal(router.hoveredRegionKey(), 'composer:composer:scroll_bottom');

  // 同一区域重复移动不重复请求重绘。
  const renders = calls.filter((call) => call === 'render').length;
  router.handleEvent(mouse('move', 6, 12, 'other'));
  assert.equal(calls.filter((call) => call === 'render').length, renders);

  // 离开后再次请求重绘以取消高亮。
  router.handleEvent(mouse('move', 1, 1, 'other'));
  assert.equal(router.hoveredRegionKey(), null);
  assert.equal(calls.filter((call) => call === 'render').length, renders + 1);
});

test('PointerRouter repaints when hover leaves a highlight region for a select region', () => {
  const {calls, registry, router} = createHarness();
  registry.register({id: 'composer', handlePointer() { calls.push('composer'); }});
  // 目标处理器存在、但这次 hover 自己不重绘：离开高亮的那一帧不能被 select 派发吞掉。
  registry.register({id: 'session-1', handlePointer() { calls.push('select'); }});

  router.update(frame({
    footerTopRow: 5,
    regions: [
      composerRegion(),
      commandRegion('session-1')
    ]
  }));

  router.handleEvent(mouse('move', 5, 12, 'other'));
  router.handleEvent(mouse('move', 6, 4, 'other'));

  assert.deepEqual(calls, ['render', 'select', 'render']);
  assert.equal(router.hoveredRegionKey(), 'session-1:command:choice_option:2');
});

test('PointerRouter dispatches the scroll-bottom activation and leaves hover to a repaint', () => {
  const {calls, registry, router} = createHarness();
  registry.register({id: 'composer', handlePointer(target, phase) { calls.push(`${phase}:${target.control}`); }});

  router.update(frame({
    footerTopRow: 5,
    regions: [composerRegion({columnEnd: 19})]
  }));

  router.handleEvent(mouse('move', 5, 12, 'other'));
  router.handleEvent(mouse('down', 5, 12));

  // hover 只请求重绘，激活才派发给 composer handler。
  assert.deepEqual(calls, ['render', 'activate:scroll_bottom']);
});

test('PointerRouter dispatches status line segment clicks to the composer owner', () => {
  const {calls, registry, router} = createHarness();
  registry.register({id: 'composer', handlePointer(target, phase) {
    if (phase === 'activate' && target.kind === 'composer') calls.push(target.control);
  }});

  router.update(frame({
    footerTopRow: 5,
    regions: [composerRegion({rowStart: 2, rowEnd: 2, target: {kind: 'composer', control: 'model'}})]
  }));

  router.handleEvent(mouse('down', 7, 12));

  // 按下会先同步 hover 身份（highlight 变化触发一次重绘），再派发激活。
  assert.deepEqual(calls.filter((call) => call !== 'render'), ['model']);
});

test('PointerRouter prefers the later region when two overlap', () => {
  const {calls, registry, router} = createHarness();
  registry.register({id: 'outer', handlePointer() { calls.push('outer'); }});
  registry.register({id: 'inner', handlePointer() { calls.push('inner'); }});

  router.update(frame({
    footerTopRow: 5,
    regions: [
      commandRegion('outer', 1, {columnStart: 1, columnEnd: 20}),
      commandRegion('inner', 2, {columnStart: 5, columnEnd: 10})
    ]
  }));

  router.handleEvent(mouse('down', 6, 7));
  assert.deepEqual(calls, ['inner']);
});

test('PointerRouter dispatches drag phases to a selection region without activating it', () => {
  const {registry, router} = createHarness();
  const calls = [];
  registry.register({
    id: 'transcript-selection',
    handlePointer(target, phase) { calls.push(`point:${phase}`); },
    handleSelection(phase, point) { calls.push(`${phase}:${point.row}:${point.column}`); }
  });

  router.update(frame({regions: [transcriptSelectRegion()]}));
  router.handleEvent(mouse('down', 2, 3));
  router.handleEvent(mouse('move', 4, 5));
  router.handleEvent(mouse('up', 6, 7));

  // 按下即开始拖拽，绝不派发 activate 或 hover：窗口内没有可点击控件。
  assert.deepEqual(calls, ['start:2:3', 'move:4:5', 'end:6:7']);
});

test('PointerRouter keeps dragging outside the window and ignores modifiers mid-drag', () => {
  const {registry, router} = createHarness();
  const calls = [];
  registry.register({
    id: 'transcript-selection',
    handleSelection(phase, point) { calls.push(`${phase}:${point.row}:${point.column}`); }
  });

  router.update(frame({regions: [transcriptSelectRegion()]}));
  router.handleEvent(mouse('down', 2, 3));
  // 拖到窗口之外：坐标原样透传，由目标自己钳制。
  router.handleEvent(mouse('move', 40, 300));
  // 拖拽中按下修饰键不应中断选区（用户可能想用 Shift 加速移动）。
  router.handleEvent({...mouse('move', 5, 9), shift: true});
  router.handleEvent(mouse('up', 40, 300));

  assert.deepEqual(calls, ['start:2:3', 'move:40:300', 'move:5:9', 'end:40:300']);
});

test('PointerRouter requests move tracking for a selection region without click handlers', () => {
  const {registry, router, terminal} = createHarness();
  registry.register({id: 'transcript-selection', handleSelection() {}});

  router.update(frame({regions: [transcriptSelectRegion()]}));

  // 基础按钮上报拿不到按键期间的移动，拖选必须要求移动追踪。
  assert.deepEqual(terminal.mouse, ['move']);
});

test('PointerRouter drops an in-flight drag when the frame stops being interactive', () => {
  const {registry, router} = createHarness();
  const calls = [];
  registry.register({
    id: 'transcript-selection',
    handleSelection(phase) { calls.push(phase); }
  });

  router.update(frame({regions: [transcriptSelectRegion()]}));
  router.handleEvent(mouse('down', 2, 3));
  // 浮层接管后窗口区域消失：拖拽随之作废，释放事件不再派发。
  router.update(frame({version: 2, regions: []}));
  router.handleEvent(mouse('up', 4, 5));

  assert.deepEqual(calls, ['start']);
});
