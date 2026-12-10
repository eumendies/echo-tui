const test = require('node:test');
const assert = require('node:assert/strict');

const {createComposer} = require('../../src/input/composer');
const {INPUT_EVENTS} = require('../../src/input/event-types');
const {createTuiTheme} = require('../../src/config/theme-config');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {colorBackground, hoverSurfaceBackground} = require('../../src/render/colors');
const {createPointerRegionKey} = require('../../src/render/pointer-frame');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');
const {renderChoiceSurface} = require('../../src/render/footer/choice-surface/renderer');
const {PointerHandlerRegistry} = require('../../src/app/pointer/handler-registry');
const {PointerRouter} = require('../../src/app/pointer/pointer-router');
const {createFullscreenAppRenderer} = require('../../src/render-fullscreen/app-renderer');
const {MIN_TRANSCRIPT_ROWS, renderFullscreenFrameLayout} = require('../../src/render-fullscreen/frame-layout');

const theme = createTuiTheme({});

function createSurface(overrides = {}) {
  return {
    kind: 'choice',
    variant: 'question-surface',
    title: 'Question 1/2',
    tabs: [
      {label: 'Q1', status: 'complete'},
      {label: 'Q2', status: 'missing'},
      {label: '提交', status: 'blocked'}
    ],
    activeTabIndex: 0,
    message: '这次先交付什么范围？',
    optionsTitle: '答案（单选）',
    options: [
      {label: '只做原型', description: '先看交互和样式，不接入生产界面。', selected: false},
      {label: '接入全屏', description: '只更新 fullscreen，保留现有 inline 行为。', selected: false},
      {label: '同步两种界面', description: '同时更新 fullscreen 和 inline。', selected: false},
      {label: 'Other', inlineInput: {cursor: 0, placeholder: 'Type your answer...', text: ''}}
    ],
    focusedIndex: 0,
    keymap: 'questions',
    ...overrides
  };
}

