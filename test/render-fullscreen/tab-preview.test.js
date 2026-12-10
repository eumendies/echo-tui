const test = require('node:test');
const assert = require('node:assert/strict');

const { createTuiTheme } = require('../../src/config/theme-config');
const { displayWidth, stripAnsi } = require('../../src/render/layout');
const { renderTabPreview, renderTabPreviewText, resolveTabPreviewGeometry } = require('../../src/render-fullscreen/overlay/tab-preview');

const theme = createTuiTheme({});
const widthOf = (line) => displayWidth(stripAnsi(line));

function render(overrides = {}) {
  return renderTabPreview({
    // 120 列终端：卡片按「终端宽减 6」= 114 列；更窄的终端另有用例。
    state: { theme, width: 120 },
    lines: ['alpha-answer', 'beta-answer'],
    windowRows: 10,
    // 锚点 3 在「放得下整卡」的范围内，用来断言左边缘真的对齐槽位。
    anchorColumn: 3,
    ...overrides
  });
}

test('悬停预览：对齐槽位起始列、上下各留一空行、不接管焦点但压暗会话', () => {
  const overlay = render();
  const text = overlay.lines.map(stripAnsi);

  assert.equal(overlay.topRow, 0);
  assert.equal(overlay.columnStart, 3);
  assert.equal(overlay.takesFocus, false);
  assert.equal(overlay.dimsTranscript, true);
  // 宽度收敛到「终端宽减 6」：上下留白与正文行等宽，矩形边界整齐。
  assert.ok(overlay.lines.every((line) => widthOf(line) === 114));
  assert.equal(text[0], ' '.repeat(114));
  assert.equal(text.at(-1), ' '.repeat(114));
  assert.match(text[1], /alpha-answer/u);
  assert.match(text[2], /beta-answer/u);
  assert.equal(overlay.lines.length, 4);
});

test('悬停预览：锚点越过安全宽度时整体左移，恒落在安全渲染宽度内', () => {
  const overlay = render({ state: { theme, width: 200 }, anchorColumn: 150 });

  // 安全宽度 199，卡片 194 列：左移到第 6 列后右边缘正好贴住第 199 列。
  assert.equal(overlay.columnStart, 6);
  assert.equal(overlay.columnStart + 194 - 1, 199);
});

test('悬停预览：窄终端同样按「终端宽减 6」收敛，锚点被左移而不是压窄卡片', () => {
  const overlay = render({ state: { theme, width: 80 }, anchorColumn: 10 });

  // 80 列终端：卡片 74 列；锚点 10 放不下整卡，左移到第 6 列，右边缘贴住安全宽度 79。
  assert.equal(displayWidth(overlay.lines[0]), 74);
  assert.equal(overlay.columnStart, 6);
  assert.equal(overlay.columnStart + 74 - 1, 79);
});

test('悬停预览：正文按预算保留最新行，被裁掉的旧内容用首行省略标记', () => {
  const lines = Array.from({ length: 40 }, (_value, index) => `line-${index + 1}`);
  const overlay = render({ lines, windowRows: 16 });
  const text = overlay.lines.map(stripAnsi);

  // 预算 16 = 上留白 + 14 行正文（首行省略）+ 下留白。
  assert.equal(overlay.lines.length, 16);
  assert.equal(text[1].trim(), '…');
  assert.match(text[2], /line-28/u);
  assert.match(text.at(-2), /line-40/u);
  assert.ok(overlay.lines.every((line) => widthOf(line) === 114));

  // 高窗口不再有固定行数上限：正文预算跟着窗口走，仍先丢留白、再从最旧的行丢。
  const tall = render({ lines, windowRows: 40 });
  assert.equal(tall.lines.length, 40);
  assert.equal(stripAnsi(tall.lines[1]).trim(), '…');
  assert.match(stripAnsi(tall.lines[2]), /line-4/u);
  assert.match(stripAnsi(tall.lines.at(-2)), /line-40/u);
});

