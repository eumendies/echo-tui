const test = require('node:test');
const assert = require('node:assert/strict');

const {createTuiTheme} = require('../../src/config/theme-config');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {createComposer} = require('../../src/input/composer');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');
const {calculatePageColumns} = require('../../src/render/footer/page-columns');
const {copyPageBodyHeight} = require('../../src/render/footer/copy-surface/preview');
const {surfaceScrollMetrics} = require('../../src/render/footer/surface-metrics');
const {composeFullscreenFrame, renderFullscreenFrameLayout} = require('../../src/render-fullscreen/frame-layout');
const {pageSurfaceBodyHeight, renderPageSurface} = require('../../src/render-fullscreen/pages');
const {ROW_BODY, ROW_PREVIEW_BODY, rowBodyBottom, rowRuleBottom} = require('../../src/render-fullscreen/pages/page');

const theme = createTuiTheme({});
const LONG_TEXT = [
  '## 全屏复制面板：交互示例',
  '',
  '移动光标会更新右侧预览，但不会改变勾选状态。选好后按 Enter，多条消息会按会话中的原始顺序拼接。',
  '',
  '```js',
  'function messageLabel(message) {',
  '  return message.text;',
  '}',
  '```',
  '',
  '这里是样例末尾。'
].join('\n');

function createMessages(count = 12) {
  return Array.from({length: count}, (_value, index) => ({
    id: `message-${index}`,
    role: index % 2 === 0 ? 'user' : 'assistant',
    text: index === 3 ? LONG_TEXT : `第 ${index + 1} 条消息正文`,
    selected: index === 3
  }));
}

function createSurface(overrides = {}) {
  return {
    kind: 'copy',
    title: '/copy 复制消息',
    messages: createMessages(),
    selectedId: 'message-3',
    selectedIds: ['message-3'],
    ...overrides
  };
}

function render(surface = createSurface(), options = {}) {
  const layout = renderPageSurface(surface, {
    width: 100,
    rows: 26,
    theme,
    view: {focusedPane: 'list', scroll: {}},
    ...options
  });
  assert.notEqual(layout, null);
  return layout;
}

function createState(overrides = {}) {
  return {
    composer: createComposer('draft'),
    commandSurface: null,
    commandView: {focusedPane: 'list', scroll: {}},
    footerInteractionId: 'command-session',
    pending: null,
    working: null,
    statusLine: {projectName: 'echo_tui', model: {label: 'gpt-4o'}, mode: 'idle'},
    theme,
    renderPreferences: DEFAULT_RENDER_PREFERENCES,
    mouseInteractionEnabled: true,
    rows: 20,
    width: 100,
    ...overrides
  };
}

test('the page fills the frame with title, summary, column heads and hints', () => {
  const layout = render();
  const text = layout.lines.map(stripAnsi);

  assert.equal(layout.lines.length, 26);
  assert.equal(layout.showCursor, false);
  // 页面首行就是标题：没有页眉、产品名或前置空行。
  assert.match(text[0], /^ {3}\/copy 复制消息$/);
  assert.match(text[1], /^ {3}─+$/);
  assert.match(text[2], /● 已选择 1/);
  assert.match(text[2], /12 条可复制消息/);
  assert.match(text[3], /会话消息/);
  assert.match(text[3], /4 \/ 12/);
  assert.match(text[3], /原文预览/);
  assert.match(text[25], /Enter 复制/);
  assert.match(text[25], /Esc 取消/);
  assert.equal(text.some((line) => /╭|─╮|DEMO|^ {3}echo\b/.test(line)), false);
  for (const line of layout.lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(100), `line exceeds safe width: ${JSON.stringify(stripAnsi(line))}`);
  }
});

