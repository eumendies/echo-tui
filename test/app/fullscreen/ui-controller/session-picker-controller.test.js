const test = require('node:test');
const assert = require('node:assert/strict');

const {SessionPickerController} = require('../../../../src/app/fullscreen/ui-controller/session-picker-controller');
const {INPUT_EVENTS} = require('../../../../src/input/event-types');

// 列表右栏按本地时区展示，因此夹具也按本地时间构造，避免测试依赖运行机器的时区。
const at = (month, day, hour, minute) => new Date(2026, month - 1, day, hour, minute).toISOString();
const CANDIDATES = [
  {sessionId: 's1', title: 'Fullscreen transcript 滚动与锚点', updatedAt: at(11, 26, 15, 42)},
  {sessionId: 's2', title: '统一 composer 与状态栏样式', updatedAt: at(11, 26, 13, 18)},
  {sessionId: 's3', title: '命令面板：键盘焦点与返回', updatedAt: at(11, 25, 10, 7)}
];
// 动作行恒在首位，只带主文本：没有更新时间，也没有「当前」徽标。
const NEW_SESSION_ROW = {label: '＋ 新建会话'};

function createHarness(options = {}) {
  const calls = [];
  const candidates = options.candidates || CANDIDATES;
  const controller = new SessionPickerController({
    candidates: () => candidates,
    currentSessionId: () => (options.currentSessionId === undefined ? 's2' : options.currentSessionId),
    onSwitch: (sessionId) => calls.push(`switch:${sessionId}`),
    onNewSession: () => calls.push('new-session'),
    onChange: () => calls.push('render')
  });

  return {calls, controller};
}

function key(type) {
  return {type};
}

test('opening exposes the new-session action row and the session list with the current badge', () => {
  const {calls, controller} = createHarness();

  assert.equal(controller.isActive(), false);
  assert.equal(controller.getView(), null);

  controller.open();

  assert.equal(controller.isActive(), true);
  const snapshot = controller.getView();
  assert.equal(snapshot.kind, 'list-picker');
  assert.equal(snapshot.title, '切换会话');
  // 动作行占据下标 0，当前会话 s2 因此落在下标 2。
  assert.equal(snapshot.selectedIndex, 2);
  assert.deepEqual(snapshot.items, [
    NEW_SESSION_ROW,
    {label: 'Fullscreen transcript 滚动与锚点', meta: '11-26 15:42'},
    {label: '统一 composer 与状态栏样式', meta: '11-26 13:18', badge: '当前'},
    {label: '命令面板：键盘焦点与返回', meta: '11-25 10:07'}
  ]);
  assert.deepEqual(calls, ['render']);
});

test('a session that has not been persisted yet lands on the first session row without a badge', () => {
  const {controller} = createHarness({currentSessionId: null});

  controller.open();

  const snapshot = controller.getView();
  assert.equal(snapshot.selectedIndex, 1);
  assert.equal(snapshot.items.some((item) => item.badge), false);
});

test('an invalid update time drops the side column instead of showing a placeholder', () => {
  const {controller} = createHarness({
    candidates: [{sessionId: 's1', title: '会话一', updatedAt: 'not-a-date'}]
  });

  controller.open();

  // 无效时间不产出右栏列；当前会话是 s2，因此也没有徽标。
  assert.deepEqual(controller.getView().items, [NEW_SESSION_ROW, {label: '会话一'}]);
});

test('opening without persisted sessions still shows the action row', () => {
  const {calls, controller} = createHarness({candidates: [], currentSessionId: null});

  controller.open();

  assert.equal(controller.isActive(), true);
  assert.deepEqual(controller.getView().items, [NEW_SESSION_ROW]);
  assert.equal(controller.getView().selectedIndex, 0);
  assert.deepEqual(calls, ['render']);
});

test('arrow keys move the focus, stop at the boundaries and never submit by themselves', () => {
  const {calls, controller} = createHarness();
  controller.open();
  calls.length = 0;

  assert.equal(controller.handleEvent(key(INPUT_EVENTS.MOVE_DOWN)), true);
  assert.equal(controller.getView().selectedIndex, 3);
  assert.equal(controller.handleEvent(key(INPUT_EVENTS.MOVE_DOWN)), true);
  assert.equal(controller.getView().selectedIndex, 3);
  assert.equal(controller.handleEvent(key(INPUT_EVENTS.MOVE_UP)), true);
  assert.equal(controller.getView().selectedIndex, 2);
  assert.deepEqual(calls, ['render', 'render']);
  assert.equal(controller.isActive(), true);
});

test('Home lands on the action row and End lands on the last session', () => {
  const {controller} = createHarness();
  controller.open();

  controller.handleEvent(key(INPUT_EVENTS.MOVE_END));
  assert.equal(controller.getView().selectedIndex, 3);
  controller.handleEvent(key(INPUT_EVENTS.MOVE_HOME));
  assert.equal(controller.getView().selectedIndex, 0);
  assert.deepEqual(controller.getView().items[0], NEW_SESSION_ROW);
});

test('Enter switches to the focused session and closes the picker', () => {
  const {calls, controller} = createHarness();
  controller.open();
  calls.length = 0;

  controller.handleEvent(key(INPUT_EVENTS.MOVE_UP));
  controller.handleEvent(key(INPUT_EVENTS.SUBMIT));

  assert.deepEqual(calls, ['render', 'render', 'switch:s1']);
  assert.equal(controller.isActive(), false);
  assert.equal(controller.getView(), null);
});

test('Enter on the action row asks for a new session and never loads an existing one', () => {
  const {calls, controller} = createHarness();
  controller.open();
  calls.length = 0;

  controller.handleEvent(key(INPUT_EVENTS.MOVE_HOME));
  controller.handleEvent(key(INPUT_EVENTS.SUBMIT));

  assert.deepEqual(calls, ['render', 'render', 'new-session']);
  assert.equal(controller.isActive(), false);
  assert.equal(controller.getView(), null);
});

test('Escape closes without switching or creating a session', () => {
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

test('clicking a session row switches, clicking the action row creates, clicking outside does nothing', () => {
  const {calls, controller} = createHarness();

  controller.activate(3);
  assert.deepEqual(calls, []);

  controller.open();
  calls.length = 0;
  controller.activate(3);

  assert.deepEqual(calls, ['render', 'switch:s3']);
  assert.equal(controller.isActive(), false);

  controller.open();
  calls.length = 0;
  controller.activate(0);

  assert.deepEqual(calls, ['render', 'new-session']);
  assert.equal(controller.isActive(), false);
});

test('the wheel moves the focus one item per step and never submits', () => {
  const {calls, controller} = createHarness();
  controller.open();
  calls.length = 0;

  controller.handleWheel({pane: 'popover'}, 'down');
  assert.equal(controller.getView().selectedIndex, 3);
  controller.handleWheel({pane: 'popover'}, 'down');
  assert.equal(controller.getView().selectedIndex, 3);
  controller.handleWheel({pane: 'popover'}, 'up');
  assert.equal(controller.getView().selectedIndex, 2);
  controller.handleWheel({pane: 'popover'}, 'up');
  controller.handleWheel({pane: 'popover'}, 'up');
  assert.equal(controller.getView().selectedIndex, 0);
  controller.handleWheel({pane: 'popover'}, 'up');
  assert.equal(controller.getView().selectedIndex, 0);
  assert.deepEqual(calls, ['render', 'render', 'render', 'render']);
  assert.equal(controller.isActive(), true);
});
