const test = require('node:test');
const assert = require('node:assert/strict');

const {createComposer} = require('../../src/input/composer');
const {createTuiTheme} = require('../../src/config/theme-config');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {renderChoiceSurface} = require('../../src/render/footer/choice-surface/renderer');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');
const {PERMISSION_SURFACE_MIN_ROWS, renderPermissionSurface} = require('../../src/render-fullscreen/footer/choice-surface/permission');
const {MIN_TRANSCRIPT_ROWS, renderFullscreenFrameLayout} = require('../../src/render-fullscreen/frame-layout');

const theme = createTuiTheme({});
const FEEDBACK_PLACEHOLDER = 'Type instruction for the model...';
const SURFACE_FEEDBACK_PLACEHOLDER = '输入给模型的修改建议';

function createSurface(overrides = {}) {
  return {
    kind: 'choice',
    variant: 'permission-surface',
    title: 'PERMISSION',
    source: '主 Agent',
    message: 'npm run typecheck',
    messageTitle: 'command',
    messageStyle: 'code',
    messageMeta: '/demo/echo-tui',
    messageSyntax: 'shell',
    optionsTitle: 'action',
    options: [
      {label: 'Allow once'},
      {label: 'Allow this command for this session'},
      {label: 'Allow all tools for this session'},
      {label: 'Deny'},
      {label: 'Tell model what to do', inlineInput: {cursor: 0, displayPlaceholder: SURFACE_FEEDBACK_PLACEHOLDER, placeholder: FEEDBACK_PLACEHOLDER, text: ''}}
    ],
    focusedIndex: 0,
    keymap: 'confirm',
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
    footerInteractionId: 'tool-approval',
    ...overrides
  };
}

const plain = (layout) => layout.lines.map(stripAnsi);
const trimmed = (layout) => plain(layout).map((line) => line.trimEnd());
const widthOf = (line) => displayWidth(stripAnsi(line));

test('permission surface is full-width, borderless, and keeps transcript rows', () => {
  const layout = renderFullscreenFrameLayout(createState(createSurface()));
  const text = plain(layout.footer).join('\n');

  assert.ok(layout.windowRows >= MIN_TRANSCRIPT_ROWS);
  assert.equal(layout.tabBarLines.length + layout.windowRows + layout.footer.lines.length, 24);
  assert.equal(layout.overlay, undefined);
  assert.doesNotMatch(text, /╭|╰|│|── command|── action/);
  assert.equal(layout.footer.lines.length <= 24 - MIN_TRANSCRIPT_ROWS, true);
  for (const line of layout.footer.lines) {
    assert.ok(widthOf(line) <= safeRenderWidth(80), line);
  }
});

test('permission surface paints heading, command section and shell body', () => {
  const layout = renderPermissionSurface(createSurface(), 100, 16, theme);
  const lines = plain(layout);

  assert.equal(lines[0].trim(), '');
  assert.match(lines[1], /^  PERMISSION · 主 Agent/u);
  // 主标题加粗、来源弱化：ANSI 断言必须看原始行，plain() 已剥样式。
  assert.ok(layout.lines[1].includes('\x1b[1m'));
  assert.ok(layout.lines[1].includes('\x1b[38;2;130;150;168m · 主 Agent'));
  assert.match(lines[2], /^  命令 +\/demo\/echo-tui/u);
  assert.match(lines[3], /^ {4}\$ npm run typecheck/u);
  assert.ok(layout.lines[3].includes('\x1b[38;2;130;150;168m$ '));
  assert.ok(layout.lines[3].includes('\x1b[38;2;205;213;222mnpm run typecheck'));

  const multiline = renderPermissionSurface(createSurface({
    message: 'npm run typecheck &&\n  node --test a.js'
  }), 100, 16, theme);
  assert.match(trimmed(multiline).join('\n'), /\n {4}\$ npm run typecheck &&\n {8}node --test a\.js/u);
  assert.equal(trimmed(multiline).join('\n').match(/\$/gu).length, 1);
});

test('permission surface uses the whole remaining budget before truncating', () => {
  // 旧 choice card 在 80×24 能显示九行；新面板不得反而更少（回归保护）。
  const nine = Array.from({length: 9}, (_value, index) => `echo step-${index}`).join('\n');
  const fits = renderPermissionSurface(createSurface({message: nine}), 80, 21, theme);
  const fitsBody = plain(fits).filter((line) => line.includes('echo step-')).map((line) => line.trimEnd());

  assert.equal(fitsBody.length, 9);
  assert.doesNotMatch(fitsBody.at(-1), /还有/u);

  const long = Array.from({length: 24}, (_value, index) => `echo step-${index}`).join('\n');
  const clipped = renderPermissionSurface(createSurface({message: long}), 80, 16, theme);
  const clippedText = plain(clipped).join('\n');
  const clippedBody = plain(clipped).filter((line) => line.includes('echo step-')).map((line) => line.trimEnd());

  assert.equal(clippedBody.length, 5);
  assert.match(clippedBody.at(-1), /… 还有 19 行$/u);
  assert.doesNotMatch(clippedText, /PgUp|PgDn|1–\d|\/\d+ 命令/u);
});

