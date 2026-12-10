const test = require('node:test');
const assert = require('node:assert/strict');

const {createTuiTheme} = require('../../src/config/theme-config');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {createComposer} = require('../../src/input/composer');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');
const {calculatePageColumns} = require('../../src/render/footer/page-columns');
const {diffPageBodyHeight} = require('../../src/render/footer/diff-surface/projection');
const {surfaceScrollMetrics} = require('../../src/render/footer/surface-metrics');
const {composeFullscreenFrame, renderFullscreenFrameLayout} = require('../../src/render-fullscreen/frame-layout');
const {pageSurfaceBodyHeight, renderPageSurface} = require('../../src/render-fullscreen/pages');
const {ROW_BODY, ROW_PREVIEW_BODY, rowBodyBottom, rowRuleBottom} = require('../../src/render-fullscreen/pages/page');

const theme = createTuiTheme({});
const TARGET_PATH = 'src/render-fullscreen/transcript/viewport.ts';

function createFiles() {
  return [
    {
      path: TARGET_PATH,
      kind: 'modified',
      added: 7,
      removed: 3,
      hunks: [{
        oldStart: 18,
        newStart: 18,
        header: 'moveViewport',
        lines: [
          {kind: 'context', text: 'export function moveViewport(viewport, delta) {', oldLine: 18, newLine: 18},
          {kind: 'removed', text: '  viewport.offset = clamp(viewport.offset + delta, 0, max);', oldLine: 20, newLine: null},
          {kind: 'added', text: '  const next = clamp(viewport.offset + delta, 0, max);', oldLine: null, newLine: 20},
          {kind: 'added', text: '  viewport.offset = next;', oldLine: null, newLine: 21},
          {kind: 'context', text: '  return viewport;', oldLine: 21, newLine: 22}
        ]
      }]
    },
    {
      path: 'src/render-fullscreen/transcript/anchor.ts',
      kind: 'added',
      added: 4,
      removed: 0,
      hunks: [{oldStart: 0, newStart: 1, lines: [{kind: 'added', text: 'export type ViewportAnchor = {', oldLine: null, newLine: 1}]}]
    },
    {
      path: 'test/render-fullscreen/viewport.test.js',
      kind: 'modified',
      added: 3,
      removed: 1,
      hunks: []
    },
    {
      path: 'docs/tui-architecture.md',
      kind: 'modified',
      added: 2,
      removed: 1,
      hunks: []
    },
    {
      path: 'src/render/fullscreen/legacy-anchor.ts',
      kind: 'renamed',
      oldPath: 'src/render-fullscreen/anchor.ts',
      added: 0,
      removed: 0,
      hunks: []
    }
  ];
}

function createSurface(overrides = {}) {
  const files = createFiles();
  return {
    kind: 'diff',
    title: '/diff',
    source: {kind: 'git', label: 'Git workspace'},
    files,
    notices: [],
    selectedId: TARGET_PATH,
    ...overrides
  };
}

function render(surface = createSurface(), options = {}) {
  const layout = renderPageSurface(surface, {
    width: 120,
    rows: 26,
    theme,
    view: {focusedPane: 'list', scroll: {}, diffView: 'unified'},
    ...options
  });
  assert.notEqual(layout, null);
  return layout;
}

function createState(overrides = {}) {
  return {
    composer: createComposer('draft'),
    commandSurface: null,
    commandView: {focusedPane: 'list', scroll: {}},
    footerInteractionId: 'command-session',
    pending: null,
    working: null,
    statusLine: {projectName: 'echo_tui', model: {label: 'gpt-4o'}, mode: 'idle'},
    theme,
    renderPreferences: DEFAULT_RENDER_PREFERENCES,
    mouseInteractionEnabled: true,
    rows: 20,
    width: 100,
    ...overrides
  };
}

test('the page fills the frame with title, summary, column heads and hints', () => {
  const layout = render();
  const text = layout.lines.map(stripAnsi);

  assert.equal(layout.lines.length, 26);
  assert.equal(layout.showCursor, false);
  assert.match(text[0], /^ {3}\/diff$/);
  assert.match(text[1], /^ {3}─+$/);
  assert.match(text[2], /Git workspace/);
  assert.match(text[2], /5 个文件/);
  assert.match(text[2], /\+16/);
  assert.match(text[3], /文件/);
  assert.match(text[3], /1 \/ 5/);
  assert.match(text[3], /差异/);
  assert.match(text[3], /统一视图/);
  assert.match(text[25], /Enter\/Esc 关闭/);
  assert.equal(text.some((line) => /╭|DEMO|^ {3}echo\b/.test(line)), false);
  for (const line of layout.lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(120), `line exceeds safe width: ${JSON.stringify(stripAnsi(line))}`);
  }
});

