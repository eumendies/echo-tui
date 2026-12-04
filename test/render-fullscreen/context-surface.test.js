const test = require('node:test');
const assert = require('node:assert/strict');

const {createComposer} = require('../../src/input/composer');
const {INPUT_EVENTS} = require('../../src/input/event-types');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {createTuiTheme} = require('../../src/config/theme-config');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');
const {PointerHandlerRegistry} = require('../../src/app/pointer/handler-registry');
const {PointerRouter} = require('../../src/app/pointer/pointer-router');
const {createFullscreenAppRenderer} = require('../../src/render-fullscreen/app-renderer');
const {MIN_TRANSCRIPT_ROWS, renderFullscreenFrameLayout} = require('../../src/render-fullscreen/frame-layout');
const {CONTEXT_SURFACE_MAX_ROWS} = require('../../src/render-fullscreen/footer/context-surface');

const theme = createTuiTheme({});

const USAGE = {
  usedTokens: 82000,
  contextWindow: 200000,
  source: 'provider',
  segments: [
    {category: 'system', tokens: 3200},
    {category: 'memory', tokens: 2800},
    {category: 'skills', tokens: 9000},
    {category: 'tools', tokens: 21000},
    {category: 'messages', tokens: 41000},
    {category: 'reasoning', tokens: 5000}
  ]
};

function createSurface(overrides = {}) {
  return {
    kind: 'context',
    title: 'Context',
    usage: USAGE,
    ...overrides
  };
}

function createState(surface, overrides = {}) {
  return {
    composer: createComposer('draft'),
    commandSurface: surface,
    footerInteractionId: 'command-session',
    commandView: {focusedPane: 'content', scroll: {}},
    pending: null,
    working: null,
    statusLine: undefined,
    theme,
    renderPreferences: DEFAULT_RENDER_PREFERENCES,
    mouseInteractionEnabled: true,
    rows: 24,
    width: 80,
    ...overrides
  };
}

function renderPlain(surface, options = {}) {
  const layout = renderFullscreenFrameLayout(createState(surface, options));
  return {
    layout,
    text: stripAnsi(layout.footer.lines.join('\n')),
    lines: layout.footer.lines.map(stripAnsi)
  };
}

test('fullscreen context surface is borderless, full-width, and preserves transcript rows', () => {
  const {layout, text, lines} = renderPlain(createSurface(), {width: 100, rows: 22});

  assert.ok(layout.windowRows >= MIN_TRANSCRIPT_ROWS);
  assert.equal(layout.tabBarLines.length + layout.windowRows + layout.footer.lines.length, 22);
  assert.ok(layout.footer.lines.length <= CONTEXT_SURFACE_MAX_ROWS);
  assert.equal(layout.overlay, undefined);
  assert.doesNotMatch(text, /╭|╮|╰|╯/u);
  assert.match(text, /\/context/u);
  assert.match(text, /最近一次模型请求/u);
  assert.match(text, /82K \/ 200K tokens/u);
  assert.match(text, /41% 已用/u);
  assert.match(text, /剩余 118K tokens/u);
  assert.match(text, /用量构成/u);
  assert.match(text, /分类明细/u);
  assert.match(text, /系统提示词/u);
  assert.match(text, /Memory/u);
  assert.match(text, /Skills/u);
  assert.match(text, /工具/u);
  assert.match(text, /消息/u);
  assert.match(text, /推理/u);
  assert.match(text, /按任意键关闭/u);
  assert.ok(lines.every((line) => displayWidth(line) <= safeRenderWidth(100)));
  assert.equal(layout.footer.regions.length, 0);
  assert.equal(layout.footer.clickCandidates, undefined);
  assert.equal(layout.footer.wheelCandidates, undefined);
});

