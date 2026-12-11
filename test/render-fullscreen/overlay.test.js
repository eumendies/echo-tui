const test = require('node:test');
const assert = require('node:assert/strict');

const { createTuiTheme } = require('../../src/config/theme-config');
const { createComposer } = require('../../src/input/composer');
const { DEFAULT_RENDER_PREFERENCES } = require('../../src/config/app-settings-config');
const { displayWidth, safeRenderWidth, stripAnsi } = require('../../src/render/layout');
const { renderFullscreenFrameLayout, composeFullscreenFrame } = require('../../src/render-fullscreen/frame-layout');
const { dimTranscriptLine } = require('../../src/render-fullscreen/transcript/dim');

const theme = createTuiTheme({});

function createState(overrides = {}) {
  return {
    composer: createComposer('draft'),
    commandSurface: null,
    pending: null,
    working: null,
    statusLine: { projectName: 'echo_tui', model: { label: 'gpt-4o', effort: 'medium' }, mode: 'idle' },
    theme,
    renderPreferences: DEFAULT_RENDER_PREFERENCES,
    mouseInteractionEnabled: true,
    rows: 12,
    width: 80,
    ...overrides
  };
}

const POPOVER = {
  kind: 'list-picker',
  title: '选择模型',
  items: [{label: 'gpt-4o', meta: 'openai'}, {label: 'gpt-4o-mini', meta: 'openai'}, {label: 'o3', meta: 'proxy'}],
  selectedIndex: 1
};
const EFFORT_POPOVER = {...POPOVER, title: '推理强度', items: ['low', 'medium', 'high'].map((label) => ({label}))};

const SESSION_TITLE = '命令面板：键盘焦点与返回';

function stateWithTitle(overrides = {}) {
  return createState({
    statusLine: {
      projectName: 'echo_tui',
      sessionTitle: SESSION_TITLE,
      model: {label: 'gpt-4o', effort: 'medium'},
      mode: 'idle'
    },
    ...overrides
  });
}

function activePopover(snapshot, owner = 'status-line-popover') {
  return snapshot ? {owner, snapshot} : null;
}

function renderFrame(state, snapshot) {
  const layout = renderFullscreenFrameLayout(state, {popover: activePopover(snapshot)});
  const windowLines = Array.from({ length: layout.windowRows }, () => '\x1b[31mleft\x1b[0m' + '-'.repeat(69) + '\x1b[48;5;44mright\x1b[0m');
  return { frame: composeFullscreenFrame(windowLines, layout), layout, windowLines };
}

