const assert = require('node:assert/strict');
const test = require('node:test');

const {renderComposerSurface} = require('../../src/render/footer/composer-surface');
const {renderCommandSurface} = require('../../src/render/footer/command-surfaces');
const {renderChoiceSurface} = require('../../src/render/footer/choice-surface/renderer');
const {renderCopySurface} = require('../../src/render/footer/copy-surface/renderer');
const {renderDiffSurface} = require('../../src/render/footer/diff-surface/renderer');
const {renderFilePickerSurface} = require('../../src/render/footer/file-picker-surface');
const {renderResumeSurface} = require('../../src/render/footer/resume-surface/renderer');
const {constrainLayoutTail} = require('../../src/render/footer/window');
const {createComposer} = require('../../src/input/composer');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');

function assertPreviewRegion(layout, {list = true} = {}) {
  const region = layout.wheelCandidates.find(({pane}) => pane === 'secondary');
  assert.ok(region, 'right preview wheel region must exist');
  assert.equal(region.pane, 'secondary');
  assert.ok(region.rowStart < region.rowEnd && region.rowEnd < layout.lines.length - 2);
  assert.ok(region.columnEnd < displayWidth(layout.lines[region.rowStart]));
  for (let row = region.rowStart; row <= region.rowEnd; row += 1) {
    const line = stripAnsi(layout.lines[row]);
    assert.notEqual(line[region.columnStart - 1], '│');
    assert.notEqual(line[region.columnEnd - 1], '│');
  }
  assert.ok(layout.clickCandidates.every((hit) => hit.columnEnd < region.columnStart || hit.rowEnd < region.rowStart || hit.rowStart > region.rowEnd));
  // 有可选中项时左栏列表列同样发布滚轮区域，且与右栏区域不重叠。
  const listRegion = layout.wheelCandidates.find(({pane}) => pane === 'list');
  if (list) {
    assert.ok(listRegion, 'left list wheel region must exist');
    assert.ok(listRegion.columnEnd < region.columnStart);
  } else {
    assert.equal(listRegion, undefined, 'empty lists publish no list wheel region');
  }
}

test('slash, choice and select options retain click targets but never expose wheel regions', () => {
  const slash = renderComposerSurface(createComposer('/'), undefined, 60, {
    selectedIndex: 8, options: Array.from({length: 14}, (_, index) => ({label: `/command-${index}`}))
  }, 9);
  assert.equal(slash.wheelCandidates, undefined);
  assert.ok(slash.clickCandidates.length > 0);

  const choiceSurface = {
    kind: 'choice', title: '选择', optionsTitle: '答案', focusedIndex: 1,
    options: [{label: 'A', description: 'detail'}, {label: 'Other', inlineInput: {text: '', cursor: 0, placeholder: '输入'}}, {label: 'C'}]
  };
  for (const maxLines of [100, 8]) {
    const layout = renderChoiceSurface(choiceSurface, 70, maxLines);
    assert.equal(layout.wheelCandidates, undefined);
    assert.ok(layout.clickCandidates.some((hit) => hit.target.inlineInput));
  }

  const select = {kind: 'select', title: '/model', selectedIndex: 8, options: Array.from({length: 15}, (_, index) => ({label: `model-${index}`}))};
  for (const title of ['/model', '/mode']) {
    const layout = renderCommandSurface({...select, title}, 60, {maxLines: 7});
    assert.equal(layout.wheelCandidates, undefined);
    assert.ok(layout.clickCandidates.length > 0);
    assert.match(stripAnsi(layout.lines[1]), /更多/);
  }
  const effort = renderCommandSurface({kind: 'scale', title: '/effort', options: [], selectedIndex: 0}, 80, {maxLines: 10});
  assert.equal(effort.wheelCandidates, undefined);
  assert.equal(effort.clickCandidates, undefined);
});

