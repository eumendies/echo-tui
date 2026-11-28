const assert = require('node:assert/strict');
const test = require('node:test');

const {renderCommandSurface} = require('../../src/render/footer/command-surfaces');
const {renderCopySurface} = require('../../src/render/footer/copy-surface/renderer');
const {renderDiffSurface} = require('../../src/render/footer/diff-surface/renderer');
const {renderResumeSurface} = require('../../src/render/footer/resume-surface/renderer');
const {displayWidth, stripAnsi} = require('../../src/render/layout');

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
