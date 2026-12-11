'use strict';

// surface 键位提示的契约测试。
// 断言「状态 → 提示」的映射关系（键位语义），不固定排版宽度、颜色或行号。

const assert = require('node:assert/strict');
const test = require('node:test');

const {surfaceHint, usageHintFor} = require('../../src/render/footer/surface-hints');
const {displayWidth} = require('../../src/render/layout');

test('info 提示由退出键位语义决定，不依赖面板正文', () => {
  const hint = (dismissal) => surfaceHint({kind: 'info', title: 't', lines: [], ...(dismissal ? {dismissal} : {})});

  assert.equal(hint(undefined), 'Esc 关闭', '缺省按仅 Esc 关闭处理');
  assert.equal(hint('esc'), 'Esc 关闭');
  assert.equal(hint('enter-or-esc'), 'Enter/Esc 关闭');
  assert.equal(hint('cancel'), 'Esc 取消', '取消进行中的动作而不是关闭面板');
  assert.equal(hint('pending'), '请稍候', '不可退出时不得提示退出键');
  assert.doesNotMatch(hint('pending'), /Esc/u);
});

test('resume 提示区分恢复与引用，只有恢复提供删除键', () => {
  const base = {
    kind: 'resume',
    title: 't',
    sessions: [],
    selectedIndex: 0,
    previewStatus: 'ready',
    previewRecords: [],
    emptyPreviewHint: 'empty'
  };

  assert.match(surfaceHint({...base, action: 'restore'}), /Enter 恢复 · d 删除/u);
  assert.match(surfaceHint({...base, action: 'reference'}), /Enter 引用/u);
  assert.doesNotMatch(surfaceHint({...base, action: 'reference'}), /d 删除/u);
});

test('choice 提示随交互形态与焦点位置变化', () => {
  const surface = (overrides) => ({
    kind: 'choice',
    title: 't',
    optionsTitle: 'o',
    options: [{label: 'a'}],
    focusedIndex: 0,
    ...overrides
  });

  assert.match(surfaceHint(surface({keymap: 'snooze'})), /Esc 稍后提醒/u);
  assert.match(surfaceHint(surface({keymap: 'prompt-input'})), /Backspace 删除/u);
  assert.match(surfaceHint(surface({keymap: 'submit'})), /Enter 提交/u);

  const question = surface({keymap: 'questions'});
  assert.match(surfaceHint(question), /Enter 确认/u);
  assert.doesNotMatch(surfaceHint(question), /切换问题/u, '单题没有可切换的 tab');

  const multi = surfaceHint(surface({keymap: 'questions', tabs: [{label: 'Q1', status: 'complete'}]}));
  assert.match(multi, /←\/→ 切换问题/u);

  const multiple = surfaceHint(surface({keymap: 'questions', selectionMode: 'multiple'}));
  assert.match(multiple, /Space 选择\/取消/u);

  // 焦点落入行内输入时左右键改为移动光标，否则会与切题冲突。
  const editing = surfaceHint(surface({keymap: 'questions', options: [{label: 'Other', inlineInput: {text: '', placeholder: '', cursor: 0}}]}));
  assert.match(editing, /←\/→ 移动光标/u);
  assert.doesNotMatch(editing, /↑\/↓ 选择/u);
});

test('choice 校验失败原因并入提示行而非挤占卡片正文', () => {
  const plain = surfaceHint({kind: 'choice', title: 't', optionsTitle: 'o', options: [], focusedIndex: 0, keymap: 'questions'});
  const invalid = surfaceHint({kind: 'choice', title: 't', optionsTitle: 'o', options: [], focusedIndex: 0, keymap: 'questions', validationMessage: '至少选择一项'});

  assert.match(invalid, /至少选择一项/u);
  assert.ok(invalid.startsWith(plain), '校验文案不得替换原有键位提示');
});

test('memory 编辑态与确认态是模态，其余按层级区分可用动作', () => {
  const surface = (overrides) => ({kind: 'memory', title: 't', mode: 'list', section: 'types', rows: [], selectedIndex: 0, ...overrides});

  assert.match(surfaceHint(surface({mode: 'deleteConfirm'})), /Enter 确认/u);
  assert.match(surfaceHint(surface({mode: 'edit', catalogForm: {fields: [], selectedIndex: 0}})), /切换字段/u);
  assert.match(surfaceHint(surface({mode: 'edit'})), /编辑 memory/u);
  assert.match(surfaceHint(surface({section: 'types'})), /Esc 关闭/u);
  assert.match(surfaceHint(surface({section: 'user-detail'})), /Enter\/Space 激活/u);
  assert.match(surfaceHint(surface({section: 'user-list'})), /Space 启停/u);
});

