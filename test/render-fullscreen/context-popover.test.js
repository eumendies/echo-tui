const test = require('node:test');
const assert = require('node:assert/strict');

const { createTuiTheme } = require('../../src/config/theme-config');
const { createComposer } = require('../../src/input/composer');
const { DEFAULT_RENDER_PREFERENCES } = require('../../src/config/app-settings-config');
const { displayWidth, safeRenderWidth, stripAnsi } = require('../../src/render/layout');
const { renderContextPopover } = require('../../src/render-fullscreen/overlay/context-popover');
const { composeFullscreenFrame, renderFullscreenFrameLayout } = require('../../src/render-fullscreen/frame-layout');

const theme = createTuiTheme({});

// 分类合计 48000：系统提示词聚合 system/memory/skills，与 `/context` 面板同源。
const USAGE = {
  usedTokens: 48000,
  contextWindow: 128000,
  source: 'provider',
  segments: [
    { category: 'system', tokens: 5000 },
    { category: 'memory', tokens: 2000 },
    { category: 'skills', tokens: 1000 },
    { category: 'tools', tokens: 10000 },
    { category: 'messages', tokens: 28000 },
    { category: 'reasoning', tokens: 2000 }
  ]
};
const SNAPSHOT = { kind: 'context-usage', title: '上下文占用', usage: USAGE };

function render(overrides = {}) {
  return renderContextPopover({
    state: { theme, width: 120 },
    snapshot: SNAPSHOT,
    owner: 'context-popover',
    rows: 24,
    windowRows: 20,
    anchorRow: 20,
    ...overrides
  });
}

function plainLines(result) {
  return result.overlay.lines.map((line) => stripAnsi(line));
}

