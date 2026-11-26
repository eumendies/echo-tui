const test = require('node:test');
const assert = require('node:assert/strict');

const { createTuiTheme } = require('../../src/config/theme-config');
const { createComposer } = require('../../src/input/composer');
const { DEFAULT_RENDER_PREFERENCES } = require('../../src/config/app-settings-config');
const { calculateCommandSurfaceMaxLines, calculateFooterMaxLines, renderFooterLayout } = require('../../src/render/footer');
const { stripAnsi } = require('../../src/render/layout');
const { renderFullscreenComposerSurface } = require('../../src/render-fullscreen/footer/composer-surface');
const { MIN_TRANSCRIPT_ROWS, composeFullscreenFrame, renderFullscreenFrameLayout } = require('../../src/render-fullscreen/frame-layout');
const { createFullscreenAppRenderer } = require('../../src/render-fullscreen/app-renderer');
const { createFramePaintState } = require('../../src/render-fullscreen/screen-painter');

const theme = createTuiTheme({});
const STATUS_LINE = { projectName: 'echo_tui', model: { kind: 'default', label: 'GPT-4o' }, mode: 'idle' };

function createState(overrides = {}) {
  return {
    composer: createComposer('hello'),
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

function createOutput() {
  return {
    writes: [],
    write(chunk) {
      this.writes.push(String(chunk));
    }
  };
}

test('fullscreen footer sticks to the screen bottom and stays within budget', () => {
  for (const rows of [10, 24, 40]) {
    const layout = renderFullscreenFrameLayout(createState({ rows }));

    assert.equal(layout.windowRows + layout.footer.lines.length, rows);
    assert.ok(layout.footer.lines.length <= calculateFooterMaxLines(rows, MIN_TRANSCRIPT_ROWS));
    // status line 的模型段与推理强度段是合法控件；这里只关心没有浮层与槽位控件。
    assert.equal(layout.footer.regions.some((region) => region.target.kind === 'composer' && region.target.control === 'scroll_bottom'), false);
    assert.deepEqual(layout.overlayRegions, []);
  }
});

test('scroll-back state only replaces the footer slot line and keeps rows and cursor stable', () => {
  const state = createState({ rows: 24 });
  const follow = renderFullscreenFrameLayout(state);
  const scrolled = renderFullscreenFrameLayout(state, { scrollBack: true });

  // footer 首行由全屏自己组合（跟随态空行 / 回看态槽位），其余行来自全屏 composer。
  const surface = renderFullscreenComposerSurface(state, calculateCommandSurfaceMaxLines(24, MIN_TRANSCRIPT_ROWS), false);
  assert.equal(stripAnsi(follow.footer.lines[0]), '');
  assert.deepEqual(follow.footer.lines.slice(1), surface.lines);
  assert.equal(follow.footer.cursorRow, 1 + surface.cursorRow);

  assert.equal(stripAnsi(scrolled.footer.lines[0]).trim(), '回到底部');
  assert.deepEqual(scrolled.footer.lines.slice(1), follow.footer.lines.slice(1));
  assert.equal(scrolled.footer.lines.length, follow.footer.lines.length);
  assert.equal(scrolled.footer.cursorRow, follow.footer.cursorRow);
  assert.equal(scrolled.footer.cursorColumn, follow.footer.cursorColumn);
  assert.equal(scrolled.windowRows, follow.windowRows);
  assert.equal(scrolled.rows, follow.rows);

  const slotRegions = (layout) => layout.footer.regions.filter(
    (region) => region.target.kind === 'composer' && region.target.control === 'scroll_bottom'
  );
  assert.deepEqual(slotRegions(follow), []);
  const [composerRegion] = slotRegions(scrolled);
  assert.equal(composerRegion.kind, 'click');
  assert.equal(composerRegion.space, 'footer');
  assert.equal(composerRegion.owner, 'composer');
  assert.equal(composerRegion.rowStart, 0);
  assert.equal(composerRegion.rowEnd, 0);
  assert.equal(composerRegion.hover, 'highlight');
});

test('the footer slot stays visible but inert when mouse interaction is off', () => {
  const layout = renderFullscreenFrameLayout(
    createState({ rows: 24, mouseInteractionEnabled: false }),
    { scrollBack: true }
  );

  assert.equal(stripAnsi(layout.footer.lines[0]).trim(), '回到底部');
  assert.equal(layout.footer.regions.some((region) => region.target.kind === 'composer' && region.target.control === 'scroll_bottom'), false);
});

test('a terminal too short to keep the slot line drops the control region with it', () => {
  for (const rows of [3, 4, 5]) {
    const layout = renderFullscreenFrameLayout(createState({ rows }), { scrollBack: true });

    // 预算不足时头部裁剪会丢掉槽位行；控件文本与可命中区域必须一起消失。
    assert.equal(layout.footer.lines.some((line) => stripAnsi(line).includes('回到底部')), false);
    assert.equal(layout.footer.regions.some((region) => region.owner === 'composer'), false);
  }

  // 刚好放得下时两者一起出现，作为上面的对照。
  const enough = renderFullscreenFrameLayout(createState({ rows: 6 }), { scrollBack: true });
  assert.equal(stripAnsi(enough.footer.lines[0]).trim(), '回到底部');
  assert.equal(enough.footer.regions.some((region) => region.owner === 'composer'), true);
});

test('frame composition puts the transcript window above the footer and pads the gap', () => {
  const state = createState({ rows: 12 });
  const layout = renderFullscreenFrameLayout(state);
  const frame = composeFullscreenFrame(['one', 'two'], layout);

  assert.equal(frame.length, 12);
  assert.deepEqual(frame.slice(0, 2), ['one', 'two']);
  // 窗口不足一屏时中间补空行，footer 始终贴底。
  assert.deepEqual(frame.slice(layout.windowRows), layout.footer.lines);
  assert.ok(frame.slice(2, layout.windowRows).every((line) => line === ''));
});

test('fullscreen rendering keeps transcript text above the composer', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState({ rows: 12 });
  renderer.renderInitial({
    bannerContext: { cwd: '/tmp/echo', nodeVersion: 'v20.0.0', appVersion: '1.5.8', terminalSize: { columns: 80, rows: 12 }, mode: 'current terminal' },
    ...state
  });
  const writesAfterInitial = output.writes.length;
  renderer.renderRecords({ records: [{ role: 'user', text: 'transcript-marker' }], ...state });

  const frameWrite = output.writes.slice(writesAfterInitial).join('');
  assert.ok(frameWrite.includes('transcript-marker'));
  // composer 行未变化时不被重写，说明记录只进入会话窗口而不是 footer。
  assert.equal(frameWrite.includes('hello'), false);
  // 每次写入覆盖的行数不超过终端行数。
  for (const write of output.writes) {
    assert.ok((write.match(/\x1b\[K/g) || []).length <= 12);
  }
});

test('fullscreen frame reserves transcript rows when a tall command surface is open', () => {
  const state = createState({
    rows: 12,
    commandSurface: {
      kind: 'info',
      title: '长面板',
      lines: Array.from({ length: 40 }, (_, index) => `line-${index}`),
      dismissal: 'esc'
    },
    statusLine: undefined
  });

  const layout = renderFullscreenFrameLayout(state);
  assert.ok(layout.windowRows >= MIN_TRANSCRIPT_ROWS);
  assert.ok(layout.footer.lines.length <= 12 - MIN_TRANSCRIPT_ROWS);
  assert.equal(layout.windowRows + layout.footer.lines.length, 12);
});

test('fullscreen footer budget is declared explicitly and matches the panel budget', () => {
  const rows = 24;
  const state = createState({ rows });
  const layout = renderFullscreenFrameLayout(state);

  // 面板预算与 footer 上限来自同一处推导：差一行 spacer，不能各算一套。
  const inputRows = calculateCommandSurfaceMaxLines(rows, MIN_TRANSCRIPT_ROWS);
  assert.deepEqual(layout.footer.lines, ['', ...renderFullscreenComposerSurface(state, inputRows, false).lines]);
  assert.equal(layout.windowRows, rows - layout.footer.lines.length);
  assert.equal(inputRows, calculateFooterMaxLines(rows, MIN_TRANSCRIPT_ROWS) - 1);
  assert.notEqual(calculateCommandSurfaceMaxLines(rows), inputRows);
});

test('fullscreen composer publishes local status controls in the main and BTW views', () => {
  const statusLine = {...STATUS_LINE, model: {...STATUS_LINE.model, effort: 'high'}};
  for (const mode of ['idle', 'btw']) {
    const state = createState({statusLine: {...statusLine, mode}});
    const surface = renderFullscreenComposerSurface(state, 20, false);
    const footer = renderFullscreenFrameLayout(state).footer;

    assert.deepEqual(surface.regions.map(({target}) => target.control), ['model', 'effort']);
    for (const region of surface.regions) {
      assert.equal(region.rowStart, surface.lines.length - 1);
      assert.ok(footer.regions.some((placed) => placed.target.control === region.target.control && placed.rowStart === region.rowStart + 1));
    }
    assert.equal(surface.showCursor, true);
    assert.equal(surface.composerTopRow, 0);
  }
});

test('the subagent status line displays model and effort without hover or click targets', () => {
  const state = createState({
    statusLine: {...STATUS_LINE, mode: 'subagent_view', model: {kind: 'default', label: 'subagent-model', effort: 'high'}},
    viewIndexLines: ['run A', 'run B']
  });
  const surface = renderFullscreenComposerSurface(state, 20, false);
  assert.deepEqual(surface.lines.slice(0, -1), ['run A', 'run B']);
  assert.match(stripAnsi(surface.lines.at(-1)), /subagent-model.*effort high/);
  assert.deepEqual(surface.regions, []);
  assert.equal(surface.showCursor, false);
  assert.equal(surface.composerTopRow, undefined);

  const options = {scrollBack: true};
  const {footer} = renderFullscreenFrameLayout(state, options);
  for (const control of ['model', 'effort']) {
    const hovered = renderFullscreenFrameLayout({...state, hoveredRegionId: `composer:composer:${control}`}, options);
    assert.deepEqual(hovered.footer, footer);
  }
  assert.deepEqual(footer.regions.map(({target}) => target.control), ['scroll_bottom']);
});

test('the read-only composer keeps its existing height budget on short screens', () => {
  const state = createState({rows: 6, statusLine: {...STATUS_LINE, mode: 'subagent_view'}, viewIndexLines: ['run A', 'run B']});
  const {footer, windowRows} = renderFullscreenFrameLayout(state);
  assert.equal(windowRows, 4);
  assert.equal(footer.lines.length, 2);
  assert.match(stripAnsi(footer.lines[1]), /GPT-4o/);
  assert.deepEqual(footer.regions, []);
});

test('inline status line remains display-only even with a hover identity present', () => {
  const state = createState({
    statusLine: {...STATUS_LINE, model: {...STATUS_LINE.model, effort: 'high'}},
    footerInteractionId: 'composer',
    hoveredRegionId: 'composer:composer:model'
  });
  const expected = renderFooterLayout({...state, hoveredRegionId: undefined});
  assert.deepEqual(renderFooterLayout(state), expected);
  assert.deepEqual(expected.regions, []);
});

test('frame paint state always matches the terminal row count', () => {
  assert.equal(createFramePaintState(12).lines.length, 12);
  assert.equal(createFramePaintState(1).lines.length, 1);
});