test('four two-column surfaces project only the right preview body regardless of focus or click regions', () => {
  const resumeSurface = {kind: 'resume', action: 'restore', title: '/resume', sessions: [], selectedId: '', previewStatus: 'ready', previewRecords: [], emptyPreviewHint: '空'};
  const copySurface = {kind: 'copy', title: '/copy', selectedId: '', messages: [], selectedIds: []};
  const pickerSurface = {kind: 'file_picker', title: 'Paths', currentDir: '/tmp', selectedId: '', entries: [], selectedPaths: [], previewLines: [], previewMode: 'text', query: ''};
  const diffSurface = {kind: 'diff', title: '/diff', source: {kind: 'git', label: 'Git'}, files: [], selectedId: '', notices: []};
  for (const [layout, owner] of [
    [renderResumeSurface(resumeSurface, 80, 11), 'resume'],
    [renderCopySurface(copySurface, 80, 11), 'copy'],
    [renderFilePickerSurface(pickerSurface, 80, 11), 'file_picker']
  ]) {
    assert.deepEqual(layout.clickCandidates, []);
    assertPreviewRegion(layout, {list: false});
  }
  const diff = renderDiffSurface({...diffSurface, files: [{path: 'x', kind: 'modified', added: 1, removed: 0, hunks: []}]}, 80, 11);
  assertPreviewRegion(diff);
  const narrow = renderDiffSurface(diffSurface, 32, 9);
  // 窄屏没有左栏，也就不发布列表滚轮区域。
  assertPreviewRegion(narrow, {list: false});
  assert.equal(narrow.wheelCandidates.find(({pane}) => pane === 'secondary').columnStart, 3);
  for (const width of [3, 5, 8]) {
    for (const layout of [
      renderResumeSurface(resumeSurface, width, 9),
      renderCopySurface(copySurface, width, 9),
      renderFilePickerSurface(pickerSurface, width, 9),
      renderDiffSurface(diffSurface, width, 9)
    ]) {
      assert.ok((layout.wheelCandidates || []).every((region) => region.columnStart > 0 && region.columnEnd <= safeRenderWidth(width)));
    }
  }
});

test('resume keeps left session hit regions after the preview takes focus', () => {
  const layout = renderResumeSurface({
    kind: 'resume', action: 'restore', title: '/resume', selectedId: 'session-1',
    sessions: [{id: 'session-1', label: 'first'}, {id: 'session-2', label: 'second'}], previewStatus: 'ready', previewRecords: [], emptyPreviewHint: '空',
  }, 80, 11);
  assert.deepEqual(layout.clickCandidates.map((region) => region.target), [
    {kind: 'command_resume_session', id: 'session-1'},
    {kind: 'command_resume_session', id: 'session-2'}
  ]);
  assertPreviewRegion(layout);
  assert.ok(layout.clickCandidates.every((region) => region.columnEnd < layout.wheelCandidates.find(({pane}) => pane === 'secondary').columnStart));
});

test('query, notice and loading rows shift only the visible right preview body', () => {
  const picker = renderFilePickerSurface({
    kind: 'file_picker', title: 'Paths', currentDir: '/tmp', selectedId: '',
    entries: [], selectedPaths: [], previewLines: [], previewMode: 'text',
    query: 'filtered', notice: '无匹配'
  }, 80, 10);
  assert.deepEqual(picker.wheelCandidates.map(({rowStart, rowEnd}) => [rowStart, rowEnd]), [[4, 6]]);
  assert.ok(picker.wheelCandidates[0].rowEnd < picker.lines.length - 3);

  const resume = renderResumeSurface({
    kind: 'resume', action: 'restore', title: '/resume', sessions: [], selectedId: '',
    previewStatus: 'loading', previewRecords: [], notice: '读取中'
  }, 80, 10);
  assert.deepEqual(resume.clickCandidates, []);
  assert.deepEqual(resume.wheelCandidates.map(({rowStart, rowEnd}) => [rowStart, rowEnd]), [[4, 6]]);
  assert.ok(resume.wheelCandidates[0].rowEnd < resume.lines.length - 3);
});

test('tail clipping intersects right preview wheel regions without expanding click hit regions', () => {
  const layout = constrainLayoutTail({
    lines: Array.from({length: 9}, (_, index) => `line ${index}`), cursorRow: 8, cursorColumn: 0, showCursor: false,
    wheelCandidates: [{owner: 'resume', pane: 'secondary', rowStart: 1, rowEnd: 6, columnStart: 16, columnEnd: 30}],
    clickCandidates: [{owner: 'resume', target: {kind: 'command_resume_session', id: 'session-2'}, rowStart: 1, rowEnd: 6, columnStart: 3, columnEnd: 12}]
  }, 5);
  assert.deepEqual(layout.wheelCandidates.map(({rowStart, rowEnd}) => [rowStart, rowEnd]), [[0, 2]]);
  assert.deepEqual(layout.clickCandidates, []);
});
