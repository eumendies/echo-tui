const test = require('node:test');
const assert = require('node:assert/strict');

const {createTuiTheme} = require('../../src/config/theme-config');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {createComposer} = require('../../src/input/composer');
const {createViewCommandPort} = require('../../src/app/command/view-command-port');
const {SurfaceViewStore} = require('../../src/app/command/surface-view-store');
const {calculateCommandSurfaceMaxLines} = require('../../src/render/footer');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');
const {resolveUsagePageWindows, usagePageBodyHeight} = require('../../src/render/footer/usage-surface/page-windows');
const {
  composeFullscreenFrame,
  MIN_TRANSCRIPT_ROWS,
  renderFullscreenFrameLayout
} = require('../../src/render-fullscreen/frame-layout');
const {isPageSurface, pageSurfaceBodyHeight, renderPageSurface} = require('../../src/render-fullscreen/pages');
const {ROW_BODY, rowBodyBottom, rowHints, rowRuleBottom} = require('../../src/render-fullscreen/pages/page');

const theme = createTuiTheme({});

function dayAt(index) {
  return new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10);
}

function localDayLabel(localDay) {
  return `${localDay.slice(5, 7)}/${localDay.slice(8, 10)}`;
}

function createDay(index, overrides = {}) {
  return {
    localDay: dayAt(index),
    inputTokens: 12_000 + index * 1_100,
    outputTokens: 3_000 + index * 240,
    cacheCreationInputTokens: 900,
    cacheReadInputTokens: 6_000 + index * 500,
    uncachedInputTokens: 5_100 + index * 580,
    totalTokens: 15_000 + index * 1_340,
    eventCount: 4 + index,
    hitRate: 0.32 + (index % 10) * 0.01,
    ...overrides
  };
}

function createModel(index, overrides = {}) {
  return {
    providerId: index % 2 === 0 ? 'primary-openai' : 'backup-anthropic',
    providerType: index % 2 === 0 ? 'openai-responses' : 'anthropic',
    model: `model-${String(index + 1).padStart(2, '0')}`,
    inputTokens: 100_000 - index * 1_000,
    outputTokens: 10_000 - index * 100,
    cacheCreationInputTokens: 0,
    cacheReadInputTokens: 40_000 - index * 100,
    uncachedInputTokens: 60_000 - index * 900,
    totalTokens: 110_000 - index * 1_100,
    eventCount: index + 1,
    hitRate: 0.4,
    share: 0.2,
    ...overrides
  };
}

function createSurface(overrides = {}) {
  const dailyUsage = Array.from({length: 40}, (_value, index) => createDay(index));
  return {
    kind: 'usage',
    view: 'daily',
    title: 'Token 用量',
    dailyUsage,
    modelUsage: Array.from({length: 30}, (_value, index) => createModel(index)),
    selectedIndex: 39,
    offset: 22,
    modelOffset: 0,
    ...overrides
  };
}

function render(surface = createSurface(), options = {}) {
  const layout = renderPageSurface(surface, {
    width: 100,
    rows: 26,
    theme,
    // 页面自己从 surface.view 推导活动栏，视图态只用于协议完整。
    view: {focusedPane: 'list', scroll: {}},
    ...options
  });
  assert.notEqual(layout, null);
  return layout;
}

/** 与 main.ts 相同的接法：呈现方式与主体高度都从同一个 isPageSurface 判定派生。 */
function createPageViewPort(rows, columns = 100) {
  const store = new SurfaceViewStore();
  const port = createViewCommandPort({
    appContext: {renderContext: {terminal: {getSize: () => ({columns, rows})}, theme}},
    surfaceBodyHeight: (value, candidate) => (isPageSurface(candidate.kind)
      ? pageSurfaceBodyHeight(candidate, value)
      : calculateCommandSurfaceMaxLines(value, MIN_TRANSCRIPT_ROWS)),
    surfacePresentation: (candidate) => (isPageSurface(candidate.kind) ? 'page' : 'surface'),
    store
  });
  return {port, store};
}

