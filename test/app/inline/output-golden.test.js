const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const GOLDEN = require('../fixtures/inline-output-golden.json');

/**
 * inline 输出的逐字节回归。
 *
 * `fixtures/inline-output-golden.json` 是外壳与渲染契约拆分前的采样：banner 之后的
 * 每一帧都由固定宽度、固定工作目录与固定按键序列决定。任何一格 ANSI 变化都会在这里
 * 直接暴露，而不是等到用户看见画面才发现。
 */
test('inline 首发帧与 footer 面板的终端字节与拆分前基线逐字节一致', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-inline-golden-'));
  // 状态行的项目名取自会话工作目录名，因此工作目录名必须与基线一致。
  const workspace = path.join(home, GOLDEN.workspace);
  fs.mkdirSync(workspace, {recursive: true});

  try {
    const output = execFileSync(
      process.execPath,
      [path.join(__dirname, '../fixtures/inline-output-golden-scenario.js'), workspace],
      {
        cwd: path.resolve(__dirname, '../../../..'),
        encoding: 'utf8',
        env: {...process.env, HOME: home},
        timeout: 20_000
      }
    );
    const result = JSON.parse(output);

    assert.equal(result.writes.length, GOLDEN.writes.length);
    assert.deepEqual(result.writes, GOLDEN.writes);
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});
