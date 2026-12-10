const test = require('node:test');
const assert = require('node:assert/strict');

const {createTuiTheme} = require('../../src/config/theme-config');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {createComposer} = require('../../src/input/composer');
const {createViewCommandPort} = require('../../src/app/command/view-command-port');
const {SurfaceViewStore} = require('../../src/app/command/surface-view-store');
const {calculateCommandSurfaceMaxLines} = require('../../src/render/footer');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');
const {filePickerPagePreviewHeight} = require('../../src/render/footer/file-picker-surface');
const {composeFullscreenFrame, MIN_TRANSCRIPT_ROWS, renderFullscreenFrameLayout} = require('../../src/render-fullscreen/frame-layout');
const {pageSurfaceBodyHeight, renderPageSurface} = require('../../src/render-fullscreen/pages');
const {isPageSurface} = require('../../src/render-fullscreen/pages');
const {
  FILE_PICKER_PAGE_BOTTOM_ROWS,
  FILE_PICKER_PAGE_PREVIEW_BODY_ROW
} = require('../../src/render-fullscreen/pages/file-picker-page');
const {surfaceScrollMetrics} = require('../../src/render/footer/surface-metrics');

const theme = createTuiTheme({});
const PREVIEW_PATH = 'src/render/footer/command-surfaces.ts';

function textLines(count, prefix = 'export function render') {
  return Array.from({length: count}, (_value, index) => `${index + 1} ${prefix}${index}(): FooterLayout {`);
}

function createSurface(overrides = {}) {
  return {
    kind: 'file_picker',
    title: '选择文件',
    currentDir: '/Users/eumendies/code/node/echo-tui/src/render/footer',
    query: '',
    entries: [
      {kind: 'directory', name: '..', path: 'src/render', selectable: true, selected: false},
      {kind: 'directory', name: 'footer', path: 'src/render/footer', selectable: true, selected: false},
      {kind: 'text', name: 'command-surfaces.ts', path: PREVIEW_PATH, selectable: true, selected: true},
      {kind: 'text', name: 'copy-surface.ts', path: 'src/render/footer/copy-surface.ts', selectable: true, selected: false},
      {kind: 'image', name: 'preview.png', path: 'src/render/footer/preview.png', selectable: true, selected: false},
      {kind: 'pdf', name: 'spec.pdf', path: 'src/render/footer/spec.pdf', selectable: true, selected: false},
      {kind: 'unsupported', name: 'binary.bin', path: 'src/render/footer/binary.bin', selectable: false, selected: false}
    ],
    selectedId: PREVIEW_PATH,
    selectedPaths: [PREVIEW_PATH, 'src/render/footer/copy-surface.ts'],
    previewMode: 'code',
    previewLines: ['command-surfaces.ts', 'text · 120 lines', ...textLines(40)],
    ...overrides
  };
}

function render(surface = createSurface(), options = {}) {
  const layout = renderPageSurface(surface, {
    width: 100,
    rows: 26,
    theme,
    view: {focusedPane: 'list', scroll: {}},
    ...options
  });
  assert.notEqual(layout, null);
  return layout;
}

test('the page fills the frame with title, path, rules, query and hints', () => {
  const layout = render();
  const lines = layout.lines.map(stripAnsi);

  assert.equal(layout.lines.length, 26);
  assert.equal(layout.showCursor, false);
  // 没有页眉行：首行就是页面标题。
  assert.match(lines[0], /^ {3}选择文件$/);
  assert.match(lines[1], /^ {3}路径 {2}\/Users\/.+\/src\/render\/footer$/);
  assert.match(lines[2], /^ {3}─+$/);
  assert.match(lines[3], /^ {3}@ █按文件名过滤当前目录$/);
  assert.match(lines[5], /文件/);
  assert.match(lines[5], /3 \/ 7/);
  assert.match(lines[5], /预览/);
  assert.match(lines[23], /^ {3}─+$/);
  assert.match(lines[24], /^ {3}● 已选 2/);
  assert.match(lines[25], /Enter 插入 .*Space 多选 .*Esc 取消/);
  // 产品名不再出现在页面任何一行（路径里可能含 "echo-tui"，因此按整行判断）。
  assert.equal(lines.some((line) => /^\s*echo\s*$/.test(line)), false);
  for (const line of layout.lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(100), `line exceeds safe width: ${JSON.stringify(stripAnsi(line))}`);
  }
});

