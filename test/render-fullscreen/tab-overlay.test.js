const test = require('node:test');
const assert = require('node:assert/strict');

const { createTuiTheme } = require('../../src/config/theme-config');
const { displayWidth, stripAnsi } = require('../../src/render/layout');
const { renderTabOverlay } = require('../../src/render-fullscreen/tab-bar/tab-overlay');

const theme = createTuiTheme({});

function barItem(id, title, overrides = {}) {
  return { id, title, active: false, running: false, unread: false, waiting: false, ...overrides };
}

test('溢出列表：列出全部标签、标出当前项，遮罩从标签栏以下开始', () => {
  const items = Array.from({ length: 5 }, (_value, index) => barItem(`tab-${index + 1}`, `会话 ${index + 1}`, { active: index === 1 }));
  const render = renderTabOverlay(
    { kind: 'tab-list', items, selectedIndex: 3 },
    { columns: 60, rows: 10, windowRows: 8, theme, anchorColumn: 57 }
  );
  const lines = render.overlay.lines.map(stripAnsi);
  const text = lines.join('\n');

  // 下拉菜单只覆盖右侧列区间，接管焦点但不压暗会话。
  assert.ok(render.overlay.columnStart > 1);
  assert.equal(render.overlay.takesFocus, true);
  assert.equal(render.overlay.dimsTranscript, false);
  assert.equal(render.overlay.topRow, 0);
  // 右边缘对齐溢出入口末端（57 + 3 - 1 = 59），宽度收敛在上限内。
  assert.equal(render.overlay.columnStart + displayWidth(render.overlay.lines[0]) - 1, 59);
  const boxWidth = displayWidth(render.overlay.lines[0]);
  assert.equal(boxWidth, 48);
  assert.equal(render.overlay.columnStart + boxWidth - 1, 59);
  // 每一行都与卡片同宽：矩形边界整齐，左侧会话片段不受影响。
  assert.ok(render.overlay.lines.every((line) => displayWidth(line) === boxWidth));
  assert.match(text, /会话标签/u);
  assert.match(lines[0], /4\/5/u);
  // 焦点行有前缀，活动标签有右对齐徽标，两者互不覆盖。
  assert.match(lines[4], /› .*会话 4/u);
  assert.match(lines[2], /会话 2\s+✓/u);
  // 不提供分屏动作或提示。
  assert.equal(/分屏/u.test(text), false);

  // 遮罩从内容区第一行（屏幕第二行）开始：标签栏本身仍可点。
  const mask = render.regions.find((region) => region.target.action === 'dismiss');
  assert.equal(mask.rowStart, 1);
  assert.equal(mask.rowEnd, 10);
  // 下拉行用独立动作：hover 身份不与标签槽位冲突。
  assert.equal(render.regions.filter((region) => region.target.action === 'menu-row').length, 5);
  // 菜单自身只占列区间：区域与矩形同宽同起点。
  const firstRow = render.regions.find((region) => region.target.action === 'menu-row');
  assert.equal(firstRow.columnStart, render.overlay.columnStart);
  assert.equal(firstRow.columnEnd, render.overlay.columnStart + displayWidth(render.overlay.lines[0]) - 1);
});

test('溢出列表按窗口高度收敛可见行，焦点行始终在窗口内', () => {
  const items = Array.from({ length: 8 }, (_value, index) => barItem(`tab-${index + 1}`, `会话 ${index + 1}`));
  const render = renderTabOverlay(
    { kind: 'tab-list', items, selectedIndex: 7 },
    { columns: 60, rows: 8, windowRows: 4, theme, anchorColumn: 38 }
  );
  const lines = render.overlay.lines.map(stripAnsi);

  // 窗口只有 4 行：标题 + 3 条，焦点在最后一条。
  assert.equal(lines.length, 4);
  assert.match(lines[0], /会话标签/u);
  assert.match(lines.at(-1), /会话 8/u);
  assert.match(lines.at(-1), /›/u);
});

test('关闭确认：标题、原因与两个可点按钮贴住窗口底部', () => {
  const render = renderTabOverlay(
    { kind: 'close-confirm', title: '重构状态面板', reason: '有未发送草稿', hoveredAction: 'confirm-close' },
    { columns: 40, rows: 10, windowRows: 6, theme, anchorColumn: 30 }
  );
  const lines = render.overlay.lines.map(stripAnsi);
  const text = lines.join('\n');

  // 通栏确认条：贴着会话窗口底部，从第 1 列起整行覆盖，不压暗也不收窄。
  assert.equal(render.overlay.columnStart, 1);
  assert.equal(render.overlay.takesFocus, true);
  assert.equal(render.overlay.dimsTranscript, false);
  assert.equal(render.overlay.topRow, 3);
  assert.ok(lines.every((line) => displayWidth(line) === 39));
  assert.match(text, /关闭「重构状态面板」？/u);
  assert.match(text, /有未发送草稿/u);
  assert.deepEqual(
    render.regions
      .filter((region) => region.target.action !== 'dismiss')
      .map((region) => ({ action: region.target.action, row: region.rowStart, start: region.columnStart, end: region.columnEnd })),
    [
      { action: 'cancel-close', row: 6, start: 2, end: 7 },
      { action: 'confirm-close', row: 6, start: 8, end: 13 }
    ]
  );
});

test('会话窗口没有高度时浮层无处安放', () => {
  const render = renderTabOverlay(
    { kind: 'tab-list', items: [barItem('tab-1', '新会话')], selectedIndex: 0 },
    { columns: 60, rows: 0, windowRows: 0, theme, anchorColumn: 38 }
  );

  assert.equal(render, null);
});

test('列表溢出时发布滚轮区域，放得下时不发布', () => {
  const many = Array.from({length: 20}, (_value, index) => barItem(`tab-${index + 1}`, `会话 ${index + 1}`));
  const options = {columns: 60, rows: 20, windowRows: 8, theme, anchorColumn: 40};
  const overflowing = renderTabOverlay({kind: 'tab-list', items: many, selectedIndex: 19}, options);
  const wheel = overflowing.regions.filter((region) => region.kind === 'wheel');

  // 控制器实现了 handleWheel，区域必须存在，否则滚轮会落到背后的会话窗口上。
  assert.equal(wheel.length, 1);
  assert.deepEqual(wheel[0].target, {pane: 'popover'});
  assert.equal(wheel[0].space, 'screen');

  const fitting = renderTabOverlay({kind: 'tab-list', items: many.slice(0, 3), selectedIndex: 0}, options);
  assert.equal(fitting.regions.filter((region) => region.kind === 'wheel').length, 0);
});

test('极窄终端的关闭确认行不会越过安全宽度', () => {
  for (const columns of [40, 14, 12, 10]) {
    const render = renderTabOverlay(
      {kind: 'close-confirm', title: '会话', reason: '有未发送草稿', hoveredAction: 'confirm-close'},
      {columns, rows: 12, windowRows: 6, theme, anchorColumn: 0}
    );

    for (const line of render.overlay.lines) {
      assert.ok(displayWidth(stripAnsi(line)) <= columns - 1, `${columns} 列终端出现超宽行`);
    }
  }

  // 放不下时不再发布按钮区域：画面与命中区必须一致。
  const narrow = renderTabOverlay(
    {kind: 'close-confirm', title: '会话', reason: '有未发送草稿'},
    {columns: 10, rows: 12, windowRows: 6, theme, anchorColumn: 0}
  );
  assert.deepEqual(narrow.regions.map((region) => region.target.action), ['dismiss']);
});
