'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {stripVTControlCharacters: strip} = require('node:util');

const {createTuiTheme} = require('../../src/config/theme-config');
const {displayWidth} = require('../../src/render/layout');
const {surfaceHint} = require('../../src/render/footer/surface-hints');
const {surfaceScrollMetrics} = require('../../src/render/footer/surface-metrics');
const {resolveFieldLabelWidth} = require('../../src/render/footer/cells');
const {calculatePageColumns} = require('../../src/render/footer/page-columns');
const {hooksPageBodyHeight, renderHooksPage} = require('../../src/render-fullscreen/pages/hooks-page');
const {isPageSurface, pageSurfaceBodyHeight, renderPageSurface} = require('../../src/render-fullscreen/pages');

const theme = createTuiTheme({});

const EVENTS = [
  ['assistant_turn_start', 2],
  ['assistant_turn_end', 1],
  ['assistant_turn_error', 0],
  ['assistant_turn_cancelled', 0],
  ['tool_call_start', 0],
  ['tool_call_end', 1],
  ['tool_approval_request', 0],
  ['tool_approval_response', 0],
  ['user_question_request', 0],
  ['user_question_response', 0],
  ['compaction_end', 1]
];

const ENTRIES = [
  {command: 'echo "prepare session"', enabled: true, timeoutMs: 5000},
  {command: 'echo "optional audit"', enabled: false, timeoutMs: 1500}
];

/** 事件总览：焦点事件下没有条目，摘要列给空态说明。 */
function createEventsSurface(overrides = {}) {
  return {
    kind: 'hooks',
    title: 'HOOKS',
    mode: 'events',
    events: EVENTS.map(([event, count]) => ({event, count})),
    selectedEvent: 'assistant_turn_start',
    eventIndex: 0,
    entries: [],
    entryIndex: 0,
    detailIndex: 0,
    ...overrides
  };
}

/** 条目列表：两条 Hook 加「添加」「保存」两个动作行。 */
function createEntriesSurface(overrides = {}) {
  return createEventsSurface({
    mode: 'entries',
    events: [{event: 'assistant_turn_start', count: 2}],
    entries: ENTRIES.map((entry) => ({...entry})),
    ...overrides
  });
}

/** 条目详情：默认命令折成 10 行，用来验证窗口与滚动上界。 */
function createDetailSurface(overrides = {}) {
  return createEventsSurface({
    mode: 'entryDetail',
    events: [{event: 'tool_call_end', count: 1}],
    selectedEvent: 'tool_call_end',
    entries: [{
      command: Array.from({length: 10}, (_unused, index) => `echo line ${index + 1}`).join('\n'),
      enabled: true,
      timeoutMs: 1000
    }],
    ...overrides
  });
}

function render(surface, {width = 100, rows = 20, scroll = 0} = {}) {
  return renderHooksPage(surface, {width, rows, theme, view: {focusedPane: 'list', scroll}});
}

function plain(layout) {
  return layout.lines.map((line) => strip(line));
}

/** 按可见列取字符：宽字符占两列，测试里的列断言必须与终端列同一口径。 */
function charAtColumn(line, column) {
  let used = 0;

  for (const char of strip(line)) {
    const width = displayWidth(char);

    if (used + width > column) {
      return char;
    }

    used += width;
  }

  return '';
}

test('hooks 走整屏页面分派，主体高度与页面预算同源', () => {
  const events = createEventsSurface();
  const detail = createDetailSurface();

  assert.equal(isPageSurface('hooks'), true);
  assert.equal(pageSurfaceBodyHeight(events, 20), hooksPageBodyHeight(events, 20));
  assert.equal(pageSurfaceBodyHeight(detail, 20), hooksPageBodyHeight(detail, 20));
  assert.notEqual(renderPageSurface(events, {width: 100, rows: 20, theme, view: {focusedPane: 'list', scroll: {}}}), null);

  // 列表层多出栏头与栏头下的空行，详情层把这些行全部还给命令正文。
  assert.equal(hooksPageBodyHeight(events, 20), 11);
  assert.equal(hooksPageBodyHeight(detail, 20), 13);

  const layout = render(events, {rows: 20});
  assert.equal(layout.lines.length, 20);
  assert.equal(layout.showCursor, false);
});

