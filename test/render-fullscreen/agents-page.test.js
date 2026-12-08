const test = require('node:test');
const assert = require('node:assert/strict');

const {createTuiTheme} = require('../../src/config/theme-config');
const {createComposer} = require('../../src/input/composer');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');
const {activeBackground, resolveFooterTheme, tokenText} = require('../../src/render/colors');
const ansi = require('../../src/terminal/ansi');
const {surfaceScrollMetrics} = require('../../src/render/footer/surface-metrics');
const {agentsPageBodyHeight, renderAgentsPage} = require('../../src/render-fullscreen/pages/agents-page');
const {isPageSurface, pageSurfaceBodyHeight, renderPageSurface} = require('../../src/render-fullscreen/pages');
const {composeFullscreenFrame, renderFullscreenFrameLayout} = require('../../src/render-fullscreen/frame-layout');

const theme = createTuiTheme({});
const footerTheme = resolveFooterTheme(theme);
const TABS = [{id: 'overview', label: '总览'}, {id: 'project', label: '项目'}, {id: 'user', label: '用户'}, {id: 'builtin', label: '内置'}];

/** 列表层级：4 个条目里第 2 个是当前焦点，摘要标题与列表项名称刻意不同，便于断言两栏内容。 */
function createListSurface(overrides = {}) {
  return {
    kind: 'agents',
    activeTab: 'overview',
    mode: 'list',
    title: 'AGENTS · 总览',
    tabs: TABS,
    stats: {agentCount: 3, enabledCount: 2, disabledCount: 1, issueCount: 1},
    selectedId: 'agent:project:reviewer',
    summary: {
      title: 'reviewer',
      status: 'active',
      sourceKind: 'project',
      description: '代码评审专用子 Agent',
      diagnostics: [],
      fields: [{label: '模型', value: 'gpt-5'}, {label: 'effort', value: 'high'}, {label: '工具', value: '3 个'}]
    },
    content: {entries: [
      {kind: 'item', entry: {id: 'agent:builtin:explorer', title: 'explorer', status: 'active', badges: [{kind: 'enablement', value: 'enabled'}]}},
      {kind: 'item', entry: {id: 'agent:project:reviewer', title: 'reviewer', status: 'active', badges: [{kind: 'enablement', value: 'enabled'}, {kind: 'capability', value: 'readonly'}]}},
      {kind: 'item', entry: {id: 'agent:user:notes', title: 'notes-helper', status: 'shadowed', badges: [{kind: 'enablement', value: 'disabled'}]}},
      {kind: 'action', entry: {id: 'create:user', title: '新建 Agent', detail: '在 user scope 创建定义'}}
    ]},
    ...overrides
  };
}

/** 详情层级：三个分区、两个只读事实、两个多选条目与两个动作，覆盖页面行投影的主要分支。 */
function createDetailSurface(overrides = {}) {
  return {
    kind: 'agents',
    activeTab: 'project',
    mode: 'detail',
    title: 'AGENTS · reviewer',
    tabs: TABS,
    selectedId: 'actions:delete',
    content: {entries: [
      {group: 'identity', kind: 'fact', entry: {id: 'identity:name', label: '名称', value: 'reviewer', readonly: true}},
      {group: 'policy', kind: 'fact', entry: {id: 'policy:model', label: '模型', value: 'gpt-5'}},
      {group: 'capability', kind: 'item', entry: {id: 'tool:read_files', title: 'read_files', selected: true}},
      {group: 'capability', kind: 'item', entry: {id: 'tool:grep', title: 'grep', selected: false}},
      {group: 'actions', kind: 'action', entry: {id: 'actions:save', title: '保存更改'}},
      {group: 'actions', kind: 'action', entry: {id: 'actions:delete', title: '删除 Agent', tone: 'danger'}}
    ]},
    ...overrides
  };
}

