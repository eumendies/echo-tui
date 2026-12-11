const test = require('node:test');
const assert = require('node:assert/strict');

const {createComposer} = require('../../src/input/composer');
const {INPUT_EVENTS} = require('../../src/input/event-types');
const {createTuiTheme} = require('../../src/config/theme-config');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');
const {PointerHandlerRegistry} = require('../../src/app/pointer/handler-registry');
const {PointerRouter} = require('../../src/app/pointer/pointer-router');
const {createFullscreenAppRenderer} = require('../../src/render-fullscreen/app-renderer');
const {MIN_TRANSCRIPT_ROWS, renderFullscreenFrameLayout} = require('../../src/render-fullscreen/frame-layout');
const {
  STATUS_SURFACE_MAX_ROWS,
  calculateStatusSurfaceNavigation,
  projectStatusSurface
} = require('../../src/render-fullscreen/footer/status-surface');

const theme = createTuiTheme({});

function createSnapshot(overrides = {}) {
  return {
    agentInstructionFileName: 'AGENTS.md',
    cwd: '/Users/eumendies/code/node/echo-tui',
    sessionId: '2026-11-26T08-21-51-926Z-09f062',
    model: {agentType: 'codex', model: 'gpt-5', provider: 'Codex OAuth'},
    sandbox: {mode: 'workspace-write', network: false, provider: 'sandbox-exec', available: true},
    agentInstructions: [
      {sourceKind: 'global', label: 'AGENTS.md', filePath: '/Users/eumendies/.echo/AGENTS.md'},
      {sourceKind: 'project', label: 'AGENTS.md', filePath: '/Users/eumendies/code/node/echo-tui/AGENTS.md'}
    ],
    userMemoryCount: 3,
    agentMemoryCatalogs: [{scope: 'project', name: 'echo-tui'}],
    compaction: {
      summaryText: '# 迁移范围\n\n- 全屏后端独立维护\n- inline 保持原样\n\n## 验证边界\n\n1. 宽屏\n2. 窄屏',
      activeStartIndex: 48,
      createdAt: '2026-11-26T08:32:00.000Z'
    },
    todoState: {
      updatedAt: '2026-11-26T08:36:00.000Z',
      items: [
        {id: 'todo-1', text: '梳理 fullscreen 现有 surface 的呈现形式', status: 'completed'},
        {id: 'todo-2', text: '确定概览、压缩摘要与 Todo 三个页签', status: 'completed'},
        {id: 'todo-3', text: '验证窄屏下从运行信息滚到各个配额窗口', status: 'open'}
      ]
    },
    diagnostics: [],
    ...overrides
  };
}

function createSurface(overrides = {}) {
  return {
    kind: 'status',
    title: 'Status',
    page: 'overview',
    snapshot: createSnapshot(),
    usage: {
      status: 'available',
      primary: {usedPercent: 42, resetAt: Date.parse('2026-11-26T16:30:00.000Z')},
      secondary: {usedPercent: 28, resetAt: Date.parse('2026-11-30T01:00:00.000Z')}
    },
    deepseekBalance: {status: 'not_applicable'},
    opencodeUsage: {status: 'not_applicable'},
    ...overrides
  };
}

function createState(surface, overrides = {}) {
  return {
    composer: createComposer('draft'),
    commandSurface: surface,
    footerInteractionId: 'command-session',
    commandView: {focusedPane: 'content', scroll: {}},
    pending: null,
    working: null,
    statusLine: undefined,
    theme,
    renderPreferences: DEFAULT_RENDER_PREFERENCES,
    mouseInteractionEnabled: true,
    rows: 24,
    width: 80,
    ...overrides
  };
}

function renderPlain(surface, options = {}) {
  return stripAnsi(renderFullscreenFrameLayout(createState(surface, options)).footer.lines.join('\n'));
}

