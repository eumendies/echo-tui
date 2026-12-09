const assert = require('node:assert/strict');
const test = require('node:test');

const {setupTerminal} = require('../../src/terminal/tty');
const ansi = require('../../src/terminal/ansi');

function createInput(isTTY = true) {
  return {
    isTTY,
    isRaw: false,
    isPaused: () => false,
    pause() {},
    resume() {},
    setEncoding() {},
    setRawMode() {}
  };
}

function createOutput(isTTY = true) {
  return {
    isTTY,
    columns: 80,
    rows: 24,
    writes: [],
    write(chunk) {
      this.writes.push(String(chunk));
    }
  };
}

test('setupTerminal scopes SGR mouse tracking to interactive TTY and cleans it up', () => {
  const input = createInput(true);
  const output = createOutput(true);
  const terminal = setupTerminal(input, output);

  terminal.setMouseTracking('move');
  terminal.setMouseTracking('move');
  assert.equal(output.writes.filter((item) => item === ansi.enableMouseTracking()).length, 1);
  assert.equal(terminal.requestCursorPosition(), true);
  assert.equal(output.writes.at(-1), ansi.requestCursorPosition());

  terminal.cleanup();
  assert.match(output.writes.at(-1), /\x1b\[\?1006l\x1b\[\?1003l/);
});

test('setupTerminal keeps mouse control sequences out of non-TTY streams', () => {
  const input = createInput(false);
  const output = createOutput(false);
  const terminal = setupTerminal(input, output);

  terminal.setMouseTracking('move');
  assert.equal(terminal.requestCursorPosition(), false);
  assert.deepEqual(output.writes, []);
  terminal.cleanup();
  assert.match(output.writes.at(-1), /\x1b\[\?25h/);
});

test('setupTerminal enters and leaves alternate screen only in fullscreen TTY', () => {
  const input = createInput(true);
  const output = createOutput(true);
  const terminal = setupTerminal(input, output, {fullscreen: true});

  // 进入 alternate screen 时同时关闭自动换行，避免整帧绘制被折行打断。
  assert.equal(output.writes[0], `${ansi.enterAlternateScreen()}${ansi.disableAutoWrap()}`);
  assert.equal(output.writes[1], ansi.enableBracketedPaste());

  terminal.cleanup();
  const cleanupWrite = output.writes.at(-1);
  assert.ok(cleanupWrite.includes(ansi.disableMouseTracking()));
  assert.ok(cleanupWrite.includes(ansi.disableBracketedPaste()));
  assert.ok(cleanupWrite.includes(ansi.enableAutoWrap()));
  assert.ok(cleanupWrite.indexOf(ansi.enableAutoWrap()) < cleanupWrite.indexOf(ansi.leaveAlternateScreen()));
  assert.ok(cleanupWrite.indexOf(ansi.leaveAlternateScreen()) > cleanupWrite.indexOf(ansi.disableBracketedPaste()));
  assert.ok(cleanupWrite.indexOf(ansi.showCursor()) > cleanupWrite.indexOf(ansi.leaveAlternateScreen()));

  // 重复 cleanup 不得再次切换屏幕。
  const writesBefore = output.writes.length;
  terminal.cleanup();
  assert.equal(output.writes.length, writesBefore);
});

test('setupTerminal skips alternate screen for non-TTY fullscreen', () => {
  const input = createInput(false);
  const output = createOutput(false);
  const terminal = setupTerminal(input, output, {fullscreen: true});

  assert.deepEqual(output.writes, []);
  terminal.cleanup();
  assert.equal(output.writes.at(-1).includes(ansi.leaveAlternateScreen()), false);
});

test('setupTerminal switches between basic wheel and move tracking without stacking modes', () => {
  const input = createInput(true);
  const output = createOutput(true);
  const terminal = setupTerminal(input, output);

  terminal.setMouseTracking('buttons');
  assert.equal(output.writes.at(-1), ansi.enableWheelTracking());

  // 升级到移动追踪必须先关闭基础报告，避免 1003 与 1000 同时生效。
  terminal.setMouseTracking('move');
  assert.equal(output.writes.at(-1), `${ansi.disableMouseTracking()}${ansi.enableMouseTracking()}`);

  terminal.setMouseTracking('off');
  assert.equal(output.writes.at(-1), ansi.disableMouseTracking());
});

test('setupTerminal cannot write mouse modes after cleanup reenters a tracking change', () => {
  const input = createInput(true);
  const output = createOutput(true);
  let terminal;
  const write = output.write;
  output.write = function(chunk) {
    write.call(this, chunk);
    if (chunk === ansi.enableMouseTracking()) terminal.cleanup();
  };
  terminal = setupTerminal(input, output);

  terminal.setMouseTracking('move');
  const afterCleanup = output.writes.length;
  terminal.setMouseTracking('off');
  terminal.setMouseTracking('move');
  assert.equal(output.writes.length, afterCleanup);
});
