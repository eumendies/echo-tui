const assert = require('node:assert/strict');
const test = require('node:test');
const {stripVTControlCharacters: strip} = require('node:util');

const {createTuiTheme} = require('../../src/config/theme-config');
const {displayWidth} = require('../../src/render/layout');
const {promptsPageBodyHeight, renderPromptsPage} = require('../../src/render-fullscreen/pages/prompts-page');
const {isPageSurface, pageSurfaceBodyHeight, renderPageSurface} = require('../../src/render-fullscreen/pages');

const theme = createTuiTheme({});

const PROMPTS = [
  {name: 'pr-notes', description: '生成 PR 说明', body: '根据当前改动生成 PR 说明。\n按「变更摘要」「测试」「风险」分节。'},
  {name: 'test-plan', description: '生成测试计划', body: '根据本次变更列出测试场景。'}
];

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

function render(surface, {columns = 110, rows = 24} = {}) {
  const layout = renderPromptsPage(surface, {
    width: columns,
    rows,
    theme,
    view: {focusedPane: 'list', scroll: 0}
  });
  const screen = strip(layout.lines.join('\n'));

  return {
    layout,
    screen,
    assertFrame: () => {
      assert.equal(layout.lines.length, rows, '帧长必须等于终端行数');
      assert.ok(layout.lines.every((line) => displayWidth(line) <= columns - 1), '每行都不得超出安全渲染宽度');
    }
  };
}

test('prompts 已注册为整屏页面，主体预算与页面外壳一致', () => {
  assert.equal(isPageSurface('prompts'), true);
  assert.equal(pageSurfaceBodyHeight(createSurface(), 24), promptsPageBodyHeight(createSurface(), 24));
  assert.equal(promptsPageBodyHeight(createSurface(), 24), 15);
  // 表单层没有栏头，主体多两行。
  assert.equal(promptsPageBodyHeight(createSurface({mode: 'edit'}), 24), 17);
  assert.equal(promptsPageBodyHeight(createSurface({mode: 'list'}), 8), 1);

  const layout = renderPageSurface(createSurface(), {width: 110, rows: 24, theme});
  assert.equal(layout.lines.length, 24);
  assert.match(strip(layout.lines[0]), /预设提示词/);
});

test('宽屏列表分栏：左栏列表与栏头，右栏显示焦点预设的名称与折行正文', () => {
  const {screen, assertFrame} = render(createSurface());

  assert.match(screen, /预设列表/);
  assert.match(screen, /正文预览/);
  assert.match(screen, /│/u);
  assert.match(screen, /▌ \/pr-notes/u);
  assert.match(screen, /根据当前改动生成 PR 说明。/u);
  assert.match(screen, /按「变更摘要」「测试」「风险」分节。/u);
  assert.match(screen, /2 条预设/);
  assertFrame();
});

test('焦点落在新增入口时右栏不沿用上一条预设的正文', () => {
  const {screen, assertFrame} = render(createSurface({selectedIndex: 2}));

  assert.match(screen, /▌ \+ 新增预设/u);
  assert.match(screen, /新增后可通过自定义命令发送正文/u);
  assert.doesNotMatch(screen, /根据当前改动生成 PR 说明/u);
  assertFrame();
});

test('窄屏退回单栏并把预览压到列表下方', () => {
  const {screen, assertFrame} = render(createSurface({selectedIndex: 1}), {columns: 62, rows: 20});

  assert.doesNotMatch(screen, /│/u);
  assert.match(screen, /正文预览/);
  assert.match(screen, /▌ \/test-plan/u);
  assert.match(screen, /根据本次变更列出测试场景。/u);
  assert.ok(
    screen.indexOf('/test-plan') < screen.indexOf('正文预览'),
    '预览必须排在列表之后'
  );
  assertFrame();
});

test('空列表显示空态说明与可聚焦的新增入口，不显示表格栏头以外的计数噪声', () => {
  const {screen, assertFrame} = render(createSurface({prompts: []}), {columns: 110, rows: 20});

  assert.match(screen, /还没有预设/);
  assert.match(screen, /▌ \+ 新增预设/u);
  assert.match(screen, /0 条预设/);
  assertFrame();
});

test('极小终端只显示尺寸提示且帧长仍等于终端行数', () => {
  const {layout, screen} = render(createSurface(), {columns: 24, rows: 10});

  assert.equal(layout.lines.length, 10);
  assert.match(screen, /Resize terminal · Esc/u);
  assert.equal(screen.trim().split('\n').length, 1);
});

