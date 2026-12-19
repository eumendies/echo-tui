const test = require('node:test');
const assert = require('node:assert/strict');

const { createTuiTheme } = require('../../src/config/theme-config');
const { createComposer } = require('../../src/input/composer');
const { DEFAULT_RENDER_PREFERENCES } = require('../../src/config/app-settings-config');
const { calculateCommandSurfaceMaxLines, calculateFooterMaxLines, renderFooterLayout } = require('../../src/render/footer');
const { displayWidth, stripAnsi } = require('../../src/render/layout');
const { renderFullscreenComposerSurface } = require('../../src/render-fullscreen/footer/composer-surface');
const { MIN_TRANSCRIPT_ROWS, TAB_BAR_ROWS, composeFullscreenFrame, renderFullscreenFrameLayout } = require('../../src/render-fullscreen/frame-layout');
const { createFullscreenAppRenderer } = require('../fixtures/fullscreen-renderer');
const { createFrameDiffState } = require('../../src/render-fullscreen/frame-diff');
const {createSubagentView} = require('../fixtures/subagent-view');

const theme = createTuiTheme({});
const STATUS_LINE = { projectName: 'echo_tui', model: { label: 'GPT-4o' }, mode: 'idle' };

function createState(overrides = {}) {
  return {
    composer: createComposer('hello'),
    commandSurface: null,
    pending: null,
    working: null,
    statusLine: STATUS_LINE,
    theme,
    renderPreferences: DEFAULT_RENDER_PREFERENCES,
    mouseInteractionEnabled: true,
    rows: 24,
    width: 80,
    ...overrides
  };
}

function createOutput() {
  return {
    writes: [],
    write(chunk) {
      this.writes.push(String(chunk));
    }
  };
}

test('fullscreen footer sticks to the screen bottom and stays within budget', () => {
  for (const rows of [10, 24, 40]) {
    const layout = renderFullscreenFrameLayout(createState({ rows }));

    assert.equal(layout.tabBarLines.length + layout.windowRows + layout.footer.lines.length, rows);
    assert.ok(layout.footer.lines.length <= calculateFooterMaxLines(rows - TAB_BAR_ROWS, MIN_TRANSCRIPT_ROWS));
    // status line 的模型段与推理强度段是合法控件；这里只关心没有浮层与槽位控件。
    assert.equal(layout.footer.regions.some((region) => region.target.kind === 'composer' && region.target.control === 'scroll_bottom'), false);
    assert.deepEqual(layout.overlayRegions, []);
  }
});

test('鼠标关闭时会话浮层仍显示并保留键盘焦点，但不发布可选鼠标区域', () => {
  const popovers = [
    {owner: 'status-line-popover', snapshot: {kind: 'list-picker', title: '模型', items: [{label: '模型一'}], selectedIndex: 0}},
    {owner: 'context-popover', snapshot: {kind: 'context-usage', title: '上下文', usage: {usedTokens: 1, contextWindow: 2, source: 'provider'}}}
  ];
  for (const popover of popovers) {
    const enabled = renderFullscreenFrameLayout(createState(), {popover});
    const disabled = renderFullscreenFrameLayout(createState({mouseInteractionEnabled: false}), {popover});
    assert.ok(enabled.overlayRegions.some((region) => region.owner === popover.owner));
    assert.deepEqual(disabled.overlayRegions, []);
    assert.equal(disabled.overlay.takesFocus, true);
    assert.equal(disabled.footer.showCursor, false);
    assert.strictEqual(disabled.paintedPopover, popover);
  }
});

