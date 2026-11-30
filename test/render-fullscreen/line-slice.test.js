const test = require('node:test');
const assert = require('node:assert/strict');

const {truncateStyledLine} = require('../../src/render-fullscreen/overlay/line-slice');
const {displayWidth, stripAnsi} = require('../../src/render/layout');
const ansi = require('../../src/terminal/ansi');

test('plain line is truncated to exactly the requested columns', () => {
  assert.equal(truncateStyledLine('abcdef', 3), 'abc\x1b[0m');
  assert.equal(truncateStyledLine('abcdef', 6), 'abcdef');
  assert.equal(truncateStyledLine('ab', 4), 'ab\x1b[0m  ');
  assert.equal(truncateStyledLine('', 2), '\x1b[0m  ');
  assert.equal(truncateStyledLine('abcdef', 0), '');
});

test('truncation keeps the left fragment styles inside the fragment', () => {
  const line = '\x1b[31mred\x1b[0m\x1b[48;5;23mblock\x1b[0m';
  const sliced = truncateStyledLine(line, 7);

  assert.equal(stripAnsi(sliced), 'redbloc');
  assert.match(sliced, /\x1b\[31mred/);
  assert.match(sliced, /\x1b\[48;5;23m/);
  // 截断后必须复位，卡片内容不能继承左侧未闭合的背景。
  assert.ok(sliced.endsWith('\x1b[0m'));
});

test('wide characters never get cut in half', () => {
  // 「视」占两列：只放得下一列时整字丢弃并用空格补齐。
  assert.equal(stripAnsi(truncateStyledLine('a视图', 3)), 'a视');
  assert.equal(stripAnsi(truncateStyledLine('a视图', 2)), 'a ');
  assert.equal(stripAnsi(truncateStyledLine('视图', 1)), ' ');
  assert.equal(displayWidth(truncateStyledLine('视图视图', 5)), 5);
});

test('emoji clusters are treated as one grapheme', () => {
  const sliced = truncateStyledLine('x👩‍💻y', 3);

  assert.equal(stripAnsi(sliced), 'x👩‍💻');
  assert.equal(displayWidth(sliced), 3);
});

test('padding after a styled prefix does not inherit its background', () => {
  const sliced = truncateStyledLine('\x1b[48;5;52mab', 4);

  assert.equal(stripAnsi(sliced), 'ab  ');
  assert.ok(sliced.indexOf('\x1b[0m') < sliced.indexOf('  '));
});

test('truncating a hyperlink closes it before reset and padding', () => {
  const line = ansi.hyperlink('https://example.com', '\x1b[36mabcdef\x1b[39m');
  const sliced = truncateStyledLine(line, 3);

  assert.equal(stripAnsi(sliced), 'abc');
  assert.equal(displayWidth(sliced), 3);
  assert.equal((sliced.match(/\x1b]8;;\x1b\\/g) || []).length, 1);
  assert.ok(sliced.indexOf('\x1b]8;;\x1b\\') < sliced.indexOf('\x1b[0m'));
});

test('truncating before hyperlink text closes the open link', () => {
  const line = `\x1b]8;;https://example.com\x1b\\中文\x1b]8;;\x1b\\`;
  const sliced = truncateStyledLine(line, 1);

  assert.equal(stripAnsi(sliced), ' ');
  assert.equal(displayWidth(sliced), 1);
  assert.equal((sliced.match(/\x1b]8;;\x1b\\/g) || []).length, 1);
});

test('exactly filled line still closes an unterminated hyperlink', () => {
  const line = '\x1b]8;;https://example.com\x07abc';
  const sliced = truncateStyledLine(line, 3);

  assert.equal(stripAnsi(sliced), 'abc');
  assert.equal(displayWidth(sliced), 3);
  assert.equal(sliced, '\x1b]8;;https://example.com\x07abc\x1b]8;;\x1b\\');
});
