'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {stripVTControlCharacters: strip} = require('node:util');

const {createTuiTheme} = require('../../src/config/theme-config');
const {createComposer} = require('../../src/input/composer');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {displayWidth, safeRenderWidth} = require('../../src/render/layout');
const {resolveFooterTheme, tokenText} = require('../../src/render/colors');
const {calculatePageColumns} = require('../../src/render/footer/page-columns');
const {mcpPageBodyHeight, renderMcpPage} = require('../../src/render-fullscreen/pages/mcp-page');
const {isPageSurface, pageSurfaceBodyHeight, renderPageSurface} = require('../../src/render-fullscreen/pages');
const {composeFullscreenFrame, renderFullscreenFrameLayout} = require('../../src/render-fullscreen/frame-layout');

const theme = createTuiTheme({});
const footerTheme = resolveFooterTheme(theme);

/** 总览：4 个 server 覆盖启用/停用/配置无效，焦点在第二个；summary 描述焦点 server。 */
function createOverviewSurface(overrides = {}) {
  return {
    kind: 'mcp',
    view: 'overview',
    title: 'MCP',
    dirty: false,
    selectedId: 'server:workspace',
    summary: {
      name: 'workspace',
      transport: 'stdio',
      enabled: true,
      initialized: true,
      capabilities: ['tools', 'resources', 'prompts'],
      counts: {tools: 4, resources: 2, templates: 1, prompts: 1},
      readOnlyToolCount: 3,
      diagnostics: []
    },
    content: {entries: [
      {kind: 'toggle', entry: {id: 'global', label: 'MCP', status: 'enabled'}},
      {kind: 'item', entry: {id: 'server:workspace', title: 'workspace', detail: 'stdio · 4 tools · 2 resources · 1 prompts', status: 'enabled'}},
      {kind: 'item', entry: {id: 'server:docs', title: 'docs', detail: 'http · 1 tools · 1 resources · 0 prompts', status: 'enabled'}},
      {kind: 'item', entry: {id: 'server:archive', title: 'archive', detail: 'stdio · 0 tools · 0 resources · 0 prompts', status: 'disabled'}},
      {kind: 'item', entry: {id: 'server:broken', title: 'broken', detail: '配置无法解析 · 仅可查看诊断', status: 'enabled'}},
      {kind: 'action', entry: {id: 'addServer', title: '+ 新增 server'}},
      {kind: 'action', entry: {id: 'save', title: '保存并重载', detail: '写入 config.json'}}
    ]},
    ...overrides
  };
}

/** server 视图：标量字段、集合入口、清单入口与危险动作各一。 */
function createServerSurface(overrides = {}) {
  return {
    kind: 'mcp',
    view: 'server',
    title: 'MCP · workspace',
    dirty: true,
    selectedId: 'command',
    summary: {
      name: 'workspace',
      transport: 'stdio',
      enabled: true,
      initialized: true,
      capabilities: ['tools', 'resources', 'prompts'],
      counts: {tools: 4, resources: 2, templates: 1, prompts: 1},
      readOnlyToolCount: 3,
      diagnostics: []
    },
    content: {entries: [
      {kind: 'fact', entry: {id: 'name', label: '名称', value: 'workspace'}},
      {kind: 'toggle', entry: {id: 'enabled', label: '启用', status: 'enabled'}},
      {kind: 'fact', entry: {id: 'transport', label: 'transport', value: 'stdio'}},
      {kind: 'fact', entry: {id: 'command', label: 'command', value: 'fixture-workspace --mode preview'}},
      {kind: 'fact', entry: {id: 'cwd', label: 'cwd', value: '/demo/workspace'}},
      {kind: 'fact', entry: {id: 'timeoutMs', label: 'timeoutMs', value: '30000 ms'}},
      {kind: 'action', entry: {id: 'inventory:tools', title: 'Tools', detail: '4 项'}},
      {kind: 'action', entry: {id: 'deleteServer', title: '删除该 server', detail: '从草稿移除', tone: 'danger'}},
      {kind: 'action', entry: {id: 'save', title: '保存并重载', detail: '有未保存改动'}}
    ]},
    ...overrides
  };
}

