'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {stripVTControlCharacters: strip} = require('node:util');

const {createTuiTheme} = require('../../src/config/theme-config');
const {createComposer} = require('../../src/input/composer');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {displayWidth, safeRenderWidth} = require('../../src/render/layout');
const {surfaceScrollMetrics} = require('../../src/render/footer/surface-metrics');
const {calculatePageColumns} = require('../../src/render/footer/page-columns');
const {memoryPageBodyHeight, renderMemoryPage} = require('../../src/render-fullscreen/pages/memory-page');
const {isPageSurface, pageSurfaceBodyHeight, renderPageSurface} = require('../../src/render-fullscreen/pages');
const {composeFullscreenFrame, renderFullscreenFrameLayout} = require('../../src/render-fullscreen/frame-layout');

const theme = createTuiTheme({});

/** 一级菜单：三个范围与 canonical 计数。 */
function createTypesSurface(overrides = {}) {
  return {
    kind: 'memory',
    title: 'MEMORY',
    mode: 'list',
    section: 'types',
    selectedId: 'type:user',
    itemCounts: {user: 3, global: 2, project: 5},
    content: {entries: [
      {kind: 'item', entry: {id: 'type:user', title: 'User memories', detail: '3 items'}},
      {kind: 'item', entry: {id: 'type:global', title: 'Agent memories · global', detail: '2 items'}},
      {kind: 'item', entry: {id: 'type:project', title: 'Agent memories · project', detail: '5 items'}}
    ]},
    ...overrides
  };
}

/** user 列表：两条记忆 + 新增动作，焦点项带全文预览。 */
function createUserListSurface(overrides = {}) {
  return {
    kind: 'memory',
    title: 'USER MEMORIES',
    mode: 'list',
    section: 'user-list',
    selectedId: 'entry:m1',
    itemCounts: {user: 2, global: 0, project: 0},
    preview: {
      text: '偏好使用中文回答，并在回答前先确认实现方案。\n\n不要擅自提交代码。',
      status: 'enabled',
      scope: 'user'
    },
    content: {entries: [
      {kind: 'item', entry: {id: 'entry:m1', title: '偏好使用中文回答，并在回答前先确认实现方案。', status: 'enabled'}},
      {kind: 'item', entry: {id: 'entry:m2', title: '不要擅自提交代码', status: 'disabled'}},
      {kind: 'action', entry: {id: 'action:add-user', title: '+ 新增 memory'}}
    ]},
    ...overrides
  };
}

/** 详情：正文 + 开关 + 编辑/删除动作，底部动作行贴正文末行。 */
function createDetailSurface(overrides = {}) {
  return {
    kind: 'memory',
    title: 'USER MEMORY',
    mode: 'list',
    section: 'user-detail',
    selectedId: 'toggle:enabled',
    detailContent: '第一行内容。\n\n第二段内容。',
    content: {entries: [
      {kind: 'toggle', entry: {id: 'toggle:enabled', label: '启用', status: 'enabled'}},
      {kind: 'action', entry: {id: 'action:edit-user', title: '编辑内容'}},
      {kind: 'action', entry: {id: 'action:delete-user', title: '删除 memory', tone: 'danger'}}
    ]},
    ...overrides
  };
}

function createEditSurface(overrides = {}) {
  return {
    kind: 'memory',
    title: 'USER MEMORIES',
    mode: 'edit',
    section: 'user-list',
    selectedId: '',
    editText: '第一行\n第二行内容',
    editCursor: 5,
    content: {entries: []},
    ...overrides
  };
}

function createCatalogFormSurface(overrides = {}) {
  return {
    kind: 'memory',
    title: 'NEW CATALOG · project',
    mode: 'edit',
    section: 'catalog-list',
    scope: 'project',
    selectedId: '',
    catalogForm: {
      fields: [
        {label: '名称', text: 'workflows', cursor: 9},
        {label: '描述', text: '本项目约定', cursor: 2},
        {label: '首个 item', text: '记录检查项\n并核对结果', cursor: 5, multiline: true}
      ],
      selectedIndex: 2
    },
    content: {entries: []},
    ...overrides
  };
}

