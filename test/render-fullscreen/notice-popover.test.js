const test = require('node:test');
const assert = require('node:assert/strict');

const {createTuiTheme} = require('../../src/config/theme-config');
const {createComposer} = require('../../src/input/composer');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');
const {renderFullscreenFrameLayout, composeFullscreenFrame} = require('../../src/render-fullscreen/frame-layout');
const {renderNoticePopover} = require('../../src/render-fullscreen/overlay/notice-popover');

const theme = createTuiTheme({});

function createState(overrides = {}) {
  return {
    composer: createComposer('draft'),
    commandSurface: null,
    pending: null,
    working: null,
    statusLine: {projectName: 'echo_tui', model: {label: 'gpt-4o', effort: 'medium'}, mode: 'idle'},
    theme,
    renderPreferences: DEFAULT_RENDER_PREFERENCES,
    mouseInteractionEnabled: true,
    rows: 20,
    width: 80,
    ...overrides
  };
}

const NOTICE = {kind: 'notice', level: 'success', text: '已复制 2 条消息', detail: '已写入剪贴板。'};
// 卡片正文行预算：标题最多 2 行 + 说明最多 3 行；这里只用于长文本截断的边界断言。
const MAX_CONTENT_ROWS = 5;

function renderFrame(state, snapshot = NOTICE) {
  const layout = renderFullscreenFrameLayout(state, {popover: snapshot ? {owner: 'notice-popover', instance: 7, snapshot} : null});
  const windowLines = Array.from({length: layout.windowRows}, () => 'left-content-padding'.padEnd(79, '.'));
  return {frame: composeFullscreenFrame(windowLines, layout), layout, windowLines};
}

test('the card sits in the bottom-right corner of the transcript window', () => {
  const state = createState();
  const {layout, frame} = renderFrame(state);
  const {overlay} = layout;

  // 通知不接管焦点（卡片外可拖选，视口滚轮照常可用），也不压暗会话。
  assert.equal(overlay.takesFocus, false);
  assert.equal(overlay.dimsTranscript, false);
  assert.equal(overlay.topRow + overlay.lines.length, layout.windowRows);
  assert.equal(overlay.columnStart + displayWidth(overlay.lines[0]) - 1, safeRenderWidth(state.width));
  // 卡片不改变 footer 行数、窗口高度与光标可见性。
  assert.equal(layout.tabBarLines.length + layout.windowRows + layout.footer.lines.length, layout.rows);
  assert.equal(layout.overlayRegions.length, 1);
  assert.equal(layout.transcriptDim, undefined);
  assert.equal(layout.footer.showCursor, true);
  // 卡片上下各留一行底色，正文不贴边。
  assert.match(stripAnsi(overlay.lines[0]), /^ +$/);
  assert.match(stripAnsi(overlay.lines[1]), /^▌ 已复制 2 条消息/);
  assert.match(stripAnsi(overlay.lines[2]), /^▌ 已写入剪贴板。/);
  assert.match(stripAnsi(overlay.lines[3]), /^ +$/);
  // 帧里卡片左侧仍是会话内容。
  assert.match(stripAnsi(frame[layout.tabBarLines.length + overlay.topRow + 1]), /^left-content-padding/);
});

test('notice hit rectangles follow the painted card including padding, offsets and narrow widths', () => {
  for (const [rows, width, snapshot] of [
    [20, 80, NOTICE],
    [8, 80, NOTICE],
    [20, 28, {...NOTICE, text: '已复制'.repeat(12)}],
    [6, 9, {kind: 'notice', level: 'info', text: ''}]
  ]) {
    const state = createState({rows, width});
    const popover = {owner: 'custom-notice', instance: 0, snapshot};
    const layout = renderFullscreenFrameLayout(state, {popover});
    const {overlay} = layout;

    assert.ok(overlay, `rows=${rows}, width=${width}`);
    assert.ok(overlay.lines.every((line) => displayWidth(line) === displayWidth(overlay.lines[0])));
    assert.strictEqual(layout.paintedPopover, popover);
    assert.deepEqual(layout.overlayRegions, [{
      kind: 'click', space: 'screen', owner: 'custom-notice', target: {kind: 'notice', instance: 0},
      rowStart: layout.tabBarLines.length + overlay.topRow + 1,
      rowEnd: layout.tabBarLines.length + overlay.topRow + overlay.lines.length,
      columnStart: overlay.columnStart,
      columnEnd: overlay.columnStart + displayWidth(overlay.lines[0]) - 1
    }]);
  }
});

