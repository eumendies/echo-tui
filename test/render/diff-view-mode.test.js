const test = require('node:test');
const assert = require('node:assert/strict');

const {stripAnsi} = require('../../src/render/layout');
const {renderDiffSurface} = require('../../src/render/footer/diff-surface/renderer');

function createSurface(text = 'old') {
  return {
    kind: 'diff',
    title: '/diff',
    source: {kind: 'git', label: 'Git workspace'},
    notices: [],
    selectedId: 'src/file.ts',
    files: [{
      path: 'src/file.ts',
      kind: 'modified',
      added: 1,
      removed: 1,
      hunks: [{
        oldStart: 1,
        newStart: 1,
        lines: [
          {kind: 'removed', text, oldLine: 1, newLine: null},
          {kind: 'added', text: 'new', oldLine: null, newLine: 1}
        ]
      }]
    }]
  };
}

function render(surface, width, diffView) {
  return renderDiffSurface(surface, width, 24, undefined, {focusedPane: 'content', scroll: 0, diffView});
}

test('the panel follows the diff view preference and keeps auto unchanged', () => {
  const auto = stripAnsi(render(createSurface(), 140, 'auto').lines.join('\n'));
  const unified = stripAnsi(render(createSurface(), 140, 'unified').lines.join('\n'));
  const split = stripAnsi(render(createSurface(), 140, 'split').lines.join('\n'));

  assert.match(auto, /1 │ - old/);
  assert.match(unified, /1 │ - old/);
  assert.match(split, /1 old .*│.*1 new/);

  // 极宽终端上 auto 与面板既有阈值一致：自动并排。
  assert.match(stripAnsi(render(createSurface(), 200, 'auto').lines.join('\n')), /1 old .*│.*1 new/);
});

test('the panel hint only lists the view switch when the detail can split', () => {
  const wide = stripAnsi(render(createSurface(), 140, 'auto').lines.join('\n'));
  const narrow = stripAnsi(render(createSurface(), 80, 'auto').lines.join('\n'));

  assert.match(wide, /v 视图/);
  assert.doesNotMatch(narrow, /v 视图/);
});
