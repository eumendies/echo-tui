const assert = require('node:assert/strict');
const test = require('node:test');

const {createSelectionAutoscroll} = require('../../../src/app/fullscreen/selection-autoscroll');

// 默认节奏 50ms 一行；测试用假计时器推进，不做真实等待。
const INTERVAL_MS = 50;

function createHarness(options = {}) {
  const calls = [];
  let remaining = options.steps ?? Number.POSITIVE_INFINITY;

  return {
    calls,
    autoscroll: createSelectionAutoscroll({
      scroll(direction) {
        calls.push(direction);
        remaining -= 1;
        return remaining >= 0;
      }
    })
  };
}

test('a boundary edge scrolls one line per interval and only that direction', (t) => {
  t.mock.timers.enable({apis: ['setInterval']});
  const {autoscroll, calls} = createHarness();

  autoscroll.pump('up');
  // 起表本身不滚动：首帧滚动来自第一个节奏点。
  assert.deepEqual(calls, []);

  t.mock.timers.tick(INTERVAL_MS);
  t.mock.timers.tick(INTERVAL_MS);
  assert.deepEqual(calls, ['up', 'up']);

  autoscroll.stop();
});

test('pumping the same edge twice keeps a single rhythm', (t) => {
  t.mock.timers.enable({apis: ['setInterval']});
  const {autoscroll, calls} = createHarness();

  autoscroll.pump('up');
  autoscroll.pump('up');
  t.mock.timers.tick(INTERVAL_MS);

  assert.deepEqual(calls, ['up']);
  autoscroll.stop();
});

test('pumping the window interior stops a running autoscroll', (t) => {
  t.mock.timers.enable({apis: ['setInterval']});
  const {autoscroll, calls} = createHarness();

  autoscroll.pump('down');
  t.mock.timers.tick(INTERVAL_MS);
  autoscroll.pump(null);
  t.mock.timers.tick(INTERVAL_MS * 3);

  assert.deepEqual(calls, ['down']);
});

test('autoscroll stops by itself once the viewport cannot scroll any further', (t) => {
  t.mock.timers.enable({apis: ['setInterval']});
  const {autoscroll, calls} = createHarness({steps: 1});

  autoscroll.pump('up');
  t.mock.timers.tick(INTERVAL_MS);
  // 第二次拿到 false（已到缓冲边界）后自行停表。
  t.mock.timers.tick(INTERVAL_MS);
  t.mock.timers.tick(INTERVAL_MS * 3);

  assert.deepEqual(calls, ['up', 'up']);
});

test('stopping releases the timer so a later pump starts a fresh rhythm', (t) => {
  t.mock.timers.enable({apis: ['setInterval']});
  const {autoscroll, calls} = createHarness();

  autoscroll.pump('down');
  autoscroll.stop();
  t.mock.timers.tick(INTERVAL_MS * 3);
  assert.deepEqual(calls, []);

  autoscroll.pump('up');
  t.mock.timers.tick(INTERVAL_MS);
  assert.deepEqual(calls, ['up']);
  autoscroll.stop();
});
