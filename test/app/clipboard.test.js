const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  encodeOsc52Copy,
  getClipboardCommands,
  runClipboardCommand,
  writeClipboardText
} = require('../../src/app/clipboard');

test('getClipboardCommands returns platform-specific clipboard commands', () => {
  assert.deepEqual(getClipboardCommands('darwin'), [{command: 'pbcopy', args: []}]);
  assert.deepEqual(getClipboardCommands('win32'), [{command: 'clip', args: []}]);
  assert.deepEqual(getClipboardCommands('linux'), [
    {command: 'wl-copy', args: []},
    {command: 'xclip', args: ['-selection', 'clipboard']},
    {command: 'xsel', args: ['--clipboard', '--input']}
  ]);
});

test('runClipboardCommand normalizes success and failure results', async () => {
  const success = await runClipboardCommand({
    command: process.execPath,
    args: ['-e', 'process.stdin.resume(); process.stdin.on("end", () => process.exit(0));']
  }, 'hello');
  assert.deepEqual(success, {ok: true});

  const failure = await runClipboardCommand({
    command: process.execPath,
    args: ['-e', 'process.stderr.write("bad clipboard"); process.exit(7);']
  }, 'hello');
  assert.equal(failure.ok, false);
  assert.match(failure.error, /bad clipboard/);
});

test('runClipboardCommand reports missing command as a structured failure', async () => {
  const result = await runClipboardCommand({command: 'echo-tui-missing-clipboard-command', args: []}, 'hello');

  assert.equal(result.ok, false);
  assert.match(result.error, /echo-tui-missing-clipboard-command/);
});

test('encodeOsc52Copy wraps base64 text in a clipboard OSC sequence', () => {
  assert.equal(encodeOsc52Copy('hi'), '\x1b]52;c;aGk=\x1b\\');
  // 中文必须按 UTF-8 往返，不能按 latin1 或 charCode 截断。
  assert.equal(Buffer.from(encodeOsc52Copy('中文').slice(7, -2), 'base64').toString('utf8'), '中文');
});

/**
 * 清空 PATH 让所有候选剪贴板命令都启动失败，从而走到终端通道。
 * 这是真实的降级路径，不需要为测试在生产代码里加命令注入点。
 */
async function withoutClipboardCommands(callback) {
  const originalPath = process.env.PATH;
  process.env.PATH = '';
  try {
    return await callback();
  } finally {
    process.env.PATH = originalPath;
  }
}

test('writeClipboardText falls back to the OSC 52 sequence when every command fails', async () => {
  const sequences = [];
  const result = await withoutClipboardCommands(() => writeClipboardText('hello', {
    writeSequence(sequence) {
      sequences.push(sequence);
      return true;
    }
  }));

  assert.deepEqual(result, {ok: true});
  assert.deepEqual(sequences, [encodeOsc52Copy('hello')]);
});

test('writeClipboardText keeps the command path and skips the terminal sequence on success', {skip: process.platform === 'win32'}, async () => {
  // 用只读取 stdin 的假命令占住 PATH，避免测试写真实系统剪贴板；
  // 脚本里必须用绝对路径，因为 PATH 此时只剩这个临时目录。
  const fakeBin = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-fake-clipboard-'));
  const script = '#!/bin/sh\n/bin/cat > /dev/null\n';
  for (const name of ['pbcopy', 'wl-copy', 'xclip', 'xsel']) {
    fs.writeFileSync(path.join(fakeBin, name), script, {mode: 0o755});
  }
  const originalPath = process.env.PATH;
  const sequences = [];
  process.env.PATH = fakeBin;
  try {
    const result = await writeClipboardText('hello', {
      writeSequence(sequence) {
        sequences.push(sequence);
        return true;
      }
    });

    assert.deepEqual(result, {ok: true});
    assert.deepEqual(sequences, []);
  } finally {
    process.env.PATH = originalPath;
    fs.rmSync(fakeBin, {recursive: true, force: true});
  }
});

test('writeClipboardText refuses oversized text instead of truncating it', async () => {
  const sequences = [];
  const result = await withoutClipboardCommands(() => writeClipboardText('x'.repeat(200_000), {
    writeSequence(sequence) {
      sequences.push(sequence);
      return true;
    }
  }));

  assert.equal(result.ok, false);
  assert.match(result.error, /内容过长/);
  assert.deepEqual(sequences, []);
});

test('writeClipboardText reports failure when the terminal writer is unavailable', async () => {
  const result = await withoutClipboardCommands(() => writeClipboardText('hello'));

  assert.equal(result.ok, false);
  assert.match(result.error, /无法通过终端写入剪贴板/);
  assert.match(result.error, /未找到可用的剪贴板命令/);
});