function createState(surface, overrides = {}) {
  return {
    composer: createComposer('draft'),
    commandSurface: surface,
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

test('question surface is full-width, borderless, and keeps transcript rows', () => {
  const layout = renderFullscreenFrameLayout(createState(createSurface(), {footerInteractionId: 'user-question'}));
  const text = layout.footer.lines.map(stripAnsi).join('\n');
  const wide = renderFullscreenFrameLayout(createState(createSurface(), {footerInteractionId: 'user-question', width: 120}));

  assert.ok(layout.windowRows >= MIN_TRANSCRIPT_ROWS);
  assert.equal(layout.tabBarLines.length + layout.windowRows + layout.footer.lines.length, 24);
  assert.equal(layout.overlay, undefined);
  assert.ok(layout.footer.lines.length <= layout.rows - MIN_TRANSCRIPT_ROWS);
  assert.doesNotMatch(text, /╭/);
  assert.equal(text.split('\n')[0].trim(), '');
  assert.match(text, /Q1 ✓  Q2  提交/u);
  assert.doesNotMatch(text, /! Q1|! Q2|! 提交/u);
  assert.match(text, /▌ ○ 只做原型/u);
  assert.match(text, /先看交互和样式/u);
  assert.match(text, /↑↓ 选项 · Tab 切题 · Enter 下一步 · Esc 取消/u);
  assert.match(text, /这次先交付什么范围/u);
  assert.match(text, /Other/u);
  assert.match(text, /输入自定义答案/u);
  assert.ok(layout.footer.regions.some((region) => region.target.kind === 'command' && region.target.target.kind === 'choice_option'));
  assert.ok(layout.footer.regions.some((region) => region.target.kind === 'command' && region.target.target.kind === 'choice_tab'));
  for (const line of layout.footer.lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(80));
  }

  const selectedLine = layout.footer.lines.find((line) => stripAnsi(line).includes('只做原型'));
  const normalLine = layout.footer.lines.find((line) => stripAnsi(line).includes('接入全屏'));
  const selectionPaint = colorBackground(theme.footer.colors.selectionBackground, 'selection');
  const selectionPrefix = selectionPaint.slice(0, selectionPaint.indexOf('selection'));
  assert.ok(stripAnsi(selectedLine).startsWith('  ▌'));
  assert.ok(selectedLine.includes(selectionPrefix));
  assert.equal(normalLine.includes(selectionPrefix), false);
  assert.equal(wide.tabBarLines.length + wide.windowRows + wide.footer.lines.length, 24);
  assert.ok(wide.windowRows >= MIN_TRANSCRIPT_ROWS);
});

test('question surface keeps the Other cursor visible and handles long content within budget', () => {
  const focused = renderFullscreenFrameLayout(createState(createSurface({focusedIndex: 3})));
  assert.equal(focused.footer.showCursor, true);
  assert.ok(focused.footer.cursorRow < focused.footer.lines.length);
  assert.match(stripAnsi(focused.footer.lines[focused.footer.cursorRow]), /Other/u);
  assert.ok(focused.footer.cursorColumn < safeRenderWidth(80));

  const long = createSurface({
    options: Array.from({length: 8}, (_value, index) => ({
      label: `选项 ${index + 1}`,
      description: '这是一段很长的选项说明，用来验证 surface 会把描述与焦点窗口限制在 footer 预算内。'
    })),
    focusedIndex: 6
  });
  const layout = renderFullscreenFrameLayout(createState(long, {rows: 12}));
  assert.ok(layout.footer.lines.length <= layout.rows - MIN_TRANSCRIPT_ROWS);
  assert.ok(layout.windowRows >= MIN_TRANSCRIPT_ROWS);
  assert.match(stripAnsi(layout.footer.lines.join('\n')), /选项 7/u);
  for (const line of layout.footer.lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(80));
  }

  const longLabel = renderFullscreenFrameLayout(createState(createSurface({
    options: [{label: '非常长的选项标签'.repeat(20), inlineInput: {cursor: 0, placeholder: '输入', text: '很长的输入'.repeat(20)}}],
    focusedIndex: 0
  })));
  for (const line of longLabel.footer.lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(80));
  }

  const longInputText = `${'开头'.repeat(30)}结尾标记`;
  const longOther = renderFullscreenFrameLayout(createState(createSurface({
    focusedIndex: 3,
    options: [{label: 'Other', inlineInput: {cursor: Array.from(longInputText).length, placeholder: '', text: longInputText}, selected: false}]
  })));
  const longOtherText = stripAnsi(longOther.footer.lines.join('\n'));
  assert.match(longOtherText, /…/u);
  assert.match(longOtherText, /结尾标记/u);

});

test('focused description wraps within the remaining budget', () => {
  const longDescription = `完整说明开始${'内容'.repeat(40)}说明结束`;
  const described = renderFullscreenFrameLayout(createState(createSurface({
    options: [{label: '长说明', description: longDescription, selected: false}],
    focusedIndex: 0
  })));
  const describedLines = described.footer.lines.map(stripAnsi);
  const describedText = describedLines.join('\n');
  assert.match(describedText, /完整说明开始/u);
  assert.match(describedText, /说明结束/u);
  assert.notEqual(
    describedLines.find((line) => line.includes('完整说明开始')),
    describedLines.find((line) => line.includes('说明结束'))
  );

  const truncated = renderFullscreenFrameLayout(createState(createSurface({
    options: [{label: '长说明', description: `说明开头${'内容'.repeat(200)}说明结尾`, selected: false}],
    focusedIndex: 0
  }), {rows: 12}));
  const truncatedText = stripAnsi(truncated.footer.lines.join('\n'));
  assert.match(truncatedText, /说明开头/u);
  assert.doesNotMatch(truncatedText, /说明结尾/u);
  assert.match(truncatedText, /…/u);
  assert.ok(truncated.footer.lines.length <= truncated.rows - MIN_TRANSCRIPT_ROWS);

  const crowded = renderFullscreenFrameLayout(createState(createSurface({
    options: Array.from({length: 8}, (_value, index) => ({
      label: `选项 ${index + 1}`,
      description: `说明 ${index + 1}`
    })),
    focusedIndex: 6
  }), {rows: 12}));
  const crowdedText = stripAnsi(crowded.footer.lines.join('\n'));
  assert.match(crowdedText, /选项 7/u);
  assert.doesNotMatch(crowdedText, /说明 7/u);
  assert.match(crowdedText, /↑↓ 选项/u);
});

