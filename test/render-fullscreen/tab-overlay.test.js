const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * 把一行 ANSI 文本切成「背景色 + 可见文本」的连续段。
 *
 * 只关心背景色：色块边界是这一组卡片用例的断言对象，前景色与粗体不参与。
 */
function backgroundRuns(line) {
  const runs = [];
  let bg = '';
  let index = 0;

  while (index < line.length) {
    const sgr = /^\x1b\[([0-9;]*)m/.exec(line.slice(index));

    if (sgr) {
      const code = sgr[1];
      if (code === '' || code === '0') bg = '';
      else if (code.startsWith('48;')) bg = code;
      index += sgr[0].length;
      continue;
    }

    const last = runs[runs.length - 1];
    if (last && last.bg === bg) last.text += line[index];
    else runs.push({ bg, text: line[index] });
    index += 1;
  }

  return runs;
}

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
  assert.match(lines[4], /▌ .*会话 4/u);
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
  assert.match(lines.at(-1), /▌/u);
});

test('关闭确认：卡片贴住目标标签的关闭按钮，逐条列出风险并提供两个按钮', () => {
  const render = renderTabOverlay(
    {
      kind: 'close-confirm',
      reasons: ['有未发送草稿', '会停止当前生成'],
      focusedAction: 'cancel-close',
      hoveredAction: 'confirm-close'
    },
    { columns: 80, rows: 20, windowRows: 12, theme, anchorColumn: 60, closeAnchorColumn: 40 }
  );
  const lines = render.overlay.lines.map(stripAnsi);
  const cardWidth = displayWidth(render.overlay.lines[0]);

  // 卡片从标签栏下方首行展开，右边缘对齐关闭按钮右沿，只覆盖自身列区间。
  assert.equal(render.overlay.topRow, 0);
  assert.equal(render.overlay.takesFocus, true);
  assert.equal(render.overlay.dimsTranscript, false);
  // 宽度贴合内容：两个按钮（16 列）+ 间距（4）+ 两侧留白（各 2）。
  assert.equal(cardWidth, 24);
  assert.equal(render.overlay.columnStart + cardWidth - 1, 40);
  assert.ok(lines.every((line) => displayWidth(line) === cardWidth));
  assert.match(lines.join('\n'), /有未发送草稿/u);
  assert.match(lines.join('\n'), /会停止当前生成/u);

  // 焦点标记只在取消按钮上：悬停只加底色，不改变 Enter 的含义。
  const buttonRow = lines.findIndex((line) => line.includes('取消'));
  assert.match(lines[buttonRow], /▌ 取消/u);
  assert.match(lines[buttonRow], /关闭/u);
  assert.equal(lines[buttonRow].includes('▌ 关闭'), false);

  const mask = render.regions[0];
  assert.deepEqual({action: mask.target.action, start: mask.rowStart, end: mask.rowEnd}, {
    action: 'dismiss', start: 1, end: 20
  });
  const buttons = render.regions.filter((region) => region.target.action !== 'dismiss');
  assert.deepEqual(buttons.map((region) => region.target.action), ['cancel-close', 'confirm-close']);
  assert.ok(buttons.every((region) => region.rowStart === buttonRow + 1 && region.rowEnd === buttonRow + 1));
  // 两个按钮等宽（` ▌ ` 标记 + 标签 + 尾随空格），彼此间隔 4 列。
  assert.equal(buttons[0].columnEnd - buttons[0].columnStart + 1, 8);
  assert.equal(buttons[1].columnEnd - buttons[1].columnStart + 1, 8);
  assert.equal(buttons[1].columnStart - buttons[0].columnEnd - 1, 4);

  // 焦点色块从焦点条本身起算：竖条左侧那一格留着卡片底色，色块不越过前缀。
  const runs = backgroundRuns(render.overlay.lines[buttonRow]);
  const filled = runs.find((run) => run.text.includes('▌'));
  assert.equal(filled.text, '▌ 取消 ');
  assert.notEqual(runs[runs.indexOf(filled) - 1].bg, filled.bg);
});

