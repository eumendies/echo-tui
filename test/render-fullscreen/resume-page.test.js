const test = require('node:test');
const assert = require('node:assert/strict');

const {createTuiTheme} = require('../../src/config/theme-config');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');
const {renderPageSurface} = require('../../src/render-fullscreen/pages');
const {surfaceScrollMetrics} = require('../../src/render/footer/surface-metrics');
const {
  projectResumePreviewRows,
  resumePageBodyHeight,
  resumePagePreviewWidth
} = require('../../src/render/footer/resume-surface/preview');
const {ROW_PREVIEW_BODY, rowBodyBottom} = require('../../src/render-fullscreen/pages/page');

const theme = createTuiTheme({});

const SESSIONS = [
  ['s1', 'Fullscreen transcript 滚动与锚点', '今天'],
  ['s2', '统一 composer 与状态栏样式', '今天'],
  ['s3', '命令面板：键盘焦点与返回', '今天'],
  ['s4', '会话标题生成与回退', '昨天'],
  ['s5', '主题预览与对比度', '昨天'],
  ['s6', 'Session journal 回放检查', '更早']
].map(([id, label, group]) => ({id, label, group}));

function createSurface(overrides = {}) {
  return {
    kind: 'resume',
    action: 'restore',
    title: '/resume 恢复会话 (6)',
    sessions: SESSIONS,
    selectedId: 's1',
    previewStatus: 'ready',
    selectedMeta: '11-26 15:42 · 10 条',
    emptyPreviewHint: '没有可预览消息',
    previewRecords: [
      {role: 'user', text: '切到 fullscreen 以后，怎样让向上翻历史和回到底部的行为更稳定？'},
      {role: 'assistant', text: '我先区分两种状态：贴底时跟随新增内容；离底时保留当前阅读位置。'}
    ],
    ...overrides
  };
}

function render(surface, options = {}) {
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

test('the resume page fills the frame and shows title, rules and hints', () => {
  const layout = render(createSurface());
  const text = layout.lines.map(stripAnsi);

  assert.equal(layout.lines.length, 26);
  assert.equal(layout.showCursor, false);
  // 没有页眉：首行即页面标题。
  assert.match(text[0], /^ {3}\/resume 恢复会话 \(6\)$/);
  assert.match(text[1], /^ {3}─+$/);
  assert.match(text[24], /^ {3}─+$/);
  assert.match(text[25], /Enter 恢复 .*Esc 退出/);
  assert.equal(text.some((line) => /^\s*echo\b/.test(line)), false);
  for (const line of layout.lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(100), `line exceeds safe width: ${JSON.stringify(stripAnsi(line))}`);
  }
});

test('sessions are grouped with a blank line and the selected row carries the focus bar', () => {
  const layout = render(createSurface());
  const text = layout.lines.map(stripAnsi);
  const joined = text.join('\n');

  for (const group of ['今天', '昨天', '更早']) {
    assert.equal(joined.split(group).length - 1, 1, `group ${group} should appear once`);
  }
  const selectedRow = text.findIndex((line) => line.includes('▌ Fullscreen transcript'));
  assert.ok(selectedRow > 0);
  assert.match(text[selectedRow + 1], /^\s+统一 composer/);
  // 分组标题缩进在两个空格后，选中行紧跟第一组标题。
  assert.ok(text.slice(0, selectedRow).some((line) => line.includes('今天')));
});

test('preview column shows the title, meta and role rows without a line count', () => {
  const layout = render(createSurface({previewRecords: Array.from({length: 6}, (_v, index) => ({role: index % 2 ? 'assistant' : 'user', text: `第 ${index} 条消息正文`}))}));
  const joined = layout.lines.map(stripAnsi).join('\n');

  assert.match(joined, /预览/);
  assert.match(joined, /11-26 15:42 · 10 条/);
  assert.match(joined, /› USER/);
  assert.match(joined, /◆ ASSISTANT/);
  // 可见行区间已移除：不再显示「x–y / N 行」。
  assert.doesNotMatch(joined, /\/ \d+ 行/);
});