test('scroll-back state only replaces the footer slot line and keeps rows and cursor stable', () => {
  const state = createState({ rows: 24 });
  const follow = renderFullscreenFrameLayout(state);
  const scrolled = renderFullscreenFrameLayout(state, { scrollBack: true });

  // footer 首行由全屏自己组合（跟随态空行 / 回看态槽位），其余行来自全屏 composer。
  const surface = renderFullscreenComposerSurface(state, calculateCommandSurfaceMaxLines(24 - TAB_BAR_ROWS, MIN_TRANSCRIPT_ROWS), false);
  assert.equal(stripAnsi(follow.footer.lines[0]), '');
  assert.deepEqual(follow.footer.lines.slice(1), surface.lines);
  assert.equal(follow.footer.cursorRow, 1 + surface.cursorRow);

  assert.equal(stripAnsi(scrolled.footer.lines[0]).trim(), '回到底部');
  assert.deepEqual(scrolled.footer.lines.slice(1), follow.footer.lines.slice(1));
  assert.equal(scrolled.footer.lines.length, follow.footer.lines.length);
  assert.equal(scrolled.footer.cursorRow, follow.footer.cursorRow);
  assert.equal(scrolled.footer.cursorColumn, follow.footer.cursorColumn);
  assert.equal(scrolled.windowRows, follow.windowRows);
  assert.equal(scrolled.rows, follow.rows);

  const slotRegions = (layout) => layout.footer.regions.filter(
    (region) => region.target.kind === 'composer' && region.target.control === 'scroll_bottom'
  );
  assert.deepEqual(slotRegions(follow), []);
  const [composerRegion] = slotRegions(scrolled);
  assert.equal(composerRegion.kind, 'click');
  assert.equal(composerRegion.space, 'footer');
  assert.equal(composerRegion.owner, 'composer');
  assert.equal(composerRegion.rowStart, 0);
  assert.equal(composerRegion.rowEnd, 0);
  assert.equal(composerRegion.hover, 'highlight');
});

test('the footer slot stays blank when mouse interaction is off', () => {
  const layout = renderFullscreenFrameLayout(
    createState({ rows: 24, mouseInteractionEnabled: false }),
    { scrollBack: true }
  );

  // 「回到底部」是可点击控件：关闭设置时整行保持空槽位，footer 行数与窗口中高度不变。
  assert.equal(stripAnsi(layout.footer.lines[0]).trim(), '');
  assert.equal(layout.footer.regions.some((region) => region.target.kind === 'composer'), false);
});

test('a terminal too short to keep the slot line drops the control region with it', () => {
  for (const rows of [3, 4, 5, 6]) {
    const layout = renderFullscreenFrameLayout(createState({ rows }), { scrollBack: true });

    // 预算不足时头部裁剪会丢掉槽位行；控件文本与可命中区域必须一起消失。
    assert.equal(layout.footer.lines.some((line) => stripAnsi(line).includes('回到底部')), false);
    assert.equal(layout.footer.regions.some((region) => region.owner === 'composer'), false);
  }

  // 刚好放得下时两者一起出现，作为上面的对照。
  const enough = renderFullscreenFrameLayout(createState({ rows: 7 }), { scrollBack: true });
  assert.equal(stripAnsi(enough.footer.lines[0]).trim(), '回到底部');
  assert.equal(enough.footer.regions.some((region) => region.owner === 'composer'), true);
});

test('frame composition puts the transcript window above the footer and pads the gap', () => {
  const state = createState({ rows: 12 });
  const layout = renderFullscreenFrameLayout(state);
  const frame = composeFullscreenFrame(['one', 'two'], layout);

  assert.equal(frame.length, 12);
  assert.deepEqual(frame.slice(TAB_BAR_ROWS, TAB_BAR_ROWS + 2), ['one', 'two']);
  // 窗口不足一屏时中间补空行，footer 始终贴底。
  assert.deepEqual(frame.slice(TAB_BAR_ROWS + layout.windowRows), layout.footer.lines);
  assert.ok(frame.slice(TAB_BAR_ROWS + 2, TAB_BAR_ROWS + layout.windowRows).every((line) => line === ''));
});

