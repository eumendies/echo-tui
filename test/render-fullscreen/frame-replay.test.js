const test = require('node:test');
const assert = require('node:assert/strict');

const { createTuiTheme } = require('../../src/config/theme-config');
const { createComposer } = require('../../src/input/composer');
const { DEFAULT_RENDER_PREFERENCES } = require('../../src/config/app-settings-config');
const { renderBanner } = require('../../src/render/blocks/banner-renderer');
const { splitRenderedBlock } = require('../../src/render/transcript-renderer');
const { stripAnsi } = require('../../src/render/layout');
const { createFullscreenAppRenderer } = require('../../src/render-fullscreen/app-renderer');
const { TAB_BAR_ROWS, renderFullscreenFrameLayout } = require('../../src/render-fullscreen/frame-layout');

const theme = createTuiTheme({});
const COLUMNS = 80;
const ROWS = 24;
const STATUS_LINE = { projectName: 'echo-tui', model: { kind: 'default', label: 'deepseek-v4.1-flash' }, mode: 'idle' };
const BANNER_CONTEXT = {
  cwd: '/Users/eumendies/code/node/echo-tui',
  nodeVersion: 'v24.2.0',
  appVersion: '1.5.8',
  terminalSize: { columns: COLUMNS, rows: ROWS },
  mode: 'current terminal'
};

function createState(overrides = {}) {
  return {
    composer: createComposer(''),
    commandSurface: null,
    pending: null,
    working: null,
    statusLine: STATUS_LINE,
    theme,
    renderPreferences: DEFAULT_RENDER_PREFERENCES,
    mouseInteractionEnabled: true,
    rows: ROWS,
    width: COLUMNS,
    ...overrides
  };
}

/**
 * 极简终端回放：只实现本模块会输出的控制序列，用于断言「逻辑帧 == 屏幕内容」。
 * ESC[K 按真实语义只清理光标右侧，这是判断逐行覆写是否错位的关键。
 */
function replay(sequence, rows, columns, options = {}) {
  const screen = Array.from({ length: rows }, () => '');
  let row = 0;
  let column = 0;
  let index = 0;
  const autoWrap = options.autoWrap !== false;

  while (index < sequence.length) {
    if (sequence[index] === '\x1b') {
      const match = /^\x1b\[([0-9;?]*)([A-Za-z])/.exec(sequence.slice(index));
      if (!match) {
        index += 1;
        continue;
      }
      const [, params, command] = match;
      const [firstParam, secondParam] = params.split(';');
      const count = Number(firstParam) || 1;
      if (command === 'A') row = Math.max(0, row - count);
      else if (command === 'B') row = Math.min(rows - 1, row + count);
      else if (command === 'C') column += count;
      else if (command === 'H') {
        row = Math.min(rows - 1, Math.max(0, (Number(firstParam) || 1) - 1));
        column = Math.max(0, (Number(secondParam) || 1) - 1);
      }
      else if (command === 'K') screen[row] = screen[row].slice(0, column);
      index += match[0].length;
      continue;
    }

    const char = sequence[index];
    if (char === '\r') {
      column = 0;
    } else if (char === '\n') {
      row = Math.min(rows - 1, row + 1);
      column = 0;
    } else {
      screen[row] = screen[row].slice(0, column) + char + screen[row].slice(column + 1);
      column += 1;
      if (autoWrap && column >= columns) {
        column = 0;
        row = Math.min(rows - 1, row + 1);
      } else if (!autoWrap && column > columns) {
        // 关闭自动换行后，超出屏幕的字符不折行，光标停在最后一列继续覆写。
        column = columns;
      }
    }
    index += 1;
  }

  return screen;
}

function createOutput() {
  return {
    writes: [],
    write(chunk) {
      this.writes.push(String(chunk));
    }
  };
}

/** 只比较显示文本，忽略颜色与样式差异。 */
function plainLines(lines) {
  return lines.map((line) => stripAnsi(line).trimEnd());
}

test('initial frame lands banner at the top and footer at the bottom of the screen', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState();
  renderer.renderInitial({ bannerContext: BANNER_CONTEXT, ...state });

  const screen = plainLines(replay(output.writes.join(''), ROWS, COLUMNS));
  const layout = renderFullscreenFrameLayout(state);
  const footer = plainLines(layout.footer.lines);

  assert.deepEqual(screen.slice(ROWS - footer.length), footer);
  // 标签栏占整帧首行，banner 从其下开始。
  assert.deepEqual(screen.slice(TAB_BAR_ROWS, TAB_BAR_ROWS + 2), plainLines(splitRenderedBlock(renderBanner(BANNER_CONTEXT, theme))).slice(0, 2));
});

test('incremental record paint keeps every row on its own line without column drift', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState();
  renderer.renderInitial({ bannerContext: BANNER_CONTEXT, ...state });
  renderer.renderRecords({
    records: [
      { role: 'user', text: 'a much longer user question that wraps across several visual lines in the transcript window' },
      { role: 'assistant', text: 'short' }
    ],
    ...state
  });

  const screen = plainLines(replay(output.writes.join(''), ROWS, COLUMNS));
  const layout = renderFullscreenFrameLayout(state);
  const footer = plainLines(layout.footer.lines);

  // footer 必须仍然贴底：任何逐行累积的列漂移都会把 footer 挤走。
  assert.deepEqual(screen.slice(ROWS - footer.length), footer);
  const transcript = screen.slice(TAB_BAR_ROWS, TAB_BAR_ROWS + layout.windowRows).join('\n');
  assert.ok(transcript.includes('a much longer user question'));
  assert.ok(transcript.includes('short'));
});

