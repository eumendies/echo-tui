const test = require('node:test');
const assert = require('node:assert/strict');

const {createComposer} = require('../../src/input/composer');
const {createTuiTheme} = require('../../src/config/theme-config');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {renderFooterLayout} = require('../../src/render/footer');
const {surfaceScrollDomain, surfaceScrollMetrics} = require('../../src/render/footer/surface-metrics');
const {
  PERMISSION_READER_CHROME_ROWS,
  permissionReaderBodyHeight,
  permissionReaderBodyWidth,
  projectPermissionReaderRows,
  renderPermissionReaderCard
} = require('../../src/render/footer/choice-surface/reader');
const {renderPermissionReaderPage} = require('../../src/render-fullscreen/footer/choice-surface/permission');
const {
  isPagePresentation,
  isPageSurface,
  pageSurfaceBodyHeight,
  renderPageSurface
} = require('../../src/render-fullscreen/pages');
const {MIN_TRANSCRIPT_ROWS, renderFullscreenFrameLayout} = require('../../src/render-fullscreen/frame-layout');
const {renderCommandSurface} = require('../../src/render/footer/command-surfaces');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');

const theme = createTuiTheme({});

function createSurface(overrides = {}) {
  return {
    kind: 'choice',
    variant: 'permission-surface',
    messageExpanded: true,
    title: 'PERMISSION',
    source: '主 Agent',
    message: Array.from({length: 40}, (_value, index) => `echo step-${index}`).join('\n'),
    messageTitle: 'command',
    messageStyle: 'code',
    messageMeta: '/demo/echo-tui',
    messageSyntax: 'shell',
    optionsTitle: 'action',
    options: [
      {label: 'Allow once'},
      {label: 'Deny'},
      {label: 'Tell model what to do', inlineInput: {cursor: 0, placeholder: 'Type instruction for the model...', text: ''}}
    ],
    focusedIndex: 0,
    keymap: 'confirm',
    ...overrides
  };
}

const plain = (layout) => layout.lines.map(stripAnsi);

test('fullscreen reader page uses the whole frame and keeps scroll bounds in sync', () => {
  const surface = createSurface();
  const page = renderPermissionReaderPage(surface, {width: 100, rows: 20, theme, scroll: 0});
  const lines = plain(page);

  assert.equal(page.lines.length, 20);
  assert.match(lines[0], /PERMISSION · 主 Agent/u);
  assert.match(lines[1], /^ {3}─/u);
  assert.match(lines[2], /echo step-0/u);
  assert.match(lines.at(-2), /^ {3}─/u);
  assert.match(lines.at(-1), /↑↓ 滚动/u);
  assert.match(lines.at(-1), /1–16\/40/u);

  const bodyHeight = 20 - PERMISSION_READER_CHROME_ROWS;
  const metrics = surfaceScrollMetrics(surface, {width: 100, bodyHeight, presentation: 'page'}, {theme});
  assert.equal(metrics.domain, 'preview');
  assert.equal(metrics.windowSize, bodyHeight);
  assert.equal(metrics.maxScroll, 40 - bodyHeight);

  const tail = renderPermissionReaderPage(surface, {width: 100, rows: 20, theme, scroll: metrics.maxScroll});
  const tailLines = plain(tail);
  assert.match(tailLines.at(-1), /25–40\/40/u);
  assert.match(tailLines[18 - 1], /echo step-39/u);
  assert.equal(tailLines.some((line) => line.includes('echo step-40')), false);

  // 滚轮区域只在正文可滚时发布，且落在正文区间。
  assert.equal(page.wheelCandidates.length, 1);
  assert.equal(page.wheelCandidates[0].pane, 'secondary');
  assert.equal(page.wheelCandidates[0].rowStart, 2);
  assert.equal(page.wheelCandidates[0].rowEnd, 17);
});

test('fullscreen reader page degrades on tiny terminals', () => {
  const page = renderPermissionReaderPage(createSurface(), {width: 60, rows: 4, theme, scroll: 0});
  assert.equal(page.lines.length, 1);
  assert.match(plain(page)[0], /窗口太小 · Esc 返回/u);
});

test('reader frame has no transcript window and stamps reader regions', () => {
  const layout = renderFullscreenFrameLayout({
    composer: createComposer('draft'),
    commandSurface: createSurface(),
    commandView: {focusedPane: 'list', scroll: {preview: 0}},
    pending: null,
    working: null,
    statusLine: undefined,
    theme,
    renderPreferences: DEFAULT_RENDER_PREFERENCES,
    mouseInteractionEnabled: true,
    rows: 24,
    width: 100,
    footerInteractionId: 'tool-approval'
  });

  assert.equal(layout.windowRows, 0);
  assert.ok(layout.windowRows < MIN_TRANSCRIPT_ROWS);
  assert.equal(layout.footer.lines.length, layout.rows - 1);
  assert.equal(layout.overlay, undefined);
  assert.deepEqual(
    layout.footer.regions.map((region) => `${region.kind}:${region.owner}:${region.target.pane}`),
    ['wheel:tool-approval:secondary']
  );
});