/** 表单层级：焦点停在 name 的编辑态，用于断言页面级真实光标的列位置。 */
function createFormSurface(overrides = {}) {
  return {
    kind: 'agents',
    activeTab: 'project',
    mode: 'form',
    title: 'AGENTS · CREATE · project',
    tabs: TABS,
    selectedId: 'name',
    editField: 'name',
    editText: 'reviewer',
    editCursor: 8,
    content: {entries: [
      {group: 'identity', kind: 'fact', entry: {id: 'name', label: 'name', value: 'reviewer'}},
      {group: 'identity', kind: 'fact', entry: {id: 'description', label: 'description', value: '<必填>'}},
      {group: 'policy', kind: 'fact', entry: {id: 'model', label: 'model', value: '继承父模型'}}
    ]},
    ...overrides
  };
}

function createInstructionsSurface() {
  return {
    kind: 'agents',
    activeTab: 'project',
    mode: 'instructions',
    title: 'AGENTS · INSTRUCTIONS · EDIT',
    tabs: TABS,
    selectedId: 'instructions-done',
    editText: 'first\nsecond',
    editCursor: 12,
    content: {entries: [{kind: 'action', entry: {id: 'instructions-done', title: '完成 instructions 编辑'}}]}
  };
}

function createConfirmSurface() {
  return {
    kind: 'agents',
    activeTab: 'user',
    mode: 'confirm',
    title: 'AGENTS · CONFIRM',
    tabs: TABS,
    selectedId: 'cancel',
    content: {entries: [
      {group: 'actions', kind: 'action', entry: {id: 'cancel', title: '取消', detail: '默认'}},
      {group: 'actions', kind: 'action', entry: {id: 'execute', title: '确认删除', tone: 'danger'}}
    ]}
  };
}

/** 渲染页面并同时给出纯文本行，避免每个断言都重复 stripAnsi。 */
function render(surface, {width = 100, rows = 22} = {}) {
  const layout = renderAgentsPage(surface, {width, rows, theme, view: {focusedPane: 'list', scroll: 0}});
  return {layout, plain: layout.lines.map((line) => stripAnsi(line))};
}

function createState(overrides = {}) {
  return {
    composer: createComposer(''),
    commandSurface: null,
    pending: null,
    working: null,
    statusLine: {projectName: 'echo_tui', model: {kind: 'default', label: 'gpt-4o'}, mode: 'idle'},
    theme,
    renderPreferences: DEFAULT_RENDER_PREFERENCES,
    mouseInteractionEnabled: true,
    rows: 20,
    width: 100,
    ...overrides
  };
}

test('agents surface is dispatched as a whole-screen page', () => {
  assert.equal(isPageSurface('agents'), true);
  assert.notEqual(renderPageSurface(createListSurface(), {width: 100, rows: 20, theme, view: {focusedPane: 'list', scroll: 0}}), null);

  const layout = renderFullscreenFrameLayout(createState({commandSurface: createListSurface()}));
  assert.equal(layout.windowRows, 0);
  assert.equal(layout.footer.lines.length, layout.rows - 1);
  assert.equal(layout.footer.showCursor, false);
  assert.deepEqual(composeFullscreenFrame([], layout), [...layout.tabBarLines, ...layout.footer.lines]);
});

test('agents page uses the shared shell rows and keeps the title on the first line', () => {
  const {layout, plain} = render(createListSurface(), {rows: 24});

  assert.match(plain[0], /^ {3}AGENTS · 总览/);
  assert.match(plain[0], /2 启用候选 · 1 停用 · 1 异常$/);
  assert.equal(plain[3], '');
  assert.match(plain[2], /─+/);
  assert.match(plain[22], /─+/);
  assert.match(plain[23], /Tab\/Shift\+Tab 切换范围/);
  assert.equal(layout.lines.length, 24);
});