function render(surface, {width = 100, rows = 22} = {}) {
  const layout = renderMcpPage(surface, {width, rows, theme, view: {focusedPane: 'list', scroll: 0}});
  return {layout, plain: layout.lines.map((line) => strip(line))};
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
    rows: 22,
    width: 100,
    ...overrides
  };
}

test('mcp surface is dispatched as a whole-screen page', () => {
  assert.equal(isPageSurface('mcp'), true);
  assert.notEqual(renderPageSurface(createOverviewSurface(), {width: 100, rows: 20, theme, view: {focusedPane: 'list', scroll: 0}}), null);

  const layout = renderFullscreenFrameLayout(createState({commandSurface: createOverviewSurface()}));
  assert.equal(layout.windowRows, 0);
  assert.equal(layout.footer.lines.length, layout.rows - 1);
  assert.equal(layout.footer.showCursor, false);
  assert.deepEqual(composeFullscreenFrame([], layout), [...layout.tabBarLines, ...layout.footer.lines]);
});

test('mcp page uses the shared shell rows and keeps the title verbatim', () => {
  const {layout, plain} = render(createOverviewSurface(), {rows: 24});

  assert.match(plain[0], /^ {3}MCP$/);
  assert.match(plain[2], /^ {3}4 个 server · MCP 总开关已启用$/);
  assert.match(plain[1], /^ {3}─+$/);
  assert.equal(plain[3], '');
  assert.match(plain[21], /─+/);
  assert.equal(plain[22], '');
  assert.match(plain[23], /Space 启停 · Enter 进入\/新增\/保存 · Esc 退出/);
  assert.equal(layout.lines.length, 24);
});

test('mcp page marks an unsaved draft on the title row', () => {
  const {plain} = render(createOverviewSurface({dirty: true}));
  assert.match(plain[0], /MCP +未保存$/);
  assert.equal(render(createOverviewSurface()).plain[0].includes('未保存'), false);
});

test('mcp page splits servers and their runtime facts on wide terminals', () => {
  const {plain} = render(createOverviewSurface(), {width: 100});

  assert.match(plain[4], /Servers/);
  assert.match(plain[4], /│/);
  assert.match(plain[4], /概览/);
  assert.match(plain[4], /1 \/ 4/);
  // 栏头与主体之间必须空一行，否则栏头会被读成第一行数据。
  assert.equal(plain[5], '');
  // 同一行里既有列表项也有右栏事实，证明两栏共享行号。
  assert.match(plain[7], /workspace/);
  assert.match(plain[7], /已初始化 · stdio/);
  assert.match(plain[8], /Tools 4 · Resources 2 · Prompts 1/);
  assert.match(plain[9], /只读工具 3/);
  assert.match(plain[10], /Capabilities · Tools \/ Resources \/ Prompts/);
});

test('mcp page stacks the list on narrow terminals and keeps row details', () => {
  const {plain} = render(createOverviewSurface(), {width: 80, rows: 22});

  assert.equal(plain[4].includes('│'), false);
  assert.match(plain[4], /Servers/);
  assert.match(plain[7], /stdio · 4 tools · 2 resources · 1 prompts/);
  assert.match(plain[10], /配置无法解析 · 仅可查看诊断/);
});

test('mcp page fills the overview side pane to the body height', () => {
  // 左栏只有 3 行（开关 + 1 个 server + 保存），右栏仍要铺满主体：计数与诊断不能被列表行数截断。
  const surface = createOverviewSurface({
    selectedId: 'server:workspace',
    summary: {...createOverviewSurface().summary, diagnostics: ['诊断一', '诊断二']},
    content: {entries: [
      {kind: 'toggle', entry: {id: 'global', label: 'MCP', status: 'enabled'}},
      {kind: 'item', entry: {id: 'server:workspace', title: 'workspace', detail: 'stdio', status: 'enabled'}},
      {kind: 'action', entry: {id: 'save', title: '保存并重载'}}
    ]}
  });
  const {plain} = render(surface, {rows: 22});

  // 主体从第 6 行开始：右栏第 5 行（读数行）落在第 10 行，第 7 行是第二条诊断。
  assert.match(plain[6], /workspace/);
  assert.match(plain[10], /Capabilities · Tools \/ Resources \/ Prompts/);
  assert.match(plain[12], /诊断二/);
  // 右栏继续铺行的同时左栏保持空白，两栏的竖线仍在同一列。
  assert.ok(plain[10].indexOf('│') > 0);
  assert.equal(plain[10].slice(0, 3), '   ');
});

