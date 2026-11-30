const test = require('node:test');
const assert = require('node:assert/strict');

const {INPUT_EVENTS} = require('../../src/input/event-types');
const {EffortCommandHandler} = require('../../src/commands/effort-command-handler');
const {FullscreenEffortCommandHandler} = require('../../src/commands/fullscreen/effort-command-handler');
const {createFullscreenCommandHandlers} = require('../../src/commands/fullscreen');

const INFO = {
  currentModelLabel: 'gpt-5',
  efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
  selectedIndex: 2
};

function createHarness(options = {}) {
  let active = null;
  const calls = {closes: 0, opens: 0, selects: [], updates: 0};
  const host = {
    model: {
      createEffortCommandInfo: () => options.info || INFO,
      selectEffort(effort) {
        calls.selects.push(effort);
        return options.selectResult || {ok: true};
      }
    },
    session: {
      open(session) {
        active = session;
        calls.opens += 1;
      },
      update(patch) {
        active = {...active, ...patch};
        calls.updates += 1;
      },
      close() {
        active = null;
        calls.closes += 1;
      },
      getActive() {
        return active;
      }
    },
    ui: {render() {}}
  };
  const handler = new FullscreenEffortCommandHandler();

  return {
    calls,
    handler,
    host,
    press(event) {
      handler.handleEvent(active, event, host);
    },
    session() {
      return active;
    },
    start(text = '/effort') {
      handler.start(text, host);
      return active;
    }
  };
}

test('fullscreen effort opens with applied and selected at the current effort', () => {
  const harness = createHarness();
  const session = harness.start();

  assert.equal(session.commandName, 'effort');
  assert.equal(session.surface.kind, 'effort');
  assert.equal(session.surface.modelLabel, 'gpt-5');
  assert.equal(session.surface.appliedIndex, 2);
  assert.equal(session.surface.selectedIndex, 2);
  assert.deepEqual(session.surface.options.map((option) => option.label), ['NONE', 'LOW', 'MED', 'HIGH', 'XHIGH', 'MAX']);
  assert.deepEqual(session.surface.options.map((option) => option.value), INFO.efforts);
  assert.match(session.surface.options[2].description, /响应速度/u);
  assert.equal(harness.handler.match('/effort'), true);
  assert.equal(harness.handler.match('/effortx'), false);
});

test('left and right only move the preview and stop at both ends', () => {
  const harness = createHarness();
  harness.start();

  harness.press({type: INPUT_EVENTS.MOVE_LEFT});
  assert.equal(harness.session().surface.selectedIndex, 1);
  assert.equal(harness.session().surface.appliedIndex, 2);
  assert.deepEqual(harness.calls.selects, []);

  for (let index = 0; index < 5; index += 1) harness.press({type: INPUT_EVENTS.MOVE_LEFT});
  assert.equal(harness.session().surface.selectedIndex, 0);

  for (let index = 0; index < 8; index += 1) harness.press({type: INPUT_EVENTS.MOVE_RIGHT});
  assert.equal(harness.session().surface.selectedIndex, 5);
  assert.deepEqual(harness.calls.selects, []);
});

test('Enter applies the preview and closes; Esc closes without writing', () => {
  const applied = createHarness();
  applied.start();
  applied.press({type: INPUT_EVENTS.MOVE_RIGHT});
  applied.press({type: INPUT_EVENTS.SUBMIT});

  assert.deepEqual(applied.calls.selects, ['high']);
  assert.equal(applied.calls.closes, 1);
  assert.equal(applied.session(), null);

  const cancelled = createHarness();
  cancelled.start();
  cancelled.press({type: INPUT_EVENTS.MOVE_RIGHT});
  cancelled.press({type: INPUT_EVENTS.ESCAPE});
  assert.deepEqual(cancelled.calls.selects, []);
  assert.equal(cancelled.calls.closes, 1);
});

test('a save failure keeps the effort surface and shows the safe error', () => {
  const harness = createHarness({selectResult: {ok: false, error: 'EACCES'}});
  harness.start();
  harness.press({type: INPUT_EVENTS.SUBMIT});

  assert.deepEqual(harness.calls.selects, ['medium']);
  assert.equal(harness.calls.closes, 0);
  assert.equal(harness.session().surface.kind, 'info');
  assert.match(harness.session().surface.lines.join('\n'), /EACCES/u);
  assert.equal(harness.session().data.selectedIndex, 2);
});

test('configuration errors open the shared info surface and close on Esc', () => {
  const harness = createHarness({info: {error: 'LLM 配置缺少 models'}});
  const session = harness.start();

  assert.equal(session.surface.kind, 'info');
  assert.equal(session.data, null);
  assert.match(session.surface.lines.join('\n'), /LLM 配置缺少 models/u);
  harness.press({type: INPUT_EVENTS.ESCAPE});
  assert.equal(harness.calls.closes, 1);
});

test('argument and invalid-level paths delegate to the shared handler', () => {
  const direct = createHarness();
  direct.start('/effort HIGH');
  assert.deepEqual(direct.calls.selects, ['high']);
  assert.equal(direct.calls.opens, 0);
  assert.equal(direct.session(), null);

  const invalid = createHarness();
  const session = invalid.start('/effort med');
  assert.equal(session.surface.kind, 'info');
  assert.equal(session.handler instanceof EffortCommandHandler, true);
  assert.match(session.surface.lines.join('\n'), /无法匹配推理等级/u);
  assert.deepEqual(invalid.calls.selects, []);
});

test('pointer hits preview only, and invalid indexes are ignored', () => {
  const harness = createHarness();
  harness.start();

  harness.handler.handlePointer(harness.session(), {kind: 'command_effort_index', index: 4}, false, harness.host);
  assert.equal(harness.session().surface.selectedIndex, 4);
  assert.equal(harness.session().surface.appliedIndex, 2);
  assert.deepEqual(harness.calls.selects, []);

  harness.handler.handlePointer(harness.session(), {kind: 'command_effort_index', index: 4}, true, harness.host);
  assert.deepEqual(harness.calls.selects, []);
  assert.equal(harness.calls.closes, 0);

  for (const index of [-1, 6, 99, 1.5]) {
    harness.handler.handlePointer(harness.session(), {kind: 'command_effort_index', index}, true, harness.host);
    assert.equal(harness.session().surface.selectedIndex, 4);
  }

  harness.handler.handlePointer(harness.session(), {kind: 'command_status_page', page: 'overview'}, true, harness.host);
  assert.equal(harness.session().surface.selectedIndex, 4);
});

test('fullscreen handler set replaces effort but leaves the shared keyboard handler untouched', () => {
  const shared = new EffortCommandHandler();
  const selected = createFullscreenCommandHandlers([shared, {name: 'help'}]);

  assert.equal(selected[0] instanceof FullscreenEffortCommandHandler, true);
  assert.equal(selected[1].name, 'help');
  assert.equal(shared.handlePointer, undefined);
});