test('表单层显示三个字段与动作行，动作行贴在主体底部', () => {
  const {screen, assertFrame} = render(createSurface({
    mode: 'edit',
    title: '编辑预设',
    editingName: 'pr-notes',
    draft: createDraft()
  }));

  assert.match(screen, /编辑预设/u);
  assert.match(screen, /编辑 \/pr-notes/u);
  assert.match(screen, /调用命令 \*/u);
  assert.match(screen, /\/pr-notes/u);
  assert.match(screen, /正文 \*/u);
  assert.match(screen, /保存更改/u);
  assert.match(screen, /删除预设/u);
  assertFrame();

  // 动作行贴底：保存、删除之后直接就是下规则与状态行。
  const lines = screen.split('\n');
  const saveRow = lines.findIndex((line) => line.includes('保存更改'));
  assert.match(lines[saveRow + 1], /删除预设/u);
  assert.match(lines[saveRow + 2], /─/u);
});

test('表单层的行内编辑给出真实光标，正文窗口按光标居中并标注上方省略行数', () => {
  const lines = Array.from({length: 12}, (_, index) => `第 ${index + 1} 行`);
  const editText = lines.join('\n');
  const {layout, screen, assertFrame} = render(createSurface({
    mode: 'edit',
    title: '编辑预设',
    editingName: 'pr-notes',
    draft: createDraft({
      focusIndex: 2,
      editField: 'body',
      editText,
      cursor: editText.length
    })
  }), {columns: 110, rows: 20});

  assert.equal(layout.showCursor, true);
  assert.match(strip(layout.lines[layout.cursorRow]), /第 12 行/u);
  assert.match(screen, /↑ \d+ 行/u);
  assertFrame();
});

test('删除确认层说明删除影响，默认焦点在取消', () => {
  const {screen, layout, assertFrame} = render(createSurface({
    mode: 'deleteConfirm',
    title: '删除预设',
    editingName: 'pr-notes',
    draft: createDraft({focusIndex: 4})
  }));

  assert.match(screen, /删除后将无法再通过 \/pr-notes 调用此预设/u);
  assert.match(screen, /删除立即写入预设文件/u);
  assert.match(screen, /▌ 取消/u);
  assert.doesNotMatch(screen, /▌ 确认删除/u);
  assert.equal(layout.showCursor, false);
  assertFrame();
});

test('状态行优先显示错误，其次显示保存反馈', () => {
  const error = render(createSurface({error: '无法保存预设文件：ENOSPC', notice: '已保存'}));
  assert.match(error.screen, /无法保存预设文件：ENOSPC/u);
  assert.doesNotMatch(error.screen, /已保存 ·/u);

  const notice = render(createSurface({notice: '已保存 · 输入 /pr-notes 调用'}));
  assert.match(notice.screen, /已保存 · 输入 \/pr-notes 调用/u);
});

test('列表状态行占用外壳行数，不挤压主体预算', () => {
  const withNotice = render(createSurface({notice: '已删除 /pr-notes'}), {rows: 20});
  const withoutNotice = render(createSurface(), {rows: 20});

  assert.equal(withNotice.layout.lines.length, withoutNotice.layout.lines.length);
  // 状态行固定在下规则之上：提示占用同一行，因此主体预算不随反馈变化。
  assert.match(strip(withNotice.layout.lines[18]), /已删除 \/pr-notes/u);
  assert.doesNotMatch(withNotice.screen, /正文预览[\s\S]*已删除 \/pr-notes[\s\S]*正文预览/u);
});

test('手工编辑进文件的控制序列不会进入页面输出', () => {
  const hostile = [{
    name: 'pr-notes',
    description: '说明\u001b[2J',
    body: '正文\u001b]0;pwned\u0007继续'
  }];
  const {layout, screen} = render(createSurface({prompts: hostile}));

  assert.equal(layout.lines.some((line) => line.includes('\u001b[2J')), false);
  assert.equal(layout.lines.some((line) => line.includes('\u001b]0;')), false);
  assert.match(screen, /继续/u);
});

test('页面光标列按实际渲染前缀计算', () => {
  for (const {cursor, offset} of [{cursor: 0, offset: 0}, {cursor: 3, offset: 3}, {cursor: 8, offset: 8}]) {
    const {layout} = render(createSurface({
      mode: 'edit',
      title: '编辑预设',
      editingName: 'pr-notes',
      draft: createDraft({name: 'pr-notes', focusIndex: 0, editField: 'name', editText: 'pr-notes', cursor})
    }));
    const line = strip(layout.lines[layout.cursorRow]);
    const expected = displayWidth(line.slice(0, line.indexOf('pr-notes'))) + offset;

    assert.equal(layout.cursorColumn, expected, `cursor ${cursor}`);
  }
});