test('the page fills the frame with title, rules, summary, column heads and hints', () => {
  const layout = render();
  const lines = layout.lines.map(stripAnsi);

  assert.equal(layout.lines.length, 26);
  assert.equal(layout.showCursor, false);
  // 页面首行就是标题：没有页眉、产品名或前置空行。
  assert.match(lines[0], /^ {3}Token 用量$/);
  assert.match(lines[1], /^ {3}─+$/);
  assert.match(lines[2], /合计 .*缓存命中 \d+%/);
  assert.match(lines[3], /按日总览/);
  assert.match(lines[3], /模型明细/);
  assert.match(lines[3], /│/);
  assert.equal(lines[4], '');
  assert.match(lines[rowRuleBottom(26)], /^ {3}─+$/);
  assert.match(lines[rowHints(26)], /Enter 查看模型/);
  assert.match(lines[rowHints(26)], /Tab 切栏/);
  assert.match(lines[rowHints(26)], /Esc 关闭/);

  for (const line of layout.lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(100), `line exceeds safe width: ${JSON.stringify(stripAnsi(line))}`);
  }
});

test('both panes render side by side with their own visible range', () => {
  const surface = createSurface();
  const lines = render(surface).lines.map(stripAnsi);
  const windows = resolveUsagePageWindows({
    bodyHeight: usagePageBodyHeight(26),
    dayCount: surface.dailyUsage.length,
    modelCount: surface.modelUsage.length,
    selectedDay: surface.dailyUsage[surface.selectedIndex],
    width: 100
  });

  // 左栏：日期区间与表头；右栏：当日摘要、表头与模型行。
  assert.match(lines[3], new RegExp(`${windows.dayWindowSize === 40 ? '40 项' : '23–40/40'}`));
  assert.match(lines[3], /模型明细/);
  assert.match(lines[ROW_BODY], /日期/);
  // 右栏先让出摘要行，表头因此比左栏低一行，模型行再低一行。
  assert.match(lines[ROW_BODY], /输入 .*输出 .*缓存命中/);
  assert.match(lines[ROW_BODY + 1], /模型/);
  assert.match(lines[ROW_BODY + 2], /primary-openai\/model-01/);
  // 选中日期带焦点竖条，且落在可见窗口内。
  const selectedRow = lines
    .slice(ROW_BODY + 1, rowBodyBottom(26) + 1)
    .findIndex((line) => line.includes('▌') && line.includes(localDayLabel(surface.dailyUsage[39].localDay)));
  assert.ok(selectedRow >= 0, 'the selected day row should carry the focus bar');
});

test('narrow terminals keep the focused pane only and drop the pane switch hint', () => {
  const surface = createSurface();
  const list = render(surface, {width: 56, rows: 20});
  const listText = list.lines.map(stripAnsi).join('\n');

  assert.equal(listText.includes('│'), false);
  assert.match(listText, /按日总览/);
  assert.equal(listText.includes('primary-openai/model-01'), false);
  assert.equal(stripAnsi(list.lines[rowHints(20)]).includes('Tab 切栏'), false);
  assert.match(stripAnsi(list.lines[rowHints(20)]), /Enter 查看模型/);

  const models = render({...surface, view: 'dayModels'}, {width: 56, rows: 20});
  const modelText = models.lines.map(stripAnsi).join('\n');
  assert.match(modelText, /模型明细/);
  assert.match(modelText, /primary-openai\/model-01/);
  assert.equal(modelText.includes('按日总览'), false);
  // 日期表的表头不再出现，右栏首行是当日摘要。
  assert.equal(stripAnsi(models.lines[ROW_BODY]).includes('日期'), false);
  assert.match(stripAnsi(models.lines[ROW_BODY]), /输入 .*输出 .*缓存命中/);
  assert.match(stripAnsi(models.lines[rowHints(20)]), /Esc 返回日期/);
});