test('mcp 行内编辑优先于视图语义', () => {
  const surface = (overrides) => ({kind: 'mcp', view: 'overview', title: 't', rows: [], selectedIndex: 0, dirty: false, ...overrides});

  assert.equal(surfaceHint(surface({editing: true})), 'Enter 提交 · Esc 取消');
  assert.match(surfaceHint(surface({view: 'overview'})), /Space 启停/u);
  assert.match(surfaceHint(surface({view: 'entries'})), /d 删除条目/u);
  assert.match(surfaceHint(surface({view: 'inventory'})), /只读浏览/u);
  assert.match(surfaceHint(surface({view: 'error'})), /Enter\/Esc 返回/u);
});

test('agents 未保存启停草稿会前置状态说明', () => {
  const surface = (overrides) => ({
    kind: 'agents',
    activeTab: 'project',
    title: 't',
    mode: 'detail',
    rows: [],
    selectedIndex: 0,
    tabs: [],
    ...overrides
  });

  assert.doesNotMatch(surfaceHint(surface({})), /未保存/u);
  assert.match(surfaceHint(surface({unsavedEnablement: true})), /^未保存 · /u);
  assert.match(surfaceHint(surface({mode: 'tools'})), /Space 多选/u);
  assert.match(surfaceHint(surface({mode: 'list'})), /Tab\/Shift\+Tab 切换范围/u);
  assert.match(surfaceHint(surface({editField: 'name'})), /Enter 应用/u, '行内字段编辑优先于层级');
});

test('hooks 提示按层级与行内编辑目标切换', () => {
  const surface = (overrides) => ({kind: 'hooks', title: 't', mode: 'entries', entries: [], entryIndex: 0, eventIndex: 0, events: [], selectedEvent: 'assistant_turn_end', ...overrides});

  assert.match(surfaceHint(surface({mode: 'events'})), /Enter 查看 Hook/u);
  assert.match(surfaceHint(surface({editTarget: 'command'})), /←\/→ 移动光标/u);
  assert.match(surfaceHint(surface({editTarget: 'timeoutMs'})), /编辑超时时间/u);
  // command 已改为折行展示，提示不再宣传已被移除的横向查看键位。
  assert.match(surfaceHint(surface({mode: 'entryDetail', detailIndex: 0})), /Enter 编辑/u);
  // 命令正文折行后靠左右键纵向阅读，因此首行必须宣传该键位。
  assert.match(surfaceHint(surface({mode: 'entryDetail', detailIndex: 0})), /查看命令/u);
  assert.doesNotMatch(surfaceHint(surface({mode: 'entryDetail', detailIndex: 1})), /查看命令/u);
  assert.match(surfaceHint(surface({mode: 'entryDetail', detailIndex: 1})), /Enter 编辑\/执行\/保存/u);
  assert.match(surfaceHint(surface({})), /d 删除 · t 测试/u);
});

test('tasks 与 status 的提示随当前层级或页面变化', () => {
  const tasks = (mode) => surfaceHint({kind: 'tasks', title: 't', mode, tasks: [], selectedIndex: 0});

  assert.match(tasks('list'), /r 刷新/u);
  assert.match(tasks('detail'), /s 停止/u);
  assert.match(tasks('confirmStop'), /Enter 确认停止/u);

  const status = (page) => surfaceHint({kind: 'status', title: 't', page, snapshot: {}, usage: {}, deepseekBalance: {}, opencodeUsage: {}});
  assert.doesNotMatch(status('overview'), /滚动/u, '概览页没有可滚动内容');
  assert.match(status('compaction'), /↑\/↓ 滚动/u);
  assert.match(status('overview'), /Tab \/ Shift\+Tab/u);
  assert.doesNotMatch(status('overview'), /←\/→/u);
});

test('skills 提示说明当前字段，左右键语义随之变化', () => {
  const surface = (activeField) => surfaceHint({kind: 'skills', activeField, title: 't', skills: [], selectedIndex: 0, emptyLines: []});

  assert.match(surface('model'), /当前字段 模型/u);
  assert.match(surface('effort'), /当前字段 effort/u);
});

test('skills 提示只在给出列数时降级，inline 卡片仍拿到完整文案', () => {
  const surface = {kind: 'skills', activeField: 'model', title: 't', skills: [], selectedIndex: 0, emptyLines: []};

  assert.match(surfaceHint(surface), /仅限slash调用/u, '缺省不限宽');
  assert.match(surfaceHint(surface, {width: 100}), /仅限slash调用/u);
  assert.doesNotMatch(surfaceHint(surface, {width: 60}), /仅限slash调用/u);
  assert.match(surfaceHint(surface, {width: 60}), /Tab 切换 · ←\/→ 调整 · Space 启停 · Enter 保存 · Esc 取消/u);
  assert.match(surfaceHint(surface, {width: 40}), /Space 启停 · Enter 保存 · Esc 取消/u);
  // 最后两档按可见宽度排：`Enter 保存 · Esc 取消` 占 21 列，再窄就只剩退出键。
  assert.match(surfaceHint(surface, {width: 24}), /Enter 保存 · Esc 取消/u);
  assert.equal(surfaceHint(surface, {width: 20}), 'Esc 取消');
});

