const test = require('node:test');
const assert = require('node:assert/strict');

const { INPUT_EVENTS } = require('../../../src/input/event-types');
const { createTabBarController } = require('../../../src/app/fullscreen/tabs/tab-bar-controller');
const { ActiveInputResolver } = require('../../../src/app/active-input-resolver');
const { InputEventController } = require('../../../src/app/input-event-controller');

function barItem(id, overrides = {}) {
  return { id, title: id, active: false, running: false, unread: false, waiting: false, ...overrides };
}

function createHarness(options = {}) {
  const items = options.items || [barItem('tab-1', { active: true }), barItem('tab-2')];
  const calls = [];
  let risk = options.risk || null;
  let hovered = null;
  const controller = createTabBarController({
    getActiveTabId: () => items.find((item) => item.active)?.id || null,
    getCloseRisk: () => (risk ? { reasons: Array.isArray(risk) ? risk : [risk] } : null),
    getItems: () => items,
    getHoveredRegionId: () => hovered,
    onActivate: (id) => calls.push(`activate:${id}`),
    onClose: (id) => calls.push(`close:${id}`),
    onCreate: () => calls.push('create'),
    onFrame: () => calls.push('frame')
  });

  return { calls, controller, items, setHover: (value) => { hovered = value; } };
}

const click = (controller, target, phase = 'activate') => controller.handlePointer({ kind: 'tab', ...target }, phase);

test('标签栏点击：切换、新建与溢出列表开关', () => {
  const { calls, controller, items } = createHarness();

  assert.equal(controller.id, 'tab-bar');
  assert.equal(typeof controller.getView, 'function');

  click(controller, { action: 'activate', id: 'tab-2' });
  click(controller, { action: 'new' });
  assert.deepEqual(calls, ['activate:tab-2', 'create']);

  // 打开列表只改浮层，不激活任何标签。
  calls.length = 0;
  click(controller, { action: 'list' });
  assert.deepEqual(calls, ['frame']);
  assert.equal(controller.getView().kind, 'tab-list');

  // 再次点击同一入口 = 关闭。
  click(controller, { action: 'list' });
  assert.equal(controller.getView(), null);

  // 点击遮罩同样只关闭，不提交任何标签。
  click(controller, { action: 'list' });
  click(controller, { action: 'dismiss' });
  assert.equal(controller.getView(), null);
  assert.equal(calls.some((call) => call.startsWith('activate:tab-1')), false);
});

test('hover 只改视觉；滚轮只在列表内移动焦点并在边界停止', () => {
  const { calls, controller, items } = createHarness();

  click(controller, { action: 'activate', id: 'tab-2' }, 'hover');
  assert.deepEqual(calls, []);

  // 列表未打开时滚轮不作用于标签栏。
  controller.handleWheel({pane: 'popover'}, 'down');
  assert.deepEqual(calls, []);

  click(controller, { action: 'list' });
  calls.length = 0;
  controller.handleWheel({pane: 'popover'}, 'down');
  assert.equal(controller.getView().selectedIndex, 1);
  controller.handleWheel({pane: 'popover'}, 'down');
  // 已在末尾：不产生新帧，也不提交切换。
  assert.equal(controller.getView().selectedIndex, 1);
  assert.deepEqual(calls, ['frame']);
});

test('关闭：空闲标签直接关闭，有风险时先确认，外部点击与取消都保持原样', () => {
  const idle = createHarness();
  click(idle.controller, { action: 'close', id: 'tab-1' });
  assert.deepEqual(idle.calls, ['close:tab-1']);

  const risky = createHarness({ risk: '有未发送草稿' });
  click(risky.controller, { action: 'close' });
  assert.deepEqual(risky.calls, ['frame']);
  assert.deepEqual(risky.controller.getView(), {
    kind: 'close-confirm',
    reasons: ['有未发送草稿'],
    focusedAction: 'cancel-close'
  });

  // 确认框打开时点击标签本体不切换标签。
  click(risky.controller, { action: 'activate', id: 'tab-2' });
  assert.equal(risky.calls.includes('activate:tab-2'), false);

  click(risky.controller, { action: 'cancel-close' });
  assert.equal(risky.controller.getView(), null);
  click(risky.controller, { action: 'close' });
  click(risky.controller, { action: 'dismiss' });
  assert.equal(risky.controller.getView(), null);
  assert.deepEqual(risky.calls.filter((call) => call.startsWith('close:')), []);

  // 确认按钮执行关闭；关闭后浮层立即消失。
  click(risky.controller, { action: 'close' });
  click(risky.controller, { action: 'confirm-close' });
  assert.deepEqual(risky.calls.filter((call) => call.startsWith('close:')), ['close:tab-1']);
  assert.equal(risky.controller.getView(), null);
});