test('the window slices by offset and clamps an out-of-range offset', () => {
  const surface = createSurface({offset: 22});
  const first = stripAnsi(render(surface).lines[ROW_BODY + 1]);
  assert.match(first, new RegExp(localDayLabel(surface.dailyUsage[22].localDay)));

  const over = render(createSurface({offset: 999}));
  const maxOffset = resolveUsagePageWindows({
    bodyHeight: usagePageBodyHeight(26),
    dayCount: 40,
    modelCount: 30,
    selectedDay: surface.dailyUsage[39],
    width: 100
  }).dayMaxOffset;
  assert.deepEqual(over.lines, render(createSurface({offset: maxOffset})).lines);
});

test('tiny terminals degrade to a single resize hint', () => {
  for (const size of [{width: 24, rows: 26}, {width: 100, rows: 13}]) {
    const layout = render(createSurface(), size);

    assert.equal(layout.lines.length, size.rows);
    assert.match(stripAnsi(layout.lines[0]), /Resize terminal · Esc/);
    assert.equal(layout.lines.slice(1).every((line) => line === ''), true);
    assert.equal(layout.clickCandidates, undefined);
    assert.equal(layout.wheelCandidates, undefined);
  }

  // 14 行是页面外壳与一行主体的下限，此时不再降级。
  const boundary = render(createSurface(), {rows: 14});
  assert.match(stripAnsi(boundary.lines[0]), /Token 用量/);
});

test('one visible day row publishes one click target inside the list column', () => {
  const surface = createSurface();
  const layout = render(surface);
  const margin = 3;
  const leftWidth = 29;
  const windows = resolveUsagePageWindows({
    bodyHeight: usagePageBodyHeight(26),
    dayCount: surface.dailyUsage.length,
    modelCount: surface.modelUsage.length,
    selectedDay: surface.dailyUsage[surface.selectedIndex],
    width: 100
  });

  assert.equal(layout.clickCandidates.length, windows.dayWindowSize);
  for (const candidate of layout.clickCandidates) {
    assert.equal(candidate.rowStart, candidate.rowEnd);
    assert.equal(candidate.columnStart, margin + 1);
    assert.equal(candidate.columnEnd, margin + leftWidth);
    assert.equal(candidate.target.kind, 'command_usage_day');
    const label = localDayLabel(candidate.target.id);
    assert.ok(stripAnsi(layout.lines[candidate.rowStart]).includes(label));
  }

  // 日期栏逐天移动选中，模型栏只移动窗口。
  assert.deepEqual(layout.wheelCandidates.map(({pane}) => pane), ['list', 'secondary']);
  const wheel = layout.wheelCandidates.find(({pane}) => pane === 'secondary');
  assert.equal(wheel.pane, 'secondary');
  assert.equal(wheel.rowStart, ROW_BODY);
  assert.ok(wheel.columnStart > margin + leftWidth);
  assert.ok(wheel.columnEnd <= safeRenderWidth(100));
  assert.equal(layout.wheelCandidates.find(({pane}) => pane === 'list').rowStart, ROW_BODY);
});

test('the list-only narrow layout publishes only the visible pane wheel region', () => {
  assert.deepEqual(render(createSurface(), {width: 56, rows: 20}).wheelCandidates.map(({pane}) => pane), ['list']);
  assert.deepEqual(render(createSurface({view: 'dayModels'}), {width: 56, rows: 20}).wheelCandidates.map(({pane}) => pane), ['secondary']);
});