test('usage 提示只在内容超出窗口时列出翻页与跳转键', () => {
  for (const view of ['daily', 'dayModels']) {
    const still = surfaceHint({kind: 'usage', view, title: 't', dailyUsage: [], modelUsage: [], selectedIndex: 0, offset: 0}, {pannable: false});
    const panned = surfaceHint({kind: 'usage', view, title: 't', dailyUsage: [], modelUsage: [], selectedIndex: 0, offset: 0}, {pannable: true});

    assert.doesNotMatch(still, /PgUp/u);
    assert.match(panned, /PgUp\/PgDn 翻页/u);
    assert.match(panned, /Home\/End 跳转/u);
  }

  assert.match(usageHintFor('daily', false), /Enter 查看模型/u);
  assert.match(usageHintFor('dayModels', false), /Esc\/Backspace 返回日期/u);
});

test('copy 提示只在内容溢出时列出翻页键，并按可用宽度收起次要动作', () => {
  const surface = {kind: 'copy', title: 't', messages: [], selectedIds: [], selectedId: ''};
  const full = surfaceHint(surface, {pannable: true});
  const still = surfaceHint(surface, {pannable: false});

  assert.match(full, /PgUp\/PgDn 翻页/u);
  assert.match(full, /Esc 取消$/u);
  assert.doesNotMatch(still, /PgUp/u);

  // 80 列表格内宽 71：保留分页与退出，收起换栏动作。
  const medium = surfaceHint(surface, {pannable: true, width: 71});
  assert.match(medium, /PgUp\/PgDn 翻页/u);
  assert.match(medium, /Esc 取消$/u);
  assert.doesNotMatch(medium, /→\/Tab 预览/u);

  // 48 列表格内宽 41：只留主操作，退出键仍然可见。
  const narrow = surfaceHint(surface, {pannable: true, width: 41});
  assert.equal(narrow, '↑↓ 移动 · Space · Enter · Esc');
  assert.ok(displayWidth(narrow) <= 41);

  // 无溢出时同样按宽度降级，换栏提示优先于分页保留。
  const stillMedium = surfaceHint(surface, {pannable: false, width: 60});
  assert.match(stillMedium, /Tab 预览/u);
  assert.match(stillMedium, /Esc 取消$/u);
});

test('diff 提示只在详情可并排时列出视图切换，并按宽度保留退出键', () => {
  const surface = {kind: 'diff', title: '/diff', files: [], selectedId: '', source: {kind: 'git', label: 'Git'}, notices: []};
  const switchable = surfaceHint(surface, {diffViewSwitch: true});
  const fixed = surfaceHint(surface, {diffViewSwitch: false});

  assert.match(switchable, /v 视图/u);
  assert.doesNotMatch(fixed, /v 视图/u);
  assert.match(fixed, /Enter\/Esc 关闭$/u);

  const narrow = surfaceHint(surface, {diffViewSwitch: true, width: 20});
  assert.equal(narrow, 'Enter/Esc 关闭');
});

test('单列与双栏 surface 的提示只描述该 kind 实际可用的键', () => {
  assert.match(surfaceHint({kind: 'select', title: 't', options: [], selectedIndex: 0}), /Enter 选择/u);
  const scaleHint = surfaceHint({kind: 'scale', title: 't', leftLabel: '', rightLabel: '', options: [], selectedIndex: 0});
  assert.equal(scaleHint, 'Enter 应用 · ←/→ 调整 · Esc 取消');
  assert.equal(surfaceHint({kind: 'effort', modelLabel: 'gpt-5', appliedIndex: 0, selectedIndex: 0, options: []}), scaleHint);
  assert.match(surfaceHint({kind: 'copy', title: 't', messages: [], selectedIds: [], selectedIndex: 0}), /Space 选择/u);
  assert.match(surfaceHint({kind: 'file_picker', title: 't', currentDir: '/', entries: [], previewLines: [], query: '', selectedIndex: 0, selectedPaths: []}), /Enter 插入/u);
  assert.match(surfaceHint({kind: 'diff', title: 't', files: [], selectedIndex: 0, source: {}}), /Enter\/Esc 关闭/u);
  assert.equal(surfaceHint({kind: 'btw', title: 'BTW'}), 'Esc 返回主会话');
  assert.match(surfaceHint({kind: 'context', title: 't', usage: {}}), /按任意键关闭/u);
});
