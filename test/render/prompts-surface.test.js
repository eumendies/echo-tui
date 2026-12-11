const assert = require('node:assert/strict');
const test = require('node:test');

const {renderPromptsSurface} = require('../../src/render/footer/prompts-surface');
const {DEFAULT_TUI_THEME} = require('../../src/config/theme-config');
const {displayWidth, stripAnsi} = require('../../src/render/layout');

const theme = DEFAULT_TUI_THEME.footer;

const PROMPTS = [
  {name: 'pr-notes', description: '生成 PR 说明', body: '根据当前改动生成 PR 说明。\n按「变更摘要」「测试」「风险」分节。'},
  {name: 'test-plan', description: '生成测试计划', body: '根据本次变更列出测试场景。'}
];

function render(surface, width = 78) {
  const layout = renderPromptsSurface(surface, width, theme);

  return {
    layout,
    screen: stripAnsi(layout.lines.join('\n')),
    // 卡片每行都应落在安全宽度内：超宽会把右侧边框顶出终端。
    assertWidth: () => assert.ok(layout.lines.every((line) => displayWidth(line) <= width - 1))
  };
}

function createSurface(overrides = {}) {
  return {
    kind: 'prompts',
    title: '预设提示词',
    mode: 'list',
    prompts: PROMPTS,
    selectedIndex: 0,
    confirmIndex: 0,
    ...overrides
  };
}

function createDraft(overrides = {}) {
  return {
    name: 'pr-notes',
    description: '生成 PR 说明',
    body: '根据当前改动生成 PR 说明。',
    focusIndex: 0,
    cursor: 0,
    ...overrides
  };
}

test('列表层显示命令名、描述与末尾新增入口，焦点行带竖条', () => {
  const {screen, assertWidth} = render(createSurface({selectedIndex: 1}));

  assert.match(screen, /预设提示词/);
  assert.match(screen, /2 条预设/);
  assert.match(screen, /\/pr-notes {2}生成 PR 说明/u);
  assert.match(screen, /▌ \/test-plan/u);
  assert.match(screen, /\+ 新增预设/u);
  assert.match(screen, /↑\/↓ 选择 · Enter 打开 · Esc 关闭/u);
  assertWidth();
});

test('空列表显示空态说明与可聚焦的新增入口', () => {
  const {screen, assertWidth} = render(createSurface({prompts: [], selectedIndex: 0}));

  assert.match(screen, /还没有预设/);
  assert.match(screen, /▌ \+ 新增预设/u);
  assert.match(screen, /0 条预设/);
  assertWidth();
});

test('列表层显示保存与删除反馈，错误优先于普通提示', () => {
  assert.match(render(createSurface({notice: '已保存 · 输入 /pr-notes 调用'})).screen, /已保存 · 输入 \/pr-notes 调用/u);
  assert.match(render(createSurface({notice: '已删除 /pr-notes'})).screen, /已删除 \/pr-notes/u);

  const failing = render(createSurface({error: '无法保存预设文件：ENOSPC', notice: '已删除 /pr-notes'}));
  assert.match(failing.screen, /无法保存预设文件：ENOSPC/u);
  assert.doesNotMatch(failing.screen, /已删除 \/pr-notes/u);
});

test('表单层按标签列铺开三个字段，名称带斜杠前缀、空字段用占位文案', () => {
  const {screen, assertWidth} = render(createSurface({
    mode: 'edit',
    title: '新增预设',
    selectedIndex: 2,
    draft: {name: '', description: '', body: '', focusIndex: 0, cursor: 0}
  }));

  assert.match(screen, /新增预设/);
  assert.match(screen, /调用命令 \*/u);
  assert.match(screen, /描述/u);
  assert.match(screen, /正文 \*/u);
  assert.match(screen, /release-notes/u);
  assert.match(screen, /选填 · 用于补全/u);
  assert.match(screen, /输入要发送的正文…/u);
  assert.match(screen, /保存预设/u);
  assert.doesNotMatch(screen, /删除预设/u);
  assert.match(screen, /↑\/↓ 选择 · Enter 编辑\/激活 · Esc 返回/u);
  assertWidth();
});

test('编辑既有条目时给出删除动作与多行正文窗口，并返回真实光标位置', () => {
  const {layout, screen, assertWidth} = render(createSurface({
    mode: 'edit',
    title: '编辑预设',
    editingName: 'pr-notes',
    draft: createDraft({
      focusIndex: 2,
      editField: 'body',
      editText: '第一行\n第二行',
      cursor: 7
    })
  }));

  assert.match(screen, /编辑预设/u);
  assert.match(screen, /第一行/u);
  assert.match(screen, /第二行/u);
  assert.match(screen, /保存更改/u);
  assert.match(screen, /删除预设/u);
  assert.match(screen, /Ctrl\+J 换行 · Enter 应用 · Esc 取消编辑/u);
  assert.equal(layout.showCursor, true);
  // 光标落在「第二行」末尾：中文每字两列，缩进 4 列。
  assert.match(stripAnsi(layout.lines[layout.cursorRow]), /第二行/u);
  assert.ok(layout.cursorColumn >= 4);
  assertWidth();
});

