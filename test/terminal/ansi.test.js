const test = require('node:test');
const assert = require('node:assert/strict');

const ansi = require('../../src/terminal/ansi');
const {displayWidth, stripAnsi} = require('../../src/render/layout');

test('hyperlink wraps visible text with an OSC 8 open and close sequence', () => {
  const line = ansi.hyperlink('https://example.com/docs', 'docs');

  assert.equal(line, '\x1b]8;;https://example.com/docs\x1b\\docs\x1b]8;;\x1b\\');
  assert.equal(stripAnsi(line), 'docs');
  assert.equal(displayWidth(line), 4);
});

test('splitAnsiTokens keeps CSI and OSC tokens separate from visible text', () => {
  const line = `a${ansi.cyan('b')}${ansi.hyperlink('https://example.com', 'c')}d`;
  const tokens = ansi.splitAnsiTokens(line);

  assert.deepEqual(tokens.filter((token) => ansi.isAnsiToken(token)), [
    '\x1b[36m',
    '\x1b[39m',
    '\x1b]8;;https://example.com\x1b\\',
    '\x1b]8;;\x1b\\'
  ]);
  assert.equal(tokens.filter((token) => !ansi.isAnsiToken(token)).join(''), 'abcd');
});

test('hyperlink tokens can be identified without treating other OSC as links', () => {
  const open = '\x1b]8;;https://example.com\x1b\\';
  const close = '\x1b]8;;\x1b\\';

  assert.equal(ansi.isHyperlinkOpenToken(open), true);
  assert.equal(ansi.isHyperlinkOpenToken(close), false);
  assert.equal(ansi.isHyperlinkCloseToken(close), true);
  assert.equal(ansi.isHyperlinkCloseToken(open), false);
  assert.equal(ansi.isHyperlinkCloseToken('\x1b]8;;\x07'), true);
  assert.equal(ansi.isHyperlinkCloseToken('\x1b]0;title\x07'), false);
});

test('stripAnsiSequences removes CSI and OSC without changing visible width', () => {
  const line = `\x1b[1m${ansi.hyperlink('mailto:user@example.com', 'mail')} \x1b[22m中文`;

  assert.equal(ansi.stripAnsiSequences(line), 'mail 中文');
  assert.equal(displayWidth(line), 9);
});