test('agents page tab strip highlights the active scope with a background block', () => {
  const active = render(createListSurface({activeTab: 'project'}));
  const expected = activeBackground(footerTheme, tokenText(footerTheme, 'accentStrong', ansi.bold(' 项目 ')));

  assert.ok(active.layout.lines[1].includes(expected));
  assert.doesNotMatch(active.plain[1], /[[\]]/);
  assert.equal(active.plain[1].includes('总览'), true);
  assert.notEqual(active.layout.lines[1], render(createListSurface({activeTab: 'user'})).layout.lines[1]);
});

test('agents page splits the list and summary into two columns on wide terminals', () => {
  const {plain} = render(createListSurface(), {width: 100});

  assert.match(plain[4], /Agent 列表/);
  assert.match(plain[4], /详情/);
  assert.match(plain[4], /2 \/ 4/);
  assert.match(plain[4], /│/);
  // 栏头与主体之间必须空一行，否则栏头会被读成第一行数据。
  assert.equal(plain[5], '');
  // 同一行里既有列表项也有摘要标题，证明两栏共享行号。
  assert.match(plain[6], /explorer/);
  assert.match(plain[6], /reviewer/);
});

test('agents page stacks the summary under the list on narrow terminals', () => {
  const {plain} = render(createListSurface(), {width: 80, rows: 24});
  const dividerIndex = plain.findIndex((line) => line.includes('当前项'));

  assert.ok(dividerIndex > 0);
  assert.doesNotMatch(plain[4], /详情/);
  assert.equal(plain[4].includes('│'), false);
  assert.equal(plain[5], '');
  assert.ok(plain.findIndex((line, index) => index > dividerIndex && line.includes('reviewer')) > dividerIndex);
});

test('agents page shares the split breakpoint with the inline card', () => {
  // 正文 87 列是卡片与页面共同的分栏门槛：92 列终端仍是堆叠，96 列才分栏。
  assert.equal(render(createListSurface(), {width: 92, rows: 20}).plain[4].includes('详情'), false);
  assert.equal(render(createListSurface(), {width: 96, rows: 20}).plain[4].includes('详情'), true);
});

test('agents page wraps the selected definition body in the summary column', () => {
  const base = createListSurface();
  const instructions = '先读 AGENTS.md，再查看变更和相关测试。\n按严重程度列出发现，并附上文件位置。';
  const {plain} = render({...base, summary: {...base.summary, instructionsPreview: instructions}}, {width: 100, rows: 24});
  const joined = plain.join('\n');

  assert.match(joined, /正文/);
  const first = plain.findIndex((line) => line.includes('先读 AGENTS.md'));
  const second = plain.findIndex((line) => line.includes('按严重程度列出发现'));
  // 折行后两条正文各占一行，而不是被压进同一条摘要行。
  assert.ok(first > 0);
  assert.equal(second, first + 1);
});

test('agents page marks a truncated definition body with the remaining line count', () => {
  const base = createListSurface();
  const instructions = Array.from({length: 40}, (_value, index) => `第 ${index + 1} 条规则说明。`).join('\n');
  const {plain} = render({...base, summary: {...base.summary, instructionsPreview: instructions}}, {width: 100, rows: 24});

  assert.match(plain.join('\n'), /… 还有 \d+ 行/);
});

test('agents page also wraps the definition body in the stacked layout', () => {
  const base = createListSurface();
  const {plain} = render({...base, summary: {...base.summary, instructionsPreview: '先读 AGENTS.md，再查看变更。\n按严重程度列出发现。'}}, {width: 80, rows: 24});
  const divider = plain.findIndex((line) => line.includes('当前项'));
  const bodyLabel = plain.findIndex((line) => line.trim() === '正文');

  assert.equal(plain[4].includes('详情'), false);
  assert.ok(bodyLabel > divider);
  assert.match(plain[bodyLabel + 1], /先读 AGENTS\.md/);
  assert.match(plain[bodyLabel + 2], /按严重程度列出发现/);
});

