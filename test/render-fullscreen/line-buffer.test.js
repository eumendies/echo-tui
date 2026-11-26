const test = require('node:test');
const assert = require('node:assert/strict');

const {
  appendContent,
  appendLines,
  createLineBuffer,
  getBufferLineCount,
  getBufferWindowWithIndex,
  replaceBuffer,
  resolveLineBufferLimit,
  setBufferLimit,
  takeConversationTailWithIndex
} = require('../../src/render-fullscreen/transcript/line-buffer');

test('line buffer appends projected content by physical line and drops the trailing boundary newline', () => {
  const buffer = createLineBuffer(100);
  appendContent(buffer, 'a\nb\n');
  appendContent(buffer, 'c\n');

  assert.equal(getBufferLineCount(buffer), 3);
  assert.deepEqual(buffer.lines, ['a', 'b', 'c']);
});

test('line buffer keeps intentional blank lines inside content', () => {
  const buffer = createLineBuffer(100);
  appendContent(buffer, 'head\n\nbody\n');

  assert.deepEqual(buffer.lines, ['head', '', 'body']);
  appendContent(buffer, '');
  assert.equal(getBufferLineCount(buffer), 3);
});

test('line buffer trims the earliest lines and reports appended and trimmed counts', () => {
  const buffer = createLineBuffer(3);
  appendLines(buffer, ['1', '2']);
  const result = appendLines(buffer, ['3', '4', '5']);

  assert.deepEqual(buffer.lines, ['3', '4', '5']);
  // 缓冲满时净变化为 0，但实际追加了 3 行；回看补偿必须用后者。
  assert.deepEqual(result, {added: 3, trimmed: 2});
});

test('window slice is anchored to the tail and reports the buffer position of every row', () => {
  const buffer = createLineBuffer(100);
  appendLines(buffer, ['1', '2', '3', '4', '5']);

  assert.deepEqual(getBufferWindowWithIndex(buffer, 2), {lines: ['4', '5'], firstIndex: 3, committedCount: 2});
  assert.deepEqual(getBufferWindowWithIndex(buffer, 2, 2), {lines: ['2', '3'], firstIndex: 1, committedCount: 2});
  // 偏移超过内容时从首行开始，不产生负索引。
  assert.deepEqual(getBufferWindowWithIndex(buffer, 2, 99), {lines: ['1', '2'], firstIndex: 0, committedCount: 2});
  // 空窗口没有可选行，下标停在缓冲尾部，避免调用方映射出 -1。
  assert.deepEqual(getBufferWindowWithIndex(buffer, 0), {lines: [], firstIndex: 5, committedCount: 0});
});

test('conversation tail marks which window rows are committed and therefore selectable', () => {
  assert.deepEqual(
    takeConversationTailWithIndex(['a', 'b', 'c'], ['p'], 2),
    {lines: ['c', 'p'], firstIndex: 2, committedCount: 1}
  );
  // pending 占满窗口时窗口内没有已提交行，选区不能落在任何一行上。
  assert.deepEqual(
    takeConversationTailWithIndex(['a'], ['p', 'q'], 2),
    {lines: ['p', 'q'], firstIndex: 1, committedCount: 0}
  );
});

test('line buffer rebuild applies the limit and can shrink it without a rebuild', () => {
  const buffer = createLineBuffer(5);
  replaceBuffer(buffer, ['1', '2', '3', '4', '5', '6']);
  assert.deepEqual(buffer.lines, ['2', '3', '4', '5', '6']);

  appendLines(buffer, ['7']);
  setBufferLimit(buffer, 3);
  assert.deepEqual(buffer.lines, ['5', '6', '7']);
});

test('line buffer limit follows the history budget with a hard ceiling', () => {
  assert.equal(resolveLineBufferLimit(0), 20000);
  assert.equal(resolveLineBufferLimit(-1), 20000);
  assert.equal(resolveLineBufferLimit(1000), 2000);
  assert.equal(resolveLineBufferLimit(10000), 20000);
  assert.equal(resolveLineBufferLimit(100), 2000);
});

test('line buffer accepts a batch far larger than its capacity', () => {
  const buffer = createLineBuffer(3);
  const lines = Array.from({length: 200_000}, (_, index) => `x${index}`);

  // 直接展开 20 万元素会抛 RangeError；缓冲必须只拼接能保留的尾部。
  const result = appendLines(buffer, lines);

  assert.deepEqual(buffer.lines, ['x199997', 'x199998', 'x199999']);
  assert.equal(result.added, 200_000);
  assert.equal(result.trimmed, 199_997);
});
