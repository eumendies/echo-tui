const test = require('node:test');
const assert = require('node:assert/strict');

const ansi = require('../../src/terminal/ansi');
const { createFramePaintState, paintFrame, resetFramePaintState } = require('../../src/render-fullscreen/screen-painter');

test('frame painter writes exactly rows lines and repositions the cursor', () => {
  const state = createFramePaintState(4);
  const sequence = paintFrame(state, ['a', 'b', 'c', 'd'], { row: 1, column: 2, visible: true });

  assert.ok(sequence.startsWith(ansi.hideCursor() + ansi.cursorTo(1, 1)));
  assert.equal((sequence.match(/\x1b\[K/g) || []).length, 4);
  assert.ok(sequence.includes('a'));
  assert.ok(sequence.endsWith(ansi.showCursor()));
  // 光标绝对定位到第 2 行第 3 列。
  assert.ok(sequence.includes(ansi.cursorTo(2, 3)));
});

test('frame painter positions every written row absolutely', () => {
  const state = createFramePaintState(3);
  const sequence = paintFrame(state, ['longer-first-row', 'b', 'c'], { row: 0, column: 0, visible: false });

  // 每行靠近绝对定位写入；这样即使某行实际宽度超出屏幕，也不会把后续行整体下推。
  for (const [index, line] of ['longer-first-row', 'b', 'c'].entries()) {
    const pattern = new RegExp(`${ansi.cursorTo(index + 1, 1).replace('[', '\\[')}${ansi.reset().replace('[', '\\[')}${line}`);
    assert.ok(pattern.test(sequence), `row "${line}" is not absolutely positioned: ${JSON.stringify(sequence)}`);
  }
  // 行间不再依赖相对光标移动。
  assert.equal(sequence.includes(ansi.cursorDown(1)), false);
  assert.equal(sequence.split(ansi.carriageReturn()).length - 1, 0);
});

test('frame painter skips unchanged rows and produces no write for an identical frame', () => {
  const state = createFramePaintState(3);
  const lines = ['a', 'b', 'c'];
  paintFrame(state, lines, { row: 2, column: 0, visible: true });

  assert.equal(paintFrame(state, lines, { row: 2, column: 0, visible: true }), '');

  const sequence = paintFrame(state, ['a', 'x', 'c'], { row: 2, column: 0, visible: true });
  // 只有一行变化：一次行尾清理，且不重新写 a/c。
  assert.equal((sequence.match(/\x1b\[K/g) || []).length, 1);
  assert.equal(sequence.includes('a\x1b[K'), false);
  assert.equal(sequence.includes('c\x1b[K'), false);
  assert.ok(sequence.includes('x'));
});

test('frame painter clears stale content on full repaint', () => {
  const state = createFramePaintState(2);
  paintFrame(state, ['old', 'old'], { row: 0, column: 0, visible: false });

  const sequence = paintFrame(state, ['new', 'new'], { row: 0, column: 0, visible: false }, { full: true });
  assert.equal((sequence.match(/\x1b\[K/g) || []).length, 2);
  assert.equal(sequence.includes('old'), false);
});

test('frame painter moves the cursor without rewriting content when only the caret moves', () => {
  const state = createFramePaintState(3);
  paintFrame(state, ['a', 'b', 'c'], { row: 0, column: 0, visible: true });

  const sequence = paintFrame(state, ['a', 'b', 'c'], { row: 1, column: 4, visible: true });
  assert.equal(sequence.includes('\x1b[K'), false);
  assert.equal(sequence, ansi.cursorTo(2, 5));
});

test('frame painter resets its memory for the next destructive replay', () => {
  const state = createFramePaintState(2);
  paintFrame(state, ['a', 'b'], { row: 0, column: 0, visible: false });
  resetFramePaintState(state);

  assert.deepEqual(state.lines, ['', '']);
  const sequence = paintFrame(state, ['a', 'b'], { row: 0, column: 0, visible: false });
  assert.equal((sequence.match(/\x1b\[K/g) || []).length, 2);
});