test('permission surface renders non-shell previews and missing previews', () => {
  const patch = renderPermissionSurface(createSurface({
    message: '*** Begin Patch\n*** Update File: a.ts',
    messageSyntax: undefined
  }), 80, 14, theme);
  const patchText = plain(patch).join('\n');

  assert.match(patchText, /命令/u);
  assert.doesNotMatch(patchText, /\$/u);
  assert.match(patchText, /\*\*\* Begin Patch/u);

  const bare = renderPermissionSurface(createSurface({message: undefined, messageMeta: undefined, messageSyntax: undefined}), 80, 12, theme);
  const bareText = plain(bare).join('\n');
  assert.doesNotMatch(bareText, /命令/u);
  assert.match(bareText, /Allow once/u);
  assert.match(bareText, /Enter 确认/u);
});

test('permission surface keeps option order, focus row background and window counter', () => {
  const full = renderPermissionSurface(createSurface(), 100, 18, theme);
  const fullText = plain(full).join('\n');

  assert.ok(fullText.indexOf('Allow once') < fullText.indexOf('Allow this command for this session'));
  assert.ok(fullText.indexOf('Allow this command for this session') < fullText.indexOf('Allow all tools for this session'));
  assert.ok(fullText.indexOf('Allow all tools for this session') < fullText.indexOf('Deny'));
  assert.ok(fullText.indexOf('Deny') < fullText.indexOf('Tell model what to do'));
  assert.doesNotMatch(fullText, /\d\/5/u);

  const focusedRow = full.lines.findIndex((line) => plain(full)[full.lines.indexOf(line)].includes('▌ ● Allow once'));
  assert.ok(focusedRow >= 0);
  assert.ok(full.lines[focusedRow].includes('\x1b[48;5;23m'));
  assert.ok(!full.lines[focusedRow + 1].includes('\x1b[48;5;23m'));
  assert.ok(full.lines[focusedRow + 1].includes('\x1b[48;5;236m'));

  const windowed = renderPermissionSurface(createSurface({focusedIndex: 3}), 42, 8, theme);
  const windowedText = plain(windowed).join('\n');
  assert.match(windowedText, /▌ ● Deny +4\/5/u);
  assert.match(windowedText, /○ Allow all tools for this session/u);
  assert.doesNotMatch(windowedText, /Allow once/u);
});

test('permission surface puts feedback input inline when wide and stacked when narrow', () => {
  const wide = renderPermissionSurface(createSurface({focusedIndex: 4}), 100, 16, theme);
  const wideLines = plain(wide);
  const wideRow = wideLines.findIndex((line) => line.includes('▌ ● Tell model what to do'));

  assert.ok(wideRow >= 0);
  assert.ok(wideLines[wideRow].includes(SURFACE_FEEDBACK_PLACEHOLDER));
  assert.ok(!wideLines.some((line) => line.includes('›')));
  assert.equal(wide.showCursor, true);
  assert.equal(wide.cursorRow, wideRow);
  assert.equal(wide.cursorColumn, wideLines[wideRow].indexOf(SURFACE_FEEDBACK_PLACEHOLDER));

  const narrow = renderPermissionSurface(createSurface({focusedIndex: 4}), 34, 16, theme);
  const narrowLines = plain(narrow);
  const narrowRow = narrowLines.findIndex((line) => line.includes('▌ ● Tell model what to do'));

  assert.ok(narrowLines[narrowRow + 1].includes(`› ${SURFACE_FEEDBACK_PLACEHOLDER}`));
  assert.equal(narrow.showCursor, true);
  assert.equal(narrow.cursorRow, narrowRow + 1);
  assert.equal(narrow.cursorColumn, narrowLines[narrowRow + 1].indexOf(SURFACE_FEEDBACK_PLACEHOLDER));

  const typed = renderPermissionSurface(createSurface({
    focusedIndex: 4,
    options: createSurface().options.map((option, index) => index === 4
      ? {...option, inlineInput: {...option.inlineInput, cursor: 6, text: '只查看测试结果'}}
      : option)
  }), 100, 16, theme);
  assert.match(plain(typed).join('\n'), /只查看测试结果/u);
  assert.ok(typed.cursorColumn > 0);

  // 未下发展示文案时回退 surface 的原始 placeholder。
  const fallback = renderPermissionSurface(createSurface({
    focusedIndex: 4,
    options: createSurface().options.map((option, index) => index === 4
      ? {...option, inlineInput: {...option.inlineInput, displayPlaceholder: undefined}}
      : option)
  }), 100, 16, theme);
  assert.ok(plain(fallback).join('\n').includes(FEEDBACK_PLACEHOLDER));
});

