const test = require('node:test');
const assert = require('node:assert/strict');

const { createTuiTheme } = require('../../src/config/theme-config');
const { createComposer } = require('../../src/input/composer');
const { DEFAULT_RENDER_PREFERENCES } = require('../../src/config/app-settings-config');
const { renderFooterLayout } = require('../../src/render/footer');
const { displayWidth, safeRenderWidth, stripAnsi } = require('../../src/render/layout');

const theme = createTuiTheme({});
const ALL_SEGMENTS_VISIBLE = DEFAULT_RENDER_PREFERENCES.statusLineSegments;

function streamingStatusLine(overrides = {}) {
  return {
    projectName: 'echo-tui',
    model: { kind: 'default', label: 'deepseek-v4.1-flash', effort: 'max' },
    mode: 'streaming',
    activity: { kind: 'working', elapsedMs: 5000 },
    contextUsage: { usedTokens: 12000, contextWindow: 200000 },
    outputRatePerSecond: 42,
    sessionTitle: '测试 harness 新渲染方式',
    allowAllTools: true,
    keyHint: 'Esc 中断',
    ...overrides
  };
}

function renderStatusLine(width, statusLine, visible = ALL_SEGMENTS_VISIBLE) {
  const layout = renderFooterLayout({
    composer: createComposer(''),
    commandSurface: null,
    pending: null,
    working: null,
    statusLine,
    theme,
    renderPreferences: { ...DEFAULT_RENDER_PREFERENCES, statusLineSegments: visible },
    rows: 24,
    width
  });
  const line = layout.lines[layout.lines.length - 1];

  return {
    line,
    plain: stripAnsi(line),
    // 每条 foreground 区间说明该行仍保持分段着色，而不是被整体压成单色。
    foregroundSpans: (line.match(/\x1b\[38;2;/g) || []).length
  };
}

test('narrow status line keeps segmented styling instead of flattening into one accent span', () => {
  for (const width of [42, 46, 56, 66, 80, 100]) {
    const { line, plain, foregroundSpans } = renderStatusLine(width, streamingStatusLine());
    assert.ok(displayWidth(line) <= safeRenderWidth(width), `width ${width} overflows`);
    assert.ok(foregroundSpans >= 3, `width ${width} collapsed into ${foregroundSpans} spans`);
    assert.ok(plain.startsWith('deepseek-v4.1-flash'), `width ${width} lost the model segment`);
  }
});

test('narrow status line drops decorative segments before runtime state', () => {
  // 速率最先被放弃；mode（spinner + elapsed）与中断提示在能放下时必须保留。
  const narrow = renderStatusLine(66, streamingStatusLine());
  assert.equal(narrow.plain.includes('42 t/s'), false);
  assert.equal(narrow.plain.includes('测试 harness'), false);
  assert.ok(narrow.plain.includes('00:05'));
  assert.ok(narrow.plain.includes('Esc 中断'));

  // 宽度足够时逐级恢复：目录、上下文用量、工具授权与速率依次回来。
  const medium = renderStatusLine(100, streamingStatusLine());
  assert.ok(medium.plain.includes('ctx 12k/200k'));
  assert.ok(medium.plain.includes('00:05'));

  const wide = renderStatusLine(140, streamingStatusLine());
  assert.ok(wide.plain.includes('TOOLS all'));
  assert.ok(wide.plain.includes('测试 harness 新渲染方式'));
  assert.ok(wide.plain.includes('42 t/s'));
});

test('status line never exceeds the safe width at any terminal size', () => {
  for (let width = 12; width <= 200; width += 4) {
    const { line } = renderStatusLine(width, streamingStatusLine());
    assert.ok(displayWidth(line) <= safeRenderWidth(width), `width ${width} -> ${displayWidth(line)}`);
  }
});

test('extremely narrow status line still shows a styled model label', () => {
  const { line, plain } = renderStatusLine(14, streamingStatusLine());
  assert.ok(displayWidth(line) <= safeRenderWidth(14));
  assert.ok(plain.length > 0);
  assert.ok(line.includes('\x1b[38;2;'));
});

test('status line stays left aligned when every left segment is disabled', () => {
  const visible = { approval: false, contextUsage: true, dir: false, effort: false, model: false, rate: false, title: false };
  const { plain } = renderStatusLine(60, streamingStatusLine({ mode: 'idle', activity: undefined }), visible);

  assert.equal(plain.startsWith(' '), false);
  assert.ok(plain.includes('ready'));
});

test('model tuning keeps both model and effort visible in narrow terminals', () => {
  const { plain } = renderStatusLine(52, {
    projectName: 'echo-tui',
    model: { kind: 'tuning', label: 'deepseek-v4.1-flash', effort: 'max', activeField: 'effort' },
    mode: 'idle'
  });

  assert.ok(plain.includes('deepseek-v4.1-flash'));
  assert.ok(plain.includes('effort'));
  assert.ok(plain.includes('‹max›'));
});

test('narrow fallback does not resurrect segments disabled by ui.statusLine', () => {
  const visible = {approval: true, contextUsage: false, dir: false, effort: true, model: false, rate: false, title: false};
  for (const width of [8, 10, 12]) {
    const { plain } = renderStatusLine(width, streamingStatusLine({ mode: 'idle', activity: undefined }), visible);
    assert.equal(plain.includes('deepseek'), false, `width ${width} resurrected the disabled model segment`);
  }

  // model 与 effort 都关闭时退回右侧状态，不生成空行。
  const noLeft = {approval: false, contextUsage: false, dir: false, effort: false, model: false, rate: false, title: false};
  const { plain } = renderStatusLine(8, streamingStatusLine({ mode: 'idle', activity: undefined, keyHint: undefined }), noLeft);
  assert.ok(plain.includes('ready'));
});