test('单行字段编辑时给出光标，值列超宽按可见宽度截断', () => {
  const longName = 'a'.repeat(120);
  const {layout, screen, assertWidth} = render(createSurface({
    mode: 'edit',
    title: '编辑预设',
    editingName: 'pr-notes',
    draft: createDraft({name: longName, focusIndex: 0, editField: 'name', editText: longName, cursor: 120})
  }));

  assert.equal(layout.showCursor, true);
  assert.equal(stripAnsi(layout.lines[layout.cursorRow]).includes('…'), true);
  assert.doesNotMatch(screen, new RegExp(longName, 'u'));
  assertWidth();
});

test('字段级错误紧跟出错字段，正文字段错误出现在动作行上方', () => {
  const nameError = render(createSurface({
    mode: 'edit',
    title: '新增预设',
    error: '/review 已被内置命令占用',
    errorField: 'name',
    draft: createDraft({name: 'review', focusIndex: 0})
  }));

  assert.match(nameError.screen, /\/review 已被内置命令占用/u);
  assert.ok(
    nameError.screen.indexOf('/review 已被内置命令占用') < nameError.screen.indexOf('保存预设'),
    '名称错误必须出现在动作行之前'
  );

  const bodyError = render(createSurface({
    mode: 'edit',
    title: '新增预设',
    error: '请填写正文',
    errorField: 'body',
    draft: createDraft({body: '', focusIndex: 2})
  }));

  assert.match(bodyError.screen, /请填写正文/u);
  assert.ok(
    bodyError.screen.indexOf('请填写正文') < bodyError.screen.indexOf('保存预设'),
    '正文错误必须出现在动作行之前'
  );
  assert.equal(
    bodyError.screen.split('请填写正文').length - 1,
    1,
    '正文错误只显示一次'
  );
});

test('删除确认层默认焦点在取消，确认焦点落在确认删除', () => {
  const cancel = render(createSurface({
    mode: 'deleteConfirm',
    title: '删除预设',
    editingName: 'pr-notes',
    confirmIndex: 0
  }));

  assert.match(cancel.screen, /删除后将无法再通过 \/pr-notes 调用此预设/u);
  assert.match(cancel.screen, /▌ 取消/u);
  assert.doesNotMatch(cancel.screen, /▌ 确认删除/u);
  assert.match(cancel.screen, /↑\/↓ 选择 · Enter 确认 · Esc 返回/u);
  assert.equal(cancel.layout.showCursor, false);
  cancel.assertWidth();

  const confirm = render(createSurface({
    mode: 'deleteConfirm',
    title: '删除预设',
    editingName: 'pr-notes',
    confirmIndex: 1
  }));

  assert.match(confirm.screen, /▌ 确认删除/u);
  assert.doesNotMatch(confirm.screen, /▌ 取消/u);
});

test('列表溢出时按焦点窗口滚动并给出方向与数量', () => {
  const many = Array.from({length: 20}, (_, index) => ({
    name: `prompt-${index}`,
    description: `第 ${index} 条`,
    body: '正文'
  }));
  const {screen, assertWidth} = render(createSurface({prompts: many, selectedIndex: 15}));

  assert.match(screen, /↑ \d+ 更多/u);
  assert.match(screen, /▌ \/prompt-15/u);
  assertWidth();
});

test('手工编辑进文件的控制序列不会进入终端投影，可见文本仍保留', () => {
  const hostile = [{
    name: 'pr-notes',
    description: '说明\u001b[2J',
    body: '正文\u001b]0;pwned\u0007继续'
  }];
  const {layout, screen} = render(createSurface({prompts: hostile}));

  // 断言原始行而不是 stripAnsi 之后的结果：后者本来就会吞掉 ANSI，测不出泄漏。
  assert.equal(layout.lines.some((line) => line.includes('\u001b[2J')), false);
  assert.equal(layout.lines.some((line) => line.includes('\u001b]0;')), false);
  assert.match(screen, /说明/u);
});

test('光标列按实际渲染前缀计算：名称字段的开头、中间与末尾都落在文本插入点', () => {
  const cases = [
    {cursor: 0, offset: 0},
    {cursor: 3, offset: 3},
    {cursor: 8, offset: 8}
  ];

  for (const {cursor, offset} of cases) {
    const {layout} = render(createSurface({
      mode: 'edit',
      title: '编辑预设',
      editingName: 'pr-notes',
      draft: createDraft({name: 'pr-notes', focusIndex: 0, editField: 'name', editText: 'pr-notes', cursor})
    }));
    const line = stripAnsi(layout.lines[layout.cursorRow]);
    // 光标列是终端显示列，中文占两列，因此必须用 displayWidth 而不是字符下标。
    const expected = displayWidth(line.slice(0, line.indexOf('pr-notes'))) + offset;

    assert.equal(layout.cursorColumn, expected, `cursor ${cursor}`);
  }
});