test('the list groups files by directory and only files publish click targets', () => {
  const layout = render();
  const text = layout.lines.map(stripAnsi);
  const joined = text.join('\n');

  assert.match(joined, /src\/render-fullscreen\/transcript\//);
  assert.match(joined, /test\/render-fullscreen\//);
  assert.match(joined, /docs\//);
  // 目录既出现在左栏分组标题，也可能出现在右侧目录行；只统计左栏出现次数。
  const groupHits = text.filter((line) => {
    const label = line.indexOf('src/render-fullscreen/transcript/');
    const bar = line.indexOf('│');
    return label >= 0 && (bar < 0 || label < bar);
  });
  assert.equal(groupHits.length, 1, '左栏目录只出现一次分组标题');
  assert.match(joined, /▌ M viewport\.ts \+7 −3/);
  assert.match(joined, /A anchor\.ts \+4 −0/);
  assert.match(joined, /R legacy-anchor\.ts \+0 −0/);

  const columns = calculatePageColumns(120);
  assert.ok(layout.clickCandidates.length > 0);
  for (const region of layout.clickCandidates) {
    assert.equal(region.target.kind, 'command_diff_file');
    assert.equal(region.rowStart, region.rowEnd);
    assert.equal(region.columnStart, columns.margin + 1);
    assert.equal(region.columnEnd, columns.margin + columns.leftWidth);
    assert.doesNotMatch(stripAnsi(layout.lines[region.rowStart]), /更多/);
  }
  assert.equal(layout.clickCandidates.some((region) => region.target.id === TARGET_PATH), true);
});

test('the detail shows the file header, directory and hunk rows', () => {
  const layout = render();
  const text = layout.lines.map(stripAnsi);

  assert.match(text[ROW_BODY], /viewport\.ts/);
  assert.match(text[ROW_BODY], /修改/);
  assert.match(text[ROW_BODY + 1], /src\/render-fullscreen\/transcript\//);
  assert.match(text[rowRuleBottom(26)], /^ {3}─+$/);
  const joined = text.join('\n');
  assert.match(joined, /@@ moveViewport/);
  assert.match(joined, /20 │ -   viewport\.offset = clamp/);
  assert.match(joined, /20 │ \+   const next = clamp/);
  // 页面已有文件名行，详情正文不再重复文件头。
  assert.equal(joined.split('viewport.ts  +7 -3').length - 1, 0);
});

test('split and unified layouts come from the view preference', () => {
  const unified = render(createSurface(), {width: 140, view: {focusedPane: 'list', scroll: {}, diffView: 'unified'}});
  const split = render(createSurface(), {width: 140, view: {focusedPane: 'list', scroll: {}, diffView: 'split'}});
  const unifiedText = unified.lines.map(stripAnsi).join('\n');
  const splitText = split.lines.map(stripAnsi).join('\n');

  assert.match(unifiedText, /20 │ -   viewport\.offset/);
  assert.match(splitText, /20   viewport\.offset = clamp.*│.*20   const next = clamp/);
  assert.match(unifiedText, /统一视图/);
  assert.match(splitText, /并排视图/);

  const auto = render(createSurface(), {width: 200, view: {focusedPane: 'list', scroll: {}, diffView: 'auto'}});
  assert.match(auto.lines.map(stripAnsi).join('\n'), /并排视图/);
});

test('the body height, the slice and the scroll bound come from the same derivation', () => {
  for (const rows of [14, 18, 26, 40]) {
    for (const hasNotice of [false, true]) {
      const surface = createSurface(hasNotice ? {notices: ['非 Git 工作区：当前 diff 基于受控文件编辑历史拼接。']} : {});
      const bodyHeight = rows - 10 - (hasNotice ? 1 : 0);

      assert.equal(pageSurfaceBodyHeight(surface, rows), bodyHeight);
      assert.equal(diffPageBodyHeight(rows, hasNotice), bodyHeight);
      assert.equal(rowBodyBottom(rows) - ROW_PREVIEW_BODY + 1 - (hasNotice ? 1 : 0), bodyHeight);
    }
  }

  const longLines = Array.from({length: 12}, (_value, index) => ({
    kind: 'added',
    text: `line ${index + 1} ${'x'.repeat(400)}`,
    oldLine: null,
    newLine: index + 1
  }));
  const surface = createSurface({
    files: [{
      path: 'src/long.ts',
      kind: 'modified',
      added: 12,
      removed: 0,
      hunks: [{oldStart: 0, newStart: 1, lines: longLines}]
    }],
    selectedId: 'src/long.ts'
  });
  const rows = 26;
  const bodyHeight = pageSurfaceBodyHeight(surface, rows);
  const unified = surfaceScrollMetrics(surface, {width: 140, bodyHeight, presentation: 'page', diffView: 'unified'});
  const split = surfaceScrollMetrics(surface, {width: 140, bodyHeight, presentation: 'page', diffView: 'split'});

  assert.equal(unified.windowSize, bodyHeight);
  assert.equal(split.windowSize, bodyHeight);
  assert.ok(unified.maxScroll > 0, '长行在 unified 下折行，需要滚动');
  assert.equal(split.maxScroll, 0, '并排截断后一屏放得下');

  const bottom = render(surface, {width: 140, rows, view: {focusedPane: 'content', scroll: {content: split.maxScroll}, diffView: 'split'}});
  const over = render(surface, {width: 140, rows, view: {focusedPane: 'content', scroll: {content: 9999}, diffView: 'split'}});
  assert.deepEqual(over.lines, bottom.lines);
});

test('narrow terminals keep the focused pane only', () => {
  const list = render(createSurface(), {width: 70, rows: 18});
  const listText = list.lines.map(stripAnsi).join('\n');

  assert.match(listText, /文件/);
  assert.equal(listText.includes('│'), false);
  assert.doesNotMatch(listText, /@@ moveViewport/);
  // 单栏只看列表：只有列表列可滚，宽屏的详情区域不发布。
  assert.deepEqual(list.wheelCandidates.map(({pane}) => pane), ['list']);

  const detail = render(createSurface(), {width: 70, rows: 18, view: {focusedPane: 'content', scroll: {}, diffView: 'unified'}});
  const detailText = detail.lines.map(stripAnsi).join('\n');

  assert.match(detailText, /差异/);
  assert.match(detailText, /@@ moveViewport/);
  assert.doesNotMatch(detailText, /M viewport\.ts/);
  assert.deepEqual(detail.wheelCandidates.map(({pane}) => pane), ['secondary']);
  assert.doesNotMatch(detailText, /v 视图/);
});

test('notice takes one row above the bottom rule and shrinks both panes', () => {
  const surface = createSurface({notices: ['非 Git 工作区：当前 diff 基于受控文件编辑历史拼接。']});
  const layout = render(surface);
  const noticeRow = rowRuleBottom(26) - 1;

  assert.equal(pageSurfaceBodyHeight(surface, 26), 15);
  assert.match(stripAnsi(layout.lines[noticeRow]), /非 Git 工作区/);
  assert.match(stripAnsi(layout.lines[rowRuleBottom(26)]), /^ {3}─+$/);
  assert.equal(layout.clickCandidates.every((region) => region.rowEnd < noticeRow), true);
  assert.equal(layout.wheelCandidates.find(({pane}) => pane === 'secondary').rowEnd, rowBodyBottom(26) - 1);
});

test('renamed files show the old path in the detail meta row', () => {
  const renamed = createSurface({selectedId: 'src/render/fullscreen/legacy-anchor.ts'});
  const layout = render(renamed);

  assert.match(stripAnsi(layout.lines[ROW_BODY + 1]), /anchor\.ts → src\/render\/fullscreen\/legacy-anchor\.ts/);
});

test('tiny terminals degrade to a single resize hint', () => {
  for (const [width, rows] of [[28, 20], [100, 13]]) {
    const layout = render(createSurface(), {width, rows});

    assert.equal(layout.lines.length, rows);
    assert.match(stripAnsi(layout.lines[0]), /Resize terminal · Esc/);
    assert.equal(layout.lines.slice(1).join(''), '');
  }
});

test('the fullscreen frame hands the whole screen to the diff page', () => {
  const layout = renderFullscreenFrameLayout(createState({commandSurface: createSurface()}));

  assert.equal(layout.windowRows, 0);
  assert.equal(layout.footer.lines.length, layout.rows - 1);
  assert.equal(layout.overlay, undefined);
  assert.deepEqual(composeFullscreenFrame([], layout), [...layout.tabBarLines, ...layout.footer.lines]);

  const clicks = layout.footer.regions.filter((region) => region.kind === 'click');
  assert.ok(clicks.length > 0);
  assert.equal(clicks.every((region) => region.owner === 'command-session'), true);
  assert.equal(clicks.some((region) => region.target.kind === 'command' && region.target.target.kind === 'command_diff_file'), true);
});