test('long provider/model identities stay inside the page width', () => {
  const surface = createSurface({
    title: `Token 用量  ${'x'.repeat(200)}`,
    modelUsage: [
      createModel(0, {providerId: 'p'.repeat(80), model: 'm'.repeat(80)}),
      createModel(1, {inputTokens: 999_999_999_999, outputTokens: 999_999_999_999, cacheReadInputTokens: 999_999_999_999})
    ]
  });

  for (const width of [56, 100, 120]) {
    const layout = render(surface, {width});
    for (const line of layout.lines) {
      assert.ok(displayWidth(line) <= safeRenderWidth(width), `width=${width} line=${JSON.stringify(stripAnsi(line))}`);
    }
  }
});

test('the body height and the rendered rows come from the same derivation', () => {
  for (const rows of [14, 18, 26, 40]) {
    assert.equal(
      Math.max(1, rowBodyBottom(rows) - ROW_BODY + 1),
      usagePageBodyHeight(rows),
      `rows=${rows}`
    );
  }
});

test('the view port bounds both panes with the page windows', () => {
  const rows = 26;
  const surface = createSurface({selectedIndex: 20, offset: 12});
  const {port, store} = createPageViewPort(rows);
  const windows = resolveUsagePageWindows({
    bodyHeight: usagePageBodyHeight(rows),
    dayCount: surface.dailyUsage.length,
    modelCount: surface.modelUsage.length,
    selectedDay: surface.dailyUsage[20],
    width: 100
  });

  assert.equal(pageSurfaceBodyHeight(surface, rows), usagePageBodyHeight(rows));
  assert.deepEqual(port.pageMetrics(surface), {pageSize: windows.dayWindowSize, maxOffset: windows.dayMaxOffset});

  // 栏位由 surface 声明的活动栏决定：视图端口的焦点不参与 usage 的口径。
  store.focusPane('content');
  assert.deepEqual(port.pageMetrics(surface), {pageSize: windows.dayWindowSize, maxOffset: windows.dayMaxOffset});
  assert.deepEqual(
    port.pageMetrics({...surface, view: 'dayModels'}),
    {pageSize: windows.modelWindowSize, maxOffset: windows.modelMaxOffset}
  );
});

test('the scroll bound reaches the last model row without overshooting', () => {
  const rows = 26;
  const surface = createSurface();
  const {port} = createPageViewPort(rows);
  const {maxOffset, pageSize} = port.pageMetrics({...surface, view: 'dayModels'});

  assert.equal(maxOffset, surface.modelUsage.length - pageSize);
  const bottom = render({...surface, view: 'dayModels'}, {rows});
  const scrolled = render(createSurface({view: 'dayModels', modelOffset: maxOffset}), {rows});
  const lastLabel = surface.modelUsage[surface.modelUsage.length - 1].model;

  assert.match(scrolled.lines.map(stripAnsi).slice(ROW_BODY, rowBodyBottom(rows) + 1).join('\n'), new RegExp(lastLabel));
  // 越界偏移被渲染器按同一份预算钳制，输出与滚到底一致。
  assert.deepEqual(
    render(createSurface({view: 'dayModels', modelOffset: 9999}), {rows}).lines,
    scrolled.lines
  );
  assert.notDeepEqual(bottom.lines, scrolled.lines);
});

test('the model table header starts each column on the same cell as its data row', () => {
  // 数值宽度刻意覆盖 2 / 4 / 5 列：数据比中文表头（固定 4 列）窄或宽时都必须同起点。
  const surface = createSurface({
    view: 'dayModels',
    selectedIndex: 0,
    offset: 0,
    dailyUsage: [createDay(0, {outputTokens: 17_300})],
    modelUsage: [createModel(0, {
      providerId: 'openai-chat-compatible-api',
      model: 'deepseek-v4.1-flash',
      inputTokens: 2_000_000,
      outputTokens: 17_300,
      cacheReadInputTokens: 1_700_000,
      totalTokens: 2_000_000,
      eventCount: 39,
      hitRate: 0.89,
      share: 1
    })]
  });
  const lines = render(surface, {width: 235, rows: 24}).lines.map(stripAnsi);
  const header = lines.find((line) => line.includes('模型') && line.includes('输入'));
  const row = lines.find((line) => line.includes('openai-chat-compatible-api'));
  // 只看两栏分隔符之后的模型栏，避免左栏同名表头干扰。
  const modelColumn = (line) => line.slice(line.indexOf('│') + 2);
  const cellStart = (line, needle) => displayWidth(line.slice(0, line.indexOf(needle)));

  for (const [label, value] of [
    ['输入', '2M'],
    ['输出', '17.3K'],
    ['缓存', '1.7M'],
    ['命中', '89%'],
    ['调用', '39'],
    ['占比', '100%']
  ]) {
    assert.equal(
      cellStart(modelColumn(row), value),
      cellStart(modelColumn(header), label),
      `${label} 列表头与数据应落在同一列`
    );
  }
});