test('events 层给出事件清单、计数与焦点事件的摘要列', () => {
  const surface = createEventsSurface({entries: ENTRIES.map((entry) => ({...entry}))});
  const rows = plain(render(surface, {width: 100, rows: 20}));
  const indent = ' '.repeat(calculatePageColumns(100).margin);

  assert.equal(rows[0], `${indent}HOOKS`);
  assert.match(rows[2], /11 个生命周期事件 · 共 5 个 Hook/u);
  assert.match(rows[4], /▌ 事件 +1 \/ 11 │ +事件摘要/u);
  assert.match(rows[6], /▌ assistant_turn_start +2 个 Hook/u);
  assert.match(rows[9], /assistant_turn_cancelled +0 个 Hook/u);
  // 摘要列与列表同高：焦点事件下的 Hook 逐条列出，空态给说明而不是留白。
  assert.match(rows[6], /│.*assistant_turn_start/u);
  assert.match(rows[7], /│.*2 个 Hook/u);
  // 条目标题与命令分两行：命令只有独占一行才有完整栏宽，否则分栏下限处会被截断。
  assert.match(rows[9], /│ +#1 ● 启用 · 5000ms\s*$/u);
  assert.match(rows[10], /│ +echo "prepare session"\s*$/u);
  assert.match(rows[11], /│ +#2 ○ 禁用 · 1500ms\s*$/u);
  assert.match(rows[12], /│ +echo "optional audit"\s*$/u);

  const emptyRows = plain(render(createEventsSurface(), {width: 100, rows: 20}));
  assert.match(emptyRows[9], /│.*当前事件没有 Hook 配置。/u);
});

test('摘要列按栏宽折行：分栏下限处仍能读到命令，而不是省略号', () => {
  const command = 'echo "prepare session and a trailing tail that does not fit in one pane line"';
  const rows = plain(render(createEventsSurface({entries: [{command, enabled: true, timeoutMs: 5000}]}), {width: 82, rows: 20}));
  const pane = rows.slice(6, 14).map((line) => (line.split('│')[1] ?? '').trim()).filter((line) => line !== '');
  const head = pane.indexOf('#1 ● 启用 · 5000ms');

  assert.ok(head >= 0, `条目标题独占一行\n${pane.join('\n')}`);

  // 命令折行后每行都不带省略号，且折回来的整句与原文一致。
  const commandLines = pane.slice(head + 1);

  assert.ok(commandLines.length >= 2, `命令应折成多行\n${pane.join('\n')}`);
  assert.ok(commandLines.every((line) => !line.includes('…')), '折行后不该再被裁剪');
  assert.equal(commandLines.join(' '), command);
});

test('最长事件名在分栏下限仍完整显示，退出与窗口区间同一份推导', () => {
  // 正文宽度 75 是分栏下限：左栏 37 列刚好容下 24 列的事件名与它的计数。
  const rows = plain(render(createEventsSurface(), {width: 82, rows: 20}));
  const head = rows[4];
  const longest = rows.find((line) => line.includes('assistant_turn_cancelled'));

  assert.match(head, /│ +事件摘要/u, '75 列正文仍分栏');
  assert.ok(longest.includes('assistant_turn_cancelled  0 个 Hook'), `最长事件名不被截断\n${longest}`);
  assert.equal(longest.indexOf('assistant_turn_cancelled'), rows[6].indexOf('assistant_turn_start'), '事件名与栏头同列');
  assert.equal(longest.indexOf('0 个 Hook'), rows[6].indexOf('2 个 Hook'), '计数列逐行对齐');

  const narrow = plain(render(createEventsSurface(), {width: 80, rows: 20}));
  assert.doesNotMatch(narrow[4], /│/u, '74 列正文退回单栏');
});

test('entries 层把添加与保存当作可聚焦行，溢出时栏头给出可见区间', () => {
  const wide = plain(render(createEntriesSurface(), {width: 100, rows: 20}));

  assert.match(wide[0], /HOOKS · assistant_turn_start +2 个 Hook$/u);
  assert.match(wide[4], /▌ Hook +1 \/ 4 │ +Hook 摘要/u);
  assert.match(wide[6], /▌ #1 ● 启用 5000ms +echo "prepare se…/u);
  assert.match(wide[8], /添加 Hook +新建配置草稿/u);
  assert.match(wide[9], /保存更改 +写入配置并 reload/u);
  assert.match(wide[6], /│.*Hook #1/u);
  assert.match(wide[9], /│.*echo "prepare session"/u);

  // 窄屏：摘要压到列表下方，被窗口挡住的保存行由区间表达，不再无声消失。
  const narrow = plain(render(createEntriesSurface(), {width: 44, rows: 16}));
  assert.match(narrow[4], /▌ Hook +1–3 \/ 4/u);
  assert.match(narrow[6], /▌ #1 ● 启用 5000ms +echo "prepare sessio…/u);
  assert.ok(narrow.some((line) => line.includes('Hook #1')), '窄屏在列表下方堆叠摘要');
  assert.ok(narrow.some((line) => line.includes('… 还有')), '堆叠摘要按预算裁断并报剩余行数');

  const save = plain(render(createEntriesSurface({entryIndex: 3}), {width: 44, rows: 16}));
  assert.match(save[4], /▌ Hook +2–4 \/ 4/u);
  assert.ok(save.some((line) => /▌ 保存更改/u.test(line)));
});

test('entryDetail 把页面余量交给命令正文，滚动偏移与上界同源', () => {
  const surface = createDetailSurface();
  const bodyHeight = hooksPageBodyHeight(surface, 24);
  const metrics = surfaceScrollMetrics(surface, {width: 80, bodyHeight, presentation: 'page'});
  const first = plain(render(surface, {width: 80, rows: 24}));
  const last = plain(render(surface, {width: 80, rows: 24, scroll: metrics.maxScroll}));

  assert.equal(bodyHeight, 17);
  assert.equal(metrics.windowSize, 9);
  assert.equal(metrics.maxScroll, 1);
  assert.equal(pageSurfaceBodyHeight(surface, 24), bodyHeight);

  assert.match(first[0], /HOOKS · tool_call_end +#1 \/ 1$/u);
  assert.match(first[4], /▌ 命令 +第 1-9 行 \/ 共 10 行/u);
  assert.ok(first.slice(5, 14).every((line, index) => line.includes(`echo line ${index + 1}`)));
  assert.match(last[4], /▌ 命令 +第 2-10 行 \/ 共 10 行/u);
  assert.ok(last.slice(5, 14).every((line, index) => line.includes(`echo line ${index + 2}`)));
  assert.ok(last.some((line) => line.includes('echo line 10')), '末行必然可达');

  // 单行命令只在字段行出现一次，不在下方重复占一行正文。
  const single = plain(render(createDetailSurface({entries: [{command: 'echo once', enabled: true, timeoutMs: 1000}]}), {width: 80, rows: 24}));
  assert.match(single[4], /▌ 命令 +echo once$/u);
  assert.match(single[5], /超时时间 +1000ms$/u);
});

test('entryDetail 的字段、分隔线与动作行顺序固定，焦点随 detailIndex 移动', () => {
  for (const detailIndex of [0, 1, 2, 3, 4, 5]) {
    const rows = plain(render(createDetailSurface({detailIndex}), {width: 80, rows: 24}));
    const focused = rows.find((line) => line.includes('▌'));

    assert.equal(rows.filter((line) => line.includes('▌')).length, 1, `detailIndex ${detailIndex} 只有一个焦点行`);
    assert.ok(focused !== undefined);
    assert.match(rows[4], /命令/u);
    assert.match(rows[14], /超时时间/u);
    assert.match(rows[15], /启用状态 +已启用$/u);
    assert.match(rows[16], /─/u);
    assert.match(rows[17], /运行模拟测试 +仅展示结果$/u);
    assert.match(rows[18], /删除 Hook +从草稿移除$/u);
    assert.match(rows[19], /保存更改 +保存会写入用户配置并即时 reload$/u);
  }

  const deleteRow = plain(render(createDetailSurface({detailIndex: 4}), {width: 80, rows: 24}))[18];
  assert.match(deleteRow, /▌ 删除 Hook/u);
});

test('行内编辑返回真实终端光标，超时字段留一位输入余量', () => {
  const {margin, contentWidth} = calculatePageColumns(100);
  const labelWidth = resolveFieldLabelWidth(contentWidth - 1);
  const valueColumn = margin + 1 + 1 + labelWidth + 2;

  const command = render(createDetailSurface({editTarget: 'command', editBuffer: 'echo abc def', editCursor: 5}), {width: 100, rows: 20});
  const commandRows = plain(command);
  assert.equal(command.showCursor, true);
  assert.equal(command.cursorRow, 4);
  assert.equal(command.cursorColumn, valueColumn + 5);
  assert.equal(charAtColumn(commandRows[4], command.cursorColumn), 'a');
  assert.match(commandRows[4], /▌ 命令 +echo abc def/u);
  // 多行缓冲按单行投影，不把编辑中的换行写进正文行数。
  assert.doesNotMatch(commandRows[4], /\n/u);

  // 超时字段的焦点行必须贴着自己的字段：用单行命令，命令正文不占额外行。
  const timeout = render(createDetailSurface({
    detailIndex: 1,
    editTarget: 'timeoutMs',
    editBuffer: '600',
    editCursor: 1,
    entries: [{command: 'echo once', enabled: true, timeoutMs: 1000}]
  }), {width: 100, rows: 20});
  const timeoutRows = plain(timeout);
  assert.equal(timeout.cursorRow, 5);
  assert.equal(timeout.cursorColumn, valueColumn + 1);
  assert.equal(charAtColumn(timeoutRows[5], timeout.cursorColumn), '0');
});

test('状态行按错误、synthetic test、配置诊断的优先级取值', () => {
  const error = plain(render(createEntriesSurface({error: '保存 hooks 配置失败：EACCES', test: {
    command: 'echo x',
    entryIndex: 0,
    event: 'assistant_turn_start',
    status: 'completed',
    result: {durationMs: 12, stderr: '', stderrTruncated: false, stdout: '', stdoutTruncated: false, ok: true, timedOut: false}
  }}), {width: 100, rows: 20}));

  assert.match(error[18], /保存 hooks 配置失败：EACCES/u);
  assert.doesNotMatch(error.join('\n'), /模拟测试/u);

  const timedOut = plain(render(createEntriesSurface({test: {
    command: 'echo x',
    entryIndex: 0,
    event: 'assistant_turn_start',
    status: 'completed',
    result: {durationMs: 1000, stderr: 'boom', stderrTruncated: false, stdout: '', stdoutTruncated: false, ok: false, timedOut: true}
  }}), {width: 100, rows: 20}));

  assert.match(timedOut[18], /模拟测试：超时/u);

  const diagnostics = plain(render(createEventsSurface({diagnostics: [
    'assistant_turn_finish 未知事件，已忽略。',
    'tool_call_end #2 timeoutMs 超出范围，已忽略。'
  ]}), {width: 100, rows: 20}));

  assert.match(diagnostics[2], /诊断 2 项$/u);
  assert.match(diagnostics[18], /assistant_turn_finish 未知事件，已忽略。/u);
});

test('键位提示按可用列数降级，inline 卡片仍拿完整提示', () => {
  const surface = createEntriesSurface();

  assert.equal(surfaceHint(surface), '↑/↓ 选择 · Enter 查看/执行 · d 删除 · t 测试 · Esc 取消');
  assert.equal(surfaceHint(surface, {width: 41}), 'Enter 执行 · d 删除 · t 测试 · Esc');
  assert.equal(surfaceHint(createEventsSurface(), {width: 41}), '↑/↓ 选择事件 · Enter 查看 Hook · Esc 取消');
  assert.equal(surfaceHint(createDetailSurface(), {width: 41}), '↑/↓ 移动 · ←/→ 滚动 · Enter 编辑 · Esc');
  assert.equal(surfaceHint(createDetailSurface({editTarget: 'command'}), {width: 41}), '编辑命令 · Enter 确认 · Esc 返回');

  // 页面拿到的是同一份提示，只是按页面正文宽度裁剪。
  const rows = plain(render(surface, {width: 44, rows: 16}));
  assert.match(rows[15], /Enter 执行 · d 删除 · t 测试 · Esc$/u);
});

test('极小终端退化为一行尺寸提示，矮屏先让出分隔线再压缩命令正文', () => {
  const tiny = plain(render(createDetailSurface(), {width: 30, rows: 13}));
  assert.match(tiny[0], /Resize terminal · Esc/u);

  // 14 行时主体只剩 7 行：分隔线让位，命令正文为 0 行并说明原因。
  const short = plain(render(createDetailSurface(), {width: 80, rows: 14}));
  assert.match(short[4], /▌ 命令 +共 10 行（当前高度放不下）$/u);
  assert.match(short[5], /超时时间 +1000ms$/u);
  // 正文 6 行（字段 + 三个动作）里没有分隔线；末行规则线在正文之外。
  assert.doesNotMatch(short.slice(4, 10).join('\n'), /─────/u);
  const metrics = surfaceScrollMetrics(createDetailSurface(), {width: 80, bodyHeight: hooksPageBodyHeight(createDetailSurface(), 14), presentation: 'page'});
  assert.equal(metrics.windowSize, 0);
});

test('所有尺寸下渲染行数正确、不触及末列、光标留在界内', () => {
  const states = [
    createEventsSurface({entries: ENTRIES.map((entry) => ({...entry}))}),
    createEntriesSurface({entryIndex: 3}),
    createDetailSurface(),
    createDetailSurface({editTarget: 'command', editBuffer: 'echo abc def'.repeat(4), editCursor: 12}),
    createDetailSurface({detailIndex: 1, editTarget: 'timeoutMs', editBuffer: '60', editCursor: 2}),
    createEventsSurface({diagnostics: ['未知事件被忽略']})
  ];

  for (const width of [120, 100, 82, 80, 60, 44, 34, 30]) {
    for (const rows of [24, 20, 16, 14]) {
      for (const surface of states) {
        const layout = render(surface, {width, rows});

        assert.equal(layout.lines.length, rows, `${surface.mode} ${width}x${rows}`);
        layout.lines.forEach((line, index) => {
          assert.ok(displayWidth(strip(line)) <= width - 1, `${surface.mode} ${width}x${rows} 行 ${index} 触及末列`);
        });

        if (layout.showCursor) {
          assert.ok(layout.cursorRow >= 0 && layout.cursorRow < rows);
          assert.ok(layout.cursorColumn < width);
        }
      }
    }
  }
});
