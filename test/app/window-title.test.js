const test = require('node:test');
const assert = require('node:assert/strict');

const {
  MAX_WINDOW_TITLE_COLUMNS,
  createWindowTitleSync,
  encodeWindowTitle,
  encodeWindowTitleClear,
  normalizeWindowTitle,
  resolveWindowTitle
} = require('../../src/app/window-title');

test('resolveWindowTitle falls back to the app name for placeholder titles', () => {
  assert.equal(resolveWindowTitle(''), 'echo-tui');
  assert.equal(resolveWindowTitle('   '), 'echo-tui');
  assert.equal(resolveWindowTitle('未命名对话'), 'echo-tui');
  assert.equal(resolveWindowTitle('修复登录按钮'), '修复登录按钮');
});

test('normalizeWindowTitle collapses control characters into a single line', () => {
  assert.equal(normalizeWindowTitle('a\nb\tc'), 'a b c');
  // BEL 与 ESC 直接删除，不能留在标题里提前终止或注入序列。
  assert.equal(normalizeWindowTitle('a\x07b\x1bc'), 'abc');
  assert.equal(normalizeWindowTitle('  多余   空白  '), '多余 空白');
  assert.equal(normalizeWindowTitle('\n\t'), '');
});

test('normalizeWindowTitle truncates by display width without splitting wide characters', () => {
  const ascii = 'a'.repeat(MAX_WINDOW_TITLE_COLUMNS + 10);
  assert.equal(normalizeWindowTitle(ascii), 'a'.repeat(MAX_WINDOW_TITLE_COLUMNS));

  // 中文占两列：20 个汉字正好 40 列，第 21 个必须被整字丢弃而不是切半个。
  const wide = '中'.repeat(25);
  const truncated = normalizeWindowTitle(wide);
  assert.equal(truncated, '中'.repeat(MAX_WINDOW_TITLE_COLUMNS / 2));
});

test('encodeWindowTitle emits an OSC 2 sequence and skips empty titles', () => {
  assert.equal(encodeWindowTitle('修复登录'), '\x1b]2;修复登录\x1b\\');
  assert.equal(encodeWindowTitle(''), '');
  assert.equal(encodeWindowTitleClear(), '\x1b]2;\x1b\\');
});

test('createWindowTitleSync writes only when the title actually changes', () => {
  const sequences = [];
  const sync = createWindowTitleSync({
    delayMs: 0,
    writeSequence(sequence) {
      sequences.push(sequence);
      return true;
    }
  });

  sync.update('会话 A');
  sync.flush();
  sync.update('会话 A');
  sync.flush();
  sync.update('会话 B');
  sync.flush();

  assert.deepEqual(sequences, [
    encodeWindowTitle('会话 A'),
    encodeWindowTitle('会话 B')
  ]);
  sync.dispose();
});

test('createWindowTitleSync merges rapid updates into the final title', () => {
  const sequences = [];
  const sync = createWindowTitleSync({
    delayMs: 10_000,
    writeSequence(sequence) {
      sequences.push(sequence);
      return true;
    }
  });

  sync.update('A');
  sync.update('B');
  sync.update('C');
  assert.deepEqual(sequences, []);

  sync.flush();
  assert.deepEqual(sequences, [encodeWindowTitle('C')]);
  sync.dispose();
});

test('createWindowTitleSync does not let repeated identical updates starve the debounce', async () => {
  const sequences = [];
  const sync = createWindowTitleSync({
    delayMs: 20,
    writeSequence(sequence) {
      sequences.push(sequence);
      return true;
    }
  });

  // 模拟 activity tick：同一标题每 5ms 投递一次，合并窗口不能被反复重置。
  const timer = setInterval(() => sync.update('会话 A'), 5);
  await new Promise((resolve) => setTimeout(resolve, 60));
  clearInterval(timer);

  assert.deepEqual(sequences, [encodeWindowTitle('会话 A')]);
  sync.dispose();
});

test('createWindowTitleSync clears the title and drops pending updates', () => {
  const sequences = [];
  const sync = createWindowTitleSync({
    delayMs: 10_000,
    writeSequence(sequence) {
      sequences.push(sequence);
      return true;
    }
  });

  sync.update('会话 A');
  sync.clear();
  sync.flush();

  assert.deepEqual(sequences, [encodeWindowTitleClear()]);
  sync.dispose();
});

test('createWindowTitleSync skips writing when the normalized title is empty', () => {
  const sequences = [];
  const sync = createWindowTitleSync({
    delayMs: 0,
    writeSequence(sequence) {
      sequences.push(sequence);
      return true;
    }
  });

  // 只有控制字符的标题净化后为空，应保持终端原标题不动。
  sync.update('\x07\x1b');
  sync.flush();

  assert.deepEqual(sequences, []);
  sync.dispose();
});
