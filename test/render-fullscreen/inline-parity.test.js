const test = require('node:test');
const assert = require('node:assert/strict');

const { createTuiTheme } = require('../../src/config/theme-config');
const { createComposer } = require('../../src/input/composer');
const { DEFAULT_RENDER_PREFERENCES } = require('../../src/config/app-settings-config');
const { calculateCommandSurfaceMaxLines, calculateFooterMaxLines, renderFooterLayout } = require('../../src/render/footer');
const { MIN_TRANSCRIPT_ROWS, composeFullscreenFrame, renderFullscreenFrameLayout } = require('../../src/render-fullscreen/footer-layout');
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

test('fullscreen frame keeps the inline footer lines verbatim at the bottom of the screen', () => {
  for (const rows of [10, 24, 40]) {
    const state = createState({ rows });
    const layout = renderFullscreenFrameLayout(state);
    // 预算未触顶时，全屏 footer 与 inline 的 footer 投影必须逐行一致。
    const inlineFooter = renderFooterLayout(state);

    assert.equal(layout.footer.lines.length, inlineFooter.lines.length);
    assert.deepEqual(layout.footer.lines, inlineFooter.lines);
    assert.equal(layout.windowRows + layout.footer.lines.length, rows);
  }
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

  // footer 上限由 fullscreen 直接声明，不再借用 inline 的顶部预留换算。
  const expected = renderFooterLayout(state, {
    footerMaxLines: calculateFooterMaxLines(rows, MIN_TRANSCRIPT_ROWS),
    suppressPendingPreview: true
  });
  assert.deepEqual(layout.footer.lines, expected.lines);
  assert.equal(layout.windowRows, rows - layout.footer.lines.length);

  // 面板预算与 footer 上限来自同一处推导：差一行 spacer，不能各算一套。
  assert.equal(calculateCommandSurfaceMaxLines(rows, MIN_TRANSCRIPT_ROWS), calculateFooterMaxLines(rows, MIN_TRANSCRIPT_ROWS) - 1);
  assert.notEqual(calculateCommandSurfaceMaxLines(rows), calculateCommandSurfaceMaxLines(rows, MIN_TRANSCRIPT_ROWS));
});

test('frame paint state always matches the terminal row count', () => {
  assert.equal(createFramePaintState(12).lines.length, 12);
  assert.equal(createFramePaintState(1).lines.length, 1);
});
