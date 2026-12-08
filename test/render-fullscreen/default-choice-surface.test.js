const test = require('node:test');
const assert = require('node:assert/strict');

const {createComposer} = require('../../src/input/composer');
const {createTuiTheme} = require('../../src/config/theme-config');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');
const {renderDefaultChoiceSurface} = require('../../src/render-fullscreen/footer/choice-surface/default');
const {MIN_TRANSCRIPT_ROWS, renderFullscreenFrameLayout} = require('../../src/render-fullscreen/frame-layout');

const theme = createTuiTheme({});

function createUpdateSurface(overrides = {}) {
  return {
    kind: 'choice',
    title: '更新可用',
    message: '发现新版本 v1.6.0（当前 v1.5.8）。',
    messageTitle: '版本',
    optionsTitle: '操作',
    options: [
      {label: '立即更新', description: '退出 TUI，运行 npm install -g 并自动重启'},
      {label: '稍后提醒', description: '本次会话不再提示，下次启动仍会检查'},
      {label: '忽略此版本', description: '不再提示 v1.6.0；出现更高版本时恢复提示'}
    ],
    focusedIndex: 1,
    keymap: 'snooze',
    ...overrides
  };
}

function createMcpSurface(overrides = {}) {
  return {
    kind: 'choice',
    title: '/weather:forecast',
    message: '城市名，例如 Beijing',
    messageTitle: '参数 city（必填）',
    optionsTitle: '待填写参数',
    options: [{
      label: 'city',
      selected: true,
      inlineInput: {cursor: 3, placeholder: '输入参数值后回车', text: '北京'}
    }],
    focusedIndex: 0,
    keymap: 'prompt-input',
    ...overrides
  };
}