test('destructive repaint rebuilds the same screen from scratch', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState();
  const records = [{ role: 'assistant', text: 'rebuilt answer' }];
  renderer.renderDestructive({ bannerContext: BANNER_CONTEXT, records, ...state });

  const screen = plainLines(replay(output.writes.join(''), ROWS, COLUMNS));
  const layout = renderFullscreenFrameLayout(state);

  assert.deepEqual(screen.slice(ROWS - layout.footer.lines.length), plainLines(layout.footer.lines));
  assert.ok(screen.slice(TAB_BAR_ROWS, TAB_BAR_ROWS + layout.windowRows).join('\n').includes('rebuilt answer'));
});

test('unsubmitted tail sits at the bottom of the conversation window, not above the composer', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState({ pending: { kind: 'streaming', text: 'streaming-tail-marker' } });
  renderer.renderInitial({ bannerContext: BANNER_CONTEXT, ...state });

  const screen = plainLines(replay(output.writes.join(''), ROWS, COLUMNS));
  const layout = renderFullscreenFrameLayout(state);

  // 尾部属于会话窗口；footer 仍然只有输入区与状态行，不含 pending。
  assert.ok(screen.slice(TAB_BAR_ROWS, TAB_BAR_ROWS + layout.windowRows).some((line) => line.includes('streaming-tail-marker')));
  assert.equal(layout.footer.lines.some((line) => stripAnsi(line).includes('streaming-tail-marker')), false);
  assert.deepEqual(screen.slice(ROWS - layout.footer.lines.length), plainLines(layout.footer.lines));
});

test('scrolling back hides the unsubmitted tail and keeps the footer height stable', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const records = Array.from({ length: 40 }, (_, index) => ({ role: 'user', text: `history-${index}` }));
  const state = createState();
  renderer.renderInitial({ bannerContext: BANNER_CONTEXT, ...state });
  renderer.renderRecords({ records, ...state });

  const streamingState = { ...state, pending: { kind: 'streaming', text: 'streaming-tail-marker' } };
  renderer.render(streamingState);
  assert.ok(plainLines(replay(output.writes.join(''), ROWS, COLUMNS)).some((line) => line.includes('streaming-tail-marker')));

  // 回看后流式尾部不再占据任何可见行；footer 高度不变，只有窗口内容与首行槽位变化。
  // 首行在回看态换成「回到底部」控件，因此对照的是回看态布局而不是跟随态布局。
  const layout = renderFullscreenFrameLayout(streamingState, { scrollBack: true });
  assert.ok(renderer.scrollViewport('up'));
  const historyScreen = plainLines(replay(output.writes.join(''), ROWS, COLUMNS));
  assert.equal(historyScreen.some((line) => line.includes('streaming-tail-marker')), false);
  assert.deepEqual(historyScreen.slice(ROWS - layout.footer.lines.length), plainLines(layout.footer.lines));
});

test('an over-wide line cannot shift the rows below it', () => {
  const { createFrameDiffState, diffFrame } = require('../../src/render-fullscreen/frame-diff');
  const painter = createFrameDiffState(3);
  const overWide = 'x'.repeat(COLUMNS + 40);
  const sequence = diffFrame(painter, [overWide, 'second-row-marker', 'third-row-marker'], { row: 0, column: 0, visible: false });

  // 关闭自动换行后，超宽行只被裁掉；后续两行仍落在原来的物理行上。
  const screen = plainLines(replay(sequence, 3, COLUMNS, { autoWrap: false }));
  assert.equal(screen[0].startsWith('x'.repeat(20)), true);
  assert.equal(screen[1], 'second-row-marker');
  assert.equal(screen[2], 'third-row-marker');
});

test('raising the history budget applies to the rebuild that follows it', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  // 单块 2,500 行：旧上限（500 → 缓冲 2,000）会裁掉前 500 行，新上限必须保留全部。
  const records = [{ role: 'assistant', text: Array.from({ length: 2500 }, (_, index) => `budget-line-${index}`).join('\n') }];
  const narrow = createState({
    renderPreferences: { ...DEFAULT_RENDER_PREFERENCES, historyRenderLineLimit: 500 }
  });
  renderer.renderDestructive({ bannerContext: BANNER_CONTEXT, records, ...narrow });

  const wide = createState({
    renderPreferences: { ...DEFAULT_RENDER_PREFERENCES, historyRenderLineLimit: 0 }
  });
  renderer.renderDestructive({ bannerContext: BANNER_CONTEXT, records, ...wide });

  // 滚到顶部后第一行仍在，说明第二次重建没有被旧上限裁掉。
  while (renderer.scrollViewport('up')) {
    // drain
  }
  const screen = plainLines(replay(output.writes.join(''), ROWS, COLUMNS));
  assert.ok(screen.join('\n').includes('budget-line-0'), 'rebuild was trimmed by the previous buffer limit');
});