test('the day list header keeps the focus gutter so its columns line up with the rows', () => {
  const surface = createSurface({
    // 焦点在左栏时选中日期行才会铺高亮背景，这是「竖条紧贴背景」可断言的前提。
    view: 'daily',
    selectedIndex: 0,
    offset: 0,
    dailyUsage: [createDay(0, {outputTokens: 17_300})],
    modelUsage: [createModel(0)]
  });
  const lines = render(surface, {width: 235, rows: 24}).lines.map(stripAnsi);
  const header = lines.find((line) => line.includes('日期') && line.includes('输入'));
  const row = lines.find((line) => line.includes('▌') && line.includes('12K'));
  // 日期栏在分隔符之前；选中行的 `▌ ` 与表头的等价留白必须同宽。
  const listColumn = (line) => line.split('│')[0];
  const cellStart = (line, needle) => displayWidth(line.slice(0, line.indexOf(needle)));

  for (const [label, value] of [['日期', '01/01'], ['输入', '12K'], ['输出', '17.3K'], ['缓存', '6K'], ['命中', '32%']]) {
    assert.equal(
      cellStart(listColumn(row), value),
      cellStart(listColumn(header), label),
      `${label} 列表头与日期行应落在同一列`
    );
  }

  // 选中行的高亮背景必须紧贴焦点竖条，中间不能再夹一列无背景的空格。
  // 栏头行也有一个焦点竖条，因此这里必须锁定日期行本身。
  const selectedRaw = render(surface, {width: 235, rows: 24}).lines.find((line) => {
    const plain = stripAnsi(line);
    return plain.includes('▌') && plain.includes('12K');
  });
  assert.ok(selectedRaw, '应能找到选中的日期行');
  assert.ok(selectedRaw.includes('▌\u001b[39m\u001b[48'), '竖条与高亮背景之间不应有空列');
});

test('the fullscreen frame hands the whole screen to the usage page', () => {
  const layout = renderFullscreenFrameLayout({
    composer: createComposer('draft'),
    commandSurface: createSurface(),
    commandView: {focusedPane: 'list', scroll: {}},
    footerInteractionId: 'command-session',
    pending: null,
    working: null,
    theme,
    renderPreferences: DEFAULT_RENDER_PREFERENCES,
    rows: 24,
    width: 100
  });

  assert.equal(layout.windowRows, 0);
  assert.equal(layout.footer.lines.length, layout.rows - 1);
  assert.equal(layout.overlay, undefined);
  assert.deepEqual(composeFullscreenFrame([], layout), [...layout.tabBarLines, ...layout.footer.lines]);
  // 页面区域按 footer 相对行发布，owner 是当前指针消费者。
  assert.ok(layout.footer.regions.length > 0);
  assert.equal(layout.footer.regions.every((region) => region.owner === 'command-session' && region.space === 'footer'), true);
  assert.equal(
    layout.footer.regions.some((region) => region.kind === 'click'
      && region.target.kind === 'command'
      && region.target.target.kind === 'command_usage_day'),
    true
  );
});