test('notice card publishes no regions without mouse interaction or a numeric instance', () => {
  for (const [mouseInteractionEnabled, instance] of [
    [false, 7], [undefined, 7], [true, undefined], [true, null], [true, '7']
  ]) {
    const popover = {owner: 'custom-notice', instance, snapshot: NOTICE};
    const layout = renderFullscreenFrameLayout(createState({mouseInteractionEnabled}), {popover});
    assert.ok(layout.overlay);
    assert.strictEqual(layout.paintedPopover, popover);
    assert.deepEqual(layout.overlayRegions, []);
  }
});

test('a notice that cannot be drawn publishes neither card nor hit region', () => {
  const popover = {owner: 'custom-notice', instance: 1, snapshot: NOTICE};
  for (const state of [createState({width: 6}), createState({rows: 1})]) {
    const layout = renderFullscreenFrameLayout(state, {popover});
    assert.equal(layout.overlay, undefined);
    assert.equal(layout.paintedPopover, null);
    assert.deepEqual(layout.overlayRegions, []);
  }
});

test('the notice card never dims, moves or rewrites the surrounding transcript', () => {
  const state = createState();
  const without = renderFrame(state, null);
  const withCard = renderFrame(state);
  const {overlay} = withCard.layout;

  assert.equal(withCard.layout.windowRows, without.layout.windowRows);
  assert.deepEqual(withCard.layout.footer.lines, without.layout.footer.lines);
  // 浮层矩形相对标签栏以下的内容区，整帧把标签栏算在最前面。
  const top = withCard.layout.tabBarLines.length;
  for (let row = 0; row < without.layout.windowRows; row += 1) {
    const covered = row >= overlay.topRow && row < overlay.topRow + overlay.lines.length;
    assert.equal(withCard.frame[top + row], covered ? withCard.frame[top + row] : without.frame[top + row], `row ${row}`);
    assert.ok(stripAnsi(withCard.frame[top + row]).startsWith('left-content-padding'), `row ${row}`);
  }
});

test('short windows drop the padding instead of cutting the title', () => {
  const state = createState({rows: 8});
  const {layout} = renderFrame(state);
  const {overlay} = layout;

  // 矮窗口优先保住正文：标题与说明都在，省略的是上下留白。
  assert.ok(overlay.lines.length <= layout.windowRows);
  assert.match(stripAnsi(overlay.lines[0]), /已复制 2 条消息/);
  assert.match(stripAnsi(overlay.lines[1]), /已写入剪贴板。/);
});

test('a single remaining window row keeps the title and drops the detail', () => {
  const render = renderNoticePopover({state: createState(), snapshot: NOTICE, windowRows: 1});

  assert.equal(render.overlay.lines.length, 1);
  assert.match(stripAnsi(render.overlay.lines[0]), /已复制 2 条消息/);
});

test('a long title never pushes the card above the window', () => {
  const render = renderNoticePopover({
    state: createState(),
    snapshot: {kind: 'notice', level: 'info', text: '提示'.repeat(80)},
    windowRows: 2
  });

  assert.equal(render.overlay.lines.length, 2);
  assert.equal(render.overlay.topRow, 0);
});

test('no window rows means no card', () => {
  assert.equal(renderNoticePopover({state: createState(), snapshot: NOTICE, windowRows: 0}), null);
  assert.equal(renderNoticePopover({state: createState({width: 6}), snapshot: NOTICE, windowRows: 4}), null);
});

test('narrow terminals shrink the card to the safe render width and wrap the text', () => {
  const state = createState({width: 28});
  const {layout} = renderFrame(state, {...NOTICE, text: '剪贴板不可用', detail: '复制选区失败：未找到可用的剪贴板命令'});
  const {overlay} = layout;

  assert.equal(displayWidth(overlay.lines[0]), safeRenderWidth(28));
  assert.equal(overlay.columnStart, 1);
  const text = stripAnsi(overlay.lines.join('\n'));
  assert.match(text, /剪贴板不可用/);
  assert.match(text, /复制选区失败/);
});