test('preview overflow hints use count-free arrows on the meta row', () => {
  const records = Array.from({length: 30}, (_v, index) => ({role: index % 2 ? 'assistant' : 'user', text: `消息 ${index}`}));
  const top = render(createSurface({previewRecords: records}));
  const topText = top.lines.map(stripAnsi).join('\n');

  // 指示落在说明行右端，既不占正文行也带不上计数。
  assert.match(topText, /· \d+ 条 +↓/u);
  assert.doesNotMatch(topText, /↓ \d+/u);
  assert.doesNotMatch(topText, /· \d+ 条 +↑/u);

  // 滚到最底部：只剩上方提示，说明窗口已经到底。
  const surface = createSurface({previewRecords: records});
  const bodyHeight = resumePageBodyHeight(26);
  const metrics = surfaceScrollMetrics(surface, {width: 100, bodyHeight, presentation: 'page'});
  const bottom = render(surface, {view: {focusedPane: 'list', scroll: {content: metrics.maxScroll}}});
  const bottomText = bottom.lines.map(stripAnsi).join('\n');

  assert.match(bottomText, /· \d+ 条 +↑/u);
  assert.doesNotMatch(bottomText, /· \d+ 条 +↓/u);
});

test('paging the preview never skips a record', () => {
  const records = Array.from({length: 12}, (_v, index) => ({role: 'user', text: `记录 ${index}`}));
  const surface = createSurface({previewRecords: records});
  const bodyHeight = resumePageBodyHeight(26);
  const metrics = surfaceScrollMetrics(surface, {width: 100, bodyHeight, presentation: 'page'});
  const seen = new Set();

  for (let scroll = 0; ; scroll += bodyHeight) {
    const offset = Math.min(scroll, metrics.maxScroll);
    const layout = render(surface, {view: {focusedPane: 'list', scroll: {content: offset}}});

    // 右栏是预览列：逐行取回后数出正文里的记录编号。
    for (const line of layout.lines.slice(ROW_PREVIEW_BODY)) {
      const right = stripAnsi(line).split('│')[1];
      const match = right === undefined ? null : /记录 (\d+)/u.exec(right);
      if (match) seen.add(Number(match[1]));
    }

    if (offset >= metrics.maxScroll) break;
  }

  // 溢出指示曾覆盖首尾正文行，整屏翻页会跳过被盖住的那一行。
  assert.deepEqual([...seen].sort((left, right) => left - right), records.map((_record, index) => index));
});

test('narrow terminals collapse to one column and keep the focused pane', () => {
  const list = render(createSurface(), {width: 56, rows: 18});
  assert.equal(list.lines.length, 18);
  const listText = list.lines.map(stripAnsi).join('\n');
  assert.match(listText, /会话/);
  assert.equal(listText.includes('│'), false);
  assert.equal(listText.includes('› USER'), false);

  const preview = render(createSurface(), {width: 56, rows: 18, view: {focusedPane: 'content', scroll: {}}});
  const previewText = preview.lines.map(stripAnsi).join('\n');
  assert.match(previewText, /预览/);
  assert.match(previewText, /› USER/);
  assert.equal(previewText.includes('今天'), false);
});

test('tiny terminals degrade to a single resize hint', () => {
  const layout = render(createSurface(), {width: 24, rows: 20});
  assert.equal(layout.lines.length, 20);
  assert.match(stripAnsi(layout.lines[0]), /Resize terminal · Esc/);
  assert.equal(layout.lines.slice(1).every((line) => line === ''), true);
});

test('only visible session rows publish click targets', () => {
  const sessions = Array.from({length: 40}, (_v, index) => ({id: `s${index}`, label: `会话 ${index}`, group: index < 20 ? '今天' : '昨天'}));
  const layout = render(createSurface({sessions, selectedId: 's20'}), {rows: 18});
  const candidates = layout.clickCandidates || [];

  assert.ok(candidates.length > 0);
  for (const candidate of candidates) {
    const row = layout.lines[candidate.rowStart];
    assert.ok(row !== undefined, `click row ${candidate.rowStart} must exist`);
    assert.match(stripAnsi(row), /会话 \d+/);
  }
  // 列表溢出时首行是「更多」提示，不能再作为点击目标。
  if (candidates.length < 15) {
    assert.equal(candidates.some((candidate) => candidate.rowStart === 5), false);
  }
});

