const assert = require('node:assert/strict');
const test = require('node:test');

const {
  extractSelectionText,
  highlightSelectionLine,
  isEmptySelection,
  orderSelection,
  selectionColumnRange,
  shiftSelection
} = require('../../src/render-fullscreen/transcript/selection');
const ansi = require('../../src/terminal/ansi');
const {displayWidth, stripAnsi} = require('../../src/render/layout');

const BACKGROUND = '48;5;23';

test('orderSelection puts the earlier endpoint first in both drag directions', () => {
  assert.deepEqual(
    orderSelection({anchor: {line: 4, column: 9}, head: {line: 2, column: 3}}),
    {start: {line: 2, column: 3}, end: {line: 4, column: 9}}
  );
  assert.deepEqual(
    orderSelection({anchor: {line: 2, column: 3}, head: {line: 4, column: 9}}),
    {start: {line: 2, column: 3}, end: {line: 4, column: 9}}
  );
  // 同一行按列比较，向上（更靠左）拖也保持稳定。
  assert.deepEqual(
    orderSelection({anchor: {line: 2, column: 9}, head: {line: 2, column: 3}}),
    {start: {line: 2, column: 3}, end: {line: 2, column: 9}}
  );
});

test('isEmptySelection only reports the degenerate single-click selection', () => {
  assert.equal(isEmptySelection({anchor: {line: 2, column: 5}, head: {line: 2, column: 5}}), true);
  assert.equal(isEmptySelection({anchor: {line: 2, column: 5}, head: {line: 2, column: 6}}), false);
  assert.equal(isEmptySelection({anchor: {line: 2, column: 5}, head: {line: 3, column: 5}}), false);
});

test('selectionColumnRange fills middle lines and keeps the exact edges elsewhere', () => {
  const ordered = orderSelection({anchor: {line: 3, column: 5}, head: {line: 6, column: 8}});

  assert.equal(selectionColumnRange(ordered, 2, 80), null);
  assert.equal(selectionColumnRange(ordered, 7, 80), null);
  assert.deepEqual(selectionColumnRange(ordered, 3, 80), {start: 5, end: 80});
  assert.deepEqual(selectionColumnRange(ordered, 4, 80), {start: 1, end: 80});
  assert.deepEqual(selectionColumnRange(ordered, 6, 80), {start: 1, end: 8});

  // 单行选区两端都由端点给出，不受窗口列宽影响。
  const single = orderSelection({anchor: {line: 4, column: 2}, head: {line: 4, column: 9}});
  assert.deepEqual(selectionColumnRange(single, 4, 80), {start: 2, end: 9});
});

test('extractSelectionText strips ANSI, keeps wide characters whole, and trims line tails', () => {
  const lines = ['\x1b[32mhello world\x1b[0m   ', '\x1b[90m中文字符\x1b[0m', 'tail  '];

  assert.equal(
    extractSelectionText(lines, {anchor: {line: 0, column: 7}, head: {line: 2, column: 4}}),
    'world\n中文字符\ntail'
  );
  // 端点落在宽字符中间时取整字，不输出半个字符。
  assert.equal(extractSelectionText(['中文字'], {anchor: {line: 0, column: 3}, head: {line: 0, column: 4}}), '文');
  // 从宽字符后半格开始拖：整字归属起点列，只取后续字符。
  assert.equal(extractSelectionText(['中文字'], {anchor: {line: 0, column: 2}, head: {line: 0, column: 3}}), '文');
});

test('extractSelectionText strips OSC 8 hyperlink sequences', () => {
  const line = ansi.hyperlink('https://example.com', 'docs');

  assert.equal(
    extractSelectionText([line], {anchor: {line: 0, column: 1}, head: {line: 0, column: 4}}),
    'docs'
  );
});

test('extractSelectionText returns empty text for a click and clamps beyond the buffer', () => {
  assert.equal(extractSelectionText(['one'], {anchor: {line: 0, column: 1}, head: {line: 0, column: 1}}), '');
  // 选区尚未随裁剪同步时只取仍在缓冲内的部分，不抛错。
  assert.equal(extractSelectionText(['one'], {anchor: {line: 2, column: 1}, head: {line: 4, column: 2}}), '');
  assert.equal(extractSelectionText(['one', 'two'], {anchor: {line: 1, column: 1}, head: {line: 3, column: 2}}), 'two');
});

