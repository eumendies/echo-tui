const assert = require('node:assert/strict');
const test = require('node:test');

const {renderCommandSurface} = require('../../src/render/footer/command-surfaces');
const {renderCopySurface} = require('../../src/render/footer/copy-surface/renderer');
const {renderDiffSurface} = require('../../src/render/footer/diff-surface/renderer');
const {renderResumeSurface} = require('../../src/render/footer/resume-surface/renderer');
const {displayWidth, stripAnsi} = require('../../src/render/layout');
const {colorBackground, hoverSurfaceBackground, resolveFooterTheme} = require('../../src/render/colors');
const {createPointerRegionKey} = require('../../src/render/pointer-frame');

function createSessions(count) {
  return Array.from({length: count}, (_value, index) => ({id: `session-${index}`, label: `session ${index}`}));
}

function createFiles(count) {
  return Array.from({length: count}, (_value, index) => ({
    path: `file-${index}.ts`,
    kind: 'modified',
    added: index + 1,
    removed: index,
    hunks: []
  }));
}

function assertHitRegionsFollowRenderedList(layout, labelForTarget) {
  for (const region of layout.clickCandidates || []) {
    const line = stripAnsi(layout.lines[region.rowStart]);
    const firstBar = line.indexOf('│');
    const middleBar = line.indexOf('│', firstBar + 1);
    assert.equal(region.rowEnd, region.rowStart);
    assert.equal(region.columnStart, displayWidth(line.slice(0, firstBar)) + displayWidth('│ ') + 1);
    assert.equal(region.columnEnd, displayWidth(line.slice(0, middleBar)) - 1);
    assert.match(line.slice(firstBar, middleBar), labelForTarget(region.target));
    assert.doesNotMatch(line.slice(firstBar, middleBar), /更多/);
  }
}

test('command select hit regions retain absolute option indexes and omit more rows', () => {
  const layout = renderCommandSurface({
    kind: 'select',
    title: '/model',
    options: Array.from({length: 8}, (_value, index) => ({label: `model-${index}`})),
    selectedIndex: 5,
  }, 60, {maxLines: 5});

  assert.equal(layout.clickCandidates.length, 1);
  assert.deepEqual(layout.clickCandidates.map((region) => region.target), [
    {kind: 'command_select_option', index: 5}
  ]);
  assert.equal(layout.clickCandidates.every((region) => region.rowStart === region.rowEnd), true);
});

test('command panels declare highlight hover and paint only the hovered row', () => {
  const owner = 'command-session';
  const surface = {
    kind: 'resume',
    action: 'restore',
    title: '/resume',
    sessions: [{id: 's1', label: 'first', group: '今天'}, {id: 's2', label: 'second', group: '今天'}],
    selectedId: 's1',
    previewStatus: 'ready',
    previewRecords: [],
    emptyPreviewHint: '空'
  };
  const view = {focusedPane: 'list', scroll: 0};
  const keyFor = (id) => createPointerRegionKey({
    owner,
    kind: 'click',
    target: {kind: 'command', target: {kind: 'command_resume_session', id}}
  });
  const base = renderResumeSurface(surface, 80, 12, undefined, view);

  // 面板的列表行与页面一样声明 highlight：hover 只做视觉，目标只带实体 ID。
  assert.equal(base.hover, 'highlight');
  assert.deepEqual(base.clickCandidates.map((region) => region.target), [
    {kind: 'command_resume_session', id: 's1'},
    {kind: 'command_resume_session', id: 's2'}
  ]);

  const hovered = renderResumeSurface(surface, 80, 12, undefined, view, {owner, hoveredRegionId: keyFor('s2')});
  const changed = base.lines.flatMap((line, index) => line === hovered.lines[index] ? [] : [index]);

  assert.equal(changed.length, 1, 'hover must repaint exactly one row');
  assert.equal(stripAnsi(hovered.lines[changed[0]]), stripAnsi(base.lines[changed[0]]), 'hover must keep the text');
  assert.ok(hovered.lines[changed[0]].includes('\x1b[48;2;'), 'hover must add the shared background band');

  // 悬停当前选中行不改变样式，选中视觉优先。
  const onSelected = renderResumeSurface(surface, 80, 12, undefined, view, {owner, hoveredRegionId: keyFor('s1')});
  assert.deepEqual(onSelected.lines, base.lines);
});