test('fullscreen status surface is borderless, full-width and preserves transcript rows', () => {
  const layout = renderFullscreenFrameLayout(createState(createSurface(), {width: 80, rows: 24}));
  const text = stripAnsi(layout.footer.lines.join('\n'));

  assert.ok(layout.windowRows >= MIN_TRANSCRIPT_ROWS);
  assert.equal(layout.tabBarLines.length + layout.windowRows + layout.footer.lines.length, 24);
  assert.ok(layout.footer.lines.length <= STATUS_SURFACE_MAX_ROWS);
  assert.equal(layout.overlay, undefined);
  assert.doesNotMatch(text, /╭|╮/u);
  assert.match(text, /\/status\s+概览\s+压缩摘要\s+Todo/u);
  assert.doesNotMatch(text, /\[概览\]/u);
  assert.match(text, /Tab/u);
  assert.match(text, /运行信息/u);
  assert.match(text, /目录\s+\/Users\/eumendies\/code\/node\/echo-tui/u);
  assert.equal(stripAnsi(layout.footer.lines[0]).trim(), '');
  const hintRow = layout.footer.lines.findIndex((line) => stripAnsi(line).includes('Tab'));
  assert.ok(hintRow > 0);
  assert.equal(stripAnsi(layout.footer.lines[hintRow - 1]).trim(), '');
  assert.ok(layout.footer.regions.some((region) => region.target.kind === 'command'
    && region.target.target.kind === 'command_status_page'));
  for (const line of layout.footer.lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(80));
  }
});

test('wide overview splits runtime and account usage; narrow overview stacks them', () => {
  const wide = renderPlain(createSurface(), {width: 120, rows: 24});
  const wideLines = wide.split('\n');
  const wideSplit = wideLines.find((line) => line.includes('运行信息'));
  assert.ok(wideSplit);
  assert.match(wideSplit, /运行信息\s+Codex 配额/u);

  const narrow = renderPlain(createSurface(), {width: 80, rows: 24});
  const narrowLines = narrow.split('\n');
  const runtimeIndex = narrowLines.findIndex((line) => line.includes('运行信息'));
  const accountIndex = narrowLines.findIndex((line) => line.includes('Codex 配额'));
  assert.ok(runtimeIndex >= 0 && accountIndex > runtimeIndex);
});

test('account loading, unavailable and empty states remain visible without dropping the surface', () => {
  const loadingSurface = createSurface({
    usage: {status: 'loading'},
    deepseekBalance: {status: 'loading'},
    opencodeUsage: {status: 'unavailable', error: 'HTTP 401'}
  });
  const loadingBody = stripAnsi(projectStatusSurface(loadingSurface, {
    width: 80,
    maxLines: 18,
    theme,
    view: {scroll: 0}
  }).bodyLines.join('\n'));
  assert.match(loadingBody, /Codex 配额[\s\S]*查询中/u);
  assert.match(loadingBody, /DeepSeek 余额[\s\S]*查询中/u);
  assert.match(loadingBody, /OpenCode Go 配额[\s\S]*不可用 · HTTP 401/u);
  assert.match(renderPlain(loadingSurface), /Codex 配额[\s\S]*查询中/u);

  const empty = renderPlain(createSurface({
    page: 'todos',
    snapshot: createSnapshot({todoState: {updatedAt: '', items: []}})
  }));
  assert.match(empty, /当前会话暂无待办/u);
});

test('pages share a scroll window and the last visual line is reachable', () => {
  const summary = `开始\n${Array.from({length: 40}, (_value, index) => `- 摘要行 ${index + 1}`).join('\n')}\n末尾摘要标记`;
  const surface = createSurface({
    page: 'compaction',
    snapshot: createSnapshot({
      compaction: {summaryText: summary, activeStartIndex: 12, createdAt: '2026-11-26T08:32:00.000Z'}
    })
  });
  const projection = projectStatusSurface(surface, {width: 80, maxLines: 18, theme, view: {scroll: 0}});
  const navigation = calculateStatusSurfaceNavigation(surface, 80, 18, theme);

  assert.ok(projection.bodyLines.length > projection.bodyHeight);
  assert.equal(navigation.maxScroll, projection.maxScroll);
  assert.ok(navigation.windowSize >= 1);
  const endProjection = projectStatusSurface(surface, {
    width: 80,
    maxLines: 18,
    theme,
    view: {scroll: navigation.maxScroll}
  });
  assert.match(stripAnsi(endProjection.rows.join('\n')), /末尾摘要标记/u);

  const rendered = renderPlain(surface, {
    width: 80,
    rows: 24,
    commandView: {focusedPane: 'content', scroll: {compaction: navigation.maxScroll}}
  });
  assert.match(rendered, /末尾摘要标记/u);

  const todoSurface = createSurface({
    page: 'todos',
    snapshot: createSnapshot({
      todoState: {
        updatedAt: '2026-11-26T08:36:00.000Z',
        items: Array.from({length: 40}, (_value, index) => ({
          id: `todo-${index + 1}`,
          text: `待办行 ${index + 1}`,
          status: index === 39 ? 'open' : 'completed'
        }))
      }
    })
  });
  const todoNavigation = calculateStatusSurfaceNavigation(todoSurface, 80, 18, theme);
  const todoEnd = projectStatusSurface(todoSurface, {
    width: 80,
    maxLines: 18,
    theme,
    view: {scroll: todoNavigation.maxScroll}
  });
  assert.ok(todoNavigation.maxScroll > 0);
  assert.match(stripAnsi(todoEnd.rows.join('\n')), /待办行 40/u);
});