test('permission surface degrades to a single hint on tiny terminals', () => {
  for (const [width, rows] of [[27, 24], [80, PERMISSION_SURFACE_MIN_ROWS - 1]]) {
    const layout = renderPermissionSurface(createSurface(), width, rows, theme);
    assert.equal(layout.lines.length, 1, `${width}x${rows}`);
    assert.match(plain(layout)[0], /窗口太小 · Esc 取消/u);
    assert.equal(layout.showCursor, false);
  }
});

test('permission surface publishes option click candidates only for visible rows', () => {
  const layout = renderPermissionSurface(createSurface({focusedIndex: 3}), 42, 8, theme);
  const lines = plain(layout);

  assert.deepEqual(
    layout.clickCandidates.map((candidate) => candidate.target.kind),
    Array.from({length: layout.clickCandidates.length}, () => 'choice_option')
  );
  // 内联输入项的两行（选项行 + 输入行）指向同一选项，因此按 index 去重后应少于候选行数。
  assert.deepEqual(
    [...new Set(layout.clickCandidates.map((candidate) => candidate.target.index))],
    [2, 3, 4]
  );
  assert.equal(layout.clickCandidates.filter((candidate) => candidate.target.index === 4).length, 2);
  for (const candidate of layout.clickCandidates) {
    assert.ok(candidate.rowStart >= 0 && candidate.rowEnd < layout.lines.length);
    assert.equal(candidate.target.inlineInput, candidate.target.index === 4);
    assert.match(lines[candidate.rowStart], /●|○|›/u);
  }
  assert.ok(layout.clickCandidates.some((candidate) => candidate.target.index === 4));
  assert.ok(layout.clickCandidates.some((candidate) => candidate.target.index === 3));
});

test('permission surface keeps rows inside the footer budget across sizes', () => {
  for (const width of [28, 29, 34, 42, 43, 49, 70, 71, 100, 120]) {
    for (const budget of [PERMISSION_SURFACE_MIN_ROWS, 7, 8, 9, 11, 14, 18, 24]) {
      for (const focusedIndex of [0, 2, 4]) {
        const layout = renderPermissionSurface(createSurface({focusedIndex}), width, budget, theme);
        const label = `${width}x${budget} focus=${focusedIndex}`;
        assert.ok(layout.lines.length <= budget, label);
        assert.ok(layout.lines.length >= 1, label);
        for (const line of layout.lines) {
          assert.ok(widthOf(line) <= safeRenderWidth(width), `${label} ${stripAnsi(line)}`);
        }
        assert.ok(layout.cursorRow >= 0 && layout.cursorRow < layout.lines.length, label);
        assert.ok(layout.cursorColumn >= 0 && layout.cursorColumn < Math.max(1, safeRenderWidth(width)), label);
      }
    }
  }
});

test('inline choice card ignores permission display fields but keeps the reader hint', () => {
  const options = createSurface().options;
  const bare = {
    kind: 'choice',
    title: 'PERMISSION',
    message: 'npm run typecheck',
    messageTitle: 'command',
    messageStyle: 'code',
    optionsTitle: 'action',
    options,
    focusedIndex: 0,
    keymap: 'confirm'
  };
  const withDisplayFields = {
    ...bare,
    messageMeta: '/demo/echo-tui',
    messageSyntax: 'shell'
  };

  // 展示字段只服务全宽面板：inline card 的可见输出必须与不带字段时完全一致。
  assert.deepEqual(renderChoiceSurface(withDisplayFields, 100).lines, renderChoiceSurface(bare, 100).lines);

  // 变体只额外带来阅读模式入口提示；普通 choice 不受影响。
  const variantLines = renderChoiceSurface({...withDisplayFields, variant: 'permission-surface'}, 100).lines;
  const bareLines = renderChoiceSurface(bare, 100).lines;
  assert.equal(variantLines.length, bareLines.length);
  assert.ok(variantLines.some((line) => line.includes('i 查看完整')));
  assert.ok(!bareLines.some((line) => line.includes('i 查看完整')));
});
