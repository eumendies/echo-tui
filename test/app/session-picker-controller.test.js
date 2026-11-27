const test = require('node:test');
const assert = require('node:assert/strict');

const {SessionPickerController} = require('../../src/app/modal/session-picker-controller');
const {INPUT_EVENTS} = require('../../src/input/event-types');

// 列表右栏按本地时区展示，因此夹具也按本地时间构造，避免测试依赖运行机器的时区。
const at = (month, day, hour, minute) => new Date(2026, month - 1, day, hour, minute).toISOString();
const CANDIDATES = [
  {sessionId: 's1', title: 'Fullscreen transcript 滚动与锚点', updatedAt: at(11, 26, 15, 42)},
  {sessionId: 's2', title: '统一 composer 与状态栏样式', updatedAt: at(11, 26, 13, 18)},
  {sessionId: 's3', title: '命令面板：键盘焦点与返回', updatedAt: at(11, 25, 10, 7)}
];

function createHarness(options = {}) {
  const calls = [];
  const errors = [];
  const candidates = options.candidates || CANDIDATES;
  const controller = new SessionPickerController({
    candidates: () => candidates,
    currentSessionId: () => (options.currentSessionId === undefined ? 's2' : options.currentSessionId),
    onSwitch: (sessionId) => calls.push(`switch:${sessionId}`),
    onChange: () => calls.push('render'),
    onError: (message) => errors.push(message)
  });

  return {calls, controller, errors};
}

function key(type) {
  return {type};
}

test('opening exposes the session list with the current badge and update times', () => {
  const {calls, controller} = createHarness();

  assert.equal(controller.isActive(), false);
  assert.equal(controller.getSnapshot(), null);

  controller.open();

  assert.equal(controller.isActive(), true);
  const snapshot = controller.getSnapshot();
  assert.equal(snapshot.kind, 'list-picker');
  assert.equal(snapshot.title, '切换会话');
  assert.equal(snapshot.selectedIndex, 1);
  assert.deepEqual(snapshot.items, [
    {label: 'Fullscreen transcript 滚动与锚点', meta: '11-26 15:42'},
    {label: '统一 composer 与状态栏样式', meta: '11-26 13:18', badge: '当前'},
    {label: '命令面板：键盘焦点与返回', meta: '11-25 10:07'}
  ]);
  assert.deepEqual(calls, ['render']);
});

test('a session that has not been persisted yet lands on the first candidate without a badge', () => {
  const {controller} = createHarness({currentSessionId: null});

  controller.open();

  const snapshot = controller.getSnapshot();
  assert.equal(snapshot.selectedIndex, 0);
  assert.equal(snapshot.items.some((item) => item.badge), false);
});

test('an invalid update time drops the side column instead of showing a placeholder', () => {
  const {controller} = createHarness({
    candidates: [{sessionId: 's1', title: '会话一', updatedAt: 'not-a-date'}]
  });

  controller.open();

  // 无效时间不产出右栏列；当前会话是 s2，因此也没有徽标。
  assert.deepEqual(controller.getSnapshot().items, [{label: '会话一'}]);
});

test('opening without candidates is refused with a notice', () => {
  const {calls, controller, errors} = createHarness({candidates: []});

  controller.open();

  assert.equal(controller.isActive(), false);
  assert.deepEqual(calls, []);
  assert.deepEqual(errors, ['当前目录没有可切换的会话']);
});

test('arrow keys move the focus, stop at the boundaries and never switch by themselves', () => {
  const {calls, controller} = createHarness();
  controller.open();
  calls.length = 0;

  assert.equal(controller.handleEvent(key(INPUT_EVENTS.MOVE_DOWN)), true);
  assert.equal(controller.getSnapshot().selectedIndex, 2);
  assert.equal(controller.handleEvent(key(INPUT_EVENTS.MOVE_DOWN)), true);
  assert.equal(controller.getSnapshot().selectedIndex, 2);
  assert.equal(controller.handleEvent(key(INPUT_EVENTS.MOVE_UP)), true);
  assert.equal(controller.getSnapshot().selectedIndex, 1);
  assert.deepEqual(calls, ['render', 'render']);
  assert.equal(controller.isActive(), true);
});

test('Home and End jump to the ends of the list', () => {
  const {controller} = createHarness();
  controller.open();

  controller.handleEvent(key(INPUT_EVENTS.MOVE_END));
  assert.equal(controller.getSnapshot().selectedIndex, 2);
  controller.handleEvent(key(INPUT_EVENTS.MOVE_HOME));
  assert.equal(controller.getSnapshot().selectedIndex, 0);
});

test('Enter switches to the focused session and closes the picker', () => {
  const {calls, controller} = createHarness();
  controller.open();
  calls.length = 0;

  controller.handleEvent(key(INPUT_EVENTS.MOVE_UP));
  controller.handleEvent(key(INPUT_EVENTS.SUBMIT));

  assert.deepEqual(calls, ['render', 'render', 'switch:s1']);
  assert.equal(controller.isActive(), false);
  assert.equal(controller.getSnapshot(), null);
});

test('Escape closes without switching', () => {
  const {calls, controller} = createHarness();
  controller.open();
  calls.length = 0;

  assert.equal(controller.handleEvent(key(INPUT_EVENTS.ESCAPE)), true);

  assert.equal(controller.isActive(), false);
  assert.deepEqual(calls, ['render']);
});

test('any other key closes the picker and passes through to the composer', () => {
  const {controller} = createHarness();
  controller.open();

  assert.equal(controller.handleEvent(key(INPUT_EVENTS.TEXT)), false);
  assert.equal(controller.isActive(), false);
});

test('clicking a row switches and clicking outside or while closed does nothing', () => {
  const {calls, controller} = createHarness();

  controller.activate(2);
  assert.deepEqual(calls, []);

  controller.open();
  calls.length = 0;
  controller.activate(2);

  assert.deepEqual(calls, ['render', 'switch:s3']);
  assert.equal(controller.isActive(), false);
});

test('the wheel moves the focus one item per step and never submits', () => {
  const {calls, controller} = createHarness();
  controller.open();
  calls.length = 0;

  controller.handleWheel('down');
  assert.equal(controller.getSnapshot().selectedIndex, 2);
  controller.handleWheel('down');
  assert.equal(controller.getSnapshot().selectedIndex, 2);
  controller.handleWheel('up');
  assert.equal(controller.getSnapshot().selectedIndex, 1);
  assert.deepEqual(calls, ['render', 'render']);
  assert.equal(controller.isActive(), true);
});