test('narrow and tiny question surfaces degrade without overflowing', () => {
  const narrow = renderFullscreenFrameLayout(createState(createSurface(), {width: 24, rows: 24}));
  assert.equal(narrow.footer.lines.length, 1);
  assert.match(stripAnsi(narrow.footer.lines[0]), /窗口太小/u);
  assert.ok(narrow.windowRows >= 22);

  const small = renderFullscreenFrameLayout(createState(createSurface(), {rows: 8}));
  assert.ok(small.windowRows >= MIN_TRANSCRIPT_ROWS);
  assert.equal(small.tabBarLines.length + small.windowRows + small.footer.lines.length, 8);
});

test('mouse wheel scrolls transcript while the question surface is active', () => {
  const output = {writes: [], write(chunk) { this.writes.push(String(chunk)); }};
  const renderer = createFullscreenAppRenderer(output);
  const state = createState(createSurface(), {footerInteractionId: 'user-question'});
  const snapshot = renderer.renderInitial({
    bannerContext: {cwd: '/tmp/echo', nodeVersion: 'v20.0.0', appVersion: '1.5.8', terminalSize: {columns: 80, rows: 24}, mode: 'current terminal'},
    ...state
  });
  const registry = new PointerHandlerRegistry();
  const calls = {viewport: 0, question: 0};

  registry.register({
    id: 'user-question',
    handlePointer() {
      calls.question += 1;
    }
  });
  registry.register({
    id: 'viewport',
    handleWheel() {
      calls.viewport += 1;
    }
  });
  const router = new PointerRouter({registry, terminal: {setMouseTracking() {}}});
  router.update(snapshot);

  const viewportWheel = snapshot.regions.find((region) => region.kind === 'wheel' && region.owner === 'viewport');
  assert.ok(viewportWheel);
  router.handleEvent({type: INPUT_EVENTS.MOUSE_WHEEL, direction: 'up', row: viewportWheel.rowStart, column: 1});
  assert.equal(calls.viewport, 1);
  assert.equal(calls.question, 0);

  const surfaceRow = snapshot.footerTopRow;
  router.handleEvent({type: INPUT_EVENTS.MOUSE_WHEEL, direction: 'down', row: surfaceRow, column: 1});
  assert.equal(calls.viewport, 1);
  assert.equal(calls.question, 0);
});

test('inline keeps the card renderer and fullscreen default choice uses the wide surface', () => {
  const inlineWithVariant = renderChoiceSurface(createSurface(), 80);
  const inlineWithoutVariant = renderChoiceSurface({...createSurface(), variant: undefined}, 80);
  assert.deepEqual(inlineWithVariant.lines, inlineWithoutVariant.lines);

  const plain = renderFullscreenFrameLayout(createState({
    kind: 'choice',
    title: '更新可用',
    message: '发现新版本 v1.6.0（当前 v1.5.8）。',
    messageTitle: '版本',
    optionsTitle: '操作',
    options: [{label: '立即更新'}, {label: '稍后提醒'}, {label: '忽略此版本'}],
    focusedIndex: 1,
    keymap: 'snooze'
  }));
  const text = stripAnsi(plain.footer.lines.join('\n'));
  assert.doesNotMatch(text, /╭|╰/u);
  assert.match(text, /更新可用/u);
  assert.match(text, /▌ ● 稍后提醒/u);
  assert.match(text, /Esc 稍后提醒/u);
  // 默认 choice 是阻塞 modal：不占用 footer 首行「回到底部」槽位。
  assert.equal(stripAnsi(plain.footer.lines[0]).trim(), '');
});