test('list rows carry focus bar, selection marker, directory slash and kind labels', () => {
  // 双栏主体首 7 行对应 7 个条目；右栏标题同名，因此只在左栏区间内断言。
  const listRows = render().lines.slice(7, 14).map(stripAnsi);

  assert.match(listRows[0], / {2}○ \.\.\/ +目录/);
  assert.match(listRows[1], / {2}○ footer\/ +目录/);
  assert.match(listRows[2], /▌ ● command-surfaces\.ts +文本/);
  assert.match(listRows[3], / {2}○ copy-surface\.ts +文本/);
  assert.match(listRows[4], / {2}○ preview\.png +图片/);
  assert.match(listRows[5], / {2}○ spec\.pdf +PDF/);
  assert.match(listRows[6], / {2}- binary\.bin +不支持/);
  // 列表不显示文件大小。
  assert.equal(listRows.join('\n').includes(' KB'), false);
});

test('the list window centers the selection and turns overflow rows into hints', () => {
  const entries = Array.from({length: 40}, (_value, index) => ({
    kind: 'text',
    name: `file-${index}.ts`,
    path: `src/file-${index}.ts`,
    selectable: true,
    selected: index % 7 === 0
  }));
  const layout = render(createSurface({entries, selectedId: 'src/file-20.ts', selectedPaths: []}));
  const lines = layout.lines.map(stripAnsi);

  assert.match(lines[7], /↑ \d+ 更多/);
  assert.match(lines[22], /↓ \d+ 更多/);
  const selectedRow = lines.findIndex((line) => line.includes('▌ ○ file-20.ts'));
  assert.ok(selectedRow > 7 && selectedRow < 22);
  // 溢出提示行不对应任何条目，不能发布点击目标。
  const rows = layout.clickCandidates.map((candidate) => candidate.rowStart);
  assert.equal(rows.includes(7), false);
  assert.equal(rows.includes(22), false);
  assert.equal(layout.clickCandidates.length, 14);
});

test('the preview column shows title, meta, body and the visible line range', () => {
  const lines = render().lines.map(stripAnsi);

  assert.match(lines[7], /command-surfaces\.ts\s*$/);
  assert.match(lines[8], /text · 120 lines/);
  assert.match(lines[10], /1 export function render0/);
  assert.match(lines[5], /1–13 \/ 40 行/);
});

test('text previews wrap inside the column and code previews keep highlighting', () => {
  const long = 'x'.repeat(200);
  const wrapped = render(createSurface({previewMode: 'text', previewLines: ['a.ts', 'text · 1 lines', `1 ${long}`]}));

  for (const line of wrapped.lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(100));
  }
  assert.ok(wrapped.lines.map(stripAnsi).join('\n').split('\n').filter((line) => line.includes('xxxx')).length >= 2);

  const code = render();
  const codeLine = code.lines[10];
  assert.notEqual(codeLine, stripAnsi(codeLine));
});

test('the selection tray collapses to the fitting paths plus a remainder count', () => {
  const many = render(createSurface({selectedPaths: Array.from({length: 9}, (_value, index) => `src/render/footer/file-${index}.ts`)}));
  const tray = stripAnsi(many.lines[24]);

  assert.match(tray, /● 已选 9/);
  assert.match(tray, /\+\d+/);
  assert.ok(displayWidth(many.lines[24]) <= safeRenderWidth(100));

  const single = render(createSurface({selectedPaths: ['src/render/footer/copy-surface.ts']}));
  assert.match(stripAnsi(single.lines[24]), /● 已选 1 {3}src\/render\/footer\/copy-surface\.ts$/);

  const none = render(createSurface({selectedPaths: []}));
  assert.match(stripAnsi(none.lines[24]), /○ 未多选/);
});

test('the query row keeps the tail of a long filter and marks the cursor', () => {
  const query = render(createSurface({query: 'sur'})).lines.map(stripAnsi);
  assert.match(query[3], /^ {3}@ sur█$/);

  const long = render(createSurface({query: `${'a'.repeat(120)}tail`}));
  const row = stripAnsi(long.lines[3]);
  assert.match(row, /^ {3}@ ….*tail█$/);
  assert.ok(displayWidth(long.lines[6]) <= safeRenderWidth(100));
});