test('shiftSelection moves in-range selections and drops fully trimmed ones', () => {
  const selection = {anchor: {line: 3, column: 2}, head: {line: 5, column: 7}};

  assert.deepEqual(shiftSelection(selection, -3), {anchor: {line: 0, column: 2}, head: {line: 2, column: 7}});
  // 起点被裁掉、终点仍在：起点钳到新首行，选区继续可用。
  assert.deepEqual(shiftSelection(selection, -5), {anchor: {line: 0, column: 1}, head: {line: 0, column: 7}});
  assert.equal(shiftSelection(selection, -6), null);
  assert.equal(shiftSelection(null, -1), null);
  assert.equal(shiftSelection(selection, 0), selection);
});

test('shiftSelection keeps the drag direction so the head survives a trim', () => {
  // 向上拖（锚点在下方）：裁剪后 head 仍是上方那一端，继续拖不会把锚点当终点。
  const upward = {anchor: {line: 5, column: 7}, head: {line: 3, column: 2}};
  assert.deepEqual(shiftSelection(upward, -2), {anchor: {line: 3, column: 7}, head: {line: 1, column: 2}});
  // 只有 head 被裁掉时把它钳到新首行，锚点保持原位。
  assert.deepEqual(shiftSelection(upward, -4), {anchor: {line: 1, column: 7}, head: {line: 0, column: 1}});
});

test('highlightSelectionLine restores a row background that follows an RGB foreground', () => {
  // 用户消息行就是这种组合：整行 48;5;235 底色 + 38;2;0;170;170 前缀色。
  // RGB 通道里的 0 是参数而不是 reset，解析时不能把已跟踪的背景清掉。
  const line = '\x1b[48;5;235m\x1b[38;2;0;170;170m▌ \x1b[38;2;255;255;255mhello\x1b[39m\x1b[49m';

  // 选区止于行中：后面的 "lo" 必须拿回整行底色，否则色块会出现缺口。
  assert.equal(
    highlightSelectionLine(line, 3, 5, BACKGROUND),
    '\x1b[48;5;235m\x1b[38;2;0;170;170m▌ \x1b[38;2;255;255;255m\x1b[48;5;23mhel\x1b[48;5;235mlo\x1b[39m\x1b[49m'
  );
});

test('highlightSelectionLine only repaints the selected columns and restores the background', () => {
  assert.equal(highlightSelectionLine('abcdef', 2, 4, BACKGROUND), `a\x1b[${BACKGROUND}mbcd\x1b[49mef`);
});

test('highlightSelectionLine restores a code block background after the selection range', () => {
  const line = '\x1b[48;5;236m\x1b[97mcode\x1b[0m';

  assert.equal(
    highlightSelectionLine(line, 1, 2, BACKGROUND),
    `\x1b[48;5;236m\x1b[97m\x1b[${BACKGROUND}mco\x1b[48;5;236mde\x1b[0m`
  );
});

test('highlightSelectionLine pads short lines so a multi-line selection stays a solid block', () => {
  // 选区一直延伸到行尾之后：补空格让底色连续，收尾恢复默认背景。
  assert.equal(highlightSelectionLine('ab', 1, 5, BACKGROUND), `\x1b[${BACKGROUND}mab   \x1b[49m`);
  // 空行也要有底色，否则多行选区中间会断开。
  assert.equal(highlightSelectionLine('', 1, 3, BACKGROUND), `\x1b[${BACKGROUND}m   \x1b[49m`);
  // 行内容没到选区起点：中间空白沿用行内背景，不能算进选区。
  assert.equal(highlightSelectionLine('ab', 5, 6, BACKGROUND), `ab  \x1b[${BACKGROUND}m  \x1b[49m`);
});

test('highlightSelectionLine leaves an invalid column range byte-identical', () => {
  const line = '\x1b[36m✓ done\x1b[0m';
  assert.equal(highlightSelectionLine(line, 6, 5, BACKGROUND), line);
});

test('highlightSelectionLine preserves OSC 8 tokens and keeps their width zero', () => {
  const line = ansi.hyperlink('https://example.com', 'docs');
  const highlighted = highlightSelectionLine(line, 1, 4, BACKGROUND);

  assert.equal(stripAnsi(highlighted), 'docs');
  assert.equal(displayWidth(highlighted), 4);
  assert.equal((highlighted.match(/\x1b]8;;https:\/\/example\.com\x1b\\/g) || []).length, 1);
  assert.equal((highlighted.match(/\x1b]8;;\x1b\\/g) || []).length, 1);
});

test('highlightSelectionLine closes an open hyperlink before padding', () => {
  const line = '\x1b]8;;https://example.com\x1b\\ab';
  const highlighted = highlightSelectionLine(line, 1, 4, BACKGROUND);
  const close = highlighted.indexOf('\x1b]8;;\x1b\\');

  assert.equal(close > 0, true);
  assert.equal(highlighted.indexOf('  '), close + '\x1b]8;;\x1b\\'.length);
});