test('the list window centers the selected message and keeps more rows inert', () => {
  const messages = Array.from({length: 25}, (_value, index) => ({
    id: `message-${index}`,
    role: index % 2 === 0 ? 'user' : 'assistant',
    text: `第 ${index + 1} 条消息`,
    selected: index === 4 || index === 23
  }));
  const layout = render(createSurface({messages, selectedId: 'message-23', selectedIds: ['message-23', 'message-4']}));
  const text = layout.lines.map(stripAnsi);
  const selectedRow = text.findIndex((line) => line.includes('▌ ● Assistant'));
  const moreRow = text.findIndex((line) => line.includes('↑') && line.includes('更多'));

  assert.ok(selectedRow >= ROW_BODY);
  assert.match(text[selectedRow], /第 24 条消息/);
  assert.match(text[2], /● 已选择 2/);
  assert.ok(moreRow >= ROW_BODY);
  assert.equal(layout.clickCandidates.some((region) => region.rowStart === moreRow), false);
  assert.equal(layout.clickCandidates.every((region) => region.rowStart >= ROW_BODY), true);
});

test('the preview shows the source text without markdown styling or added indentation', () => {
  const layout = render();
  const joined = layout.lines.map(stripAnsi).join('\n');

  assert.match(joined, /Assistant · 已勾选/);
  assert.match(joined, /第 4 条 · \d+ 行/);
  assert.match(joined, /## 全屏复制面板：交互示例/);
  assert.match(joined, /```js/);
  // 预览列按源文本缩进显示，续行保留原有两个空格。
  assert.equal(layout.lines.map(stripAnsi).some((line) => line.includes('│ function messageLabel(message) {')), true);
  assert.equal(layout.lines.map(stripAnsi).some((line) => line.includes('│   return message.text;')), true);
  // Markdown 标记不被解析成样式：标题行不带粗体转义。
  assert.equal(layout.lines.some((line) => line.includes('\x1b[1m## 全屏复制面板')), false);
});

test('narrow terminals keep the focused pane only', () => {
  const list = render(createSurface(), {width: 56, rows: 18});
  const listText = list.lines.map(stripAnsi).join('\n');

  assert.equal(list.lines.length, 18);
  assert.match(listText, /会话消息/);
  assert.equal(listText.includes('│'), false);
  assert.equal(listText.includes('原文预览'), false);
  // 单栏只看列表：只有列表列可滚，宽屏的右栏区域不发布。
  assert.deepEqual(list.wheelCandidates.map(({pane}) => pane), ['list']);

  const preview = render(createSurface(), {width: 56, rows: 18, view: {focusedPane: 'content', scroll: {}}});
  const previewText = preview.lines.map(stripAnsi).join('\n');

  assert.match(previewText, /原文预览/);
  assert.match(previewText, /## 全屏复制面板/);
  assert.equal(previewText.includes('会话消息'), false);
  assert.match(previewText, /←\/Tab 列表/);
  assert.deepEqual(preview.wheelCandidates.map(({pane}) => pane), ['secondary']);
});

test('the body height, the slice and the scroll bound come from the same derivation', () => {
  for (const rows of [14, 18, 20, 26, 40]) {
    for (const hasNotice of [false, true]) {
      const surface = createSurface(hasNotice ? {notice: '请先选择至少一条消息'} : {});
      const bodyHeight = rows - 10 - (hasNotice ? 1 : 0);

      assert.equal(pageSurfaceBodyHeight(surface, rows), bodyHeight);
      assert.equal(copyPageBodyHeight(rows, hasNotice), bodyHeight);
      assert.equal(rowBodyBottom(rows) - ROW_PREVIEW_BODY + 1 - (hasNotice ? 1 : 0), bodyHeight);
    }
  }

  const surface = createSurface({
    messages: [{id: 'message-0', role: 'assistant', text: Array.from({length: 400}, (_value, index) => `line ${index + 1}`).join('\n'), selected: true}],
    selectedId: 'message-0',
    selectedIds: ['message-0']
  });
  const rows = 26;
  const bodyHeight = pageSurfaceBodyHeight(surface, rows);
  const metrics = surfaceScrollMetrics(surface, {width: 100, bodyHeight, presentation: 'page'});

  assert.equal(metrics.windowSize, bodyHeight);
  assert.equal(metrics.maxScroll, 400 - bodyHeight);

  const bottom = render(surface, {rows, view: {focusedPane: 'content', scroll: {content: metrics.maxScroll}}});
  assert.match(stripAnsi(bottom.lines.join('\n')), /line 400/);
  const over = render(surface, {rows, view: {focusedPane: 'content', scroll: {content: 9999}}});
  assert.deepEqual(over.lines, bottom.lines);
});

test('one visible message row publishes one click target inside the list column', () => {
  const layout = render();
  const columns = calculatePageColumns(100);

  assert.equal(layout.clickCandidates.length, 12);
  for (const region of layout.clickCandidates) {
    assert.equal(region.target.kind, 'command_copy_message');
    assert.equal(region.rowStart, region.rowEnd);
    assert.equal(region.columnStart, columns.margin + 1);
    assert.equal(region.columnEnd, columns.margin + columns.leftWidth);
    assert.match(stripAnsi(layout.lines[region.rowStart]), /(User|Assistant)/);
  }

  // 两栏各有一条滚轮区域：左栏逐项移动消息，右栏只滚动原文。
  assert.deepEqual(layout.wheelCandidates.map(({pane}) => pane), ['list', 'secondary']);
  const wheel = layout.wheelCandidates.find(({pane}) => pane === 'secondary');
  const listWheel = layout.wheelCandidates.find(({pane}) => pane === 'list');
  assert.equal(wheel.pane, 'secondary');
  assert.equal(wheel.rowStart, ROW_PREVIEW_BODY);
  assert.equal(wheel.rowEnd, rowBodyBottom(26));
  assert.ok(wheel.columnStart > columns.margin + columns.leftWidth);
  assert.ok(wheel.columnEnd <= safeRenderWidth(100));
  assert.equal(listWheel.rowStart, ROW_BODY);
  assert.ok(listWheel.columnEnd < wheel.columnStart);

  const empty = render(createSurface({messages: [], selectedId: '', selectedIds: []}));
  assert.deepEqual(empty.clickCandidates, []);
  assert.match(stripAnsi(empty.lines.join('\n')), /暂无可复制消息/);
});

test('notice takes one row above the bottom rule and shrinks both panes', () => {
  const surface = createSurface({notice: '请先选择至少一条消息'});
  const layout = render(surface);
  const noticeRow = rowRuleBottom(26) - 1;

  assert.equal(pageSurfaceBodyHeight(surface, 26), 15);
  assert.match(stripAnsi(layout.lines[noticeRow]), /请先选择至少一条消息/);
  assert.match(stripAnsi(layout.lines[rowRuleBottom(26)]), /^ {3}─+$/);
  assert.equal(layout.clickCandidates.every((region) => region.rowEnd < noticeRow), true);
  assert.equal(layout.wheelCandidates.find(({pane}) => pane === 'secondary').rowEnd, rowBodyBottom(26) - 1);
});

test('tiny terminals degrade to a single resize hint', () => {
  for (const [width, rows] of [[28, 20], [100, 13]]) {
    const layout = render(createSurface(), {width, rows});

    assert.equal(layout.lines.length, rows);
    assert.match(stripAnsi(layout.lines[0]), /Resize terminal · Esc/);
    assert.equal(layout.lines.slice(1).join(''), '');
  }
});

test('the fullscreen frame hands the whole screen to the copy page', () => {
  const layout = renderFullscreenFrameLayout(createState({commandSurface: createSurface()}));

  assert.equal(layout.windowRows, 0);
  assert.equal(layout.footer.lines.length, layout.rows - 1);
  assert.equal(layout.overlay, undefined);
  assert.deepEqual(composeFullscreenFrame([], layout), [...layout.tabBarLines, ...layout.footer.lines]);

  const clicks = layout.footer.regions.filter((region) => region.kind === 'click');
  assert.ok(clicks.length > 0);
  assert.equal(clicks.every((region) => region.owner === 'command-session'), true);
  assert.equal(clicks.every((region) => region.space === 'footer'), true);
  assert.equal(clicks.some((region) => region.target.kind === 'command' && region.target.target.kind === 'command_copy_message'), true);
});
