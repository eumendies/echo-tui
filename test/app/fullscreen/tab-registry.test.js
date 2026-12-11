const test = require('node:test');
const assert = require('node:assert/strict');

const { TabRegistry } = require('../../../src/app/fullscreen/tabs/tab-registry');

test('标签注册表维护有序集合与唯一活动标签', () => {
  const registry = new TabRegistry();
  const first = registry.add();
  const second = registry.add();

  // 新建标签只追加集合、不改变焦点：接管屏幕由调用方显式 activate 决定。
  assert.equal(registry.activeId(), null);
  assert.deepEqual(registry.list().map((tab) => tab.id), [first, second]);

  assert.equal(registry.activate(second), true);
  assert.equal(registry.activeId(), second);
  // 未知身份不改变任何状态。
  assert.equal(registry.activate('missing'), false);
  assert.equal(registry.activeId(), second);
});

test('标签身份不复用：关闭后新建的标签不会与旧帧遗留身份撞车', () => {
  const registry = new TabRegistry();
  const first = registry.add();
  registry.remove(first);
  const second = registry.add();

  // 复用序号会让旧帧的指针区域与迟到的异步通知认错标签。
  assert.notEqual(second, first);
  assert.equal(registry.list().length, 1);
});

test('关闭活动标签后由调用方按下标决定新焦点，未读只标记非活动标签', () => {
  const registry = new TabRegistry();
  const first = registry.add();
  const second = registry.add();
  const third = registry.add();
  registry.activate(second);

  registry.markUnread(first);
  registry.markUnread(second);
  assert.equal(registry.get(first).unread, true);
  // 活动标签不标未读：用户正在看的内容不该被标记。
  assert.equal(registry.get(second).unread, false);

  // 激活即清除未读，其他标签不受影响。
  registry.activate(first);
  assert.equal(registry.get(first).unread, false);

  // 移除非活动标签不影响焦点。
  assert.equal(registry.remove(second), 1);
  assert.equal(registry.activeId(), first);
  // 移除活动标签后焦点交给调用方决定。
  registry.activate(third);
  assert.equal(registry.remove(third), 1);
  assert.equal(registry.activeId(), null);
  assert.equal(registry.remove('missing'), null);
});