test('Esc 只吞掉自己打开的浮层，其余按键照常交给 composer', () => {
  const { controller, items } = createHarness();

  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.ESCAPE }), false);

  click(controller, { action: 'list' });
  // 列表打开时仍可继续打字：标签栏不占用任何专用键位。
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.TEXT, value: 'x' }), false);
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.ESCAPE }), true);
  assert.equal(controller.getView(), null);
});

test('标签列表继续透传按键，关闭确认改为模态吞掉按键', () => {
  const {controller: tab} = createHarness({risk: '有未发送草稿'});
  const received = [];
  let menuOpen = true;
  const resolver = new ActiveInputResolver([{
    id: 'session-menu',
    isActive: () => menuOpen,
    handleEvent(event) { received.push(event.type); return true; }
  }]);
  const input = new InputEventController({
    exit() {},
    overlay: (event) => tab.handleEvent(event),
    ports: () => ({resolver})
  });

  // 列表是只读浏览器：除 Esc 外按键继续进入会话输入链。
  click(tab, {action: 'list'});
  assert.ok(tab.getView());
  input.handleEvent({type: INPUT_EVENTS.TEXT, value: 'x'});
  input.handleEvent({type: INPUT_EVENTS.SUBMIT});
  assert.deepEqual(received, [INPUT_EVENTS.TEXT, INPUT_EVENTS.SUBMIT]);
  input.handleEvent({type: INPUT_EVENTS.ESCAPE});
  assert.equal(tab.getView(), null);
  assert.equal(menuOpen, true);

  // 关闭确认持有键盘焦点：同样的按键被卡片消费，会话菜单一个都收不到。
  received.length = 0;
  click(tab, {action: 'close'});
  input.handleEvent({type: INPUT_EVENTS.TEXT, value: 'x'});
  assert.deepEqual(received, []);
  assert.equal(tab.getView().kind, 'close-confirm');
});

test('亮带只在有运行中标签时推进', () => {
  const { controller } = createHarness();

  assert.equal(controller.tick(false), false);
  assert.equal(controller.shimmerStep(), 0);
  assert.equal(controller.tick(true), true);
  assert.equal(controller.shimmerStep(), 1);
});

test('浮层高亮跟指针走：菜单行点亮该行，标签槽位的 hover 不参与', () => {
  const { controller, setHover } = createHarness();

  click(controller, { action: 'list' });
  // 槽位 hover 与菜单行 hover 是两个身份：前者不该让任何行变高亮。
  setHover('tab-bar:tab:activate:tab-2');
  assert.equal(controller.getView().hoveredId, undefined);
  setHover('tab-bar:tab:menu-row:tab-2');
  assert.equal(controller.getView().hoveredId, 'tab-2');

  // 关闭确认的按钮强调同样来自 hover 身份，控制器不另存一份状态。
  const risky = createHarness({ risk: '有未发送草稿' });
  click(risky.controller, { action: 'close' });
  assert.equal(risky.controller.getView().hoveredAction, undefined);
  risky.setHover('tab-bar:tab:confirm-close:');
  assert.equal(
    risky.controller.getView().hoveredAction,
    'confirm-close'
  );
  risky.setHover('tab-bar:tab:cancel-close:');
  assert.equal(
    risky.controller.getView().hoveredAction,
    'cancel-close'
  );
});