test('the full-width model panel stays undimmed and uncovered transcript retains its background', () => {
  const { frame, layout, windowLines } = renderFrame(createState(), POPOVER);
  const { topRow, lines } = layout.overlay;

  assert.equal(displayWidth(lines[0]), safeRenderWidth(80));
  assert.equal(topRow + lines.length, layout.windowRows + 1);
  assert.match(stripAnsi(lines[0]), /^  选择模型 +Esc  $/);
  assert.match(lines[0], /\x1b\[48;5;236m/);
  const dimmed = dimTranscriptLine(windowLines[0], layout.transcriptDim);
  assert.notEqual(dimmed, windowLines[0]);
  // 整帧首行是标签栏，内容区从其后开始；浮层行号相对内容区。
  const offset = layout.tabBarLines.length;
  assert.equal(frame[offset], dimmed);
  assert.match(frame[offset + topRow - 1], /\x1b\[31m\x1b\[38;2;104;14;14mleft/);
  // 会话片段的背景取自 256 色（diff 增删行走 48;5），dim 只压前景、不改写背景。
  assert.match(frame[offset + topRow - 1], /\x1b\[48;5;44m\x1b\[38;2;144;214;220mright/);
  assert.equal(frame[offset + topRow], `\x1b[0m${lines[0]}\x1b[0m`);

  const closed = renderFullscreenFrameLayout(createState());
  assert.deepEqual(composeFullscreenFrame(windowLines, closed).slice(closed.tabBarLines.length, closed.tabBarLines.length + closed.windowRows), windowLines);
});

test('the effort card fills the safe width, including over empty lines', () => {
  const state = createState();
  const { frame, layout } = renderFrame(state, EFFORT_POPOVER);
  const { topRow, lines } = layout.overlay;
  assert.equal(topRow + lines.length, layout.windowRows + 1);
  assert.equal(displayWidth(lines[0]), safeRenderWidth(state.width));
  assert.equal(frame[layout.tabBarLines.length + topRow], `\x1b[0m${lines[0]}\x1b[0m`);
  assert.match(stripAnsi(lines[2]), /▌ medium/);

  const empty = composeFullscreenFrame([], layout);
  assert.equal(empty[layout.tabBarLines.length + topRow - 1], '');
  assert.equal(stripAnsi(empty[layout.tabBarLines.length + topRow]), stripAnsi(lines[0]));
});

test('selected and hovered rows use different bands', () => {
  const snapshot = {...POPOVER, selectedIndex: 0};
  const selectedOnly = renderFrame(createState(), snapshot).layout.overlay.lines;
  const hoveredRow = renderFrame(createState({hoveredRegionId: 'status-line-popover:popover:select:1'}), snapshot).layout.overlay.lines;

  assert.match(selectedOnly[1], /\x1b\[48;5;23m/);
  assert.equal(hoveredRow[1], selectedOnly[1]);
  assert.match(hoveredRow[2], /\x1b\[48;2;\d+;\d+;\d+m/);
  assert.doesNotMatch(selectedOnly[2], /\x1b\[48;2;/);
  // 悬停只改样式，不改文本。
  assert.equal(stripAnsi(hoveredRow[2]), stripAnsi(selectedOnly[2]));
});

test('moving model focus moves the default bar and keeps providers aligned', () => {
  const { layout } = renderFrame(createState({rows: 22}), {...POPOVER, selectedIndex: 2});
  const [, ...regions] = layout.overlayRegions;
  const rows = regions.map((region) => layout.overlay.lines[region.rowStart - layout.tabBarLines.length - layout.overlay.topRow - 1]);
  assert.equal(stripAnsi(layout.overlay.lines[0]).trim(), '');
  assert.match(stripAnsi(layout.overlay.lines[1]), /选择模型 +Esc/);
  assert.equal(stripAnsi(layout.overlay.lines[2]).trim(), '');
  assert.equal(stripAnsi(layout.overlay.lines.at(-1)).trim(), '');
  assert.match(stripAnsi(rows[1]), /gpt-4o-mini +openai  $/);
  assert.doesNotMatch(stripAnsi(rows[1]), /▌/);
  assert.doesNotMatch(rows[1], /\x1b\[48;5;23m/);
  assert.match(stripAnsi(rows[2]), /▌ o3 +proxy  $/);
  assert.match(rows[2], /\x1b\[48;5;23m/);
  assert.equal(stripAnsi(rows[1]).indexOf('openai') + 'openai'.length, stripAnsi(rows[2]).indexOf('proxy') + 'proxy'.length);
});

test('both panels move the configured theme bar with the keyboard highlight', () => {
  const customTheme = createTuiTheme({footer: {focusBar: '┃'}});
  for (const popover of [POPOVER, EFFORT_POPOVER]) {
    for (const selectedIndex of [popover.selectedIndex, 2, 0]) {
      const { overlay } = renderFullscreenFrameLayout(createState({theme: customTheme}), {popover: activePopover({...popover, selectedIndex})});
      const markedRows = overlay.lines.filter((line) => stripAnsi(line).includes('┃'));
      assert.equal(markedRows.length, 1);
      assert.ok(stripAnsi(markedRows[0]).trimStart().startsWith(`┃ ${popover.items[selectedIndex].label} `));
      assert.match(markedRows[0], /\x1b\[48;5;23m/);
      assert.doesNotMatch(overlay.lines.map(stripAnsi).join('\n'), /[✓▌]/);
    }
  }
});

test('both pickers keep the composer colors and hide its cursor while dimming the status controls', () => {
  const closed = renderFullscreenFrameLayout(createState());
  const opened = renderFullscreenFrameLayout(createState({hoveredRegionId: 'composer:composer:model'}), {popover: activePopover(POPOVER)});
  const effort = renderFullscreenFrameLayout(createState(), {popover: activePopover(EFFORT_POPOVER)});
  assert.equal(closed.footer.showCursor, true);
  assert.equal(opened.footer.lines.at(-1), effort.footer.lines.at(-1));
  for (const layout of [opened, effort]) {
    assert.equal(layout.footer.showCursor, false);
    assert.deepEqual(layout.footer.lines.map(stripAnsi), closed.footer.lines.map(stripAnsi));
    assert.deepEqual(layout.footer.lines.slice(0, -1), closed.footer.lines.slice(0, -1));
    assert.doesNotMatch(layout.footer.lines.at(-1), /\x1b\[(?:4m|48;)/);
    assert.match(layout.footer.lines.at(-1), /\x1b\[38;2;130;150;168mgpt-4o/);
  }
});

test('a wide effort label is truncated without losing the side margins', () => {
  const long = '推理测试'.repeat(20);
  const { layout } = renderFrame(createState({width: 46}), {...EFFORT_POPOVER, items: [{label: long}], selectedIndex: 0});

  for (const line of layout.overlay.lines) {
    assert.equal(displayWidth(line), safeRenderWidth(46));
  }
  assert.match(stripAnsi(layout.overlay.lines[1]), /^  ▌ .*… +$/);
});

test('both panels use the full safe width and the model drops its provider column when narrow', () => {
  for (const width of [30, 96, 120]) {
    for (const snapshot of [POPOVER, EFFORT_POPOVER]) {
      const { overlay } = renderFullscreenFrameLayout(createState({width}), {popover: activePopover(snapshot)});
      assert.ok(overlay.lines.every((line) => displayWidth(line) === safeRenderWidth(width)));
      assert.equal(overlay.lines.some((line) => stripAnsi(line).includes('openai')), width > 30 && snapshot.title === '选择模型');
    }
  }
});

test('long provider names reuse empty space without widening the model panel', () => {
  const items = [
    {label: 'gpt-6.2-sol', meta: 'openai-responses-api'},
    {label: 'deepseek-v4.1-flash', meta: 'openai-chat-compatible-api'}
  ];
  const { overlay } = renderFullscreenFrameLayout(createState({width: 96}), {popover: activePopover({...POPOVER, items})});
  assert.ok(overlay.lines.every((line) => displayWidth(line) === safeRenderWidth(96)));
  for (const {label, meta} of items) {
    const row = overlay.lines.map(stripAnsi).find((line) => line.includes(label));
    assert.ok(row.endsWith(`${meta}  `));
    assert.equal(displayWidth(row.trimEnd()), safeRenderWidth(96) - 2);
  }
});

test('a tight row reduces its provider before shortening its model name', () => {
  const label = '中英-deepseek-v4.1-flash';
  const provider = 'openai-chat-compatible-api';
  const items = [{label, meta: provider}, {label: 'o3', meta: provider}];
  const { overlay } = renderFullscreenFrameLayout(createState({width: 48}), {popover: activePopover({...POPOVER, items})});
  assert.ok(overlay.lines.every((line) => displayWidth(line) === safeRenderWidth(48)));
  const [longModel, shortModel] = overlay.lines.map(stripAnsi).slice(1);
  assert.ok(longModel.includes(label));
  assert.match(longModel, / openai-[a-z-]+…  $/);
  assert.ok(shortModel.endsWith(`${provider}  `));
});

test('popover does not change footer height, window height or footer origin', () => {
  const without = renderFullscreenFrameLayout(createState());
  const withPopover = renderFullscreenFrameLayout(createState(), {popover: activePopover(POPOVER)});

  assert.equal(withPopover.footer.lines.length, without.footer.lines.length);
  assert.equal(withPopover.windowRows, without.windowRows);
  assert.equal(withPopover.overlayRegions.length > 0, true);
  assert.deepEqual(without.overlayRegions, []);
});

test('menu hits are limited to the card option rows and columns', () => {
  const { layout } = renderFrame(createState(), EFFORT_POPOVER);
  const [backdrop, ...items] = layout.overlayRegions;
  const { topRow, lines } = layout.overlay;

  assert.deepEqual(backdrop.target, { kind: 'popover', action: 'dismiss' });
  assert.equal(backdrop.rowStart, 1 + layout.tabBarLines.length);
  assert.equal(backdrop.rowEnd, 12);
  assert.deepEqual(items.map((region) => region.target.index), [0, 1, 2]);
  assert.deepEqual(items.map((region) => region.rowStart), [topRow + 2, topRow + 3, topRow + 4].map((row) => row + layout.tabBarLines.length));
  assert.equal(items.every((region) => region.space === 'screen'), true);
  assert.equal(items.every((region) => region.hover === 'highlight'), true);
  assert.equal(items.every((region) => region.columnStart === 1), true);
  assert.equal(items.every((region) => region.columnEnd === displayWidth(lines[0])), true);
});

test('a menu taller than the window keeps the selection visible and hints the rest', () => {
  const items = Array.from({ length: 8 }, (_, index) => ({label: `item-${index}`}));
  const { layout } = renderFrame(createState({rows: 8}), {...EFFORT_POPOVER, items, selectedIndex: 7});
  const plain = layout.overlay.lines.map((line) => stripAnsi(line).trimEnd());

  assert.ok(layout.overlay.lines.length <= layout.windowRows);
  // 溢出提示统一为可见区间，替代只报剩余数量的旧文案。
  assert.equal(plain.some((line) => /^\s*\d+–\d+ \/ \d+$/.test(line)), true);
  assert.equal(plain.some((line) => line.includes('▌ item-7')), true);
});

test('the session list shows the current badge, the update time and the visible range', () => {
  const items = Array.from({length: 20}, (_value, index) => ({
    label: `session-${index}`,
    meta: '11-26 15:42',
    ...(index === 3 ? {badge: '当前'} : {})
  }));
  const {layout} = renderFrame(createState({rows: 16}), {kind: 'list-picker', title: '切换会话', items, selectedIndex: 3});
  const plain = layout.overlay.lines.map((line) => stripAnsi(line).trimEnd());

  assert.equal(plain.some((line) => /切换会话/.test(line)), true);
  assert.equal(plain.some((line) => /▌ session-3\s+当前\s+11-26 15:42$/.test(line)), true);
  assert.equal(plain.some((line) => /^\d+–\d+ \/ 20$/.test(line.trim())), true);
  assert.equal(layout.overlay.lines.every((line) => displayWidth(line) <= safeRenderWidth(80)), true);
});

test('only an overflowing menu with mouse enabled exposes a wheel region for the whole panel', () => {
  const items = Array.from({length: 16}, (_, index) => ({label: `item-${index}`}));
  for (const popover of [POPOVER, EFFORT_POPOVER]) {
    for (const [overflows, mouseInteractionEnabled] of [[true, true], [true, false], [false, true]]) {
      const snapshot = overflows ? {...popover, items} : popover;
      const layout = renderFullscreenFrameLayout(createState({mouseInteractionEnabled}), {popover: activePopover(snapshot)});
      const {overlay, overlayRegions} = layout;
      assert.deepEqual(overlayRegions.filter((region) => region.kind === 'wheel'), overflows && mouseInteractionEnabled ? [{
        kind: 'wheel', space: 'screen', owner: 'status-line-popover', target: {pane: 'popover'},
        rowStart: overlay.topRow + 1 + layout.tabBarLines.length,
        rowEnd: overlay.topRow + overlay.lines.length + layout.tabBarLines.length,
        columnStart: 1,
        columnEnd: safeRenderWidth(80)
      }] : []);
    }
  }
});

test('a one-column window row drops decoration but still offers the selected option', () => {
  const { frame, layout } = renderFrame(createState({rows: 3, width: 2}), POPOVER);
  assert.equal(frame.length, 3);
  assert.equal(layout.overlay.lines.length, 1);
  assert.equal(displayWidth(layout.overlay.lines[0]), 1);
  assert.deepEqual(layout.overlayRegions.filter((region) => region.target.action === 'select').map((region) => region.target.index), [1]);
  assert.equal(layout.overlayRegions.find((region) => region.kind === 'wheel')?.rowStart, layout.tabBarLines.length + 1);
  assert.equal(layout.overlay.topRow + layout.overlay.lines.length, layout.windowRows);
});

test('an empty or absent menu produces no overlay', () => {
  for (const snapshot of [null, {...POPOVER, items: []}]) {
    const layout = renderFullscreenFrameLayout(createState(), {popover: activePopover(snapshot)});
    assert.equal(layout.overlay, undefined);
    assert.deepEqual(layout.overlayRegions, []);
  }
});

test('status line segments become clickable composer controls', () => {
  const layout = renderFullscreenFrameLayout(createState());
  const controls = layout.footer.regions
    .filter((region) => region.target.kind === 'composer' && (region.target.control === 'model' || region.target.control === 'effort'))
    .map((region) => `${region.target.control}@${region.rowStart}:${region.columnStart}-${region.columnEnd}`);

  assert.deepEqual(controls, ['model@4:1-6', 'effort@4:10-22']);
});

test('the session title segment opens the session picker and honours the same gates', () => {
  const control = (state) => renderFullscreenFrameLayout(state).footer.regions
    .find((region) => region.target.kind === 'composer' && region.target.control === 'session');

  const session = control(stateWithTitle({statusLine: {...stateWithTitle().statusLine, sessionTitle: '会话标题'}}));
  assert.ok(session);
  assert.equal(session.hover, 'highlight');
  // 标题段紧跟 model/effort 之后，命中范围只覆盖它的可见文本。
  assert.equal(session.rowStart, 4);
  assert.ok(session.columnStart > 22);
  assert.equal(session.columnEnd - session.columnStart + 1, 8);

  // 关闭该段配置、关闭鼠标交互或命令面板接管时不产出区域。
  const noTitleSegment = stateWithTitle({
    renderPreferences: {...DEFAULT_RENDER_PREFERENCES, statusLineSegments: {...DEFAULT_RENDER_PREFERENCES.statusLineSegments, title: false}}
  });
  assert.equal(control(noTitleSegment), undefined);
  assert.equal(control(stateWithTitle({mouseInteractionEnabled: false})), undefined);
  assert.equal(control(stateWithTitle({commandSurface: {kind: 'info', title: '面板', lines: ['正文'], dismissal: 'esc'}})), undefined);
});

test('the session title stays visible and clickable while the agent loop runs', () => {
  const running = (width) => stateWithTitle({
    width,
    pending: {kind: 'streaming', text: ''},
    working: {elapsedMs: 3000},
    statusLine: {...stateWithTitle().statusLine, mode: 'streaming'}
  });

  // 活动与速率段会加宽状态行；标题段是可点入口，必须活过宽度降级。
  for (const width of [100, 90, 80, 70]) {
    const layout = renderFullscreenFrameLayout(running(width));
    assert.equal(stripAnsi(layout.footer.lines.at(-1)).includes(SESSION_TITLE), true, `width=${width}`);
    assert.equal(layout.footer.regions.some((region) => region.target.control === 'session'), true, `width=${width}`);
  }

  // 极窄（60 列）连 idle 都放不下，退回 essential 兜底：只留模型段，标题段不再产出区域。
  const narrow = renderFullscreenFrameLayout(running(60));
  assert.equal(stripAnsi(narrow.footer.lines.at(-1)).includes(SESSION_TITLE), false);
  assert.equal(narrow.footer.regions.some((region) => region.target.control === 'session'), false);
});

test('the dir segment becomes a composer control only on the main session view', () => {
  const control = (state) => renderFullscreenFrameLayout(state).footer.regions
    .find((region) => region.target.kind === 'composer' && region.target.control === 'dir');

  const dir = control(createState());
  assert.ok(dir);
  assert.equal(dir.hover, 'highlight');
  assert.equal(dir.columnEnd - dir.columnStart + 1, 'dir echo_tui'.length);

  // 与其它段共用门控：关闭该段、关闭鼠标或命令面板接管 footer 时不产出区域。
  const noDirSegment = createState({
    renderPreferences: {...DEFAULT_RENDER_PREFERENCES, statusLineSegments: {...DEFAULT_RENDER_PREFERENCES.statusLineSegments, dir: false}}
  });
  assert.equal(control(noDirSegment), undefined);
  assert.equal(control(createState({mouseInteractionEnabled: false})), undefined);
  assert.equal(control(createState({commandSurface: {kind: 'info', title: '面板', lines: ['正文'], dismissal: 'esc'}})), undefined);

  // `/btw` 视图里段文本照常显示，但不产出入口，也没有 hover 高亮。
  const btw = createState({statusLine: {...createState().statusLine, mode: 'btw'}});
  assert.equal(stripAnsi(renderFullscreenFrameLayout(btw).footer.lines.at(-1)).includes('dir echo_tui'), true);
  assert.equal(control(btw), undefined);
});

test('an open status line popover covers the dir segment so a click closes it instead of queueing another', () => {
  const state = createState();
  const layout = renderFullscreenFrameLayout(state, {popover: activePopover(POPOVER)});
  const dir = layout.footer.regions.find((region) =>
    region.target.kind === 'composer' && region.target.control === 'dir');
  assert.ok(dir);

  // 与 PointerRouter 相同的命中规则：先查 screen 空间、同级倒序，再查 footer 空间。
  // footer 区域是 0-based 局部行，这里换算成终端绝对行后再查 screen 遮罩。
  const footerStartRow = state.rows - layout.footer.lines.length + 1;
  const screenRow = footerStartRow + dir.rowStart;
  const screenHit = layout.overlayRegions
    .filter((region) => region.kind === 'click' && region.space === 'screen')
    .reverse()
    .find((region) => screenRow >= region.rowStart && screenRow <= region.rowEnd &&
      dir.columnStart >= region.columnStart && dir.columnEnd <= region.columnEnd);

  // 遮罩先于 footer 命中，因此这次点击只会关闭已打开的浮层，不会打开目录浮层。
  assert.ok(screenHit);
  assert.deepEqual(screenHit.target, {kind: 'popover', action: 'dismiss'});
  assert.equal(screenHit.owner, 'status-line-popover');
});

test('status line hover uses theme white for the whole hovered model or effort segment', () => {
  const state = createState({ theme: createTuiTheme({footer: {colors: {white: [17, 34, 51]}}}) });
  const plain = renderFullscreenFrameLayout(state);
  const plainLine = plain.footer.lines.at(-1);
  for (const [control, normal, highlighted] of [
    ['model', '\x1b[38;2;90;230;245m\x1b[1mgpt-4o\x1b[22m\x1b[39m', '\x1b[38;2;17;34;51m\x1b[1mgpt-4o\x1b[22m\x1b[39m'],
    ['effort', '\x1b[2meffort\x1b[22m \x1b[38;2;0;200;220mmedium\x1b[39m', '\x1b[38;2;17;34;51meffort medium\x1b[39m']
  ]) {
    const hovered = renderFullscreenFrameLayout({...state, hoveredRegionId: `composer:composer:${control}`});

    assert.ok(plainLine.includes(normal));
    assert.equal(hovered.footer.lines.at(-1), plainLine.replace(normal, highlighted));
    assert.deepEqual(hovered.footer.regions, plain.footer.regions);
  }
});

test('status line hover uses the default white foreground on clipped model and effort segments', () => {
  for (const control of ['model', 'effort']) {
    const renderPreferences = control === 'effort'
      ? {...DEFAULT_RENDER_PREFERENCES, statusLineSegments: {...DEFAULT_RENDER_PREFERENCES.statusLineSegments, model: false}}
      : DEFAULT_RENDER_PREFERENCES;
    const state = createState({width: 5, renderPreferences});
    const plain = renderFullscreenFrameLayout(state);
    const hovered = renderFullscreenFrameLayout({...state, hoveredRegionId: `composer:composer:${control}`});
    const line = plain.footer.lines.at(-1);

    assert.match(stripAnsi(line), /…$/);
    assert.match(line, /^\x1b\[38;2;90;230;245m/);
    assert.equal(hovered.footer.lines.at(-1), line.replace('\x1b[38;2;90;230;245m', '\x1b[38;2;235;245;248m'));
    assert.deepEqual(hovered.footer.regions, plain.footer.regions);
  }
});

test('hovering the ctx segment uses theme white like the other status controls', () => {
  const state = createState({
    theme: createTuiTheme({footer: {colors: {white: [17, 34, 51]}}}),
    statusLine: {...createState().statusLine, contextUsage: {usedTokens: 12000, contextWindow: 200000}}
  });
  const plain = renderFullscreenFrameLayout(state);
  const hovered = renderFullscreenFrameLayout({...state, hoveredRegionId: 'composer:composer:context'});
  const plainLine = plain.footer.lines.at(-1);

  // `ctx` 段在右栏，悬停必须与模型段共用同一条 highlight 路径。
  assert.ok(plain.footer.regions.some((region) => region.target.control === 'context'));
  const normal = '\x1b[2mctx\x1b[22m \x1b[38;2;130;150;168m12k/200k\x1b[39m';
  const highlighted = '\x1b[38;2;17;34;51mctx 12k/200k\x1b[39m';
  assert.ok(plainLine.includes(normal));
  assert.equal(hovered.footer.lines.at(-1), plainLine.replace(normal, highlighted));
  assert.deepEqual(hovered.footer.regions, plain.footer.regions);
});

test('a command surface hides the popover because it has no status line', () => {
  const layout = renderFullscreenFrameLayout(createState({
    statusLine: undefined,
    commandSurface: { kind: 'info', title: '面板', lines: ['正文'], dismissal: 'esc' }
  }), {popover: activePopover(POPOVER)});

  assert.equal(layout.overlay, undefined);
  assert.deepEqual(layout.overlayRegions, []);
});

test('both pickers touch the composer without moving it and restore any covered footer hints', () => {
  for (const attached of [false, true]) {
    const state = createState({
      rows: 22,
      ...(attached ? {conversationReference: {projectionMode: 'full', title: 'Referenced history'}, pendingMessage: {preview: 'queued'}} : {})
    });
    const options = {scrollBack: true};
    const closed = renderFullscreenFrameLayout(state, options);
    const windowLines = Array.from({ length: closed.windowRows }, (_, index) => `row-${index}`);
    const closedFrame = composeFullscreenFrame(windowLines, closed);
    const composerTop = closedFrame.findIndex((line) => stripAnsi(line).startsWith('╭'));
    assert.ok(composerTop > closed.windowRows);
    if (attached) assert.match(stripAnsi(closedFrame[composerTop - 1]), /queued/);

    for (const snapshot of [POPOVER, EFFORT_POPOVER]) {
      const layout = renderFullscreenFrameLayout(state, {...options, popover: activePopover(snapshot)});
      const frame = composeFullscreenFrame(windowLines, layout);
      const {topRow, lines} = layout.overlay;

      assert.equal(layout.windowRows, closed.windowRows);
      assert.equal(topRow + lines.length + layout.tabBarLines.length, composerTop);
      assert.equal(frame[composerTop - 1], `\x1b[0m${lines.at(-1)}\x1b[0m`);
      assert.deepEqual(frame.slice(composerTop, -1), closedFrame.slice(composerTop, -1));
      assert.deepEqual(composeFullscreenFrame(windowLines, closed), closedFrame);
    }
  }
});