test('a notice takes its own row above the bottom rule and shrinks the body', () => {
  const surface = createSurface({notice: '该文件类型暂不支持选择'});
  const layout = render(surface, {rows: 20});
  const lines = layout.lines.map(stripAnsi);

  assert.match(lines[16], /该文件类型暂不支持选择/);
  assert.match(lines[17], /^ {3}─+$/);
  assert.match(lines[18], /● 已选 2/);
  assert.match(lines[19], /Enter 插入/);
  assert.equal(pageSurfaceBodyHeight(surface, 20), 20 - 14);
});

test('an empty directory explains itself in the list and skips the notice row', () => {
  const surface = createSurface({entries: [], selectedId: '', selectedPaths: [], notice: '读取目录失败：EACCES'});
  const layout = render(surface, {rows: 20});
  const lines = layout.lines.map(stripAnsi);

  assert.match(lines[5], /0 项/);
  assert.match(lines[7], /读取目录失败：EACCES/);
  assert.match(lines[17], /^ {3}─+$/);
  assert.match(lines[18], /○ 未多选/);
  assert.deepEqual(layout.clickCandidates, []);
  assert.equal(pageSurfaceBodyHeight(surface, 20), 20 - 13);
});

test('narrow terminals keep a single column and publish only its own wheel region', () => {
  const list = render(createSurface(), {width: 56, rows: 18});
  const listText = list.lines.map(stripAnsi).join('\n');
  assert.match(listText, /文件/);
  assert.equal(listText.includes('│'), false);
  assert.deepEqual(list.wheelCandidates.map(({pane}) => pane), ['list']);
  assert.ok(list.clickCandidates.length > 0);

  const preview = render(createSurface(), {width: 56, rows: 18, view: {focusedPane: 'content', scroll: {}}});
  const previewText = preview.lines.map(stripAnsi).join('\n');
  assert.match(previewText, /预览/);
  assert.match(previewText, /1 export function render0/);
  assert.equal(previewText.includes('○ footer/'), false);
  assert.deepEqual(preview.wheelCandidates.map(({pane}) => pane), ['secondary']);
});

test('tiny terminals degrade to a single resize hint', () => {
  for (const size of [{width: 24, rows: 24}, {width: 100, rows: 14}]) {
    const layout = render(createSurface(), size);

    assert.equal(layout.lines.length, size.rows);
    assert.match(stripAnsi(layout.lines[0]), /Resize terminal · Esc/);
    assert.equal(layout.lines.slice(1).every((line) => line === ''), true);
    assert.equal(layout.clickCandidates, undefined);
    assert.equal(layout.wheelCandidates, undefined);
  }

  // 15 行是「外壳 + 两行预览正文」的下限，此时不再降级。
  const boundary = render(createSurface(), {rows: 15});
  assert.match(stripAnsi(boundary.lines[0]), /选择文件/);
});

test('one visible entry publishes one click target inside the list column', () => {
  const surface = createSurface();
  const layout = render(surface);
  const nameOf = new Map(surface.entries.map((entry) => [entry.path, entry.name]));
  const margin = 3;
  const leftWidth = 29;

  assert.equal(layout.clickCandidates.length, 7);
  for (const candidate of layout.clickCandidates) {
    assert.equal(candidate.rowStart, candidate.rowEnd);
    assert.equal(candidate.columnStart, margin + 1);
    assert.equal(candidate.columnEnd, margin + leftWidth);
    assert.equal(candidate.target.kind, 'file_picker_entry');
    assert.ok(stripAnsi(layout.lines[candidate.rowStart]).includes(nameOf.get(candidate.target.id)));
  }

  const wheel = layout.wheelCandidates.find(({pane}) => pane === 'secondary');
  const listWheel = layout.wheelCandidates.find(({pane}) => pane === 'list');
  assert.equal(wheel.pane, 'secondary');
  assert.equal(wheel.rowStart, 10);
  assert.ok(wheel.columnStart > margin + leftWidth);
  assert.ok(wheel.columnEnd <= safeRenderWidth(100));
  assert.equal(listWheel.rowStart, 7);
  assert.ok(listWheel.columnEnd < wheel.columnStart);
});

test('the body height and the slice come from the same derivation', () => {
  for (const rows of [18, 20, 26, 40]) {
    for (const hasNotice of [false, true]) {
      const bodyBottom = rows - FILE_PICKER_PAGE_BOTTOM_ROWS - (hasNotice ? 1 : 0);
      assert.equal(
        Math.max(1, bodyBottom - FILE_PICKER_PAGE_PREVIEW_BODY_ROW + 1),
        filePickerPagePreviewHeight(rows, hasNotice),
        `rows=${rows} notice=${hasNotice}`
      );
    }
  }
});

