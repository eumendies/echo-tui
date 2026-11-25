const test = require('node:test');
const assert = require('node:assert/strict');

const { createTuiTheme } = require('../../src/config/theme-config');
const { createComposer } = require('../../src/input/composer');
const { DEFAULT_RENDER_PREFERENCES } = require('../../src/config/app-settings-config');
const { displayWidth, safeRenderWidth, stripAnsi } = require('../../src/render/layout');
const { createFullscreenAppRenderer } = require('../../src/render-fullscreen/app-renderer');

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

function lastFrameLines(output) {
  // 逐行覆写序列按「reset + 内容 + EL」输出，取本轮写入中最后出现的内容行。
  const writes = output.writes.join('');
  return writes;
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
  assert.deepEqual(snapshot.screenRegions.map((region) => region.target), [{kind: 'wheel', pane: 'transcript'}]);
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

  assert.deepEqual(snapshot.screenRegions, []);
});