test('diff panel keeps the selected row styling when hovered from the detail pane', () => {
  const owner = 'command-session';
  const files = [
    {path: 'a.ts', kind: 'modified', added: 1, removed: 1, hunks: []},
    {path: 'b.ts', kind: 'added', added: 2, removed: 0, hunks: []}
  ];
  const surface = {kind: 'diff', title: '/diff', source: {kind: 'history', label: 'history'}, notices: [], files, selectedId: 'a.ts'};
  const view = {focusedPane: 'content', scroll: 0};
  const base = renderDiffSurface(surface, 100, 20, undefined, view);
  const key = createPointerRegionKey({
    owner,
    kind: 'click',
    target: {kind: 'command', target: {kind: 'command_diff_file', id: 'a.ts'}}
  });

  // 详情栏有焦点时，悬停当前文件不得用 hover 底色覆盖选中样式。
  const hovered = renderDiffSurface(surface, 100, 20, undefined, view, {owner, hoveredRegionId: key});
  assert.deepEqual(hovered.lines, base.lines);

  // 悬停其他文件仍只铺一层底色。
  const otherKey = createPointerRegionKey({
    owner,
    kind: 'click',
    target: {kind: 'command', target: {kind: 'command_diff_file', id: 'b.ts'}}
  });
  const other = renderDiffSurface(surface, 100, 20, undefined, view, {owner, hoveredRegionId: otherKey});
  const changed = base.lines.flatMap((line, index) => line === other.lines[index] ? [] : [index]);
  assert.equal(changed.length, 1);
  assert.ok(other.lines[changed[0]].includes('\x1b[48;2;'));
});

test('scale surfaces remain keyboard-only without hit regions', () => {
  const layout = renderCommandSurface({
    kind: 'scale',
    title: '/effort',
    leftLabel: 'low',
    rightLabel: 'high',
    options: [{label: 'low'}, {label: 'high'}],
    selectedIndex: 0,
  }, 80, {maxLines: 9});

  assert.deepEqual(layout.clickCandidates || [], []);
});

test('resume hit regions cover only visible list rows regardless of focus', () => {
  const surface = {
    kind: 'resume',
    action: 'restore',
    title: '/resume',
    sessions: createSessions(12),
    selectedId: 'session-8',
    previewStatus: 'ready',
    previewRecords: [],
    emptyPreviewHint: 'empty',
  };
  const layout = renderResumeSurface(surface, 80, 12);

  assert.equal(layout.clickCandidates.length > 0, true);
  assert.equal(layout.clickCandidates.every((region) => region.target.kind === 'command_resume_session'), true);
  assert.equal(layout.clickCandidates.every((region) => region.columnEnd < 40), true);
  assert.equal(layout.clickCandidates.some((region) => region.target.id === 'session-8'), true);

  const previewLayout = renderResumeSurface(surface, 80, 12, undefined, {focusedPane: 'content', scroll: 0});
  assert.deepEqual(previewLayout.clickCandidates, layout.clickCandidates);
});

test('copy and diff hit regions stay in the visible left list column', () => {
  const copyLayout = renderCopySurface({
    kind: 'copy',
    title: '/copy',
    selectedId: 'message-7',
    selectedIds: [],
    messages: Array.from({length: 12}, (_value, index) => ({id: `message-${index}`, role: 'assistant', text: `message ${index}`, selected: false})),
  }, 80, 10);
  const diffLayout = renderDiffSurface({
    kind: 'diff',
    title: '/diff',
    source: {kind: 'history', label: 'history'},
    notices: [],
    selectedId: 'file-7.ts',
    files: createFiles(12)
  }, 80, 10);

  assert.equal(copyLayout.clickCandidates.length > 0, true);
  assert.equal(copyLayout.clickCandidates.every((region) => region.target.kind === 'command_copy_message' && region.columnEnd < 40), true);
  assert.equal(copyLayout.clickCandidates.some((region) => region.target.id === 'message-7'), true);
  assert.equal(diffLayout.clickCandidates.length > 0, true);
  assert.equal(diffLayout.clickCandidates.every((region) => region.target.kind === 'command_diff_file' && region.columnEnd < 40), true);
  assert.equal(diffLayout.clickCandidates.some((region) => region.target.id === 'file-7.ts'), true);
});

