const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {createWorkspaceCommandPort} = require('../../src/app/command/workspace-command-port');

function createHarness(options = {}) {
  let currentCwd = options.currentCwd || '/tmp/echo-tui';
  const calls = {repaints: 0, switches: []};
  const port = createWorkspaceCommandPort({
    appContext: {
      getCurrentCwd() {
        return currentCwd;
      },
      switchCwd(target) {
        calls.switches.push(target);
        return options.switchResult
          || {ok: true, cwd: target, changed: true, migrated: true};
      }
    },
    repaint() {
      calls.repaints += 1;
    }
  });

  return {
    calls,
    port,
    setCurrentCwd(next) {
      currentCwd = next;
    }
  };
}

test('workspace port resolves relative targets against the current directory', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'echo-workspace-resolve-')));
  const fromCwd = path.join(root, 'from');
  const nextCwd = path.join(root, 'next');
  fs.mkdirSync(fromCwd);
  fs.mkdirSync(nextCwd);
  const harness = createHarness({currentCwd: fromCwd});

  assert.equal(harness.port.getCurrent(), fromCwd);
  assert.deepEqual(harness.port.switchTo('../next'), {
    ok: true,
    cwd: nextCwd,
    changed: true,
    migrated: true
  });
  assert.deepEqual(harness.port.switchTo(root), {
    ok: true,
    cwd: root,
    changed: true,
    migrated: true
  });
});

test('workspace port expands a leading home shorthand only', () => {
  const harness = createHarness({currentCwd: os.tmpdir()});
  const home = os.homedir();

  // home 一定存在，因此这里真的会触发一次切换请求。
  harness.port.switchTo('~');
  assert.deepEqual(harness.calls.switches, [path.resolve(home)]);

  // 其余形态用"目录不存在"的失败原因反推解析结果，避免在用户 home 下建目录。
  const homeChild = harness.port.switchTo('~/echo-workspace-port-missing');
  assert.equal(homeChild.ok, false);
  assert.ok(homeChild.error.includes(path.resolve(home, 'echo-workspace-port-missing')), homeChild.error);

  // 非开头的 ~ 是普通路径字符，不能被展开成 home。
  const nested = harness.port.switchTo('nested/~/project');
  assert.equal(nested.ok, false);
  assert.ok(nested.error.includes(path.resolve(os.tmpdir(), 'nested/~/project')), nested.error);
  assert.equal(nested.error.includes(home), false);

  // ~user 不支持：必须直接说明形态限制，而不是解析成字面量路径再报"目录不存在"。
  const otherUser = harness.port.switchTo('~someone/code');
  assert.equal(otherUser.ok, false);
  assert.match(otherUser.error, /只支持 ~\/ 形式的 home 简写/);
  assert.equal(harness.calls.switches.includes('~someone/code'), false);
});

test('workspace port rejects missing paths and non-directories before any switch', () => {
  const harness = createHarness();
  const filePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'echo-workspace-port-')), 'plain.txt');
  fs.writeFileSync(filePath, 'x', 'utf8');

  const missing = harness.port.switchTo('/tmp/echo-workspace-port-missing');
  const notDirectory = harness.port.switchTo(filePath);

  assert.equal(missing.ok, false);
  assert.match(missing.error, /目录不存在/);
  assert.equal(notDirectory.ok, false);
  assert.match(notDirectory.error, /不是目录/);
  assert.deepEqual(harness.calls.switches, []);
  assert.equal(harness.calls.repaints, 0);
});

test('workspace port repaints only when the switch actually changed the directory', () => {
  const harness = createHarness({
    currentCwd: '/tmp/echo-tui',
    switchResult: {ok: true, cwd: '/tmp/echo-tui', changed: false, migrated: false}
  });

  harness.port.switchTo('.');
  assert.equal(harness.calls.repaints, 0);

  const failing = createHarness({switchResult: {ok: false, error: '无法切换到该目录'}});
  failing.port.switchTo('/tmp');
  assert.equal(failing.calls.repaints, 0);
});