test('tabs and body wheel publish command regions; transcript wheel stays on the viewport', () => {
  const output = {writes: [], write(chunk) { this.writes.push(String(chunk)); }};
  const renderer = createFullscreenAppRenderer(output);
  const state = createState(createSurface({
    usage: {status: 'available', primary: {usedPercent: 42, resetAt: 1}, secondary: {usedPercent: 28, resetAt: 2}},
    deepseekBalance: {status: 'available', isAvailable: true, balanceInfos: [{currency: 'CNY', totalBalance: '18.42', toppedUpBalance: '12.00', grantedBalance: '6.42'}]},
    opencodeUsage: {status: 'available', windows: [{name: 'rolling', status: 'active', percent: 67, resetsAtMs: 3}]}
  }), {width: 80, rows: 24});
  const snapshot = renderer.renderInitial({
    bannerContext: {cwd: '/tmp/echo', nodeVersion: 'v20.0.0', appVersion: '1.5.8', terminalSize: {columns: 80, rows: 24}, mode: 'current terminal'},
    ...state
  });
  const registry = new PointerHandlerRegistry();
  const calls = [];

  registry.register({
    id: 'command-session',
    handlePointer(target, activate) { calls.push({kind: 'pointer', target, activate}); },
    handleWheel(target, direction) { calls.push({kind: 'wheel', target, direction}); }
  });
  registry.register({
    id: 'viewport',
    handleWheel(target, direction) { calls.push({kind: 'viewport', target, direction}); }
  });
  const router = new PointerRouter({registry, terminal: {setMouseTracking() {}}});
  router.update(snapshot);

  const tab = snapshot.regions.find((region) => region.target.kind === 'command'
    && region.target.target.kind === 'command_status_page'
    && region.target.target.page === 'todos');
  assert.ok(tab);
  router.handleEvent({
    type: INPUT_EVENTS.MOUSE,
    phase: 'down',
    button: 'left',
    row: snapshot.footerTopRow + tab.rowStart,
    column: tab.columnStart
  });
  assert.equal(calls[0].kind, 'pointer');
  assert.equal(calls[0].target.target.page, 'todos');
  assert.equal(calls[0].activate, 'activate');

  const commandWheel = snapshot.regions.find((region) => region.kind === 'wheel' && region.owner === 'command-session');
  assert.ok(commandWheel);
  router.handleEvent({
    type: INPUT_EVENTS.MOUSE_WHEEL,
    direction: 'down',
    row: snapshot.footerTopRow + commandWheel.rowStart,
    column: commandWheel.columnStart
  });
  assert.equal(calls[1].kind, 'wheel');
  assert.equal(calls[1].direction, 'down');

  const viewportWheel = snapshot.regions.find((region) => region.kind === 'wheel' && region.owner === 'viewport');
  assert.ok(viewportWheel);
  router.handleEvent({
    type: INPUT_EVENTS.MOUSE_WHEEL,
    direction: 'up',
    row: viewportWheel.rowStart,
    column: viewportWheel.columnStart
  });
  assert.equal(calls[2].kind, 'viewport');
  assert.equal(calls[2].direction, 'up');

  const noMouse = renderer.render(createState(createSurface(), {mouseInteractionEnabled: false}));
  assert.equal(noMouse.regions.some((region) => region.target.kind === 'command'
    && region.target.target.kind === 'command_status_page'), false);
  assert.equal(noMouse.regions.some((region) => region.kind === 'wheel' && region.owner === 'command-session'), false);
  assert.ok(noMouse.regions.some((region) => region.kind === 'wheel' && region.owner === 'viewport'));
});

test('tiny terminals degrade to one safe line', () => {
  for (const [width, rows] of [[80, 8], [24, 24]]) {
    const layout = renderFullscreenFrameLayout(createState(createSurface(), {width, rows}));
    assert.equal(layout.footer.lines.length, 1);
    assert.match(stripAnsi(layout.footer.lines[0]), /窗口太小 · Esc 返回/u);
    assert.ok(layout.windowRows >= MIN_TRANSCRIPT_ROWS);
    assert.ok(displayWidth(layout.footer.lines[0]) <= safeRenderWidth(width));
  }
});
