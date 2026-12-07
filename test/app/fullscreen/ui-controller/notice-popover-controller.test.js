const test = require('node:test');
const assert = require('node:assert/strict');

const {NoticePopoverController} = require('../../../../src/app/fullscreen/ui-controller/notice-popover-controller');

function createHarness() {
  let renders = 0;
  let generation = 0;
  const controller = new NoticePopoverController({getSessionGeneration: () => generation, onChange: () => {
    renders += 1;
  }});

  return {controller, renders: () => renders, nextSession: () => { generation += 1; }};
}

test('showing a notice publishes a snapshot and requests one redraw', () => {
  const harness = createHarness();

  harness.controller.show({level: 'success', text: '已复制 2 条消息', detail: '已写入剪贴板。'});

  assert.deepEqual(harness.controller.getView(), {
    instance: 1,
    snapshot: {kind: 'notice', level: 'success', text: '已复制 2 条消息', detail: '已写入剪贴板。'}
  });
  assert.equal(harness.renders(), 1);
});

test('dismissal validates notice instance and session generation', () => {
  const h = createHarness();
  h.controller.show({level: 'info', text: 'first'});
  const first = h.controller.getView().instance;
  h.controller.show({level: 'warning', text: 'second'});
  const second = h.controller.getView().instance;
  assert.notEqual(first, second);
  h.controller.close(first);
  assert.equal(h.controller.getView().snapshot.text, 'second');
  h.controller.close(second);
  assert.equal(h.controller.getView(), null);
  assert.equal(h.renders(), 3);

  h.controller.show({level: 'success', text: 'old session'});
  h.nextSession();
  assert.equal(h.controller.getView(), null);
  assert.equal(h.controller.tick(10000, true), false);
  h.controller.show({level: 'success', text: 'new session'});
  assert.equal(h.controller.tick(2800, true), true);
});

test('a second notice replaces the first one and restarts its lifetime', () => {
  const harness = createHarness();
  harness.controller.show({level: 'success', text: '第一条'});
  harness.controller.tick(2000, true);
  harness.controller.show({level: 'warning', text: '第二条'});

  assert.equal(harness.controller.getView().snapshot.text, '第二条');
  // 替换后按新等级的时长重新计满：警告类 6.2s，前面用掉的 2s 不延续。
  assert.equal(harness.controller.tick(6199, true), false);
  assert.equal(harness.controller.tick(1, true), true);
  assert.equal(harness.controller.getView(), null);
});

test('hidden notice freezes instead of expiring', () => {
  const harness = createHarness();
  harness.controller.show({level: 'info', text: '提示'});

  // 被菜单或审批压住时不递减，避免用户在看不见的时候被吞掉。
  assert.equal(harness.controller.tick(100000, false), false);
  assert.equal(harness.controller.tick(3199, true), false);
  assert.equal(harness.controller.tick(1, true), true);
});

test('expiry is reported once and clears the slot', () => {
  const harness = createHarness();
  harness.controller.show({level: 'success', text: '提示'});

  assert.equal(harness.controller.tick(3000, true), true);
  assert.equal(harness.controller.getView(), null);
  assert.equal(harness.controller.tick(3000, true), false);
});

test('error notices stay longer than success notices', () => {
  const shortLived = createHarness();
  shortLived.controller.show({level: 'success', text: '成功'});
  const info = createHarness();
  info.controller.show({level: 'info', text: '信息'});
  const warning = createHarness();
  warning.controller.show({level: 'warning', text: '警告'});
  const failure = createHarness();
  failure.controller.show({level: 'error', text: '失败'});

  assert.equal(shortLived.controller.tick(2800, true), true);
  assert.equal(info.controller.tick(2800, true), false);
  assert.equal(warning.controller.tick(6000, true), false);
  assert.equal(failure.controller.tick(6000, true), false);
});
