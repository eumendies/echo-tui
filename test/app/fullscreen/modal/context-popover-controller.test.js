const test = require('node:test');
const assert = require('node:assert/strict');

const { ContextPopoverController } = require('../../../../src/app/fullscreen/modal/context-popover-controller');
const { INPUT_EVENTS } = require('../../../../src/input/event-types');

const USAGE = {
  usedTokens: 48000,
  contextWindow: 128000,
  source: 'provider',
  segments: [{ category: 'messages', tokens: 48000 }]
};

function createHarness(usage = USAGE) {
  const calls = [];
  let current = usage;
  const controller = new ContextPopoverController({
    getUsage: () => current,
    onChange: () => calls.push('render')
  });

  return {
    calls,
    controller,
    setUsage: (next) => { current = next; }
  };
}

test('opening exposes the current provider usage and requests one redraw', () => {
  const { calls, controller } = createHarness();

  assert.equal(controller.isActive(), false);
  assert.equal(controller.getSnapshot(), null);

  controller.open();

  assert.equal(controller.isActive(), true);
  assert.deepEqual(controller.getSnapshot(), { kind: 'context-usage', title: '上下文占用', usage: USAGE });
  assert.deepEqual(calls, ['render']);
});

test('opening without provider usage changes nothing', () => {
  const { calls, controller } = createHarness(null);

  controller.open();

  assert.equal(controller.isActive(), false);
  assert.equal(controller.getSnapshot(), null);
  assert.deepEqual(calls, []);
});

test('escape closes and is consumed while other keys close and pass through', () => {
  const { calls, controller } = createHarness();

  controller.open();
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.ESCAPE }), true);
  assert.equal(controller.isActive(), false);

  controller.open();
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.TEXT }), false);
  assert.equal(controller.isActive(), false);
  assert.deepEqual(calls, ['render', 'render', 'render', 'render']);
});

test('a closed controller ignores keyboard events', () => {
  const { calls, controller } = createHarness();

  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.ESCAPE }), false);
  assert.deepEqual(calls, []);
});

test('losing usage hides the card and does not resurrect it when usage returns', () => {
  const { calls, controller, setUsage } = createHarness();

  controller.open();
  setUsage(null);

  assert.equal(controller.isActive(), false);
  assert.equal(controller.getSnapshot(), null);

  setUsage(USAGE);
  assert.equal(controller.isActive(), false);
  assert.equal(controller.getSnapshot(), null);
  assert.deepEqual(calls, ['render']);
});

test('a new usage snapshot updates the card without reopening it', () => {
  const { controller, setUsage } = createHarness();
  const next = { ...USAGE, usedTokens: 96000 };

  controller.open();
  setUsage(next);

  assert.deepEqual(controller.getSnapshot().usage, next);
});

test('closing an open card requests a redraw exactly once', () => {
  const { calls, controller } = createHarness();

  controller.open();
  controller.close();
  controller.close();

  assert.equal(controller.isActive(), false);
  assert.deepEqual(calls, ['render', 'render']);
});