test('mcp page falls back to the status row when the side pane clips diagnostics', () => {
  // 14 行时主体只有 5 行：名称、运行态、计数、只读工具、能力刚好占满，诊断被裁掉。
  const surface = createOverviewSurface({
    summary: {...createOverviewSurface().summary, diagnostics: ['配置无法解析：transport 不受支持。']}
  });
  const {plain} = render(surface, {rows: 14});
  const statusRow = plain[12];

  assert.match(plain.join('\n'), /… 还有 2 行/);
  assert.match(statusRow, /transport 不受支持/);
});

test('mcp page does not repeat a diagnostic that the side pane already shows', () => {
  // 13 行正文只放得下部分诊断：首条已可见，状态行不应再补一遍。
  const diagnostics = Array.from({length: 12}, (_unused, index) => `诊断 ${index + 1}`);
  const surface = createOverviewSurface({summary: {...createOverviewSurface().summary, diagnostics}});
  const {plain} = render(surface, {rows: 22});
  const statusRow = plain[20];
  const pane = plain.slice(6, 19).join('\n');

  assert.match(pane, /诊断 1/);
  assert.match(pane, /… 还有 5 行/);
  assert.doesNotMatch(statusRow, /诊断 1/);
});

test('mcp page shares the split breakpoint with the agents page', () => {
  // 正文 87 列是两页共同的分栏门槛：93 列终端仍是堆叠，94 列才分栏。
  assert.ok(calculatePageColumns(93).contentWidth < 87);
  assert.ok(calculatePageColumns(94).contentWidth >= 87);
  assert.equal(render(createOverviewSurface(), {width: 93}).plain[4].includes('│'), false);
  assert.equal(render(createOverviewSurface(), {width: 94}).plain[4].includes('│'), true);
});

test('mcp page windows long server lists and keeps the focus visible', () => {
  const entries = [
    {kind: 'toggle', entry: {id: 'global', label: 'MCP', status: 'enabled'}},
    ...Array.from({length: 20}, (_, index) => ({
      kind: 'item',
      entry: {id: `server:s${index}`, title: `server-${index}`, detail: 'stdio · 0 tools', status: 'enabled'}
    })),
    {kind: 'action', entry: {id: 'addServer', title: '+ 新增 server'}},
    {kind: 'action', entry: {id: 'save', title: '保存并重载'}}
  ];
  const {plain, layout} = render(createOverviewSurface({content: {entries}, selectedId: 'server:s5'}), {rows: 22});
  const window = plain.slice(6, 20);

  assert.ok(window.some((line) => line.includes('server-5') && line.includes('▌')));
  assert.ok(window.some((line) => /[↑↓] \d+ 更多/.test(line)));
  assert.ok(window.every((line) => displayWidth(line) <= 99));
  assert.equal(mcpPageBodyHeight(createOverviewSurface(), 22), 13);
  assert.equal(layout.lines.length, 22);
});

test('mcp page body height follows the page budget for both layouts', () => {
  const overview = createOverviewSurface();
  const server = createServerSurface();

  assert.equal(mcpPageBodyHeight(overview, 24), 15);
  assert.equal(mcpPageBodyHeight(server, 24), 17);
  assert.equal(pageSurfaceBodyHeight(overview, 24), 15);
  assert.equal(pageSurfaceBodyHeight(server, 24), 17);
  // 页面与预算必须给出同一个主体高度：正文末行恰好在下方规则之上。
  const {layout} = render(server, {rows: 24});
  const hintRow = 23;
  assert.match(layout.lines[hintRow - 2], /─+/);
});