test('agents page wraps long summary text at word boundaries', () => {
  const base = createListSurface();
  const description = 'Investigate a broad bounded task with read-only project and web tools, then return a concise evidence-backed report.';
  const {plain} = render({...base, summary: {...base.summary, description}}, {width: 80, rows: 24});
  const start = plain.findIndex((line) => line.includes('描述 '));

  assert.ok(start > 0);
  const rows = [];
  for (let index = start; index < plain.length; index += 1) {
    if (plain[index].trim() === '') break;
    rows.push(plain[index].trim());
  }
  // 逐词折行：把各行按单个空格拼回必须与原文一致，说明没有在单词中间断开。
  assert.ok(rows.length > 1);
  assert.equal([rows[0].replace(/^描述 /u, ''), ...rows.slice(1)].join(' '), description);
});

test('agents page keeps long path values on one line and marks the omitted head', () => {
  const base = createListSurface();
  const sourcePath = '/Users/someone/very/deep/project/.echo/agents/review-guide-with-a-very-long-file-name.md';
  const {plain} = render({
    ...base,
    summary: {...base.summary, fields: [...base.summary.fields, {label: '来源路径', value: sourcePath}]}
  }, {width: 80, rows: 24});
  const row = plain.find((line) => line.includes('来源路径'));

  assert.ok(row);
  // 路径不含空白，折行会切断语义：保留尾部并标记省略的前缀。
  assert.match(row, /来源路径 …/u);
  assert.match(row, /\.md\s*$/u);
});

test('agents page marks a truncated summary with the remaining line count', () => {
  const base = createListSurface();
  const diagnostics = Array.from({length: 20}, (_value, index) => `diagnostic ${index + 1}`);
  const {plain} = render({...base, summary: {...base.summary, diagnostics}}, {width: 80, rows: 20});

  assert.match(plain.join('\n'), /… 还有 \d+ 行/u);
});

test('agents page keeps the definition body visible under a long summary', () => {
  const base = createListSurface();
  const diagnostics = Array.from({length: 20}, (_value, index) => `diagnostic ${index + 1}`);
  const {plain} = render({
    ...base,
    summary: {...base.summary, diagnostics, instructionsPreview: '第一行正文。\n第二行正文。'}
  }, {width: 100, rows: 24});
  const joined = plain.join('\n');

  // 长摘要不得把正文挤成 0 行：两处各自被预算截断，但正文块必须仍然可见。
  assert.match(joined, /正文/u);
  assert.match(joined, /第一行正文。/u);
});

test('agents page renders detail sections and keeps the focused row marked', () => {
  const {plain} = render(createDetailSurface(), {rows: 20});
  const joined = plain.join('\n');

  assert.match(joined, /身份/);
  assert.match(joined, /运行策略/);
  assert.match(joined, /操作/);
  const focusRow = plain.findIndex((line) => line.includes('▌'));
  assert.match(plain[focusRow], /删除 Agent/);
  // 分区标题不参与焦点：焦点行必须是条目而不是标题。
  assert.doesNotMatch(plain[focusRow], /操作/);
});

test('agents page renders multiselect markers and keeps cancel first in confirm', () => {
  const detail = render(createDetailSurface());
  assert.match(detail.plain.join('\n'), /● read_files/);
  assert.match(detail.plain.join('\n'), /○ grep/);

  const confirm = render(createConfirmSurface(), {rows: 18});
  const cancelIndex = confirm.plain.findIndex((line) => line.includes('取消'));
  const executeIndex = confirm.plain.findIndex((line) => line.includes('确认删除'));
  assert.ok(cancelIndex > 0 && cancelIndex < executeIndex);
  assert.match(confirm.plain[cancelIndex], /▌/);
});

test('agents page projects the inline field editor cursor without an extra offset', () => {
  const {layout, plain} = render(createFormSurface(), {width: 90, rows: 18});

  assert.equal(layout.showCursor, true);
  const row = plain[layout.cursorRow];
  assert.match(row, /name/);
  const index = row.indexOf('reviewer');
  assert.ok(index > 0);
  // 光标列必须是「页边距 + 焦点竖条 + 标签列宽 + 值内偏移」，用可见文本反查而不是硬编码列号。
  assert.equal(layout.cursorColumn, index + 8);
});