test('question tabs highlight on hover and only a click switches the active tab', () => {
  const surface = createSurface();
  const owner = 'user-question';
  const keyFor = (index) => createPointerRegionKey({owner, kind: 'click', target: {kind: 'command', target: {kind: 'choice_tab', index}}});
  const base = renderFullscreenFrameLayout(createState(surface, {footerInteractionId: owner}));
  const hovered = renderFullscreenFrameLayout(createState(surface, {
    footerInteractionId: owner,
    hoveredRegionId: keyFor(1)
  }));

  const tabRow = (layout) => layout.footer.lines.find((line) => stripAnsi(line).includes('Q1'));
  // 悬停不换题：两种帧的 footer 行数、当前题与可见文本完全一致。
  assert.deepEqual(
    hovered.footer.lines.map((line) => stripAnsi(line)),
    base.footer.lines.map((line) => stripAnsi(line))
  );
  assert.match(stripAnsi(tabRow(hovered)), /Q1 ✓  Q2  提交/u);

  // 只有被悬停的 tab 文本片段多一层底色，行内其余列仍走 surface 底色。
  const hoverPaint = colorBackground(hoverSurfaceBackground(theme.footer), 'x');
  const hoverBackground = hoverPaint.slice(0, hoverPaint.indexOf('x'));
  const row = tabRow(hovered);
  assert.equal(tabRow(base).includes(hoverBackground), false);
  assert.ok(row.includes(hoverBackground));

  // tab 区域声明 highlight，选项仍是 select。
  const tabs = hovered.footer.regions.filter((region) => region.target.kind === 'command' && region.target.target.kind === 'choice_tab');
  const options = hovered.footer.regions.filter((region) => region.target.kind === 'command' && region.target.target.kind === 'choice_option');
  assert.deepEqual(tabs.map((region) => region.hover), ['highlight', 'highlight', 'highlight']);
  assert.equal(options.every((region) => region.hover === 'select'), true);

  // 悬停当前 tab 不叠加底色。
  const onActive = renderFullscreenFrameLayout(createState(surface, {footerInteractionId: owner, hoveredRegionId: keyFor(0)}));
  assert.equal(tabRow(onActive).includes(hoverBackground), false);
});

test('the router never dispatches a question switch for a tab hover', () => {
  const owner = 'user-question';
  const layout = renderFullscreenFrameLayout(createState(createSurface(), {footerInteractionId: owner}));
  const tab = layout.footer.regions.find((region) => region.target.kind === 'command' && region.target.target.kind === 'choice_tab' && region.target.target.index === 1);
  assert.ok(tab);

  const registry = new PointerHandlerRegistry();
  const dispatched = [];
  registry.register({id: owner, handlePointer(target, phase) { dispatched.push(`${phase}:${target.target.index}`); }});
  const router = new PointerRouter({registry, terminal: {setMouseTracking() {}}});
  const footerTopRow = 1;
  router.update({version: 1, footerTopRow, footerCursorRow: 0, footerCursorColumn: 0, regions: layout.footer.regions});

  // 指针落在非激活 tab 上：只记录高亮身份，不派发 hover，也不请求切题。
  router.handleEvent({type: INPUT_EVENTS.MOUSE, phase: 'move', button: 'none', row: footerTopRow + tab.rowStart, column: tab.columnStart});
  assert.deepEqual(dispatched, []);
  assert.equal(router.hoveredRegionKey(), `${owner}:command:choice_tab:1`);

  // 点击才派发，语义仍然是"切到该题"。
  router.handleEvent({type: INPUT_EVENTS.MOUSE, phase: 'down', button: 'left', row: footerTopRow + tab.rowStart, column: tab.columnStart});
  assert.deepEqual(dispatched, ['activate:1']);
  router.dispose();
});