function createState(surface, overrides = {}) {
  return {
    composer: createComposer(''),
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

const plain = (layout) => layout.lines.map(stripAnsi);
const widthOf = (line) => displayWidth(stripAnsi(line));

test('default choice is full-width, borderless, and keeps transcript rows', () => {
  const layout = renderFullscreenFrameLayout(createState(createUpdateSurface()));
  const text = plain(layout.footer).join('\n');

  assert.ok(layout.windowRows >= MIN_TRANSCRIPT_ROWS);
  assert.equal(layout.tabBarLines.length + layout.windowRows + layout.footer.lines.length, 24);
  assert.equal(layout.overlay, undefined);
  assert.ok(layout.footer.lines.length <= layout.rows - MIN_TRANSCRIPT_ROWS);
  assert.doesNotMatch(text, /╭|╰|│|── 版本|── 操作/u);
  for (const line of layout.footer.lines) {
    assert.ok(widthOf(line) <= safeRenderWidth(80), line);
  }
});

test('default choice projects heading, body section and option descriptions', () => {
  const layout = renderDefaultChoiceSurface(createUpdateSurface(), 100, 16, theme);
  const lines = plain(layout);

  assert.equal(lines[0].trim(), '');
  assert.match(lines[1], /^ {2}更新可用/u);
  assert.match(lines[2], /^ {2}版本/u);
  assert.match(lines[3], /^ {2,}发现新版本 v1\.6\.0（当前 v1\.5\.8）。/u);
  assert.match(lines.join('\n'), /▌ ● 稍后提醒/u);
  assert.match(lines.join('\n'), /本次会话不再提示，下次启动仍会检查/u);
  assert.match(lines.join('\n'), /○ 立即更新/u);
  assert.match(lines.join('\n'), /↑\/↓ 移动 · Enter 确认 · Esc 稍后提醒/u);

  const selectedRow = lines.findIndex((line) => line.includes('稍后提醒'));
  assert.ok(selectedRow >= 0);
  assert.equal(lines.slice(0, selectedRow).filter((line) => line.includes('本次会话不再提示')).length, 0);
  assert.ok(lines[selectedRow + 1].includes('本次会话不再提示'));
});

test('default choice keeps inline input on the label row when wide', () => {
  const layout = renderDefaultChoiceSurface(createMcpSurface(), 100, 12, theme);
  const lines = plain(layout);
  const row = lines.findIndex((line) => line.includes('▌ ● city'));

  assert.ok(row >= 0);
  assert.ok(lines[row].includes('北京'));
  assert.equal(lines.some((line) => line.includes('›')), false);
  assert.equal(layout.showCursor, true);
  assert.equal(layout.cursorRow, row);
  // 光标列是显示列：中文占两列，不能用 indexOf 的字符下标推算。
  assert.equal(
    layout.cursorColumn,
    displayWidth(lines[row].slice(0, lines[row].indexOf('北京'))) + displayWidth('北京')
  );

  const placeholder = renderDefaultChoiceSurface(createMcpSurface({
    options: [{label: 'city', selected: true, inlineInput: {cursor: 0, placeholder: '输入参数值后回车', text: ''}}]
  }), 100, 12, theme);
  assert.match(plain(placeholder).join('\n'), /输入参数值后回车/u);
});

test('default choice stacks inline input when narrow and keeps the cursor visible', () => {
  // 长参数名才能在非极小宽度下触发堆叠阈值；短 label 在 28 列以上仍可同行。
  const layout = renderDefaultChoiceSurface(createMcpSurface({
    options: [{
      label: 'parameter_name',
      selected: true,
      inlineInput: {cursor: 2, placeholder: '输入参数值后回车', text: '北京'}
    }]
  }), 29, 12, theme);
  const lines = plain(layout);
  const row = lines.findIndex((line) => line.includes('▌ ● parameter_name'));

  assert.ok(row >= 0);
  assert.ok(lines[row + 1].includes('› 北京'));
  assert.equal(layout.showCursor, true);
  assert.equal(layout.cursorRow, row + 1);
  assert.equal(
    layout.cursorColumn,
    displayWidth(lines[row + 1].slice(0, lines[row + 1].indexOf('北京'))) + displayWidth('北京')
  );
  for (const line of layout.lines) {
    assert.ok(widthOf(line) <= safeRenderWidth(29), line);
  }
});

test('default choice truncates long body and annotates remaining rows', () => {
  const body = Array.from({length: 20}, (_value, index) => `说明行 ${index + 1}`).join('\n');
  const layout = renderDefaultChoiceSurface(createUpdateSurface({message: body}), 80, 12, theme);
  const text = plain(layout).join('\n');

  assert.match(text, /说明行 1/u);
  assert.doesNotMatch(text, /说明行 20/u);
  assert.match(text, /还有 \d+ 行/u);
  assert.match(text, /稍后提醒/u);
  assert.ok(layout.lines.length <= 12);
});

test('default choice windows options around the focused item', () => {
  const options = Array.from({length: 10}, (_value, index) => ({
    label: `选项 ${index + 1}`,
    description: `说明 ${index + 1}`
  }));
  const layout = renderDefaultChoiceSurface(createUpdateSurface({options, focusedIndex: 7}), 80, 11, theme);
  const text = plain(layout).join('\n');

  assert.match(text, /▌ ● 选项 8/u);
  assert.match(text, /说明 8/u);
  assert.doesNotMatch(text, /选项 1(?!\d)/u);
  assert.ok(layout.lines.length <= 11);

  const order = plain(layout)
    .map((line) => /选项 (\d+)/u.exec(line))
    .filter(Boolean)
    .map((match) => Number(match[1]));
  assert.deepEqual(order, [...order].sort((left, right) => left - right));
});

test('default choice degrades to a single hint on tiny terminals', () => {
  for (const [width, budget] of [[24, 24], [80, 5]]) {
    const layout = renderDefaultChoiceSurface(createUpdateSurface(), width, budget, theme);
    assert.equal(layout.lines.length, 1, `${width}x${budget}`);
    assert.match(plain(layout)[0], /窗口太小 · Esc 取消/u);
    assert.equal(layout.showCursor, false);
  }
});

test('default choice keeps rows and click candidates inside the budget across sizes', () => {
  for (const width of [28, 29, 34, 42, 60, 80, 120]) {
    for (const budget of [6, 7, 8, 10, 12, 16, 24]) {
      for (const focusedIndex of [0, 1, 2, 7]) {
        const options = Array.from({length: 8}, (_value, index) => ({
          label: `选项 ${index + 1}`,
          description: `说明 ${index + 1}`
        }));
        const layout = renderDefaultChoiceSurface(createUpdateSurface({options, focusedIndex}), width, budget, theme);
        const label = `${width}x${budget} focus=${focusedIndex}`;

        assert.ok(layout.lines.length <= budget, label);
        for (const line of layout.lines) {
          assert.ok(widthOf(line) <= safeRenderWidth(width), `${label} ${stripAnsi(line)}`);
        }
        assert.ok(layout.cursorRow >= 0 && layout.cursorRow < layout.lines.length, label);
        assert.ok(layout.cursorColumn >= 0 && layout.cursorColumn < Math.max(1, safeRenderWidth(width)), label);
        for (const candidate of layout.clickCandidates || []) {
          assert.ok(candidate.rowStart >= 0 && candidate.rowEnd < layout.lines.length, label);
        }
      }
    }
  }
});

test('default choice honors explicit selection and multi-select markers', () => {
  const single = renderDefaultChoiceSurface(createUpdateSurface({
    options: [{label: '甲', selected: true}, {label: '乙', selected: false}],
    focusedIndex: 1
  }), 80, 10, theme);
  const singleText = plain(single).join('\n');
  assert.match(singleText, /▌ ○ 乙/u);
  assert.match(singleText, /● 甲/u);

  const multi = renderDefaultChoiceSurface(createUpdateSurface({
    selectionMode: 'multiple',
    options: [{label: '甲', checked: true}, {label: '乙', checked: false}],
    focusedIndex: 1
  }), 80, 10, theme);
  const multiText = plain(multi).join('\n');
  assert.match(multiText, /▌ \[ \] 乙/u);
  assert.match(multiText, /\[x\] 甲/u);
});

test('default choice publishes tab and option click candidates', () => {
  const layout = renderDefaultChoiceSurface(createUpdateSurface({
    tabs: [{label: 'A', status: 'complete'}, {label: 'B', status: 'missing'}],
    activeTabIndex: 1
  }), 80, 12, theme);
  const kinds = layout.clickCandidates.map((candidate) => candidate.target.kind);

  assert.ok(kinds.includes('choice_tab'));
  assert.ok(kinds.includes('choice_option'));
  assert.match(plain(layout).join('\n'), /A ✓  B/u);
  for (const candidate of layout.clickCandidates) {
    assert.ok(candidate.rowStart >= 0 && candidate.rowEnd < layout.lines.length);
  }
});

test('default choice keeps the version body visible when the terminal grows by one row', () => {
  // 回归：footer 预算 9 行时曾因选项占满预算而整行丢掉版本说明。
  const layout = renderFullscreenFrameLayout(createState(createUpdateSurface(), {rows: 13}));
  const text = plain(layout.footer).join('\n');

  assert.match(text, /发现新版本 v1\.6\.0/u);
  assert.match(text, /版本：发现新版本/u);
  assert.match(text, /立即更新/u);
  assert.match(text, /稍后提醒/u);
  assert.match(text, /忽略此版本/u);
  assert.ok(layout.footer.lines.length <= 13 - MIN_TRANSCRIPT_ROWS);
  assert.ok(layout.windowRows >= MIN_TRANSCRIPT_ROWS);
});

test('default choice reserves room for the truncation marker on near-full lines', () => {
  const longLine = 'X'.repeat(300);
  const layout = renderDefaultChoiceSurface(createUpdateSurface({message: longLine}), 80, 8, theme);
  const text = plain(layout).join('\n');

  assert.match(text, /还有 \d+ 行/u);
  for (const line of layout.lines) {
    assert.ok(widthOf(line) <= safeRenderWidth(80), line);
  }
});

test('default choice grows option descriptions with the available budget', () => {
  // 长度足够在 80 列内折成多行，矮预算必须截断、充足预算才能完整显示。
  const description = 'D'.repeat(600);
  const surface = createUpdateSurface({options: [{label: '焦点', description}], focusedIndex: 0});
  const compact = renderDefaultChoiceSurface(surface, 80, 10, theme);
  const roomy = renderDefaultChoiceSurface(surface, 80, 20, theme);
  const descriptionRows = (layout) => plain(layout).filter((line) => line.includes('DDD')).length;

  assert.ok(descriptionRows(roomy) > descriptionRows(compact));
  assert.ok(descriptionRows(roomy) >= 6);
});

test('default choice shows the options section title only when the budget allows', () => {
  const roomy = renderDefaultChoiceSurface(createMcpSurface(), 80, 12, theme);
  assert.match(plain(roomy).join('\n'), /待填写参数/u);

  const compact = renderDefaultChoiceSurface(createUpdateSurface(), 80, 9, theme);
  const compactText = plain(compact).join('\n');
  assert.doesNotMatch(compactText, /^ {2}操作$/mu);
  assert.match(compactText, /版本：发现新版本/u);
});

test('default choice computes inline input cursor with the real focus bar width', () => {
  for (const focusBar of ['▌', '界']) {
    const focusTheme = createTuiTheme({footer: {focusBar}});
    const surface = createMcpSurface({
      options: [{label: 'city', selected: true, inlineInput: {cursor: 3, placeholder: '', text: 'abc'}}]
    });
    const layout = renderDefaultChoiceSurface(surface, 80, 12, focusTheme);
    const line = plain(layout)[layout.cursorRow];

    assert.equal(layout.showCursor, true, focusBar);
    assert.equal(
      layout.cursorColumn,
      displayWidth(line.slice(0, line.indexOf('abc') + 3)),
      focusBar
    );
  }
});