test('悬停预览：窗口越矮越先丢留白，最后只留最新一行', () => {
  const lines = Array.from({ length: 6 }, (_value, index) => `row-${index + 1}`);

  // 正文不足预算时整段保留：不能因为「按预算取尾部」而丢掉前几行。
  const roomy = render({ lines, windowRows: 10 }).lines.map(stripAnsi);
  assert.equal(roomy.length, 8);
  assert.match(roomy[1], /row-1/u);
  assert.match(roomy[6], /row-6/u);

  const four = render({ lines, windowRows: 4 }).lines.map(stripAnsi);
  assert.equal(four.length, 4);
  assert.equal(four[0].trim(), '');
  assert.equal(four.at(-1).trim(), '');
  assert.equal(four[1].trim(), '…');
  assert.match(four[2], /row-6/u);

  const one = render({ lines, windowRows: 1 }).lines.map(stripAnsi);
  assert.equal(one.length, 1);
  assert.match(one[0], /row-6/u);

  // 正文预算只剩一行时让内容优先：不画省略标记。
  const three = render({ lines, windowRows: 3 }).lines.map(stripAnsi);
  assert.equal(three.length, 3);
  assert.equal(three[1].trim(), 'row-6');
  assert.equal(three.some((line) => line.trim() === '…'), false);
});

test('悬停预览：行宽收敛到卡片内宽，宽字符不被切开', () => {
  const long = 'x'.repeat(200);
  const wide = '标签悬停预览'.repeat(20);
  const overlay = render({ lines: [long, wide] });
  const text = overlay.lines.map(stripAnsi);

  // 内宽 110：正文按内宽排版，越界部分整字丢弃且不补省略号（正常路径不会走到）。
  assert.match(text[1], /^ {2}x{110} {2}$/u);
  assert.match(text[2], /^ {2}标签悬停预览.* {2}$/u);
  assert.ok(overlay.lines.every((line) => widthOf(line) === 114));
});

test('悬停预览：排版宽度就是卡片内宽，不随终端变宽而变长', () => {
  const narrow = resolveTabPreviewGeometry(80);
  const wide = resolveTabPreviewGeometry(200);

  // 宽度只跟终端列数走：80 列 → 74、200 列 → 194，内宽各再减 4。
  assert.deepEqual(narrow, {safe: 79, width: 74, inner: 70});
  assert.deepEqual(wide, {safe: 199, width: 194, inner: 190});
  assert.equal(resolveTabPreviewGeometry(24), null);
});

test('悬停预览：保留快照自带的前景与高亮，并在复位后补回卡片底色', () => {
  const colored = '\x1b[38;2;0;170;170mcode-line\x1b[0m';
  const overlay = render({ lines: [colored] });
  const [padding, body] = overlay.lines;

  assert.match(body, /\x1b\[38;2;0;170;170m/u);
  assert.match(stripAnsi(body), /code-line/u);
  // 每一段都以卡片背景开场：尾部留白不会露出终端默认底色。
  assert.match(body, /^\x1b\[48;[25];/u);
  // 快照的复位之后重新铺回底色，而不是让空白落到终端默认背景上。
  assert.match(body, /\x1b\[0m\x1b\[49m\x1b\[48;[25];/u);
  assert.equal(stripAnsi(padding), ' '.repeat(114));
  assert.match(padding, /^\x1b\[48;[25];/u);
});

test('悬停预览：没有可预览内容时整块不画，而不是留一张空卡片', () => {
  assert.equal(render({ lines: [], windowRows: 10 }), undefined);
  // 只有空白行（分隔行与被裁掉的填充）同样算没有内容。
  assert.equal(render({ lines: ['', '   ', ''], windowRows: 10 }), undefined);
});

test('悬停预览：太窄、没有窗口行或没有锚点时整块省略', () => {
  assert.equal(render({ state: { theme, width: 20 } }), undefined);
  assert.equal(render({ windowRows: 0 }), undefined);
  assert.equal(render({ anchorColumn: 0 }), undefined);
});

test('悬停预览：正文按卡片内宽排版，并只保留最新若干行', () => {
  const records = [
    { role: 'user', text: '早期问题' },
    { role: 'assistant', text: Array.from({ length: 60 }, (_value, index) => `第 ${index + 1} 行`).join('\n') }
  ];
  const preferences = {
    historyRenderLineLimit: 1000,
    showReasoningSummary: true,
    slashSuggestionMaxVisible: 5,
    statusLineSegments: { approval: true, contextUsage: true, dir: true, effort: true, model: true, rate: true, title: true }
  };
  const lines = renderTabPreviewText(records, 120, 40, theme, preferences);
  const text = lines.map(stripAnsi).join('\n');

  // 内宽 110；正文预算 = 终端 40 行 − 8（标签栏 + footer + 余量）。
  assert.equal(lines.length, 32);
  assert.ok(lines.every((line) => displayWidth(stripAnsi(line)) <= 110));
  // 尾部保留最新内容：最后一条正文在窗口里，块尾的空行不算内容。
  assert.match(text, /第 60 行/u);
  // 窄到放不下卡片时没有正文。
  assert.deepEqual(renderTabPreviewText(records, 24, 40, theme, preferences), []);
});
