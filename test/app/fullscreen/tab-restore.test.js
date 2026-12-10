const test = require('node:test');
const assert = require('node:assert/strict');

const {createRestorePlan, createTabRestoreRegistry, describeRestoreFailure} = require('../../../src/app/fullscreen/tabs/tab-restore');

function createLayout(entries, overrides = {}) {
  return {schemaVersion: 1, cwd: '/work', activeIndex: 0, entries, ...overrides};
}

function createOptions(overrides = {}) {
  return {cwd: '/work', isSessionAvailable: () => true, ...overrides};
}

test('没有布局或启动目录不符时返回 null', () => {
  assert.equal(createRestorePlan(null, createOptions()), null);
  assert.equal(
    createRestorePlan(createLayout([{cwd: '/work', sessionId: 'session-1', title: 'a'}]), createOptions({cwd: '/elsewhere'})),
    null
  );
});

test('按原顺序与原活动标签折算计划', () => {
  const plan = createRestorePlan(createLayout([
    {cwd: '/work', sessionId: 'session-1', title: '会话一'},
    {cwd: '/other', sessionId: 'session-2', title: '会话二'},
    {cwd: '/work', sessionId: null, title: null}
  ], {activeIndex: 1}), createOptions());

  assert.deepEqual(plan, {
    entries: [
      {cwd: '/work', sessionId: 'session-1', title: '会话一'},
      // 跨分区条目保留自己的目录：会话只能从它所在的分区加载。
      {cwd: '/other', sessionId: 'session-2', title: '会话二'},
      {cwd: '/work', sessionId: null, title: null}
    ],
    activeIndex: 1
  });
});

test('会话已被删除的条目单独丢弃，其余照常恢复', () => {
  const plan = createRestorePlan(createLayout([
    {cwd: '/work', sessionId: 'gone', title: '已删除'},
    {cwd: '/work', sessionId: 'session-1', title: '会话一'}
  ]), createOptions({isSessionAvailable: (_cwd, sessionId) => sessionId !== 'gone'}));

  assert.deepEqual(plan, {
    entries: [{cwd: '/work', sessionId: 'session-1', title: '会话一'}],
    activeIndex: 0
  });
});

test('重复会话身份只保留先出现的条目', () => {
  const plan = createRestorePlan(createLayout([
    {cwd: '/work', sessionId: 'session-1', title: '先出现'},
    {cwd: '/work', sessionId: 'session-1', title: '后出现'}
  ]), createOptions());

  assert.deepEqual(plan.entries, [{cwd: '/work', sessionId: 'session-1', title: '先出现'}]);
});

test('活动下标越界时夹取到有效范围', () => {
  const entries = [
    {cwd: '/work', sessionId: 'session-1', title: '会话一'},
    {cwd: '/work', sessionId: 'session-2', title: '会话二'}
  ];

  assert.equal(createRestorePlan(createLayout(entries, {activeIndex: 9}), createOptions()).activeIndex, 1);
  assert.equal(createRestorePlan(createLayout(entries, {activeIndex: -3}), createOptions()).activeIndex, 0);
});

test('条目数超出上限时只保留前面的条目', () => {
  const entries = Array.from({length: 20}, (_item, index) => ({
    cwd: '/work', sessionId: `session-${index}`, title: `会话 ${index}`
  }));
  const plan = createRestorePlan(createLayout(entries, {activeIndex: 15}), createOptions());

  assert.equal(plan.entries.length, 12);
  assert.equal(plan.entries.at(-1).sessionId, 'session-11');
  // 活动标签被截掉时下标夹到最后一条，而不是放弃整份布局。
  assert.equal(plan.activeIndex, 11);
});

test('全部条目都不可用时返回 null，等同于全新启动', () => {
  assert.equal(createRestorePlan(createLayout([]), createOptions()), null);
  assert.equal(createRestorePlan(createLayout([
    {cwd: '/work', sessionId: 'gone-a', title: null},
    {cwd: '/work', sessionId: 'gone-b', title: null}
  ]), createOptions({isSessionAvailable: () => false})), null);
});

test('空标签保留自己的工作目录', () => {
  const plan = createRestorePlan(createLayout([
    {cwd: '/elsewhere', sessionId: null, title: null}
  ]), createOptions());

  assert.deepEqual(plan, {entries: [{cwd: '/elsewhere', sessionId: null, title: null}], activeIndex: 0});
});

test('登记表一次激活只消费一次', () => {
  const registry = createTabRestoreRegistry();
  registry.register('tab-2', {cwd: '/work', sessionId: 'session-2', title: '快照'});

  assert.equal(registry.take('tab-1'), null);
  assert.deepEqual(registry.take('tab-2'), {cwd: '/work', sessionId: 'session-2', title: '快照'});
  // 已经消费过：重复激活不再重放 journal。
  assert.equal(registry.take('tab-2'), null);
  assert.equal(registry.get('tab-2'), null);
});

test('载入失败的文案优先用快照标题，没有快照时回退到会话标题', () => {
  assert.equal(describeRestoreFailure({cwd: '/work', sessionId: 's', title: '快照标题'}, '会话标题'), '无法恢复会话「快照标题」，本标签按空白会话打开');
  // 兜底文案来自运行时，模块内不再复制「未命名对话」。
  assert.equal(describeRestoreFailure({cwd: '/work', sessionId: 's', title: null}, '未命名对话'), '无法恢复会话「未命名对话」，本标签按空白会话打开');
});

test('布局快照对待加载标签用快照，对空白标签不造标题', () => {
  const registry = createTabRestoreRegistry();
  registry.register('tab-2', {cwd: '/other', sessionId: 'session-2', title: '快照标题'});

  // 待加载标签还没载入运行时，此刻运行时的目录与身份都不可信。
  assert.deepEqual(registry.captureEntry('tab-2', {cwd: '/work', sessionId: null, title: '新会话'}), {
    cwd: '/other', sessionId: 'session-2', title: '快照标题'
  });
  // 已加载标签用运行期事实；空白标签的标题写成 null，恢复时才不会凭空造出标题。
  assert.deepEqual(registry.captureEntry('tab-3', {cwd: '/work', sessionId: 'session-9', title: '会话九'}), {
    cwd: '/work', sessionId: 'session-9', title: '会话九'
  });
  assert.deepEqual(registry.captureEntry('tab-4', {cwd: '/work', sessionId: null, title: '新会话'}), {
    cwd: '/work', sessionId: null, title: null
  });
});

test('关闭标签后登记表不再占用该会话', () => {
  const registry = createTabRestoreRegistry();
  registry.register('tab-2', {cwd: '/work', sessionId: 'session-2', title: null});
  registry.forget('tab-2');

  assert.equal(registry.get('tab-2'), null);
  assert.equal(registry.take('tab-2'), null);
});