test('wide context surface joins overview and detail; narrow context stacks them', () => {
  const wide = renderPlain(createSurface(), {width: 100, rows: 22});
  const wideHeader = wide.lines.find((line) => line.includes('分类明细'));
  assert.ok(wideHeader);
  assert.match(wideHeader, /82K \/ 200K tokens[\s\S]*分类明细/u);

  const narrow = renderPlain(createSurface(), {width: 38, rows: 23});
  const overviewIndex = narrow.lines.findIndex((line) => line.includes('82K / 200K tokens'));
  const detailIndex = narrow.lines.findIndex((line) => line.includes('分类明细'));
  assert.ok(overviewIndex >= 0);
  assert.ok(detailIndex > overviewIndex);
});

test('short context surface trims Memory and Skills before detail rows', () => {
  const {text, lines} = renderPlain(createSurface(), {width: 40, rows: 13});

  assert.match(text, /82K \/ 200K tokens/u);
  assert.match(text, /剩余 118K tokens/u);
  assert.match(text, /系统提示词/u);
  assert.doesNotMatch(text, /Memory|Skills/u);
  assert.doesNotMatch(text, /分类明细/u);
  assert.ok(lines.every((line) => displayWidth(line) <= safeRenderWidth(40)));
});

test('context surface caps height and degrades tiny terminals to one safe line', () => {
  const tall = renderPlain(createSurface(), {width: 100, rows: 40});
  assert.ok(tall.layout.footer.lines.length <= CONTEXT_SURFACE_MAX_ROWS);
  assert.ok(tall.layout.windowRows >= MIN_TRANSCRIPT_ROWS);

  for (const [width, rows] of [[28, 9], [24, 24]]) {
    const tiny = renderPlain(createSurface(), {width, rows});
    assert.equal(tiny.layout.footer.lines.length, 1);
    assert.match(tiny.text, /窗口太小 · Esc 返回/u);
    assert.ok(tiny.layout.windowRows >= MIN_TRANSCRIPT_ROWS);
    assert.ok(displayWidth(tiny.layout.footer.lines[0]) <= safeRenderWidth(width));
  }
});

test('context surface renders empty usage without throwing or overflowing', () => {
  const empty = renderPlain(createSurface({
    usage: {usedTokens: 0, contextWindow: 0, source: 'provider', segments: []}
  }), {width: 40, rows: 16});

  assert.match(empty.text, /0 \/ 0 tokens/u);
  assert.match(empty.text, /0%/u);
  assert.match(empty.text, /按任意键关闭/u);
  assert.ok(empty.lines.every((line) => displayWidth(line) <= safeRenderWidth(40)));
});

test('context surface publishes no command wheel; transcript wheel stays on the viewport', () => {
  const output = {writes: [], write(chunk) { this.writes.push(String(chunk)); }};
  const renderer = createFullscreenAppRenderer(output);
  const state = createState(createSurface(), {width: 80, rows: 24});
  const snapshot = renderer.renderInitial({
    bannerContext: {cwd: '/tmp/echo', nodeVersion: 'v20.0.0', appVersion: '1.5.8', terminalSize: {columns: 80, rows: 24}, mode: 'current terminal'},
    ...state
  });
  const registry = new PointerHandlerRegistry();
  const calls = [];

  registry.register({
    id: 'command-session',
    handleWheel(target, direction) { calls.push({kind: 'command', target, direction}); }
  });
  registry.register({
    id: 'viewport',
    handleWheel(target, direction) { calls.push({kind: 'viewport', target, direction}); }
  });
  const router = new PointerRouter({registry, terminal: {setMouseTracking() {}}});
  router.update(snapshot);

  assert.equal(snapshot.regions.some((region) => region.owner === 'command-session'), false);
  const viewportWheel = snapshot.regions.find((region) => region.kind === 'wheel' && region.owner === 'viewport');
  assert.ok(viewportWheel);
  router.handleEvent({
    type: INPUT_EVENTS.MOUSE_WHEEL,
    direction: 'up',
    row: viewportWheel.rowStart,
    column: viewportWheel.columnStart
  });
  assert.equal(calls[0].kind, 'viewport');
  assert.equal(calls[0].direction, 'up');

  const noMouse = renderer.render(createState(createSurface(), {mouseInteractionEnabled: false}));
  assert.ok(noMouse.regions.some((region) => region.kind === 'wheel' && region.owner === 'viewport'));
});
