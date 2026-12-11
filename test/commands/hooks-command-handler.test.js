const assert = require('node:assert/strict');
const test = require('node:test');

const {HooksCommandHandler} = require('../../src/commands/hooks-command-handler');
const {INPUT_EVENTS} = require('../../src/input/event-types');

function createDraft() {
  return {
    configPath: '/home/user/.echo/hooks.json',
    diagnostics: [],
    events: [
      {event: 'assistant_turn_start', entries: [{command: 'echo "prepare"', enabled: true, timeoutMs: 5000}]},
      {event: 'tool_call_end', entries: [{command: 'echo "audit"', enabled: false, timeoutMs: 1500}]}
    ]
  };
}

function createHost(options = {}) {
  const calls = {saved: []};
  let activeSession = null;
  const host = {
    hooks: {
      readDraft() {
        return createDraft();
      },
      saveDraft(draft) {
        calls.saved.push(draft);
        return options.saveResult || {ok: true};
      },
      testEntry() {
        return Promise.resolve({durationMs: 1, stderr: '', stderrTruncated: false, stdout: '', stdoutTruncated: false});
      }
    },
    session: {
      open(session) {
        activeSession = session;
      },
      update(patch) {
        activeSession = {...activeSession, ...patch};
      },
      close() {
        activeSession = null;
      },
      getActive() {
        return activeSession;
      }
    },
    view: {
      resetContentScroll() {
        return true;
      }
    },
    ui: {
      render() {
        return undefined;
      }
    }
  };

  return {calls, host};
}

function press(handler, host, event) {
  handler.handleEvent(host.session.getActive(), event, host);
  return host.session.getActive();
}

/** 事件总览 → 条目列表：焦点默认落在第一条 Hook 上。 */
function openEntries(handler, host) {
  return press(handler, host, {type: INPUT_EVENTS.SUBMIT});
}

test('/hooks walks back one level per Esc instead of closing from the entries list', () => {
  const handler = new HooksCommandHandler();
  const {host} = createHost();
  handler.start('', host);

  let session = host.session.getActive();
  assert.equal(session.surface.mode, 'events');

  session = openEntries(handler, host);
  assert.equal(session.surface.mode, 'entries');
  assert.equal(session.surface.selectedEvent, 'assistant_turn_start');

  // 条目列表是二级菜单：Esc 只退回事件总览，不能连面板一起关掉。
  session = press(handler, host, {type: INPUT_EVENTS.ESCAPE});
  assert.ok(session, 'Esc 在条目列表里必须退回上一层');
  assert.equal(session.surface.mode, 'events');
  assert.equal(session.data.eventIndex, 0);

  // 事件总览才是顶层：再按 Esc 才关闭整个面板。
  assert.equal(press(handler, host, {type: INPUT_EVENTS.ESCAPE}), null);
});

test('/hooks restores the events list on the event the entries list came from', () => {
  const handler = new HooksCommandHandler();
  const {host} = createHost();
  handler.start('', host);

  let session = press(handler, host, {type: INPUT_EVENTS.MOVE_DOWN});
  assert.equal(session.data.eventIndex, 1);
  assert.equal(session.surface.selectedEvent, 'tool_call_end');

  session = openEntries(handler, host);
  assert.equal(session.surface.mode, 'entries');

  session = press(handler, host, {type: INPUT_EVENTS.ESCAPE});
  assert.equal(session.surface.mode, 'events');
  assert.equal(session.data.eventIndex, 1);
  assert.equal(session.surface.selectedEvent, 'tool_call_end');
});

test('/hooks keeps the unsaved draft when Esc returns from the entries list', () => {
  const handler = new HooksCommandHandler();
  const {calls, host} = createHost();
  handler.start('', host);

  let session = openEntries(handler, host);
  assert.equal(session.surface.entries[0].enabled, true);

  // 空格切换启停只改内存草稿；退回事件总览再进来，草稿必须还在。
  session = press(handler, host, {type: INPUT_EVENTS.TEXT, value: ' '});
  assert.equal(session.surface.entries[0].enabled, false);

  session = press(handler, host, {type: INPUT_EVENTS.ESCAPE});
  assert.equal(session.surface.mode, 'events');

  session = openEntries(handler, host);
  assert.equal(session.surface.entries[0].enabled, false);
  assert.deepEqual(calls.saved, []);
});

test('/hooks unwinds detail, entries and events one Esc at a time', () => {
  const handler = new HooksCommandHandler();
  const {host} = createHost();
  handler.start('', host);

  let session = openEntries(handler, host);
  session = press(handler, host, {type: INPUT_EVENTS.SUBMIT});
  assert.equal(session.surface.mode, 'entryDetail');

  session = press(handler, host, {type: INPUT_EVENTS.ESCAPE});
  assert.equal(session.surface.mode, 'entries');

  session = press(handler, host, {type: INPUT_EVENTS.ESCAPE});
  assert.equal(session.surface.mode, 'events');

  assert.equal(press(handler, host, {type: INPUT_EVENTS.ESCAPE}), null);
});

test('/hooks closes the field editor before leaving the detail layer', () => {
  const handler = new HooksCommandHandler();
  const {host} = createHost();
  handler.start('', host);

  let session = openEntries(handler, host);
  session = press(handler, host, {type: INPUT_EVENTS.SUBMIT});
  session = press(handler, host, {type: INPUT_EVENTS.SUBMIT});
  assert.equal(session.surface.editTarget, 'command');

  session = press(handler, host, {type: INPUT_EVENTS.ESCAPE});
  assert.equal(session.surface.mode, 'entryDetail');
  assert.equal(session.surface.editTarget, undefined);

  session = press(handler, host, {type: INPUT_EVENTS.ESCAPE});
  assert.equal(session.surface.mode, 'entries');
});

test('/hooks clears the entries error when Esc returns to the events list', () => {
  const handler = new HooksCommandHandler();
  const {host} = createHost({saveResult: {ok: false, error: 'disk full'}});
  handler.start('', host);

  // 列表行是「Hook #1 / 添加 Hook / 保存更改」，连按两次下移到保存行。
  let session = openEntries(handler, host);
  session = press(handler, host, {type: INPUT_EVENTS.MOVE_DOWN});
  session = press(handler, host, {type: INPUT_EVENTS.MOVE_DOWN});
  session = press(handler, host, {type: INPUT_EVENTS.SUBMIT});
  assert.equal(session.surface.mode, 'entries');
  assert.match(session.surface.error, /disk full/);

  session = press(handler, host, {type: INPUT_EVENTS.ESCAPE});
  assert.equal(session.surface.mode, 'events');
  assert.equal(session.surface.error, undefined);
});