test('mcp page renders inline editing with a real cursor at the end of the buffer', () => {
  const surface = createServerSurface({editing: true, editingId: 'command', editText: 'fixture-workspace'});
  const {layout, plain} = render(surface, {rows: 20});
  const margin = calculatePageColumns(100).margin;
  const labelWidth = Math.min(22, Math.max(9, Math.floor((calculatePageColumns(100).contentWidth - 1) * 0.36)));
  const bodyRow = plain.findIndex((line) => line.includes('command'));
  // 光标列是显示列：宽字符下码元索引与列号不相等，必须按显示宽度换算。
  const contentStart = displayWidth(plain[bodyRow].slice(0, plain[bodyRow].indexOf('fixture-workspace')));

  assert.equal(layout.showCursor, true);
  assert.equal(layout.cursorRow, bodyRow);
  // 光标落在末字符之后一列：内容起点加文本宽度。
  assert.equal(layout.cursorColumn, contentStart + 'fixture-workspace'.length);
  // 光标必须落在页面正文区域以内，且不触碰终端末列。
  assert.ok(layout.cursorColumn < 99);
  assert.ok(layout.cursorColumn > margin + 1 + labelWidth);
});

test('mcp page right-aligns field values and action hints on the same edge', () => {
  const {plain} = render(createServerSurface(), {rows: 22});
  const rowOf = (text) => {
    const line = plain.find((candidate) => candidate.includes(text));
    assert.ok(line, text);
    return line;
  };
  const edge = (line) => displayWidth(line.trimEnd());
  const valueColumn = (text, value) => displayWidth(rowOf(text).slice(0, rowOf(text).indexOf(value)));

  // 事实值、动作提示与规则线落在同一条右边线上。
  assert.equal(edge(rowOf('transport')), edge(rowOf('4 项')));
  assert.equal(edge(rowOf('timeoutMs')), edge(rowOf('4 项')));
  // 值不再紧跟标签列：从标签列末端到值之间有一段空白。
  assert.ok(valueColumn('transport', 'stdio') > 60);
  assert.ok(valueColumn('timeoutMs', '30000 ms') > 60);
});

test('mcp page masks secret edits and never prints the buffer', () => {
  const secret = 'local-draft-fixture-secret';
  const surface = {
    kind: 'mcp',
    view: 'entryDetail',
    title: 'MCP · docs · 条目 1',
    dirty: true,
    entriesSection: 'headers',
    selectedId: 'value',
    editing: true,
    editingId: 'value',
    editText: secret,
    editMasked: true,
    content: {entries: [
      {kind: 'fact', entry: {id: 'key', label: '键', value: 'Authorization'}},
      {kind: 'fact', entry: {id: 'value', label: '值', value: '••••'}}
    ]}
  };
  const {layout, plain} = render(surface, {rows: 20});
  const text = plain.join('\n');

  assert.match(text, /Authorization/);
  assert.match(text, /••••/);
  assert.doesNotMatch(text, new RegExp(secret));
  assert.equal(layout.showCursor, true);
  // 掩码固定四列：光标位置与密钥长度无关。
  const maskedRow = plain.findIndex((line) => line.includes('••••'));
  const maskedStart = displayWidth(plain[maskedRow].slice(0, plain[maskedRow].indexOf('••••')));
  assert.equal(layout.cursorRow, maskedRow);
  assert.equal(layout.cursorColumn, maskedStart + 4);
});

test('mcp page shows a placeholder instead of an empty masked buffer', () => {
  const surface = {
    kind: 'mcp',
    view: 'entryDetail',
    title: 'MCP · docs · 条目 1',
    dirty: false,
    entriesSection: 'env',
    selectedId: 'value',
    editing: true,
    editingId: 'value',
    editText: '',
    editMasked: true,
    content: {entries: [{kind: 'fact', entry: {id: 'value', label: '值', value: '（未设置）'}}]}
  };
  const {layout, plain} = render(surface, {rows: 20});

  assert.match(plain.join('\n'), /留空不改动/);
  assert.match(plain[2], /留空不改动 · 清空走独立操作/);
  assert.equal(layout.showCursor, true);
});