test('two-column hit regions follow the drawn list rows across width, height and notices', () => {
  for (const width of [48, 80]) {
    for (const height of [8, 12]) {
      const resume = renderResumeSurface({
        kind: 'resume', action: 'restore', title: '/resume', sessions: createSessions(15),
        selectedId: 'session-8', previewStatus: 'ready', previewRecords: [],
        emptyPreviewHint: 'empty', notice: 'notice'
      }, width, height);
      const copy = renderCopySurface({
        kind: 'copy', title: '/copy', selectedId: 'message-8', selectedIds: [],
        messages: Array.from({length: 15}, (_value, index) => ({id: `message-${index}`, role: 'user', text: `message-${index}`, selected: false})),
      }, width, height);
      const diff = renderDiffSurface({
        kind: 'diff', title: '/diff', source: {kind: 'history', label: 'history'},
        notices: ['notice'], selectedId: 'file-8.ts',
        files: createFiles(15)
      }, width, height);

      assertHitRegionsFollowRenderedList(resume, (target) => new RegExp(`session ${target.id.slice(8)}(?!\\d)`));
      // 左栏文本会被截断到安全宽度，因此按角色前缀而非完整文本匹配。
      assertHitRegionsFollowRenderedList(copy, () => /User/);
      assertHitRegionsFollowRenderedList(diff, (target) => { const index = Number(target.id.slice(5, -3)); return new RegExp(`\\+${index + 1} -${index}(?!\\d)`); });
      assert.equal(resume.clickCandidates.some((region) => region.target.id === 'session-8'), true);
      assert.equal(copy.clickCandidates.some((region) => region.target.id === 'message-8'), true);
      assert.equal(diff.clickCandidates.some((region) => region.target.id === 'file-8.ts'), true);
      for (const layout of [resume, copy, diff]) {
        assert.equal(layout.clickCandidates.every((region) => region.rowStart < layout.lines.length), true);
        assert.equal(layout.clickCandidates.every((region) => !stripAnsi(layout.lines[region.rowStart]).includes('↓') && !stripAnsi(layout.lines[region.rowStart]).includes('↑')), true);
      }
    }
  }
});

test('two-column empty and narrow detail-only panels have no executable list regions', () => {
  const resume = renderResumeSurface({
    kind: 'resume', action: 'restore', title: '/resume', sessions: [], selectedId: '',
    previewStatus: 'ready', previewRecords: [], emptyPreviewHint: 'empty'
  }, 48, 8);
  const copy = renderCopySurface({kind: 'copy', title: '/copy', messages: [], selectedId: '', selectedIds: []}, 48, 8);
  const diff = renderDiffSurface({kind: 'diff', title: '/diff', source: {kind: 'history', label: 'history'}, notices: [], files: createFiles(3), selectedId: 'file-0.ts'}, 32, 8);

  assert.deepEqual(resume.clickCandidates, []);
  assert.deepEqual(copy.clickCandidates, []);
  assert.deepEqual(diff.clickCandidates, []);
});

test('choice tabs declare highlight hover and tint only the hovered tab text', () => {
  const surface = {
    kind: 'choice',
    title: 'Question 1/2',
    message: '这次先交付什么范围？',
    messageTitle: 'question',
    optionsTitle: '答案',
    options: [{label: 'A'}, {label: 'B'}],
    focusedIndex: 0,
    tabs: [{label: 'Q1', status: 'complete'}, {label: 'Q2'}, {label: '提交'}],
    activeTabIndex: 0,
    keymap: 'submit'
  };
  const owner = 'user-question';
  const key = (index) => createPointerRegionKey({owner, kind: 'click', target: {kind: 'command', target: {kind: 'choice_tab', index}}});
  const plain = renderCommandSurface(surface, 70, {maxLines: 20});
  const hovered = renderCommandSurface(surface, 70, {
    maxLines: 20,
    owner,
    hoveredRegionId: key(1)
  });

  // tab 只做视觉，选项沿用 select：两者的语义在同一张卡片里分开。
  const tabHover = (layout) => (layout.clickCandidates || []).filter((region) => region.target.kind === 'choice_tab').map((region) => region.hover);
  const optionHover = (layout) => (layout.clickCandidates || []).filter((region) => region.target.kind === 'choice_option').map((region) => region.hover);
  assert.deepEqual(tabHover(plain), ['highlight', 'highlight', 'highlight']);
  assert.equal(optionHover(plain).every((value) => value === undefined), true);

  // 悬停不改变可见文本，只给被悬停的 tab 片段加底色。
  const tabRow = (layout) => layout.lines.find((line) => stripAnsi(line).includes('Q1'));
  assert.equal(stripAnsi(tabRow(hovered)), stripAnsi(tabRow(plain)));
  const hoverPaint = colorBackground(hoverSurfaceBackground(resolveFooterTheme(undefined)), 'x');
  const hoverBackground = hoverPaint.slice(0, hoverPaint.indexOf('x'));
  assert.equal(tabRow(plain).includes(hoverBackground), false);
  assert.equal(tabRow(hovered).split(hoverBackground).length - 1, 1);

  // 悬停当前 tab 不叠加底色：强调色仍是唯一的活动标识。
  const onActive = renderCommandSurface(surface, 70, {maxLines: 20, owner, hoveredRegionId: key(0)});
  assert.equal(tabRow(onActive).includes(hoverBackground), false);
});