test('wrapped titles and details share the space after the rail and keep a blank column on the right', () => {
  const {overlay} = renderNoticePopover({
    state: createState({width: 11}),
    snapshot: {kind: 'notice', level: 'info', text: 'ABCDEFGH12345678', detail: 'abcdefgh12345678'},
    windowRows: 4
  });

  // 正文列宽 = 10 - 竖条 1 - 空格 1 - 右侧留白 1；每行末列恒为底色，文字不贴卡片边缘。
  assert.deepEqual(overlay.lines.map(stripAnsi), [
    '▌ ABCDEFG ',
    '▌ H12345… ',
    '▌ abcdefg ',
    '▌ h12345… '
  ]);
  assert.equal(overlay.columnStart, 1);
  for (const line of overlay.lines) {
    assert.equal(displayWidth(line), safeRenderWidth(11));
    assert.equal(stripAnsi(line).at(-1), ' ');
  }
});

test('a wide custom rail reserves its display width before the title and detail', () => {
  const customTheme = createTuiTheme({footer: {focusBar: '界'}});
  const {overlay} = renderNoticePopover({
    state: createState({width: 12, theme: customTheme}),
    snapshot: {kind: 'notice', level: 'warning', text: 'ABCDEFG', detail: '1234567'},
    windowRows: 2
  });

  // 双列竖条与右侧留白都先于正文占用列宽：11 列卡片里正文只有 7 列。
  assert.deepEqual(overlay.lines.map(stripAnsi), ['界 ABCDEFG ', '界 1234567 ']);
  for (const line of overlay.lines) assert.equal(displayWidth(line), safeRenderWidth(12));
});

test('long text is truncated with an ellipsis instead of pushing the card wider', () => {
  const state = createState();
  const {overlay} = renderNoticePopover({
    state,
    snapshot: {kind: 'notice', level: 'error', text: '失败'.repeat(200)},
    windowRows: 6
  });
  const content = overlay.lines.filter((line) => stripAnsi(line).trim() !== '');

  assert.ok(content.length <= MAX_CONTENT_ROWS);
  for (const line of overlay.lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(state.width));
  }
  assert.match(stripAnsi(content.at(-1)), /…/);
});

test('levels pick their own accent without changing the card background', () => {
  const coloredTheme = createTuiTheme({footer: {colors: {
    success: [11, 22, 33],
    accent: [44, 55, 66],
    warning: [77, 88, 99],
    danger: [110, 121, 132],
    codeBackground: [10, 20, 30]
  }}});

  for (const [level, rgb] of [
    ['success', '11;22;33'],
    ['info', '44;55;66'],
    ['warning', '77;88;99'],
    ['error', '110;121;132']
  ]) {
    const {overlay} = renderNoticePopover({
      state: createState({theme: coloredTheme}),
      snapshot: {kind: 'notice', level, text: '提示', detail: '说明'},
      windowRows: 6
    });
    for (const [index, text] of [[1, '提示'], [2, '说明']]) {
      const row = overlay.lines[index];
      assert.equal(stripAnsi(row).trimEnd(), `▌ ${text}`);
      assert.ok(row.includes(`\x1b[38;2;${rgb}m▌\x1b[39m `), level);
      assert.ok(row.startsWith('\x1b[48;2;10;20;30m'), level);
    }
  }
});

test('control characters are stripped before rendering', () => {
  const {overlay} = renderNoticePopover({
    state: createState(),
    snapshot: {kind: 'notice', level: 'info', text: '\x1b[31m红\x07色\x1b[0m'},
    windowRows: 6
  });

  assert.doesNotMatch(overlay.lines.join(''), /\x07/);
  // 通知文本自带的 SGR 不能改写卡片样式：净化后只剩字面文本。
  assert.equal((overlay.lines.join('').match(/\x1b\[31m/g) || []).length, 0);
  assert.match(stripAnsi(overlay.lines[1]), /红色/);
});