test('标签快捷键：新建与顺序切换走同名鼠标动作', () => {
  const { calls, controller, items } = createHarness();

  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.NEW_TAB }), true);
  assert.deepEqual(calls, ['create']);

  calls.length = 0;
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.NEXT_TAB }), true);
  assert.deepEqual(calls, ['activate:tab-2']);

  // 末位继续向后环绕到首位，首位向前环绕到末位。
  items.forEach((item) => { item.active = item.id === 'tab-2'; });
  calls.length = 0;
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.NEXT_TAB }), true);
  assert.deepEqual(calls, ['activate:tab-1']);

  items.forEach((item) => { item.active = item.id === 'tab-1'; });
  calls.length = 0;
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.PREVIOUS_TAB }), true);
  assert.deepEqual(calls, ['activate:tab-2']);
});

test('标签快捷键：单标签空转与直跳越界都只消费不动作', () => {
  const single = createHarness({ items: [barItem('tab-1', { active: true })] });

  assert.equal(single.controller.handleEvent({ type: INPUT_EVENTS.NEXT_TAB }), true);
  assert.equal(single.controller.handleEvent({ type: INPUT_EVENTS.PREVIOUS_TAB }), true);
  // 空转不请求重绘：空闲标签栏不该产生新帧。
  assert.deepEqual(single.calls, []);

  const { calls, controller } = createHarness();
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.SELECT_TAB, index: 2 }), true);
  assert.deepEqual(calls, ['activate:tab-2']);

  calls.length = 0;
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.SELECT_TAB, index: 5 }), true);
  assert.deepEqual(calls, []);
});

test('标签快捷键：列表打开时按点击语义执行并收起列表', () => {
  const { calls, controller } = createHarness();

  click(controller, { action: 'list' });
  assert.equal(controller.getView().kind, 'tab-list');

  calls.length = 0;
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.NEXT_TAB }), true);
  assert.deepEqual(calls, ['activate:tab-2']);
  assert.equal(controller.getView(), null);

  click(controller, { action: 'list' });
  calls.length = 0;
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.NEW_TAB }), true);
  assert.deepEqual(calls, ['create']);
  assert.equal(controller.getView(), null);
});

test('标签快捷键：关闭确认打开时被卡片消费且不产生动作', () => {
  const { calls, controller } = createHarness({ risk: '有未发送草稿' });

  click(controller, { action: 'close' });
  assert.equal(controller.getView().kind, 'close-confirm');

  calls.length = 0;
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.NEW_TAB }), true);
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.NEXT_TAB }), true);
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.SELECT_TAB, index: 1 }), true);
  assert.deepEqual(calls, []);
  assert.equal(controller.getView().kind, 'close-confirm');
});

test('标签快捷键：Ctrl+W 关闭当前标签，风险标签只弹确认卡片', () => {
  const idle = createHarness();

  assert.equal(idle.controller.handleEvent({ type: INPUT_EVENTS.CLOSE_TAB }), true);
  assert.deepEqual(idle.calls, ['close:tab-1']);

  // 有风险时与点击关闭按钮同义：只弹卡片，默认焦点在「取消」，直接 Enter 不会关闭。
  const risky = createHarness({ risk: '有未发送草稿' });
  assert.equal(risky.controller.handleEvent({ type: INPUT_EVENTS.CLOSE_TAB }), true);
  assert.equal(risky.controller.getView().kind, 'close-confirm');
  assert.equal(risky.controller.getView().focusedAction, 'cancel-close');
  assert.deepEqual(risky.calls.filter((call) => call.startsWith('close:')), []);

  assert.equal(risky.controller.handleEvent({ type: INPUT_EVENTS.SUBMIT }), true);
  assert.equal(risky.controller.getView(), null);
  assert.deepEqual(risky.calls.filter((call) => call.startsWith('close:')), []);

  // 卡片打开期间再按 Ctrl+W 也只被卡片吞掉，不会反复请求关闭。
  const guarded = createHarness({ risk: '有未发送草稿' });
  guarded.controller.handleEvent({ type: INPUT_EVENTS.CLOSE_TAB });
  assert.equal(guarded.controller.handleEvent({ type: INPUT_EVENTS.CLOSE_TAB }), true);
  assert.equal(guarded.controller.getView().kind, 'close-confirm');
  assert.deepEqual(guarded.calls.filter((call) => call.startsWith('close:')), []);
});

