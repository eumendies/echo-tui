/**
 * 整屏页面列表行的 hover 语义：只重绘被悬停行，选中行保持焦点配色。
 *
 * 五个页面共用同一条规则，因此这里用一份跨页断言的夹具，而不是在各自页面测试里
 * 重复一遍「hover 不改变业务状态」。页面自身的排版差异由各自的页面测试覆盖。
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const {createTuiTheme} = require('../../src/config/theme-config');
const {displayWidth, stripAnsi} = require('../../src/render/layout');
const {createPointerRegionKey} = require('../../src/render/pointer-frame');
const {renderPageSurface} = require('../../src/render-fullscreen/pages');

const theme = createTuiTheme({});
const OWNER = 'command-session';

function createDay(day) {
  return {
    localDay: `2026-06-${String(day).padStart(2, '0')}`,
    inputTokens: 1_200 + day,
    outputTokens: 320,
    cacheCreationInputTokens: 90,
    cacheReadInputTokens: 620,
    uncachedInputTokens: 510,
    totalTokens: 1_520,
    eventCount: 3,
    hitRate: 0.34
  };
}

const PAGES = [
  {
    name: '/resume',
    surface: {
      kind: 'resume',
      action: 'restore',
      title: '/resume 恢复会话 (2)',
      sessions: [{id: 'a', label: '会话 A', group: '今天'}, {id: 'b', label: '会话 B', group: '今天'}],
      selectedId: 'a',
      previewStatus: 'ready',
      selectedMeta: '11-26 15:42 · 2 条',
      emptyPreviewHint: '没有可预览消息',
      previewRecords: [{role: 'user', text: '你好'}]
    },
    selectedId: 'a',
    hoveredId: 'b'
  },
  {
    name: '@ 文件选择器',
    surface: {
      kind: 'file_picker',
      title: '选择文件',
      currentDir: '/tmp/project',
      query: '',
      entries: [
        {kind: 'text', name: 'a.ts', path: 'a.ts', selectable: true, selected: false},
        {kind: 'text', name: 'b.ts', path: 'b.ts', selectable: true, selected: false}
      ],
      selectedId: 'a.ts',
      selectedPaths: [],
      previewMode: 'text',
      previewLines: ['a.ts', '文本 · 3 行', 'line one', 'line two']
    },
    selectedId: 'a.ts',
    hoveredId: 'b.ts'
  },
  {
    name: '/copy',
    surface: {
      kind: 'copy',
      title: '复制消息',
      messages: [
        {id: 'm1', role: 'user', text: '第一个问题', selected: false},
        {id: 'm2', role: 'assistant', text: '第一个回答', selected: false}
      ],
      selectedId: 'm1',
      selectedIds: []
    },
    selectedId: 'm1',
    hoveredId: 'm2'
  },
  {
    name: '/diff',
    surface: {
      kind: 'diff',
      title: '工作区差异',
      source: {kind: 'history', label: 'history'},
      notices: [],
      selectedId: 'a.ts',
      files: [
        {path: 'a.ts', kind: 'modified', added: 1, removed: 1, hunks: []},
        {path: 'b.ts', kind: 'added', added: 2, removed: 0, hunks: []}
      ]
    },
    selectedId: 'a.ts',
    hoveredId: 'b.ts'
  },
  {
    name: '/usage',
    surface: {
      kind: 'usage',
      title: 'Token 用量',
      view: 'daily',
      dailyUsage: [createDay(1), createDay(2), createDay(3)],
      modelUsage: [],
      selectedIndex: 2,
      offset: 0,
      modelOffset: 0
    },
    selectedId: '2026-06-03',
    hoveredId: '2026-06-01'
  }
];

function render(surface, hoveredRegionId) {
  const layout = renderPageSurface(surface, {
    width: 100,
    rows: 26,
    theme,
    view: {focusedPane: 'list', scroll: {}},
    owner: OWNER,
    ...(hoveredRegionId ? {hoveredRegionId} : {})
  });

  assert.notEqual(layout, null);
  return layout;
}

function hoverKeyFor(layout, targetId) {
  const candidate = (layout.clickCandidates || []).find((region) => region.target.id === targetId);

  assert.ok(candidate, `${targetId} must publish a click target`);
  return {
    row: candidate.rowStart,
    // 悬停底色只铺列表列，宽度以该行的命中列区间为准。
    width: candidate.columnEnd - candidate.columnStart + 1,
    key: createPointerRegionKey({owner: OWNER, kind: 'click', target: {kind: 'command', target: candidate.target}})
  };
}

test('hover repaints only the hovered row and leaves text and click targets intact', () => {
  for (const page of PAGES) {
    const base = render(page.surface);
    const {row, key} = hoverKeyFor(base, page.hoveredId);
    const hovered = render(page.surface, key);

    assert.equal(hovered.lines.length, base.lines.length, `${page.name} must keep the frame height`);
    base.lines.forEach((line, index) => {
      if (index !== row) {
        assert.equal(hovered.lines[index], line, `${page.name} row ${index} must not change on hover`);
      }
    });
    assert.notEqual(hovered.lines[row], base.lines[row], `${page.name} must repaint the hovered row`);
    assert.equal(stripAnsi(hovered.lines[row]), stripAnsi(base.lines[row]), `${page.name} must keep hovered text`);
    assert.deepEqual(hovered.clickCandidates, base.clickCandidates, `${page.name} must keep click targets`);
  }
});

/** 按 SGR 状态统计一行里真正带背景色的可见列数。 */
function backgroundColumns(line) {
  let background = false;
  let covered = 0;
  const pattern = /\x1b\[([0-9;]*)m/g;
  let cursor = 0;
  let match;

  while ((match = pattern.exec(line)) !== null) {
    covered += background ? displayWidth(line.slice(cursor, match.index)) : 0;
    const code = match[1];
    if (code === '' || code === '0' || code === '49') background = false;
    else if (code.startsWith('48')) background = true;
    cursor = match.index + match[0].length;
  }

  covered += background ? displayWidth(line.slice(cursor)) : 0;
  return covered;
}

test('hover keeps the background across inner resets and padding', () => {
  for (const page of PAGES) {
    const base = render(page.surface);
    const {row, width, key} = hoverKeyFor(base, page.hoveredId);
    const hovered = render(page.surface, key);

    // 行内的 reset（裁剪与补齐会插入）不得让尾部空列失去底色。
    assert.equal(backgroundColumns(hovered.lines[row]), width, `${page.name} hover must cover the whole list cell`);
  }
});

test('hovering the selected row keeps the focus styling untouched', () => {
  for (const page of PAGES) {
    const base = render(page.surface);
    const {key} = hoverKeyFor(base, page.selectedId);
    const hovered = render(page.surface, key);

    assert.deepEqual(hovered.lines, base.lines, `${page.name} must not repaint the selected row on hover`);
  }
});

test('pages without an owner identity never highlight a row', () => {
  for (const page of PAGES) {
    const layout = renderPageSurface(page.surface, {
      width: 100,
      rows: 26,
      theme,
      view: {focusedPane: 'list', scroll: {}},
      hoveredRegionId: 'command-session:command:command_copy_message:m2'
    });

    assert.equal(layout.lines.some((line) => line.includes('\x1b[48;2;')), false, `${page.name} must stay unstyled without an owner`);
  }
});