test('fullscreen rendering keeps transcript text above the composer', () => {
  const output = createOutput();
  const renderer = createFullscreenAppRenderer(output);
  const state = createState({ rows: 12, mainTranscript: {baseRecordIndex: 0} });
  renderer.renderInitial({
    bannerContext: { cwd: '/tmp/echo', nodeVersion: 'v20.0.0', appVersion: '1.5.8', terminalSize: { columns: 80, rows: 12 }, mode: 'current terminal' },
    ...state
  });
  const writesAfterInitial = output.writes.length;
  renderer.renderRecords({ records: [{ role: 'user', text: 'transcript-marker' }], ...state });

  const frameWrite = output.writes.slice(writesAfterInitial).join('');
  assert.ok(frameWrite.includes('transcript-marker'));
  // composer 行未变化时不被重写，说明记录只进入会话窗口而不是 footer。
  assert.equal(frameWrite.includes('hello'), false);
  // 每次写入覆盖的行数不超过终端行数。
  for (const write of output.writes) {
    assert.ok((write.match(/\x1b\[K/g) || []).length <= 12);
  }
});

test('fullscreen frame reserves transcript rows when a tall command surface is open', () => {
  const state = createState({
    rows: 12,
    commandSurface: {
      kind: 'info',
      title: '长面板',
      lines: Array.from({ length: 40 }, (_, index) => `line-${index}`),
      dismissal: 'esc'
    },
    statusLine: undefined
  });

  const layout = renderFullscreenFrameLayout(state);
  assert.ok(layout.windowRows >= MIN_TRANSCRIPT_ROWS);
  assert.ok(layout.footer.lines.length <= 12 - TAB_BAR_ROWS - MIN_TRANSCRIPT_ROWS);
  assert.equal(layout.tabBarLines.length + layout.windowRows + layout.footer.lines.length, 12);
});

test('fullscreen footer budget is declared explicitly and matches the panel budget', () => {
  const rows = 24;
  const state = createState({ rows });
  const layout = renderFullscreenFrameLayout(state);

  // 面板预算与 footer 上限来自同一处推导：差一行 spacer，不能各算一套。
  const inputRows = calculateCommandSurfaceMaxLines(rows - TAB_BAR_ROWS, MIN_TRANSCRIPT_ROWS);
  assert.deepEqual(layout.footer.lines, ['', ...renderFullscreenComposerSurface(state, inputRows, false).lines]);
  assert.equal(layout.windowRows, rows - layout.tabBarLines.length - layout.footer.lines.length);
  assert.equal(inputRows, calculateFooterMaxLines(rows - TAB_BAR_ROWS, MIN_TRANSCRIPT_ROWS) - 1);
  assert.notEqual(calculateCommandSurfaceMaxLines(rows), inputRows);
});

const TAB_ITEM = {id: 'tab-1', title: '重构状态面板', active: true, running: false, unread: false, waiting: false};

test('标签栏占用整帧首行并发布屏幕绝对区域', () => {
  const state = createState({rows: 12, tabBar: {items: [TAB_ITEM], shimmerStep: 0}});
  const layout = renderFullscreenFrameLayout(state);

  assert.match(stripAnsi(layout.tabBarLines[0]), /重构状态面板/u);
  assert.deepEqual(layout.tabBarRegions.map((region) => region.target.action), ['activate', 'close', 'new', 'list']);
  // 标签栏区域是屏幕绝对坐标，行号恒为整帧首行。
  assert.deepEqual([...new Set(layout.tabBarRegions.map((region) => region.rowStart))], [1]);
  assert.equal(layout.tabBarLines.length + layout.windowRows + layout.footer.lines.length, 12);
});

test('多标签矮终端仍保留标签栏：先压会话窗口再压 footer', () => {
  const state = createState({tabBar: {items: [TAB_ITEM, {...TAB_ITEM, id: 'tab-2', title: '排查测试', active: false}], shimmerStep: 0}});

  for (const rows of [1, 2, 3, 5]) {
    const layout = renderFullscreenFrameLayout({...state, rows});
    assert.equal(layout.tabBarLines.length, 1);
    assert.equal(layout.tabBarLines.length + layout.windowRows + layout.footer.lines.length, rows);
    assert.match(stripAnsi(layout.tabBarLines[0]), /重构状态面板/u);
  }
});

test('关闭鼠标交互后标签栏区域照常发布', () => {
  const layout = renderFullscreenFrameLayout(createState({
    rows: 12,
    // 标签栏是基础交互：这个开关只收走状态栏这类可选控件。
    mouseInteractionEnabled: false,
    tabBar: {items: [TAB_ITEM], shimmerStep: 0}
  }));

  assert.deepEqual(layout.tabBarRegions.map((region) => region.target.action), ['activate', 'close', 'new', 'list']);
  assert.equal(layout.footer.regions.some((region) => region.target.kind === 'composer' && region.target.control === 'model'), false);
});

test('标签浮层优先于会话浮层，且标签栏在整屏页面上仍然可见', () => {
  const popover = {
    owner: 'status-line-popover',
    snapshot: {kind: 'list-picker', title: '选择模型', items: [{label: 'gpt-4o'}], selectedIndex: 0}
  };
  // 卡片要右对齐到「第 3 个标签」的关闭按钮：槽位靠右时对齐才不会被屏幕左缘夹住。
  const tabs = [1, 2, 3].map((index) => ({
    id: `tab-${index}`, title: `会话 ${index}`, active: index === 3, running: false, unread: false, waiting: false
  }));
  const confirmState = createState({
    rows: 12,
    tabBar: {items: tabs, shimmerStep: 0},
    tabOverlay: {kind: 'close-confirm', reasons: ['有未发送草稿'], focusedAction: 'cancel-close'}
  });
  const confirmLayout = renderFullscreenFrameLayout(confirmState, {popover});

  // 关闭确认贴住目标标签关闭按钮的右沿，接管焦点并压暗会话，也不再是通栏。
  const close = confirmLayout.tabBarRegions.find((region) => region.target.action === 'close');
  assert.equal(confirmLayout.overlay.topRow, 0);
  // 卡片宽度贴合内容：单条原因时由按钮行决定（16 + 4 + 两侧各 2）。
  assert.equal(displayWidth(confirmLayout.overlay.lines[0]), 24);
  assert.equal(
    confirmLayout.overlay.columnStart + displayWidth(confirmLayout.overlay.lines[0]) - 1,
    close.columnEnd
  );
  assert.equal(confirmLayout.overlay.takesFocus, true);
  assert.equal(confirmLayout.overlay.dimsTranscript, true);
  assert.ok(confirmLayout.transcriptDim);
  assert.match(stripAnsi(confirmLayout.overlay.lines.join('\n')), /有未发送草稿/u);
  // 标签浮层接管时不再投影会话浮层。
  assert.equal(confirmLayout.overlayRegions.some((region) => region.target.kind === 'popover'), false);

  const pageLayout = renderFullscreenFrameLayout(createState({
    rows: 12,
    commandSurface: {kind: 'usage', title: 'Token 用量'},
    tabBar: {items: [TAB_ITEM], shimmerStep: 0}
  }));
  assert.equal(pageLayout.windowRows, 0);
  assert.equal(pageLayout.tabBarLines.length, 1);
  assert.match(stripAnsi(pageLayout.tabBarLines[0]), /重构状态面板/u);
  assert.equal(pageLayout.tabBarLines.length + pageLayout.footer.lines.length, 12);
});

test('标签下拉只覆盖自己的列区间：左右会话片段都保留，卡片以下的行不受影响', () => {
  const items = [
    { id: 'tab-1', title: '重构状态面板', active: true, running: false, unread: false, waiting: false },
    { id: 'tab-2', title: '排查测试', active: false, running: false, unread: false, waiting: false }
  ];
  const layout = renderFullscreenFrameLayout(createState({
    rows: 12,
    width: 80,
    tabBar: { items, shimmerStep: 0 },
    tabOverlay: { kind: 'tab-list', items, selectedIndex: 1 }
  }));
  // 每行都写上首尾可辨认的会话内容，用来验证菜单只切走自己那一段。
  const windowLines = Array.from({ length: layout.windowRows }, () => 'LEFT-EDGE' + '·'.repeat(70) + 'RIGHT-EDGE');
  const frame = composeFullscreenFrame(windowLines, layout);
  const offset = layout.tabBarLines.length;
  const coveredRows = layout.overlay.lines.length;
  const leftOfCard = layout.overlay.columnStart - 1;

  // 下拉菜单只占自身列区间：接管焦点并压暗会话前景，卡片左侧的文本原样保留，不是整行清空。
  assert.ok(layout.overlay.columnStart > 1);
  assert.equal(layout.overlay.takesFocus, true);
  assert.equal(layout.overlay.dimsTranscript, true);
  assert.ok(layout.transcriptDim);
  for (let index = 0; index < coveredRows; index += 1) {
    const line = frame[offset + index];
    assert.match(stripAnsi(line).slice(0, leftOfCard), /^LEFT-EDGE·*$/u);
    assert.match(stripAnsi(line), /会话标签|重构状态面板|排查测试/u);
    // 卡片右侧的会话片段也必须接回来：只保留左侧会让右边整段消失。
    assert.match(stripAnsi(line), /RIGHT-EDGE$/u);
  }
  // 卡片以外的行文本完全不动，只是前景色被整体压暗。
  assert.match(stripAnsi(frame[offset + coveredRows]), /^LEFT-EDGE··+RIGHT-EDGE$/u);
});

test('标签悬停预览：锚定被悬停槽位、压暗会话，且不改变帧几何与命中区域', () => {
  const items = [1, 2, 3].map((index) => ({
    id: `tab-${index}`, title: `会话 ${index}`, active: index === 1, running: false, unread: false, waiting: false
  }));
  const state = createState({ rows: 24, width: 200, tabBar: { items, shimmerStep: 0 } });
  const base = renderFullscreenFrameLayout(state);
  const hovered = renderFullscreenFrameLayout({
    ...state,
    tabPreview: { id: 'tab-3', lines: ['alpha-answer', 'alpha-followup'] }
  });
  const anchor = hovered.tabBarRegions.find((region) =>
    region.target.action === 'activate' && region.target.id === 'tab-3');

  // 卡片贴住标签栏下方首行，左边缘对齐被悬停槽位。
  assert.equal(hovered.overlay.topRow, 0);
  // 卡片按「终端宽减 6」= 194 列，锚点 53 放不下整卡，左移到第 6 列、右边缘贴住安全宽度 199。
  assert.equal(displayWidth(hovered.overlay.lines[0]), 194);
  assert.equal(hovered.overlay.columnStart, 6);
  assert.equal(hovered.overlay.columnStart + 194 - 1, 199);
  assert.ok(anchor.columnStart > hovered.overlay.columnStart);
  // 预览是纯视觉叠加：不接管焦点、不发布区域，也不压掉会话选区与滚轮。
  assert.equal(hovered.overlay.takesFocus, false);
  assert.equal(hovered.overlay.dimsTranscript, true);
  assert.deepEqual(hovered.overlayRegions, []);
  assert.ok(hovered.transcriptDim);
  assert.equal(hovered.paintedPopover, null);
  // 帧几何与悬停前完全一致。
  assert.equal(hovered.windowRows, base.windowRows);
  assert.deepEqual(hovered.footer, base.footer);
  assert.match(stripAnsi(hovered.overlay.lines.join('\n')), /alpha-answer/u);

  // 压暗只降低会话前景对比度，不改变可见文本；footer 与标签栏也不参与压暗。
  const windowLines = Array.from({ length: hovered.windowRows }, () => 'LEFT-EDGE' + '·'.repeat(180) + 'RIGHT-EDGE');
  const painted = composeFullscreenFrame(windowLines, hovered);
  const undimmed = composeFullscreenFrame(windowLines, {...hovered, transcriptDim: undefined});
  assert.notEqual(painted[2], undimmed[2]);
  assert.equal(stripAnsi(painted.join('\n')), stripAnsi(undimmed.join('\n')));
  assert.deepEqual(painted.slice(-hovered.footer.lines.length), undimmed.slice(-hovered.footer.lines.length));
});

test('标签悬停预览：槽位不在窗口或更高优先级浮层存在时都不画', () => {
  const items = [1, 2, 3].map((index) => ({
    id: `tab-${index}`, title: `会话 ${index}`, active: index === 1, running: false, unread: false, waiting: false
  }));
  const state = createState({ rows: 24, width: 200, tabBar: { items, shimmerStep: 0 } });

  const hidden = renderFullscreenFrameLayout({...state, tabPreview: { id: 'tab-9', lines: ['alpha'] }});
  assert.equal(hidden.overlay, undefined);

  const overlay = renderFullscreenFrameLayout({
    ...state,
    tabPreview: { id: 'tab-3', lines: ['alpha'] },
    tabOverlay: {kind: 'close-confirm', reasons: ['有未发送草稿'], focusedAction: 'cancel-close'}
  });
  assert.equal(overlay.overlay.takesFocus, true);
  assert.equal(stripAnsi(overlay.overlay.lines.join('\n')).includes('alpha'), false);

  const page = renderFullscreenFrameLayout({
    ...createState({
      rows: 24,
      width: 200,
      tabBar: { items, shimmerStep: 0 },
      commandSurface: {kind: 'confirm', title: '确认', bodyLines: ['正文'], confirmLabel: '确定', cancelLabel: '取消'}
    }),
    tabPreview: { id: 'tab-3', lines: ['alpha'] }
  });
  assert.equal(page.windowRows, 0);
  assert.equal(page.overlay, undefined);
});

test('fullscreen composer publishes local status controls in the main and BTW views', () => {
  const statusLine = {...STATUS_LINE, model: {...STATUS_LINE.model, effort: 'high'}};
  for (const mode of ['idle', 'btw']) {
    const state = createState({statusLine: {...statusLine, mode}});
    const surface = renderFullscreenComposerSurface(state, 20, false);
    const footer = renderFullscreenFrameLayout(state).footer;

    // 目录段入口只属于主会话：`/btw` 视图里段文本照常显示，但不产出可点区域。
    assert.deepEqual(
      surface.regions.map(({target}) => target.control),
      mode === 'btw' ? ['model', 'effort'] : ['model', 'effort', 'dir']
    );
    for (const region of surface.regions) {
      assert.equal(region.rowStart, surface.lines.length - 1);
      assert.ok(footer.regions.some((placed) => placed.target.control === region.target.control && placed.rowStart === region.rowStart + 1));
    }
    assert.equal(surface.showCursor, true);
    assert.equal(surface.composerTopRow, 0);
  }
});

test('the subagent status line displays model and effort without hover or click targets', () => {
  const state = createState({
    statusLine: {...STATUS_LINE, mode: 'subagent_view', model: {label: 'subagent-model', effort: 'high'}},
    subagentView: createSubagentView({count: 2, model: 'subagent-model', effort: 'high'})
  });
  const surface = renderFullscreenComposerSurface(state, 20, false);
  assert.match(surface.lines.slice(0, -1).map(stripAnsi).join('\n'), /共 2 个[\s\S]*task 1[\s\S]*task 2/u);
  assert.match(stripAnsi(surface.lines.at(-1)), /subagent-model.*effort high/);
  assert.deepEqual(surface.regions, []);
  assert.equal(surface.showCursor, false);
  assert.equal(surface.composerTopRow, undefined);

  const options = {scrollBack: true};
  const {footer} = renderFullscreenFrameLayout(state, options);
  for (const control of ['model', 'effort']) {
    const hovered = renderFullscreenFrameLayout({...state, hoveredRegionId: `composer:composer:${control}`}, options);
    assert.deepEqual(hovered.footer, footer);
  }
  assert.deepEqual(footer.regions.map(({target}) => target.control), ['scroll_bottom']);
});

test('the read-only composer keeps its existing height budget below the tab bar', () => {
  const state = createState({rows: 6, statusLine: {...STATUS_LINE, mode: 'subagent_view'}, subagentView: createSubagentView({count: 2})});
  const {footer, windowRows} = renderFullscreenFrameLayout(state);
  assert.equal(windowRows, 6 - TAB_BAR_ROWS - footer.lines.length);
  assert.equal(footer.lines.length, 2);
  assert.match(stripAnsi(footer.lines[1]), /GPT-4o/);
  assert.deepEqual(footer.regions, []);
});

test('inline status line remains display-only even with a hover identity present', () => {
  const state = createState({
    statusLine: {...STATUS_LINE, model: {...STATUS_LINE.model, effort: 'high'}},
    footerInteractionId: 'composer',
    hoveredRegionId: 'composer:composer:model'
  });
  const expected = renderFooterLayout({...state, hoveredRegionId: undefined});
  assert.deepEqual(renderFooterLayout(state), expected);
  assert.deepEqual(expected.regions, []);
});

test('frame paint state always matches the terminal row count', () => {
  assert.equal(createFrameDiffState(12).lines.length, 12);
  assert.equal(createFrameDiffState(1).lines.length, 1);
});

test('整屏页面同样合成标签浮层，标签栏不会变成看不见的点击区', () => {
  const items = [
    {id: 'tab-1', title: '会话 1', active: false, running: false, unread: false, waiting: false},
    {id: 'tab-2', title: '会话 2', active: true, running: false, unread: false, waiting: false}
  ];
  const state = createState({
    commandSurface: {kind: 'confirm', title: '确认', bodyLines: ['正文'], confirmLabel: '确定', cancelLabel: '取消'},
    tabBar: {items, shimmerStep: 0}
  });

  const list = renderFullscreenFrameLayout({...state, tabOverlay: {kind: 'tab-list', items, selectedIndex: 1}}, {});
  assert.equal(list.overlay?.takesFocus, true);
  assert.ok(list.overlay.columnStart > 1);
  // 遮罩与菜单行都要发布，否则页面上的点击会穿透到页面本体。
  assert.ok(list.overlayRegions.length > 1);
  assert.equal(list.overlayRegions[0].target.action, 'dismiss');

  const confirm = renderFullscreenFrameLayout({
    ...state,
    tabOverlay: {kind: 'close-confirm', reasons: ['有未发送草稿'], focusedAction: 'cancel-close'}
  }, {});
  assert.equal(confirm.overlay?.topRow, 0);
  // 页面上同样只覆盖自己的列区间：卡片右侧对齐活动标签的关闭按钮。
  const pageClose = confirm.tabBarRegions.find((region) => region.target.action === 'close');
  assert.equal(confirm.overlay.columnStart + displayWidth(confirm.overlay.lines[0]) - 1, pageClose.columnEnd);
  assert.deepEqual(confirm.overlayRegions.map((region) => region.target.action), ['dismiss', 'cancel-close', 'confirm-close']);
});

test('仅一行高的终端优先保留标签栏，页面行被裁掉', () => {
  const state = createState({
    rows: 1,
    commandSurface: {kind: 'confirm', title: '确认', bodyLines: ['正文'], confirmLabel: '确定', cancelLabel: '取消'},
    tabBar: {items: [{id: 'tab-1', title: '会话 1', active: true, running: false, unread: false, waiting: false}], shimmerStep: 0}
  });
  const layout = renderFullscreenFrameLayout(state, {});
  const frame = composeFullscreenFrame([], layout);

  assert.equal(frame.length, 1);
  assert.match(stripAnsi(frame[0]), /会话 1/);
  assert.equal(layout.footer.lines.length, 0);
});