function render(surface, {width = 100, rows = 22, scroll = 0} = {}) {
  const layout = renderMemoryPage(surface, {width, rows, theme, view: {focusedPane: 'list', scroll}});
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

test('memory surface is dispatched as a whole-screen page', () => {
  assert.equal(isPageSurface('memory'), true);
  assert.notEqual(renderPageSurface(createUserListSurface(), {width: 100, rows: 20, theme, view: {focusedPane: 'list', scroll: 0}}), null);

  const layout = renderFullscreenFrameLayout(createState({commandSurface: createUserListSurface()}));
  assert.equal(layout.windowRows, 0);
  assert.equal(layout.footer.lines.length, layout.rows - 1);
  assert.equal(layout.footer.showCursor, false);
  assert.deepEqual(composeFullscreenFrame([], layout), [...layout.tabBarLines, ...layout.footer.lines]);
});

test('memory page uses the shared shell rows and a localized subtitle', () => {
  const {plain} = render(createUserListSurface(), {rows: 24});

  assert.match(plain[0], /^ {3}USER MEMORIES$/);
  assert.match(plain[2], /^ {3}2 条 · 1 条启用$/);
  assert.match(plain[1], /^ {3}─+$/);
  assert.equal(plain[3], '');
  assert.match(plain[21], /─+/);
  assert.match(plain[23], /↑\/↓ 选择 · Enter 打开 · Space 启停 · Esc 返回/);
  assert.equal(plain.length, 24);
});

test('memory page localizes type counts and skips the list heading', () => {
  const {plain} = render(createTypesSurface(), {rows: 20});

  assert.match(plain[2], /选择要管理的记忆范围/);
  assert.match(plain[4], /▌ User memories +3 条/);
  assert.match(plain[5], /Agent memories · global +2 条/);
  assert.doesNotMatch(plain.join('\n'), /items/);
  assert.equal(plain[4].includes('│'), false);
});

test('memory page splits the list with a full-content preview pane', () => {
  const {plain} = render(createUserListSurface(), {width: 100, rows: 22});

  assert.match(plain[4], /记忆条目/);
  assert.match(plain[4], /预览/);
  assert.match(plain[4], /│/);
  assert.equal(plain[5], '');
  // 同一行里既有列表行也有预览标题，证明两栏共享行号。
  assert.match(plain[6], /│ +记忆正文\s*$/);
  // 内容只出现一次：预览标题是固定标签，不是内容首行。
  assert.equal((plain.join('\n').match(/并在回答前先确认实现方案/g) ?? []).length, 1);
  assert.match(plain[7], /用户记忆 · 启用/);
  assert.match(plain[9], /并在回答前先确认实现方案/);
  assert.match(plain[11], /不要擅自提交代码/);
});

test('memory page stacks the list on narrow terminals and keeps status meta', () => {
  const {plain} = render(createUserListSurface(), {width: 80, rows: 20});

  assert.equal(plain[4].includes('│'), false);
  assert.match(plain[6], /偏好使用中文回答，并在回答前先确认实现方案。/);
  assert.match(plain[6], /启用$/);
  assert.match(plain[7], /不要擅自提交代码 +停用$/);
});

test('memory page leaves the preview pane blank when focus is an action', () => {
  const surface = createUserListSurface({selectedId: 'action:add-user', preview: undefined});
  const {plain} = render(surface, {rows: 20});
  const pane = plain.slice(6, 12).map((line) => line.split('│')[1]?.trim() ?? '').join('');

  assert.match(plain[8], /▌ \+ 新增 memory/);
  assert.equal(pane, '');
});

test('memory page shows the detail body with a visible range and bottom actions', () => {
  const {plain} = render(createDetailSurface(), {rows: 20});

  assert.match(plain[2], /用户记忆 · 启用/);
  assert.match(plain[4], /^ {3}正文$/);
  assert.match(plain[5], /第一行内容/);
  // 内容短时动作行贴正文底部，而不是紧跟在正文后面。
  assert.match(plain[14], /▌ ● 启用 +启用/);
  assert.match(plain[15], /编辑内容/);
  assert.match(plain[16], /删除 memory/);
});

test('memory page scrolls long detail bodies by the view offset', () => {
  const content = Array.from({length: 20}, (_unused, index) => `第 ${index + 1} 行正文`).join('\n');
  const surface = createDetailSurface({detailContent: content});
  const top = render(surface, {rows: 20});
  const scrolled = render(surface, {rows: 20, scroll: 4});

  assert.match(top.plain[4], /1–9 \/ 20 行/);
  assert.match(scrolled.plain[4], /5–13 \/ 20 行/);
  assert.match(scrolled.plain[5], /第 5 行正文/);
  assert.equal(scrolled.plain[5].includes('第 1 行正文'), false);
});

test('memory page advertises paging only when the body overflows', () => {
  const short = render(createDetailSurface(), {rows: 20}).plain;
  assert.doesNotMatch(short.join('\n'), /PgUp\/PgDn 正文/);

  const long = render(createDetailSurface({detailContent: Array.from({length: 30}, (_u, i) => `行 ${i}`).join('\n')}), {rows: 20}).plain;
  assert.match(long.join('\n'), /PgUp\/PgDn 正文/);
});

test('memory page aligns the detail window with the scroll metrics', () => {
  const surface = createDetailSurface({detailContent: Array.from({length: 20}, (_u, i) => `行 ${i}`).join('\n')});
  const bodyHeight = memoryPageBodyHeight(surface, 20);
  const metrics = surfaceScrollMetrics(surface, {width: 100, bodyHeight, presentation: 'page'});
  const rows = bodyHeight - 1 - surface.content.entries.length;

  assert.equal(pageSurfaceBodyHeight(surface, 20), bodyHeight);
  assert.equal(metrics.windowSize, rows);
  assert.equal(metrics.maxScroll, 20 - rows);
});

test('memory page shows the edit label and a real cursor on the active line', () => {
  const {layout, plain} = render(createEditSurface(), {rows: 20});

  assert.match(plain[2], /新增用户记忆/);
  assert.match(plain[4], /^ {3}内容$/);
  assert.equal(layout.showCursor, true);
  assert.equal(layout.cursorRow, 6);
  // 光标在第二行的「第」之后：页边距 + 一个全角字符的宽度。
  assert.equal(layout.cursorColumn, 3 + displayWidth('第'));
  assert.equal(plain[4].includes('│'), false);
});

test('memory page renders the catalog form with a right-aligned value column', () => {
  const {layout, plain} = render(createCatalogFormSurface(), {rows: 20});

  assert.match(plain[2], /新增目录 · 项目 Agent 记忆/);
  assert.match(plain[4], /名称 +workflows\s*$/);
  assert.match(plain[5], /描述 +本项目约定\s*$/);
  assert.match(plain[6], /▌ 首个 item +Ctrl\+J 换行\s*$/);
  // 多行字段在字段行下方另起编辑器，光标跟随活动字段。
  assert.match(plain[7], /记录检查项/);
  assert.match(plain[8], /并核对结果/);
  assert.equal(layout.showCursor, true);
  assert.equal(layout.cursorRow, 7);
});

test('memory page marks an existing catalog edit on the subtitle', () => {
  const surface = createCatalogFormSurface({
    title: 'EDIT CATALOG · project',
    editingId: 'catalog-1',
    catalogForm: {
      fields: [
        {label: '名称', text: 'workflows', cursor: 9},
        {label: '描述', text: '本项目约定', cursor: 2}
      ],
      selectedIndex: 0
    }
  });
  const {plain} = render(surface, {rows: 18});

  assert.match(plain[2], /编辑目录 · 项目 Agent 记忆/);
});

test('memory page confirms deletion with the current-selection hint', () => {
  const surface = {
    kind: 'memory',
    title: 'USER MEMORY · 确认删除',
    mode: 'deleteConfirm',
    section: 'user-detail',
    selectedId: 'option:cancel',
    content: {entries: [
      {kind: 'fact', entry: {id: 'field:delete-target', label: '目标', value: '偏好使用中文回答。'}},
      {kind: 'action', entry: {id: 'option:cancel', title: '取消'}},
      {kind: 'action', entry: {id: 'option:delete', title: '删除', tone: 'danger'}}
    ]}
  };
  const {plain} = render(surface, {rows: 18});

  assert.match(plain[2], /删除会立即写盘，不进入草稿/);
  assert.match(plain[4], /目标 +偏好使用中文回答。/);
  assert.match(plain[5], /▌ 取消 +← 当前选择/);
  assert.equal(plain[6].includes('← 当前选择'), false);
});

test('memory page renders an empty state for an empty list', () => {
  const surface = createUserListSurface({
    selectedId: 'action:add-user',
    content: {entries: [{kind: 'action', entry: {id: 'action:add-user', title: '+ 新增 memory'}}]}
  });
  const {plain} = render(surface, {rows: 18});

  assert.match(plain[6], /暂无用户记忆/);
  assert.match(plain[7], /▌ \+ 新增 memory/);
  assert.match(plain[2], /0 条 · 0 条启用/);
});

test('memory page degrades to a resize hint on very small terminals', () => {
  const {plain} = render(createUserListSurface(), {width: 30, rows: 12});
  assert.match(plain[0], /Resize terminal · Esc/);
  assert.equal(plain.slice(1).join('').trim(), '');
});

test('memory page keeps every row and cursor inside the terminal', () => {
  const surfaces = [
    createTypesSurface(),
    createUserListSurface(),
    createDetailSurface(),
    createEditSurface(),
    createCatalogFormSurface(),
    createDetailSurface({detailContent: Array.from({length: 40}, (_u, i) => `第 ${i} 行`).join('\n')})
  ];

  for (const width of [31, 44, 70, 88, 94, 120, 140]) {
    for (const rows of [14, 18, 25]) {
      for (const surface of surfaces) {
        const layout = renderMemoryPage(surface, {width, rows, theme, view: {focusedPane: 'list', scroll: 7}});
        const label = `${width}x${rows} ${surface.section} ${surface.mode}`;

        assert.equal(layout.lines.length, rows, label);
        for (const line of layout.lines) {
          assert.ok(displayWidth(line) <= Math.max(1, safeRenderWidth(width)), label);
        }
        if (layout.showCursor) {
          assert.ok(layout.cursorRow < rows, label);
          assert.ok(layout.cursorColumn < width - 1, label);
        }
      }
    }
  }
});

test('memory page shares the split breakpoint with the other management pages', () => {
  assert.ok(calculatePageColumns(93).contentWidth < 87);
  assert.ok(calculatePageColumns(94).contentWidth >= 87);
  assert.equal(render(createUserListSurface(), {width: 93}).plain[4].includes('│'), false);
  assert.equal(render(createUserListSurface(), {width: 94}).plain[4].includes('│'), true);
});