test('mcp page scrolls the edit window for buffers wider than the value column', () => {
  const long = 'https://docs.example.invalid/mcp/' + 'segment/'.repeat(12);
  const surface = createServerSurface({editing: true, editingId: 'command', editText: long});
  const {layout, plain} = render(surface, {rows: 20});
  const bodyRow = plain.findIndex((line) => line.includes('command'));

  // 长缓冲只显示尾部，并在开头补省略号；光标仍在末字符之后。
  assert.match(plain[bodyRow], / [^ ]*…[^ ]+$/);
  assert.equal(plain[bodyRow].trimEnd().endsWith('segment/'), true);
  assert.equal(layout.showCursor, true);
  assert.ok(layout.cursorColumn < 99);
});

test('mcp page renders the inventory list with a read-only detail pane', () => {
  const surface = {
    kind: 'mcp',
    view: 'inventory',
    title: 'MCP · workspace · tools',
    dirty: false,
    selectedId: 'inventory:0',
    content: {entries: [
      {kind: 'item', entry: {id: 'inventory:0', title: 'list_notes', note: '只读 · 列出样例笔记及其分类。'}},
      {kind: 'item', entry: {id: 'inventory:1', title: 'add_demo_note', note: '非只读 · 本页不会执行工具。'}}
    ]}
  };
  const {plain} = render(surface, {width: 100, rows: 20});

  assert.match(plain[2], /运行清单 · 只读 · 不执行、不调用/);
  assert.match(plain[4], /清单/);
  assert.match(plain[4], /详情/);
  assert.match(plain[6], /list_notes/);
  assert.match(plain[7], /只读 · 列出样例笔记及其分类。/);
  // 分栏后行尾不再重复长明细，避免两栏内容打架。
  assert.equal(plain[6].includes('只读 · 列出'), false);
});

test('mcp page wraps and clips the numbered save issues', () => {
  const issues = Array.from({length: 30}, (_, index) => ({
    kind: 'fact',
    entry: {id: `issue:${index}`, label: 'needs-review', value: `第 ${index + 1} 行问题描述`}
  }));
  const surface = {kind: 'mcp', view: 'error', title: 'MCP', dirty: true, selectedId: 'issue:0', content: {entries: issues}};
  const {plain} = render(surface, {rows: 20});
  const text = plain.join('\n');

  assert.match(plain[0], /MCP +未保存$/);
  assert.match(plain[2], /30 项问题 · 草稿已保留/);
  assert.match(text, /1\. needs-review：第 1 行问题描述/);
  assert.match(text, /… 还有 \d+ 行/);
  assert.equal(plain[plain.length - 1].includes('Enter/Esc 返回'), true);
});

test('mcp page keeps the status row priority: error, then feedback, then diagnostics', () => {
  const withError = render(createOverviewSurface({error: '保存失败'})).plain;
  assert.match(withError[20], /保存失败/);

  const withFeedback = render(createOverviewSurface({feedback: '✓ MCP 配置已保存'})).plain;
  assert.match(withFeedback[20], /MCP 配置已保存/);

  const diagnostic = createOverviewSurface({
    summary: {...createOverviewSurface().summary, diagnostics: ['配置无法解析：transport 不受支持。']}
  });
  // 分栏时诊断只出现在概览栏，状态行不重复；单栏时落到状态行。
  const split = render(diagnostic).plain;
  assert.equal(split[20].includes('transport 不受支持'), false);
  assert.ok(split.some((line) => line.includes('transport 不受支持')));
  assert.match(render(diagnostic, {width: 80}).plain[20], /transport 不受支持/);
});

test('mcp page shows the empty state after the global toggle', () => {
  const {plain} = render(createOverviewSurface({
    selectedId: 'addServer',
    emptyLines: ['当前没有配置 MCP server。'],
    content: {entries: [
      {kind: 'toggle', entry: {id: 'global', label: 'MCP', status: 'enabled'}},
      {kind: 'action', entry: {id: 'addServer', title: '+ 新增 server'}},
      {kind: 'action', entry: {id: 'save', title: '保存并重载'}}
    ]}
  }), {rows: 20});

  assert.match(plain[2], /0 个 server/);
  assert.match(plain[7], /当前没有配置 MCP server。/);
  assert.match(plain[8], /▌ \+ 新增 server/);
});

