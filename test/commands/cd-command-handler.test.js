const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');

const {CdCommandHandler} = require('../../src/commands/cd-command-handler');
const {resolveWorkspacePath} = require('../../src/app/command/workspace-command-port');
const {INPUT_EVENTS} = require('../../src/input/event-types');

/** 参数建议用的工作目录桩：`/work/app` 下有 docs 与 src，当前目录与 src 已存在。 */
function createSuggestionWorkspace(cwd = '/work/app') {
  return {
    resolvePath: (raw) => resolveWorkspacePath(raw, cwd),
    listDirectories: (directory) => directory === cwd ? ['docs', 'src'] : [],
    isDirectory: (target) => target === cwd || target === `${cwd}/src`
  };
}

function createHost(options = {}) {
  const calls = {appended: [], closed: 0, opened: [], stopped: [], switches: []};
  const host = {
    workspace: {
      getCurrent() {
        return options.currentCwd || '/tmp/echo-tui';
      },
      switchTo(target) {
        calls.switches.push(target);
        return options.switchResult
          || {ok: true, cwd: '/tmp/echo-tui-next', changed: true, migrated: true};
      }
    },
    transcript: {
      getCurrentSessionId() {
        return options.sessionId === undefined ? 'session-1' : options.sessionId;
      },
      append(record) {
        calls.appended.push(record);
      },
      stopSessionTasks(sessionId) {
        calls.stopped.push(sessionId);
        return Promise.resolve();
      }
    },
    session: {
      open(session) {
        calls.opened.push(session);
      },
      close() {
        calls.closed += 1;
      }
    }
  };

  return {calls, host};
}

test('cd handler only matches the command prefix and its own arguments', () => {
  const handler = new CdCommandHandler();

  assert.equal(handler.match('/cd'), true);
  assert.equal(handler.match('/cd'), true, 'trailing whitespace');
  assert.equal(handler.match('/cd   '), true);
  assert.equal(handler.match('/cd ../other'), true);
  assert.equal(handler.match('/cd ~/code/project'), true);

  // 前缀相近的输入不能被吞成本命令，否则用户会失去原本的消息或 skill 路由。
  assert.equal(handler.match('/cdx'), false);
  assert.equal(handler.match('/cdfoo bar'), false);
  assert.equal(handler.match('/cdfoo'), false);
  assert.equal(handler.match('cd /tmp'), false);
});

test('cd handler without arguments shows usage and current directory', () => {
  const {calls, host} = createHost({currentCwd: '/tmp/echo-tui'});
  const handler = new CdCommandHandler();

  handler.start('/cd', host);

  assert.deepEqual(calls.switches, []);
  assert.deepEqual(calls.appended, []);
  assert.equal(calls.opened[0].surface.kind, 'info');
  assert.equal(calls.opened[0].surface.title, '/cd');
  assert.match(calls.opened[0].surface.lines.join('\n'), /用法: \/cd <path>/);
  assert.match(calls.opened[0].surface.lines.join('\n'), /当前目录：\/tmp\/echo-tui/);
});

test('cd handler migrates the session, appends one notice and stops leaving tasks', () => {
  const {calls, host} = createHost({
    currentCwd: '/tmp/echo-tui',
    switchResult: {ok: true, cwd: '/tmp/echo-tui-next', changed: true, migrated: true}
  });
  const handler = new CdCommandHandler();

  handler.start('/cd ../echo-tui-next', host);

  assert.deepEqual(calls.switches, ['../echo-tui-next']);
  assert.deepEqual(calls.stopped, ['session-1']);
  assert.equal(calls.appended.length, 1);
  assert.equal(calls.appended[0].role, 'local_notice');
  assert.match(calls.appended[0].text, /\/tmp\/echo-tui-next/);
  assert.match(calls.appended[0].text, /来源 \/tmp\/echo-tui/);
  assert.equal(calls.opened[0].surface.title, '/cd 已切换');
  // 成功 surface 只报目录；「是否真的发生过迁移」由 notice 承担，不在面板里重复。
  assert.match(calls.opened[0].surface.lines.join('\n'), /目录已切换至: \/tmp\/echo-tui-next/);
});

test('cd handler on an empty session reports the switch without a migration notice', () => {
  const {calls, host} = createHost({
    sessionId: null,
    switchResult: {ok: true, cwd: '/tmp/echo-tui-next', changed: true, migrated: false}
  });
  const handler = new CdCommandHandler();

  handler.start('/cd /tmp/echo-tui-next', host);

  assert.deepEqual(calls.appended, []);
  assert.deepEqual(calls.stopped, [null]);
  // 空会话的 surface 与迁移成功完全一致，notice 的有无是唯一区分点。
  assert.match(calls.opened[0].surface.lines.join('\n'), /目录已切换至: \/tmp\/echo-tui-next/);
  assert.equal(calls.opened[0].surface.title, '/cd 已切换');
});

