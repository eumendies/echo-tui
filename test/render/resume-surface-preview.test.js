const test = require('node:test');
const assert = require('node:assert/strict');

const {
  calculateResumePreviewMaxScroll,
  formatResumePreviewRole,
  projectResumePreviewRows,
  resumePageBodyHeight,
  resumePagePreviewWidth
} = require('../../src/render/footer/resume-surface/preview');
const {calculatePageColumns, isPageTooSmall} = require('../../src/render/footer/page-columns');

const RECORDS = [
  {role: 'user', text: '切到 fullscreen 以后，怎样让向上翻历史和回到底部的行为更稳定？'},
  {role: 'assistant', text: '我先区分两种状态：贴底时跟随新增内容；离底时保留当前阅读位置。'},
  {role: 'tool_call', text: '读取 src/render-fullscreen/transcript/viewport.ts'}
];

test('single-line projection keeps one row per record with a role prefix', () => {
  const rows = projectResumePreviewRows(RECORDS, {width: 40, mode: 'single-line'});

  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((row) => row.kind), ['text', 'text', 'text']);
  assert.equal(rows[0].label, 'USER');
  assert.equal(rows[2].label, 'TOOL');
  // 单行摘要：正文被截断到列宽内并带省略号，不再折行。
  for (const row of rows) {
    assert.ok(row.text.length > 0);
    assert.ok(!row.text.includes('\n'));
  }
});

test('wrapped projection emits a role row, wrapped text and blank separators', () => {
  const rows = projectResumePreviewRows(RECORDS, {width: 20, mode: 'wrapped'});
  const kinds = rows.map((row) => row.kind);

  assert.equal(kinds[0], 'role');
  assert.equal(kinds[1], 'text');
  assert.ok(kinds.filter((kind) => kind === 'role').length === 3);
  assert.equal(kinds.filter((kind) => kind === 'blank').length, 2);
  // 折行后正文按宽度切开，绝不整段压缩成一行。
  assert.ok(rows.filter((row) => row.kind === 'text').length > 3);
});

test('records with no text are skipped while whitespace-only text keeps today\'s behaviour', () => {
  // 空正文在两种模式都不占行；纯空白沿用面板既有语义（裁剪后仍非空），不在此处改写。
  const empty = projectResumePreviewRows([{role: 'user', text: ''}, {role: 'assistant', text: 'ok'}], {width: 30, mode: 'single-line'});
  assert.deepEqual(empty.map((row) => row.label), ['ASSISTANT']);

  const wrappedEmpty = projectResumePreviewRows([{role: 'user', text: ''}, {role: 'assistant', text: 'ok'}], {width: 30, mode: 'wrapped'});
  assert.deepEqual(wrappedEmpty.map((row) => row.kind), ['role', 'text']);

  assert.equal(projectResumePreviewRows([{role: 'user', text: '   '}], {width: 30, mode: 'single-line'}).length, 1);
});

test('maxScroll is rows minus the visible height, never negative', () => {
  assert.equal(calculateResumePreviewMaxScroll(10, 4), 6);
  assert.equal(calculateResumePreviewMaxScroll(3, 4), 0);
  assert.equal(calculateResumePreviewMaxScroll(3, 0), 2);
});

test('projection reuses the last result but never serves stale content', () => {
  const records = [{role: 'user', text: 'hello'}, {role: 'assistant', text: 'world'}];
  const first = projectResumePreviewRows(records, {width: 40, mode: 'single-line'});

  // 内容相同（数组是新的拷贝）时复用同一份投影。
  const same = projectResumePreviewRows(
    [{role: 'user', text: 'hello'}, {role: 'assistant', text: 'world'}],
    {width: 40, mode: 'single-line'}
  );
  assert.deepEqual(same, first);

  // 同条数、同长度但正文不同：指纹失效，不能返回上一份内容。
  const changed = projectResumePreviewRows(
    [{role: 'user', text: 'hallo'}, {role: 'assistant', text: 'world'}],
    {width: 40, mode: 'single-line'}
  );
  assert.equal(changed[0].text.startsWith('hallo'), true);

  // 列宽与投影模式变化同样重新投影。
  const narrow = projectResumePreviewRows(records, {width: 12, mode: 'single-line'});
  assert.notDeepEqual(narrow, first);
  const wrapped = projectResumePreviewRows(records, {width: 40, mode: 'wrapped'});
  assert.equal(wrapped[0].kind, 'role');
});

test('roles keep the shared short labels', () => {
  assert.equal(formatResumePreviewRole('assistant'), 'ASSISTANT');
  assert.equal(formatResumePreviewRole('tool_result'), 'RESULT');
  assert.equal(formatResumePreviewRole('local_notice'), 'NOTICE');
});

test('page columns tighten margins and split only on wide terminals', () => {
  const wide = calculatePageColumns(120);
  assert.equal(wide.margin, 3);
  assert.equal(wide.split, true);
  assert.ok(wide.leftWidth >= 25 && wide.leftWidth <= 39);
  assert.equal(wide.leftWidth + 3 + wide.rightWidth, wide.contentWidth);

  const medium = calculatePageColumns(50);
  assert.equal(medium.split, false);
  assert.equal(medium.margin, 2);

  const narrow = calculatePageColumns(34);
  assert.equal(narrow.margin, 1);
  assert.equal(isPageTooSmall(34, 20), false);
  assert.equal(isPageTooSmall(24, 20), true);
  assert.equal(isPageTooSmall(34, 10), true);
});

test('page body height and preview width stay inside the frame', () => {
  // 页面外壳 10 行（无页眉）：26 行终端给 16 行预览正文，矮终端收敛到至少 1 行。
  assert.equal(resumePageBodyHeight(26), 16);
  assert.equal(resumePageBodyHeight(14), 4);
  assert.equal(resumePageBodyHeight(10), 1);
  assert.equal(resumePageBodyHeight(26, true), 15);
  // 预览正文宽度跟随栏位：不额外钉固定上限，否则宽终端右栏会留下大片空白。
  assert.equal(resumePagePreviewWidth(200), calculatePageColumns(200).rightWidth - 2);
  assert.equal(resumePagePreviewWidth(100), calculatePageColumns(100).rightWidth - 2);
  // 单栏时预览占满内容宽度。
  assert.equal(resumePagePreviewWidth(60), calculatePageColumns(60).contentWidth - 2);
});