test('mcp page renders an empty state instead of a blank body', () => {
  const surface = {
    kind: 'mcp',
    view: 'inventory',
    title: 'MCP · workspace · tools',
    dirty: false,
    selectedId: '',
    emptyLines: ['当前没有可浏览的条目。'],
    content: {entries: []}
  };
  const {plain} = render(surface, {rows: 20});

  // 空集合不再给出 `1 / 0` 这种位置标签。
  assert.doesNotMatch(plain[4], /\d+ \/ \d+/);
  // 说明行落在主体首行，而不是留下整片空白。
  assert.match(plain[6], /当前没有可浏览的条目。/);

  // 没有 emptyLines 的视图也有兜底提示，不会只剩栏头。
  const fallback = render({...surface, emptyLines: undefined}, {rows: 20}).plain;
  assert.match(fallback.join('\n'), /（空）/);
});

test('mcp page marks the selected confirm action with the current-selection hint', () => {
  const surface = {
    kind: 'mcp',
    view: 'deleteConfirm',
    title: 'MCP',
    dirty: true,
    selectedId: 'confirm:accept',
    content: {entries: [
      {kind: 'action', entry: {id: 'confirm:accept', title: '确认删除 workspace', tone: 'danger'}},
      {kind: 'action', entry: {id: 'confirm:cancel', title: '取消'}}
    ]}
  };
  const {plain} = render(surface, {rows: 18});

  assert.match(plain[2], /仅作用于草稿，保存前不变更运行状态/);
  assert.match(plain[4], /▌ 确认删除 workspace/);
  assert.match(plain[4], /← 当前选择/);
  assert.equal(plain[5].includes('← 当前选择'), false);
});

test('mcp page degrades to a resize hint on very small terminals', () => {
  const {plain} = render(createOverviewSurface(), {width: 30, rows: 12});
  assert.match(plain[0], /Resize terminal · Esc/);
  assert.equal(plain.slice(1).join('').trim(), '');
});

test('mcp page never writes the last terminal column or an out-of-frame cursor', () => {
  const secret = 'masked-buffer';
  for (const width of [31, 44, 70, 88, 94, 120, 140]) {
    for (const rows of [14, 17, 25]) {
      for (const surface of [
        createOverviewSurface(),
        createServerSurface(),
        createServerSurface({editing: true, editingId: 'command', editText: 'x'.repeat(80)}),
        {
          kind: 'mcp',
          view: 'entryDetail',
          title: 'MCP · docs · 条目 1',
          dirty: true,
          entriesSection: 'headers',
          selectedId: 'value',
          editing: true,
          editingId: 'value',
          editText: secret,
          editMasked: true,
          content: {entries: [{kind: 'fact', entry: {id: 'value', label: '值', value: '••••'}}]}
        }
      ]) {
        const layout = renderMcpPage(surface, {width, rows, theme, view: {focusedPane: 'list', scroll: 0}});
        const label = `${width}x${rows} ${surface.view}`;

        assert.equal(layout.lines.length, rows, label);
        for (const line of layout.lines) {
          assert.ok(displayWidth(line) <= Math.max(1, safeRenderWidth(width)), label);
        }
        if (layout.showCursor) {
          assert.ok(layout.cursorRow < rows, label);
          assert.ok(layout.cursorColumn < width - 1, label);
        }
        assert.doesNotMatch(layout.lines.join('\n'), new RegExp(secret), label);
      }
    }
  }
});

test('mcp page uses theme tokens for the title and hints', () => {
  const surface = createOverviewSurface();
  const layout = renderMcpPage(surface, {width: 100, rows: 20, theme, view: {focusedPane: 'list', scroll: 0}});

  assert.ok(layout.lines[0].includes('MCP'));
  assert.equal(layout.lines[0].includes('\u001b[1m'), true);
  // 标题先着色再套 bold，因此只断言前景色序列出现在行首，不拼接完整串。
  const whitePrefix = tokenText(footerTheme, 'white', 'MCP').split('MCP')[0];
  assert.ok(layout.lines[0].trimStart().startsWith(whitePrefix));
  assert.ok(layout.lines[19].includes('\u001b[2m'));
});
