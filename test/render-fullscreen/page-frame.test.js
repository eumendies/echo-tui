const test = require('node:test');
const assert = require('node:assert/strict');

const {createTuiTheme} = require('../../src/config/theme-config');
const {createComposer} = require('../../src/input/composer');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {composeFullscreenFrame, renderFullscreenFrameLayout} = require('../../src/render-fullscreen/frame-layout');
const {isPageSurface, renderPageSurface} = require('../../src/render-fullscreen/pages');
const {createSurfaceFixtures} = require('../fixtures/command-surfaces');

const theme = createTuiTheme({});

const RESUME = {
  kind: 'resume',
  action: 'restore',
  title: '/resume 恢复会话 (2)',
  sessions: [{id: 'a', label: '会话 A', group: '今天'}, {id: 'b', label: '会话 B', group: '今天'}],
  selectedId: 'a',
  previewStatus: 'ready',
  selectedMeta: '11-26 15:42 · 2 条',
  emptyPreviewHint: '没有可预览消息',
  previewRecords: [{role: 'user', text: '你好'}]
};

function createState(overrides = {}) {
  return {
    composer: createComposer('draft'),
    commandSurface: null,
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

test('a page surface takes the whole frame and leaves no transcript window', () => {
  const layout = renderFullscreenFrameLayout(createState({commandSurface: RESUME}));

  assert.equal(layout.windowRows, 0);
  assert.equal(layout.footer.lines.length, layout.rows - 1);
  assert.equal(layout.overlayRegions.length, 0);
  assert.equal(layout.footer.showCursor, false);
  assert.deepEqual(composeFullscreenFrame([], layout), [...layout.tabBarLines, ...layout.footer.lines]);
});

test('the page stamps footer-relative pointer regions from its own layout', () => {
  const layout = renderFullscreenFrameLayout(createState({commandSurface: RESUME, footerInteractionId: 'command-session'}));
  const clicks = layout.footer.regions.filter((region) => region.kind === 'click');

  assert.ok(clicks.length > 0);
  assert.equal(clicks.every((region) => region.owner === 'command-session'), true);
  assert.equal(clicks.every((region) => region.space === 'footer'), true);
  // 页面行 hover 只做视觉：区域声明 highlight，不派发处理器。
  assert.equal(clicks.every((region) => region.hover === 'highlight'), true);
  assert.equal(clicks.some((region) => region.target.kind === 'command' && region.target.target.kind === 'command_resume_session'), true);
});

test('footer surfaces keep the select hover semantics', () => {
  const select = {
    kind: 'select',
    title: '/model',
    options: [{label: 'gpt-5'}, {label: 'gpt-4'}],
    selectedIndex: 0
  };
  const layout = renderFullscreenFrameLayout(createState({commandSurface: select, footerInteractionId: 'command-session'}));
  const clicks = layout.footer.regions.filter((region) => region.kind === 'click');

  assert.ok(clicks.length > 0);
  assert.equal(clicks.every((region) => region.hover === 'select'), true);
});

test('a page suppresses popovers and the transcript dim', () => {
  const layout = renderFullscreenFrameLayout(createState({commandSurface: RESUME}), {
    popover: {owner: 'notice-popover', snapshot: {kind: 'notice', level: 'success', text: '已复制 2 条消息'}}
  });

  assert.equal(layout.overlay, undefined);
  assert.equal(layout.transcriptDim, undefined);
  assert.equal(layout.windowRows, 0);
});

test('unmigrated surfaces keep the footer surface path', () => {
  const info = {kind: 'info', title: '/help', lines: ['第一行', '第二行']};
  const layout = renderFullscreenFrameLayout(createState({commandSurface: info}));

  assert.ok(layout.windowRows > 0);
  assert.ok(layout.footer.lines.length < 20);
  assert.match(layout.footer.lines.join('\n'), /第一行/);
});

test('the page kind set and the page dispatcher agree for every surface kind', () => {
  const fixtures = createSurfaceFixtures();

  for (const entries of Object.values(fixtures)) {
    const surface = entries[0];
    const rendered = renderPageSurface(surface, {width: 80, rows: 20, theme, view: {focusedPane: 'list', scroll: {}}});
    assert.equal(isPageSurface(surface.kind), rendered !== null, `dispatch and isPageSurface disagree for ${surface.kind}`);
  }
});