test('inline reader card fills the footer budget and wraps command lines', () => {
  const surface = createSurface();
  const card = renderPermissionReaderCard(surface, 80, 20, theme, 0);
  const lines = plain(card);

  assert.equal(card.lines.length, 20);
  assert.match(lines[0], /^╭ PERMISSION · 主 Agent/u);
  assert.match(lines[1], /── command/u);
  assert.match(lines[2], /echo step-0/u);
  assert.match(lines.at(-2), /↑↓ 滚动/u);
  assert.match(lines.at(-2), /1–16\/40/u);
  assert.match(lines.at(-1), /^╰/u);

  const bodyWidth = permissionReaderBodyWidth(80, 'surface');
  assert.equal(projectPermissionReaderRows(surface, 80, 'surface')[0], `${'  '}echo step-0`);
  assert.equal(bodyWidth, Math.min(safeRenderWidth(80), 88) - 4 - 2);

  const tiny = renderPermissionReaderCard(surface, 40, 4, theme, 0);
  assert.equal(tiny.lines.length, 1);
  assert.match(plain(tiny)[0], /窗口太小 · Esc 返回/u);
});

test('shared command surface table renders the reader card with and without a budget', () => {
  const surface = createSurface();
  const bounded = renderCommandSurface(surface, 80, {maxLines: 21, theme});
  const boundedLines = plain(bounded);

  assert.equal(bounded.lines.length, 21);
  assert.match(boundedLines[0], /^╭ PERMISSION · 主 Agent/u);
  assert.match(boundedLines.at(-2), /1–17\/40/u);

  // maxLines 缺省表示“不限”，阅读卡片按内容高度铺满而不是退化成尺寸提示。
  const unbounded = renderCommandSurface(surface, 80, {theme});
  const unboundedLines = plain(unbounded);
  assert.equal(unbounded.lines.length, PERMISSION_READER_CHROME_ROWS + 40);
  assert.match(unboundedLines.at(-2), /共 40 行/u);
  assert.doesNotMatch(unboundedLines.join('\n'), /窗口太小/u);
});

test('inline footer layout dispatches the reader card and reads preview scroll', () => {
  const surface = createSurface();
  const filled = Array.from({length: 40}, (_value, index) => `echo step-${index}`).join('\n');
  const layout = renderFooterLayout({
    composer: createComposer(''),
    commandSurface: surface,
    commandView: {focusedPane: 'list', scroll: {preview: 10}},
    pending: null,
    statusLine: undefined,
    theme,
    renderPreferences: DEFAULT_RENDER_PREFERENCES,
    width: 80,
    rows: 24
  });
  const lines = plain(layout);

  const cardTop = lines.findIndex((line) => line.startsWith('╭ PERMISSION'));
  assert.ok(cardTop >= 0);
  assert.match(lines.at(-2), /11–27\/40/u);
  assert.ok(!lines.some((line) => line.includes('echo step-0')));
  assert.ok(lines.some((line) => line.includes('echo step-10')));
  assert.equal(surface.message, filled);
  for (const line of layout.lines) {
    assert.ok(displayWidth(stripAnsi(line)) <= safeRenderWidth(80));
  }
});

test('the page dispatcher renders the reader variant and keeps its preview scroll domain', () => {
  const surface = createSurface();
  const page = renderPageSurface(surface, {
    width: 100,
    rows: 20,
    theme,
    view: {focusedPane: 'list', scroll: {preview: 10, content: 0}}
  });
  const direct = renderPermissionReaderPage(surface, {width: 100, rows: 20, theme, scroll: 10});

  // 同一个入口、同一份滚动域：页面分派不改变任何一行。
  assert.deepEqual(page, direct);
  // 阅读页不是独立 kind：kind 分派表里没有 choice，呈现判定由变体补齐。
  assert.equal(isPageSurface('choice'), false);
  assert.equal(isPagePresentation(surface), true);
  assert.equal(pageSurfaceBodyHeight(surface, 20), permissionReaderBodyHeight(20));
  // 收起正文就退回 footer 面板，同一个 surface 不再按页面呈现。
  assert.equal(isPagePresentation({...surface, messageExpanded: false}), false);
});