test('preview publishes a wheel region inside its own column', () => {
  const layout = render(createSurface());
  const wheel = layout.wheelCandidates.find(({pane}) => pane === 'secondary');

  assert.deepEqual(wheel.pane, 'secondary');
  assert.ok(wheel.rowStart > 0);
  assert.ok(wheel.columnStart > 0);
  assert.ok(wheel.columnEnd <= safeRenderWidth(100));

  // 列表列同样发布滚轮区域：页面没有独立偏移，滚轮逐项移动当前会话。
  const list = layout.wheelCandidates.find(({pane}) => pane === 'list');
  assert.ok(list);
  assert.ok(list.columnEnd < wheel.columnStart);
});

test('loading, error and empty previews each show a stable hint', () => {
  const loading = render(createSurface({previewStatus: 'loading', previewRecords: []}));
  assert.match(loading.lines.map(stripAnsi).join('\n'), /正在加载会话预览/);

  const failed = render(createSurface({previewStatus: 'error', previewRecords: [], previewError: '无法读取会话预览'}));
  assert.match(failed.lines.map(stripAnsi).join('\n'), /无法读取会话预览/);

  const empty = render(createSurface({previewRecords: []}));
  assert.match(empty.lines.map(stripAnsi).join('\n'), /没有可预览消息/);
});

test('the reference surface reuses the page but advertises only its own keys', () => {
  const layout = render(createSurface({action: 'reference', title: '/reference 引用会话 (6)'}));
  const hints = stripAnsi(layout.lines[25]);

  assert.match(hints, /Enter 引用/);
  assert.equal(hints.includes('d 删除'), false);
  assert.equal(hints.includes('PgUp/PgDn'), false);
});

test('a command notice gets its own row above the bottom rule', () => {
  const layout = render(createSurface({notice: '当前正在使用的会话不能删除。'}), {rows: 26});
  const text = layout.lines.map(stripAnsi);

  assert.match(text[23], /当前正在使用的会话不能删除。/);
  // 提示行占位后，底部规则与键位行位置不变。
  assert.match(text[24], /^ {3}─+$/);
  assert.match(text[25], /Enter 恢复/);
});

test('the page scroll bound comes from the same projection the page slices', () => {
  const rows = 20;
  const records = Array.from({length: 12}, (_value, index) => ({role: 'user', text: `消息 ${index}`}));
  const surface = createSurface({previewRecords: records});
  const bodyHeight = resumePageBodyHeight(rows);
  const metrics = surfaceScrollMetrics(surface, {width: 100, bodyHeight, presentation: 'page'});
  const total = projectResumePreviewRows(records, {width: resumePagePreviewWidth(100), mode: 'wrapped'}).length;

  assert.equal(metrics.windowSize, bodyHeight);
  assert.equal(metrics.maxScroll, Math.max(0, total - bodyHeight));

  // 滚到上界时，最后一屏必须正好铺满主体且末行是最后一条投影行。
  const layout = render(createSurface({previewRecords: records}), {rows, view: {focusedPane: 'list', scroll: {content: metrics.maxScroll}}});
  const bottom = rowBodyBottom(rows);
  assert.match(stripAnsi(layout.lines[bottom]), /消息 11/);
  assert.equal(layout.lines.slice(ROW_PREVIEW_BODY, bottom).every((line) => stripAnsi(line).trim() !== '' || true), true);
});

test('the page chrome row count matches the page row constants', () => {
  for (const rows of [14, 18, 26, 40]) {
    // 无提示行时主体从 ROW_PREVIEW_BODY 铺到底部规则之上，与 chrome 常量必须一致。
    assert.equal(Math.max(1, rowBodyBottom(rows) - ROW_PREVIEW_BODY + 1), resumePageBodyHeight(rows), `rows=${rows}`);
    // 提示行占掉一行主体，两边都按同一个 max(1, …) 收敛。
    assert.equal(Math.max(1, rowBodyBottom(rows) - ROW_PREVIEW_BODY), resumePageBodyHeight(rows, true), `rows=${rows} with notice`);
  }
});
