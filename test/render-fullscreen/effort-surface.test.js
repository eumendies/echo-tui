const test = require('node:test');
const assert = require('node:assert/strict');

const {createComposer} = require('../../src/input/composer');
const {createTuiTheme} = require('../../src/config/theme-config');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');
const {MIN_TRANSCRIPT_ROWS, renderFullscreenFrameLayout} = require('../../src/render-fullscreen/frame-layout');

const theme = createTuiTheme({});
const OPTIONS = [
  {value: 'none', label: 'NONE', description: '不使用额外推理预算'},
  {value: 'low', label: 'LOW', description: '偏向速度，适合简单任务'},
  {value: 'medium', label: 'MED', description: '兼顾响应速度和推理深度'},
  {value: 'high', label: 'HIGH', description: '投入更多推理，适合复杂任务'},
  {value: 'xhigh', label: 'XHIGH', description: '更深入地分析多步问题'},
  {value: 'max', label: 'MAX', description: '使用最高推理档位'}
];

function createSurface(overrides = {}) {
  return {
    kind: 'effort',
    modelLabel: 'gpt-5',
    appliedIndex: 2,
    selectedIndex: 2,
    options: OPTIONS,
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
    lines: layout.footer.lines.map(stripAnsi),
    text: stripAnsi(layout.footer.lines.join('\n'))
  };
}

test('fullscreen effort is borderless, full-width, and preserves transcript rows', () => {
  const {layout, lines, text} = renderPlain(createSurface(), {width: 100, rows: 22});

  assert.ok(layout.windowRows >= MIN_TRANSCRIPT_ROWS);
  assert.equal(layout.tabBarLines.length + layout.windowRows + layout.footer.lines.length, 22);
  assert.equal(layout.overlay, undefined);
  assert.doesNotMatch(text, /╭|╮|╰|╯/u);
  assert.match(text, /\/effort · gpt-5/u);
  assert.match(text, /当前 MED/u);
  assert.match(text, /◂/u);
  assert.match(text, /▸/u);
  assert.match(text, /◉/u);
  assert.match(text, /●/u);
  for (const label of ['NONE', 'LOW', 'MED', 'HIGH', 'XHIGH', 'MAX']) {
    assert.match(text, new RegExp(label, 'u'));
  }
  assert.match(text, /兼顾响应速度和推理深度/u);
  assert.match(text, /Enter 应用 · ←\/→ 调整 · Esc 取消/u);
  assert.doesNotMatch(text, /样例 · 仅本次运行/u);
  for (const line of lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(100));
  }
});

test('applied and selected values stay separate', () => {
  const {text} = renderPlain(createSurface({selectedIndex: 4}), {width: 100, rows: 22});

  assert.match(text, /当前 MED/u);
  assert.match(text, /更深入地分析多步问题/u);
  assert.doesNotMatch(text, /当前 XHIGH/u);
});

test('narrow effort drops non-selected labels but keeps the track', () => {
  const {text, lines} = renderPlain(createSurface(), {width: 32, rows: 20});

  assert.match(text, /\/effort/u);
  assert.match(text, /当前 MED/u);
  assert.match(text, /◉/u);
  assert.match(text, /MED/u);
  assert.doesNotMatch(text, /NONE|LOW|HIGH|XHIGH|MAX/u);
  for (const line of lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(32));
  }
});

test('effort surface publishes track and label preview regions', () => {
  const {layout} = renderPlain(createSurface(), {width: 100, rows: 22});
  const regions = layout.footer.regions.filter((region) => region.target.kind === 'command'
    && region.target.target.kind === 'command_effort_index');

  assert.ok(regions.length >= 6);
  assert.deepEqual(
    [...new Set(regions.map((region) => region.target.target.index))].sort((left, right) => left - right),
    [0, 1, 2, 3, 4, 5]
  );
  for (const region of regions) {
    assert.equal(region.rowStart, region.rowEnd);
    assert.ok(region.columnStart >= 1);
    assert.ok(region.columnEnd <= safeRenderWidth(100));
  }
});

test('effort regions disappear when mouse interaction is disabled', () => {
  const {layout} = renderPlain(createSurface(), {width: 100, rows: 22, mouseInteractionEnabled: false});

  assert.equal(layout.footer.regions.length, 0);
});

test('tiny effort terminals degrade to one safe line', () => {
  for (const options of [{width: 24, rows: 8}, {width: 80, rows: 7}]) {
    const {layout, text} = renderPlain(createSurface(), options);

    assert.equal(layout.footer.lines.length, 1);
    assert.match(text, /窗口太小 · Esc 取消/u);
    assert.equal(layout.tabBarLines.length + layout.windowRows + layout.footer.lines.length, options.rows);
    assert.ok(displayWidth(layout.footer.lines[0]) <= safeRenderWidth(options.width));
  }
});

test('effort surface stays within safe width across widths and heights', () => {
  for (const width of [28, 32, 42, 60, 100, 180]) {
    for (const rows of [8, 9, 12, 22, 40]) {
      const {layout, lines} = renderPlain(createSurface(), {width, rows});

      assert.equal(layout.tabBarLines.length + layout.windowRows + layout.footer.lines.length, rows);
      assert.ok(layout.windowRows >= MIN_TRANSCRIPT_ROWS);
      for (const line of lines) {
        assert.ok(displayWidth(line) <= safeRenderWidth(width));
      }
    }
  }
});