test('agents page projects the instructions editor cursor on the logical line', () => {
  const {layout, plain} = render(createInstructionsSurface(), {width: 90, rows: 18});

  assert.equal(layout.showCursor, true);
  const row = plain[layout.cursorRow];
  assert.match(row, /second/);
  assert.equal(layout.cursorColumn, row.indexOf('second') + 6);
});

test('agents page hides the cursor outside text editing and shows messages above the bottom rule', () => {
  const surface = createDetailSurface({error: '校验失败：name 重复', feedback: '✓ 已保存'});
  const {layout, plain} = render(surface, {rows: 20});
  const ruleRow = 20 - 2;

  assert.equal(layout.showCursor, false);
  const errorRow = plain.findIndex((line) => line.includes('校验失败'));
  const feedbackRow = plain.findIndex((line) => line.includes('已保存'));
  assert.ok(errorRow > 0 && errorRow < ruleRow);
  assert.ok(feedbackRow > errorRow && feedbackRow < ruleRow);
  // 消息行带语气样式，纯文本断言之外再确认着色没有丢。
  assert.notEqual(layout.lines[errorRow], plain[errorRow]);
  assert.notEqual(layout.lines[feedbackRow], plain[feedbackRow]);
  // 两条消息不挤掉焦点行。
  const focusRow = plain.findIndex((line) => line.includes('▌'));
  assert.ok(focusRow > 0 && focusRow < ruleRow);
});

test('agents page body height matches the view port budget at every size', () => {
  for (const rows of [14, 18, 24, 40]) {
    const list = createListSurface();
    const detail = createDetailSurface();
    // 列表层级多一行栏头下的空行，因此主体比子层级少一行。
    assert.equal(agentsPageBodyHeight(list, rows), rows - 8);
    assert.equal(agentsPageBodyHeight(detail, rows), rows - 7);
    assert.equal(pageSurfaceBodyHeight(list, rows), agentsPageBodyHeight(list, rows));
    assert.equal(pageSurfaceBodyHeight(detail, rows), agentsPageBodyHeight(detail, rows));

    const {layout, plain} = render(list, {rows});
    assert.equal(layout.lines.length, rows);
    assert.match(plain[rows - 2], /─+/);
    assert.match(plain[rows - 1], /Tab\/Shift\+Tab/);
  }
});

test('agents page reports no scroll metrics and degrades on tiny terminals', () => {
  const metrics = surfaceScrollMetrics(createListSurface(), {
    width: 100,
    bodyHeight: agentsPageBodyHeight(createListSurface(), 24),
    presentation: 'page'
  });
  assert.equal(metrics.maxScroll, 0);

  const tiny = render(createListSurface(), {width: 24, rows: 10});
  assert.equal(tiny.layout.lines.length, 10);
  assert.match(tiny.plain[0], /Resize terminal · Esc/);
  assert.deepEqual(tiny.plain.slice(1), Array.from({length: 9}, () => ''));
});

test('agents page never writes past the safe render width', () => {
  const surfaces = [createListSurface(), createDetailSurface(), createFormSurface(), createInstructionsSurface(), createConfirmSurface()];

  for (const width of [40, 60, 80, 100, 140]) {
    for (const rows of [14, 24]) {
      for (const surface of surfaces) {
        const layout = renderAgentsPage(surface, {width, rows, theme, view: {focusedPane: 'list', scroll: 0}});
        assert.equal(layout.lines.length, rows);
        for (const line of layout.lines) {
          assert.ok(displayWidth(line) <= safeRenderWidth(width), `${surface.mode} @ ${width}x${rows} 行宽越界`);
        }
      }
    }
  }
});