test('cd handler reports failure without touching the transcript or background tasks', () => {
  const {calls, host} = createHost({
    switchResult: {ok: false, error: '目录不存在：/tmp/missing'}
  });
  const handler = new CdCommandHandler();

  handler.start('/cd /tmp/missing', host);

  assert.deepEqual(calls.appended, []);
  assert.deepEqual(calls.stopped, []);
  assert.equal(calls.opened[0].surface.title, '/cd 失败');
  assert.match(calls.opened[0].surface.lines.join('\n'), /目录不存在：\/tmp\/missing/);
});

test('cd handler reports the already-current directory without side effects', () => {
  const {calls, host} = createHost({
    currentCwd: '/tmp/echo-tui',
    switchResult: {ok: true, cwd: '/tmp/echo-tui', changed: false, migrated: false}
  });
  const handler = new CdCommandHandler();

  handler.start('/cd .', host);

  assert.deepEqual(calls.appended, []);
  assert.deepEqual(calls.stopped, []);
  assert.match(calls.opened[0].surface.lines.join('\n'), /已在当前目录：\/tmp\/echo-tui/);
});

test('cd handler closes its surface on submit or escape', () => {
  const {calls, host} = createHost();
  const handler = new CdCommandHandler();

  handler.handleEvent(null, {type: INPUT_EVENTS.SUBMIT}, host);
  handler.handleEvent(null, {type: INPUT_EVENTS.ESCAPE}, host);
  handler.handleEvent(null, {type: INPUT_EVENTS.MOVE_UP}, host);

  assert.equal(calls.closed, 2);
});

test('cd suggests directories with a parent entry when the argument is empty', () => {
  const result = new CdCommandHandler().suggestArguments({
    argumentText: '',
    workspace: createSuggestionWorkspace()
  });

  assert.deepEqual(result, {
    options: [
      {label: '../', completion: '/cd ../'},
      {label: 'docs/', completion: '/cd docs/'},
      {label: 'src/', completion: '/cd src/'}
    ],
    argumentComplete: true
  });
});

test('cd filters directory candidates by prefix and drops the parent entry', () => {
  const result = new CdCommandHandler().suggestArguments({
    argumentText: 'sr',
    workspace: createSuggestionWorkspace()
  });

  assert.deepEqual(result, {
    options: [{label: 'src/', completion: '/cd src/'}],
    // 参数还是 `sr` 而不是 `src`，尚未构成可提交的完整目录。
    argumentComplete: false
  });
});

test('cd keeps the tilde form and resolves it against home', () => {
  const home = os.homedir();
  const result = new CdCommandHandler().suggestArguments({
    argumentText: '~/co',
    workspace: {
      resolvePath: (raw) => resolveWorkspacePath(raw, '/work/app'),
      listDirectories: (directory) => directory === home ? ['code'] : [],
      isDirectory: () => false
    }
  });

  assert.deepEqual(result.options, [
    {label: 'code/', completion: '/cd ~/code/'}
  ]);
  assert.equal(result.argumentComplete, false);
});

test('cd keeps the relative form and resolves it against the current directory', () => {
  const result = new CdCommandHandler().suggestArguments({
    argumentText: '../oth',
    workspace: {
      resolvePath: (raw) => resolveWorkspacePath(raw, '/work/app'),
      listDirectories: (directory) => directory === '/work' ? ['other'] : [],
      isDirectory: () => false
    }
  });

  assert.deepEqual(result.options, [
    {label: 'other/', completion: '/cd ../other/'}
  ]);
});

test('cd omits the parent entry at the filesystem root', () => {
  const workspace = {
    resolvePath: (raw) => resolveWorkspacePath(raw, '/work/app'),
    listDirectories: () => ['tmp'],
    isDirectory: () => true
  };
  const atRoot = new CdCommandHandler().suggestArguments({argumentText: '/', workspace});
  const atDoubleSlash = new CdCommandHandler().suggestArguments({argumentText: '//', workspace});

  assert.deepEqual(atRoot.options, [{label: 'tmp/', completion: '/cd /tmp/'}]);
  // `//` 同样解析到根，`../` 不能出现。
  assert.deepEqual(atDoubleSlash.options, [{label: 'tmp/', completion: '/cd //tmp/'}]);
});

test('cd offers no candidates for a home shorthand the executor rejects', () => {
  const result = new CdCommandHandler().suggestArguments({
    argumentText: '~other/co',
    workspace: createSuggestionWorkspace()
  });

  // 执行层把 `~user` 判为不支持的写法；建议层不能一边列目录一边在提交时报错。
  assert.deepEqual(result, {options: [], argumentComplete: false});
});

test('cd reports completeness from the resolved target', () => {
  const suggestions = new CdCommandHandler().suggestArguments({
    argumentText: 'src',
    workspace: createSuggestionWorkspace()
  });
  const missing = new CdCommandHandler().suggestArguments({
    argumentText: 'nope',
    workspace: createSuggestionWorkspace()
  });

  assert.equal(suggestions.argumentComplete, true);
  assert.equal(missing.argumentComplete, false);
});