test('the wide card puts the overview on the left and the composition table on the right', () => {
  const result = render();
  const lines = plainLines(result);

  assert.ok(result);
  // 通栏接管：从第 1 列起整行覆盖，并压暗会话。
  assert.equal(result.overlay.columnStart, 1);
  assert.equal(result.overlay.takesFocus, true);
  assert.equal(result.overlay.dimsTranscript, true);
  assert.equal(result.overlay.topRow + lines.length, 20);
  assert.ok(result.overlay.lines.every((line) => displayWidth(line) === safeRenderWidth(120)));
  assert.match(lines[1], /^  上下文占用 +Esc  $/);
  assert.match(lines[3], /38% 已用 +用量构成 +tokens +占已用\s*$/);
  assert.match(lines[4], /48K \/ 128K tokens +● 系统提示词 +8K +17%\s*$/);
  assert.match(lines[5], /█+░+ +└ Memory 2K · Skills 1K\s*$/);
  assert.match(lines[6], /剩余 80K +● 工具 +10K +21%\s*$/);
  assert.match(lines[7], /● 消息 +28K +58%\s*$/);
  assert.match(lines[8], /● 推理 +2K +4%\s*$/);
  // 上下内边距只在余量足够时出现，且仍然是带底色的整行。
  assert.equal(lines[0].trim(), '');
  assert.equal(lines.at(-1).trim(), '');
  assert.match(result.overlay.lines[0], /\x1b\[48;5;236m/);
});

test('the stacked card keeps child details while height allows and drops them first when tight', () => {
  const stacked = render({ state: { theme, width: 34 } });
  const roomy = plainLines(stacked);
  assert.ok(stacked.overlay.lines.every((line) => displayWidth(line) === safeRenderWidth(34)));
  assert.match(roomy[1], /48K \/ 128K tokens +38% 已用\s*$/);
  assert.match(roomy[2], /^ █+░+\s*$/);
  assert.match(roomy[3], /剩余 80K\s*$/);
  assert.equal(roomy.some((line) => line.includes('● 系统提示词')), true);
  assert.equal(roomy.some((line) => line.includes('└ Memory 2K · Skills 1K')), true);

  // 容量收紧到 7 行：先丢表头，再丢子项，保留顶层分类。
  const tight = plainLines(render({ state: { theme, width: 34 }, windowRows: 9, anchorRow: 9 }));
  assert.equal(tight.some((line) => line.includes('用量构成')), false);
  assert.equal(tight.some((line) => line.includes('Memory')), false);
  assert.equal(tight.some((line) => line.includes('● 系统提示词')), true);
  assert.equal(tight.some((line) => line.includes('● 工具')), true);
});

test('a cramped card keeps only the summary and gauge, and disappears when even that cannot fit', () => {
  const minimal = plainLines(render({ windowRows: 4, anchorRow: 4 }));
  assert.equal(minimal.length, 4);
  assert.match(minimal[0], /上下文占用/);
  assert.match(minimal[1], /38% 已用/);
  assert.match(minimal[2], /█+░+/);
  assert.match(minimal[3], /剩余 80K/);

  assert.equal(render({ windowRows: 2, anchorRow: 2 }), null);
  assert.equal(render({ windowRows: 20, anchorRow: 2 }), null);
});

test('a narrow terminal drops the detail column before the overview', () => {
  const result = render({ state: { theme, width: 16 }, windowRows: 20, anchorRow: 20 });
  const lines = plainLines(result);
  const summary = lines.findIndex((line) => line.includes('48K / 128K'));

  assert.ok(result);
  assert.ok(result.overlay.lines.every((line) => displayWidth(line) <= safeRenderWidth(16)));
  assert.ok(lines.every((line) => !line.includes('用量构成')));
  assert.ok(summary >= 0);
  assert.match(lines[summary + 1], /█+░+/);
});

test('the card always publishes a single dismiss region and nothing else', () => {
  const result = render();

  assert.deepEqual(result.regions, [{
    kind: 'click',
    space: 'screen',
    owner: 'context-popover',
    target: { kind: 'popover', action: 'dismiss' },
    rowStart: 1,
    rowEnd: 24,
    columnStart: 1,
    columnEnd: 120
  }]);
});

test('usage without segments keeps the overview and omits the composition rows', () => {
  const lines = plainLines(render({ snapshot: { ...SNAPSHOT, usage: { ...USAGE, segments: undefined } } }));

  assert.match(lines[3], /38% 已用/);
  assert.equal(lines.some((line) => line.includes('用量构成')), false);
  assert.equal(lines.some((line) => /● /.test(line) && line.includes('%')), false);
});

const STATUS_LINE = {
  projectName: 'echo_tui',
  model: { kind: 'default', label: 'gpt-4o', effort: 'medium' },
  mode: 'idle',
  contextUsage: { usedTokens: 48000, contextWindow: 128000 }
};

function createState(overrides = {}) {
  return {
    composer: createComposer('draft'),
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

test('the frame layout attaches the card to the composer and dims the transcript', () => {
  const layout = renderFullscreenFrameLayout(createState(), { popover: { owner: 'context-popover', snapshot: SNAPSHOT } });
  const closed = renderFullscreenFrameLayout(createState());

  assert.equal(layout.overlay.dimsTranscript, true);
  assert.equal(layout.overlay.topRow + layout.overlay.lines.length, layout.windowRows + 1);
  assert.equal(layout.windowRows, closed.windowRows);
  assert.deepEqual(layout.footer.lines.map(stripAnsi), closed.footer.lines.map(stripAnsi));
  assert.equal(layout.footer.showCursor, false);
  assert.notEqual(layout.transcriptDim, undefined);
  assert.deepEqual(layout.overlayRegions.map((region) => region.target), [{ kind: 'popover', action: 'dismiss' }]);
});

test('the composed frame replaces the covered rows with the card only', () => {
  // 内容区需要 16 行：标签栏另占整帧首行。
  const layout = renderFullscreenFrameLayout(createState({ rows: 17 }), { popover: { owner: 'context-popover', snapshot: SNAPSHOT } });
  const windowLines = Array.from({ length: layout.windowRows }, () => '\x1b[31mold-row\x1b[0m');
  const frame = composeFullscreenFrame(windowLines, layout);

  assert.equal(frame.length, 17);
  // 浮层行号相对标签栏以下的内容区，合成整帧时帧层负责加上标签栏占用行。
  const offset = layout.tabBarLines.length;
  assert.equal(frame[offset + layout.overlay.topRow], `\x1b[0m${layout.overlay.lines[0]}\x1b[0m`);
  assert.match(frame[offset + layout.overlay.topRow - 1], /old-row/);
  assert.match(frame[offset + layout.overlay.topRow + 1], /上下文占用/);
});

test('a command surface suppresses the card because it has no status line entry', () => {
  const layout = renderFullscreenFrameLayout(createState({
    commandSurface: { kind: 'info', title: '面板', lines: ['正文'], dismissal: 'esc' },
    statusLine: undefined
  }), { popover: { owner: 'context-popover', snapshot: SNAPSHOT } });

  assert.equal(layout.overlay, undefined);
  assert.deepEqual(layout.overlayRegions, []);
});
