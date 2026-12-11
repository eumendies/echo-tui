const test = require('node:test');
const assert = require('node:assert/strict');

const {setupTerminal} = require('../../src/terminal/tty');

/** 构造最小可用的 TTY 流：只需 isTTY 与写入收集，setupTerminal 不读其它能力。 */
function createOutputStream(isTTY) {
  const chunks = [];
  return {
    chunks,
    isTTY,
    write(chunk) {
      chunks.push(String(chunk));
      return true;
    }
  };
}

function createInputStream() {
  return {
    isTTY: false,
    isPaused: () => false,
    on() {},
    off() {},
    pause() {},
    resume() {},
    setEncoding() {},
    setRawMode() {}
  };
}

test('writeSequence emits zero-width sequences on a TTY stream', () => {
  const output = createOutputStream(true);
  const terminal = setupTerminal(createInputStream(), output);
  const sequence = '\x1b]52;c;aGk=\x1b\\';

  assert.equal(terminal.writeSequence(sequence), true);
  assert.ok(output.chunks.includes(sequence));
  terminal.cleanup();
});

test('writeSequence refuses to write when the output is not a TTY', () => {
  const output = createOutputStream(false);
  const terminal = setupTerminal(createInputStream(), output);
  const writesBefore = output.chunks.length;

  assert.equal(terminal.writeSequence('\x1b]52;c;aGk=\x1b\\'), false);
  assert.equal(output.chunks.length, writesBefore);
  terminal.cleanup();
});

test('writeSequence stops writing after cleanup returns the terminal', () => {
  const output = createOutputStream(true);
  const terminal = setupTerminal(createInputStream(), output);

  terminal.cleanup();
  const writesAfterCleanup = output.chunks.length;

  assert.equal(terminal.writeSequence('\x1b]52;c;aGk=\x1b\\'), false);
  assert.equal(output.chunks.length, writesAfterCleanup);
});