test('关闭确认：风险原因超过三条时只列三行，末条补省略标记', () => {
  const reasons = ['有未发送草稿', '会停止当前生成', '会停止该会话的后台任务', '有等待中的确认', '会中断旁支对话'];
  const render = renderTabOverlay(
    {kind: 'close-confirm', reasons, focusedAction: 'cancel-close'},
    {columns: 80, rows: 20, windowRows: 16, theme, anchorColumn: 0, closeAnchorColumn: 0}
  );
  const lines = render.overlay.lines.map(stripAnsi);

  // 卡片不因原因变多而增高：留白 + 3 条原因 + 空白 + 按钮行 + 留白。
  assert.equal(lines.length, 7);
  assert.match(lines[3], /会停止该会话的后台任务…/u);
  assert.equal(lines.some((line) => line.includes('有等待中的确认')), false);
  assert.equal(lines[1].includes('…'), false);
});

test('关闭确认：行数不足时先丢留白再丢原因，按钮行始终保留', () => {
  const reasons = ['有未发送草稿', '会停止当前生成', '会停止该会话的后台任务'];
  const render = (windowRows) => renderTabOverlay(
    {kind: 'close-confirm', reasons, focusedAction: 'cancel-close'},
    {columns: 80, rows: 20, windowRows, theme, anchorColumn: 0, closeAnchorColumn: 0}
  );

  // 行数够时：顶部留白 + 3 条原因 + 空白 + 按钮行 + 底部留白。
  assert.equal(render(20).overlay.lines.length, 7);
  // 每少一行先失去底部留白，再失去顶部留白，最后失去原因与按钮之间的空白行。
  assert.equal(render(6).overlay.lines.length, 6);
  assert.equal(render(5).overlay.lines.length, 5);
  assert.equal(render(4).overlay.lines.length, 4);
  // 再少就逐条丢原因，按钮行与两个可点区域仍在。
  assert.equal(render(3).overlay.lines.length, 3);
  assert.equal(render(2).overlay.lines.length, 2);

  // 只剩一行时也要留住按钮：确认语义比说明更重要。
  const tight = render(1);
  assert.equal(tight.overlay.lines.length, 1);
  assert.match(stripAnsi(tight.overlay.lines[0]), /取消/u);
  assert.equal(tight.regions.filter((region) => region.target.action !== 'dismiss').length, 2);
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

test('极窄终端的关闭确认不会越过安全宽度，装不下按钮时只留遮罩', () => {
  for (const columns of [40, 22, 14, 12, 10]) {
    const render = renderTabOverlay(
      {kind: 'close-confirm', reasons: ['有未发送草稿'], focusedAction: 'confirm-close'},
      {columns, rows: 12, windowRows: 6, theme, anchorColumn: 0, closeAnchorColumn: 0}
    );

    for (const line of render.overlay.lines) {
      assert.ok(displayWidth(stripAnsi(line)) <= columns - 1, `${columns} 列终端出现超宽行`);
    }

    // 画面与命中区一致：没有卡片正文时不再发布按钮区域。
    assert.equal(
      render.regions.some((region) => region.target.action !== 'dismiss'),
      render.overlay.lines.length > 0,
      `${columns} 列终端的按钮区域与卡片不一致`
    );
  }

  // 卡片装不下按钮行时只保留遮罩：Esc 与点击卡片外仍然可以取消。
  const narrow = renderTabOverlay(
    {kind: 'close-confirm', reasons: ['有未发送草稿'], focusedAction: 'cancel-close'},
    {columns: 16, rows: 12, windowRows: 6, theme, anchorColumn: 0, closeAnchorColumn: 0}
  );
  assert.deepEqual(narrow.regions.map((region) => region.target.action), ['dismiss']);
});
