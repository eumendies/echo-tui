const test = require('node:test');
const assert = require('node:assert/strict');

const { INPUT_EVENTS } = require('../../../src/input/event-types');
const { createTabBarController } = require('../../../src/app/fullscreen/tabs/tab-bar-controller');

function barItem(id, overrides = {}) {
  return { id, title: id, active: false, running: false, unread: false, waiting: false, ...overrides };
}

function createHarness(options = {}) {
  const items = options.items || [barItem('tab-1', { active: true }), barItem('tab-2')];
  const calls = [];
  let risk = options.risk || null;
  const controller = createTabBarController({
    getActiveIndex: () => items.findIndex((item) => item.active),
    getActiveTabId: () => items.find((item) => item.active)?.id || null,
    getCloseRisk: () => (risk ? { reason: risk } : null),
    getItems: () => items,
    onActivate: (id) => calls.push(`activate:${id}`),
    onClose: (id) => calls.push(`close:${id}`),
    onCreate: () => calls.push('create'),
    onFrame: () => calls.push('frame')
  });

  return { calls, controller, items };
}

const click = (controller, target, phase = 'activate') => controller.handlePointer({ kind: 'tab', ...target }, phase);

test('标签栏点击：切换、新建与溢出列表开关', () => {
  const { calls, controller, items } = createHarness();

  click(controller, { action: 'activate', id: 'tab-2' });
  click(controller, { action: 'new' });
  assert.deepEqual(calls, ['activate:tab-2', 'create']);

  // 打开列表只改浮层，不激活任何标签。
  calls.length = 0;
  click(controller, { action: 'list' });
  assert.deepEqual(calls, ['frame']);
  assert.equal(controller.createOverlayState(items).kind, 'tab-list');

  // 再次点击同一入口 = 关闭。
  click(controller, { action: 'list' });
  assert.equal(controller.createOverlayState(items), null);

  // 点击遮罩同样只关闭，不提交任何标签。
  click(controller, { action: 'list' });
  click(controller, { action: 'dismiss' });
  assert.equal(controller.createOverlayState(items), null);
  assert.equal(calls.some((call) => call.startsWith('activate:tab-1')), false);
});

test('hover 只改视觉；滚轮只在列表内移动焦点并在边界停止', () => {
  const { calls, controller, items } = createHarness();

  click(controller, { action: 'activate', id: 'tab-2' }, 'hover');
  assert.deepEqual(calls, []);

  // 列表未打开时滚轮不作用于标签栏。
  controller.handleWheel('down');
  assert.deepEqual(calls, []);

  click(controller, { action: 'list' });
  calls.length = 0;
  controller.handleWheel('down');
  assert.equal(controller.createOverlayState(items).selectedIndex, 1);
  controller.handleWheel('down');
  // 已在末尾：不产生新帧，也不提交切换。
  assert.equal(controller.createOverlayState(items).selectedIndex, 1);
  assert.deepEqual(calls, ['frame']);
});

test('关闭：空闲标签直接关闭，有风险时先确认，外部点击与取消都保持原样', () => {
  const idle = createHarness();
  click(idle.controller, { action: 'close', id: 'tab-1' });
  assert.deepEqual(idle.calls, ['close:tab-1']);

  const risky = createHarness({ risk: '有未发送草稿' });
  click(risky.controller, { action: 'close' });
  assert.deepEqual(risky.calls, ['frame']);
  assert.deepEqual(risky.controller.createOverlayState(risky.items), {
    kind: 'close-confirm',
    title: 'tab-1',
    reason: '有未发送草稿'
  });

  // 确认框打开时点击标签本体不切换标签。
  click(risky.controller, { action: 'activate', id: 'tab-2' });
  assert.equal(risky.calls.includes('activate:tab-2'), false);

  click(risky.controller, { action: 'cancel-close' });
  assert.equal(risky.controller.createOverlayState(risky.items), null);
  click(risky.controller, { action: 'close' });
  click(risky.controller, { action: 'dismiss' });
  assert.equal(risky.controller.createOverlayState(risky.items), null);
  assert.deepEqual(risky.calls.filter((call) => call.startsWith('close:')), []);

  // 确认按钮执行关闭；关闭后浮层立即消失。
  click(risky.controller, { action: 'close' });
  click(risky.controller, { action: 'confirm-close' });
  assert.deepEqual(risky.calls.filter((call) => call.startsWith('close:')), ['close:tab-1']);
  assert.equal(risky.controller.createOverlayState(risky.items), null);
});

test('Esc 只吞掉自己打开的浮层，其余按键照常交给 composer', () => {
  const { controller, items } = createHarness();

  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.ESCAPE }), false);

  click(controller, { action: 'list' });
  // 列表打开时仍可继续打字：标签栏不占用任何专用键位。
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.TEXT, value: 'x' }), false);
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.ESCAPE }), true);
  assert.equal(controller.createOverlayState(items), null);
});

test('亮带只在有运行中标签时推进', () => {
  const { controller } = createHarness();

  assert.equal(controller.tick(false), false);
  assert.equal(controller.shimmerStep(), 0);
  assert.equal(controller.tick(true), true);
  assert.equal(controller.shimmerStep(), 1);
});

test('浮层高亮跟指针走：菜单行点亮该行，标签槽位的 hover 不参与', () => {
  const { controller, items } = createHarness();

  click(controller, { action: 'list' });
  // 槽位 hover 与菜单行 hover 是两个身份：前者不该让任何行变高亮。
  assert.equal(controller.createOverlayState(items, 'tab-bar:tab:activate:tab-2').hoveredId, undefined);
  assert.equal(controller.createOverlayState(items, 'tab-bar:tab:menu-row:tab-2').hoveredId, 'tab-2');

  // 关闭确认的按钮强调同样来自 hover 身份，控制器不另存一份状态。
  const risky = createHarness({ risk: '有未发送草稿' });
  click(risky.controller, { action: 'close' });
  assert.equal(risky.controller.createOverlayState(risky.items).hoveredAction, undefined);
  assert.equal(
    risky.controller.createOverlayState(risky.items, 'tab-bar:tab:confirm-close:').hoveredAction,
    'confirm-close'
  );
  assert.equal(
    risky.controller.createOverlayState(risky.items, 'tab-bar:tab:cancel-close:').hoveredAction,
    'cancel-close'
  );
});
