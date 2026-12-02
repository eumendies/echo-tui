const test = require('node:test');
const assert = require('node:assert/strict');

const {CdCommandHandler} = require('../../src/commands/cd-command-handler');
const {INPUT_EVENTS} = require('../../src/input/event-types');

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