test('标签快捷键：列表打开时 Ctrl+W 关标签并收起列表', () => {
  const { calls, controller } = createHarness();

  click(controller, { action: 'list' });
  assert.equal(controller.getView().kind, 'tab-list');

  calls.length = 0;
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.CLOSE_TAB }), true);
  assert.equal(controller.getView(), null);
  assert.deepEqual(calls, ['close:tab-1']);
});

test('关闭确认：默认焦点在取消，Tab 切换后 Enter 才执行关闭', () => {
  const { calls, controller } = createHarness({ risk: '有未发送草稿' });

  click(controller, { action: 'close' });
  assert.equal(controller.getView().focusedAction, 'cancel-close');

  // 默认焦点下回车等于取消：标签保持原样，也不执行关闭事务。
  calls.length = 0;
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.SUBMIT }), true);
  assert.deepEqual(calls, ['frame']);
  assert.equal(controller.getView(), null);

  // 先切到确认再回车才关闭。
  click(controller, { action: 'close' });
  calls.length = 0;
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.TAB }), true);
  assert.equal(controller.getView().focusedAction, 'confirm-close');
  assert.deepEqual(calls, ['frame']);
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.SUBMIT }), true);
  assert.deepEqual(calls, ['frame', 'close:tab-1']);
  assert.equal(controller.getView(), null);

  // Esc 直接取消，不需要先移动焦点。
  click(controller, { action: 'close' });
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.ESCAPE }), true);
  assert.equal(controller.getView(), null);
});

test('关闭确认：四种切换键都只翻转到另一个按钮，悬停不改变焦点', () => {
  const { calls, controller, setHover } = createHarness({ risk: '有未发送草稿' });

  for (const type of [INPUT_EVENTS.TAB, INPUT_EVENTS.SHIFT_TAB, INPUT_EVENTS.MOVE_LEFT, INPUT_EVENTS.MOVE_RIGHT]) {
    click(controller, { action: 'close' });
    assert.equal(controller.getView().focusedAction, 'cancel-close');
    assert.equal(controller.handleEvent({ type }), true);
    assert.equal(controller.getView().focusedAction, 'confirm-close');
    assert.equal(controller.handleEvent({ type }), true);
    assert.equal(controller.getView().focusedAction, 'cancel-close');
    click(controller, { action: 'cancel-close' });
  }

  // 指针悬停不改变键盘焦点：此时回车仍然是取消。
  click(controller, { action: 'close' });
  setHover('tab-bar:tab:confirm-close:');
  assert.equal(controller.getView().hoveredAction, 'confirm-close');
  assert.equal(controller.getView().focusedAction, 'cancel-close');
  calls.length = 0;
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.SUBMIT }), true);
  assert.deepEqual(calls.filter((call) => call.startsWith('close:')), []);
});

test('关闭确认：其余按键被吞掉但不产生动作，进程退出键不被拦截', () => {
  const { calls, controller } = createHarness({ risk: '有未发送草稿' });

  click(controller, { action: 'close' });
  calls.length = 0;

  for (const event of [
    { type: INPUT_EVENTS.TEXT, value: 'x' },
    { type: INPUT_EVENTS.INSERT_NEWLINE },
    { type: INPUT_EVENTS.BACKSPACE },
    { type: INPUT_EVENTS.MOVE_UP },
    { type: INPUT_EVENTS.UNKNOWN }
  ]) {
    assert.equal(controller.handleEvent(event), true);
  }
  assert.deepEqual(calls, []);
  assert.equal(controller.getView().kind, 'close-confirm');

  // 退出属于进程语义而不是会话输入链：交给既有退出路径。
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.EXIT }), false);
  assert.equal(controller.getView().kind, 'close-confirm');
});