test('the scroll bound reaches the last preview line without overshooting', () => {
  const rows = 26;
  const bodyHeight = filePickerPagePreviewHeight(rows);
  const surface = createSurface({previewLines: ['command-surfaces.ts', 'text · 400 lines', ...textLines(400, 'line ')]});

  assert.equal(pageSurfaceBodyHeight(surface, rows), bodyHeight);
  const metrics = surfaceScrollMetrics(surface, {width: 100, bodyHeight, presentation: 'page'});
  assert.equal(metrics.windowSize, bodyHeight);
  assert.equal(metrics.maxScroll, 400 - bodyHeight);

  const bottom = render(surface, {rows, view: {focusedPane: 'list', scroll: {content: metrics.maxScroll}}});
  assert.match(stripAnsi(bottom.lines[rows - FILE_PICKER_PAGE_BOTTOM_ROWS]), /line 399/);

  // 超出上界的偏移被渲染器按同一份投影钳制，输出与滚到底一致。
  const over = render(surface, {rows, view: {focusedPane: 'list', scroll: {content: 9999}}});
  assert.deepEqual(over.lines, bottom.lines);
});

test('the visible line range disappears when the preview fits one screen', () => {
  const bodyHeight = filePickerPagePreviewHeight(26);
  const fits = render(createSurface({previewLines: ['a.ts', 'text · N lines', ...textLines(bodyHeight)]}));
  assert.equal(stripAnsi(fits.lines[5]).includes('行'), false);

  const overflows = render(createSurface({previewLines: ['a.ts', 'text · N lines', ...textLines(bodyHeight + 1)]}));
  assert.match(stripAnsi(overflows.lines[5]), new RegExp(`1–${bodyHeight} / ${bodyHeight + 1} 行`));
});

test('the fullscreen frame hands the whole screen to the picker page', () => {
  const layout = renderFullscreenFrameLayout({
    composer: createComposer('draft'),
    commandSurface: createSurface(),
    commandView: {focusedPane: 'list', scroll: {}},
    footerInteractionId: 'file-picker',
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
  assert.equal(layout.overlayRegions.length, 0);
  assert.deepEqual(composeFullscreenFrame([], layout), [...layout.tabBarLines, ...layout.footer.lines]);
  // 页面自己的区域全部按 footer 相对行发布，owner 是当前指针消费者。
  assert.ok(layout.footer.regions.length > 0);
  assert.equal(layout.footer.regions.every((region) => region.owner === 'file-picker' && region.space === 'footer'), true);
  assert.equal(
    layout.footer.regions.some((region) => region.kind === 'click'
      && region.target.kind === 'command'
      && region.target.target.kind === 'file_picker_entry'),
    true
  );
});

test('the view port clamps scrolling with the page body height', () => {
  const rows = 26;
  const surface = createSurface({previewLines: ['a.ts', 'text · 400 lines', ...textLines(400, 'line ')]});
  const store = new SurfaceViewStore();
  // 与 main.ts 相同的接法：呈现方式与主体高度都从同一个 isPageSurface 判定派生。
  const viewPort = createViewCommandPort({
    appContext: {renderContext: {terminal: {getSize: () => ({columns: 100, rows})}, theme}},
    surfaceBodyHeight: (value, candidate) => (isPageSurface(candidate.kind)
      ? pageSurfaceBodyHeight(candidate, value)
      : calculateCommandSurfaceMaxLines(value, MIN_TRANSCRIPT_ROWS)),
    surfacePresentation: (candidate) => (isPageSurface(candidate.kind) ? 'page' : 'surface'),
    store
  });
  const bodyHeight = filePickerPagePreviewHeight(rows);

  assert.equal(viewPort.contentScroll(surface), 0);
  // 单步前进与超界钳制都按页面主体高度归一。
  assert.equal(viewPort.scrollContent(surface, 1), true);
  assert.equal(store.scrollOf('content'), 1);
  viewPort.scrollContent(surface, 9999);
  assert.equal(store.scrollOf('content'), 400 - bodyHeight);
  assert.equal(viewPort.scrollContent(surface, 1), false);

  // 视图端口钳制的上界与渲染器切片同源：末屏正好是最后一条正文行。
  const layout = render(surface, {rows, view: {focusedPane: 'list', scroll: {content: store.scrollOf('content')}}});
  assert.match(stripAnsi(layout.lines[rows - FILE_PICKER_PAGE_BOTTOM_ROWS]), /line 399/);
});
