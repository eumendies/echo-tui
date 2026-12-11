const test = require('node:test');
const assert = require('node:assert/strict');

const { StatusLinePopoverController } = require('../../../../src/app/fullscreen/ui-controller/status-line-popover-controller');
const { INPUT_EVENTS } = require('../../../../src/input/event-types');

const MODELS = [
  { id: 'model-a', model: 'gpt-4o', provider: 'openai' },
  { id: 'model-b', model: 'gpt-4o-mini', provider: 'openai' },
  { id: 'model-c', model: 'o3', provider: 'proxy' }
];

function createHarness(options = {}) {
  const calls = [];
  const errors = [];
  const modelContext = {
    createModelCommandInfo: () => options.modelInfo || { models: MODELS, selectedIndex: 0 },
    createEffortCommandInfo: () => options.effortInfo || { currentModelLabel: 'gpt-4o', efforts: ['low', 'medium', 'high'], selectedIndex: 1 },
    selectModel: (id) => {
      calls.push(`model:${id}`);
      return options.selectModelResult || { ok: true };
    },
    selectEffort: (effort) => {
      calls.push(`effort:${effort}`);
      return options.selectEffortResult || { ok: true };
    }
  };
  const controller = new StatusLinePopoverController({
    modelContext,
    onChange: () => calls.push('render'),
    onError: (message) => errors.push(message)
  });

  return { calls, controller, errors };
}

function key(type) {
  return { type };
}

test('opening a menu exposes its items and the current selection', () => {
  const { calls, controller } = createHarness();

  assert.equal(controller.isActive(), false);
  assert.equal(controller.getView(), null);

  controller.open('model');

  assert.equal(controller.isActive(), true);
  assert.deepEqual(controller.getView(), {
    kind: 'list-picker',
    title: '选择模型',
    items: MODELS.map(({model, provider}) => ({label: model, meta: provider})),
    selectedIndex: 0
  });
  assert.deepEqual(calls, ['render']);
});

test('arrow keys move the selection and stop at the boundaries', () => {
  const { calls, controller } = createHarness();
  controller.open('model');

  controller.handleEvent(key(INPUT_EVENTS.MOVE_UP));
  assert.equal(controller.getView().selectedIndex, 0);
  controller.handleEvent(key(INPUT_EVENTS.MOVE_DOWN));
  controller.handleEvent(key(INPUT_EVENTS.MOVE_DOWN));
  controller.handleEvent(key(INPUT_EVENTS.MOVE_DOWN));

  assert.equal(controller.getView().selectedIndex, 2);
  controller.handleEvent(key(INPUT_EVENTS.MOVE_UP));
  assert.equal(controller.getView().selectedIndex, 1);
  assert.deepEqual(calls, ['render', 'render', 'render', 'render']);
});

test('submitting commits the selected item through the session model channel', () => {
  const { calls, controller, errors } = createHarness();
  controller.open('model');
  controller.handleEvent(key(INPUT_EVENTS.MOVE_DOWN));
  controller.handleEvent(key(INPUT_EVENTS.SUBMIT));

  assert.deepEqual(calls.filter((call) => call.startsWith('model:')), ['model:model-b']);
  assert.equal(controller.isActive(), false);
  assert.deepEqual(errors, []);
});

test('popover wheel moves focus by one without submitting and stops at the boundaries', () => {
  const { calls, controller } = createHarness();
  controller.handleWheel({pane: 'popover'}, 'down');
  assert.deepEqual(calls, []);
  controller.open('model');

  for (const [direction, index] of [['up', 0], ['down', 1], ['down', 2], ['down', 2], ['up', 1]]) {
    controller.handleWheel({pane: 'popover'}, direction);
    assert.equal(controller.getView().selectedIndex, index);
  }
  assert.deepEqual(calls, ['render', 'render', 'render', 'render']);
  assert.equal(controller.isActive(), true);
});

test('effort menus commit effort values', () => {
  const { calls, controller } = createHarness();
  controller.open('effort');
  controller.handleEvent(key(INPUT_EVENTS.MOVE_DOWN));
  assert.equal(controller.getView().selectedIndex, 2);
  assert.deepEqual(calls, ['render', 'render']);
  controller.handleEvent(key(INPUT_EVENTS.SUBMIT));

  assert.deepEqual(calls.filter((call) => call.startsWith('effort:')), ['effort:high']);
});

test('a failed commit closes the menu and reports the error', () => {
  const { controller, errors } = createHarness({ selectModelResult: { ok: false, error: '配置不可用' } });
  controller.open('model');
  controller.handleEvent(key(INPUT_EVENTS.SUBMIT));

  assert.equal(controller.isActive(), false);
  assert.deepEqual(errors, ['配置不可用']);
});

test('Escape closes without committing and other keys fall through', () => {
  const { calls, controller } = createHarness();
  controller.open('model');
  assert.equal(controller.handleEvent(key(INPUT_EVENTS.ESCAPE)), true);
  assert.equal(controller.isActive(), false);
  assert.deepEqual(calls.filter((call) => call.startsWith('model:')), []);

  controller.open('model');
  // 普通文本先收起菜单，再交回下层。
  assert.equal(controller.handleEvent({ type: INPUT_EVENTS.TEXT, value: 'x' }), false);
  assert.equal(controller.isActive(), false);
});

test('clicking an item commits it and clicking the backdrop only closes', () => {
  const { calls, controller } = createHarness();
  controller.open('model');
  controller.activate(2);
  assert.deepEqual(calls.filter((call) => call.startsWith('model:')), ['model:model-c']);

  controller.open('model');
  // 点击遮罩等价于关闭：不改选中项、不提交。
  controller.close();
  assert.equal(controller.isActive(), false);
  assert.equal(calls.filter((call) => call.startsWith('model:')).length, 1);
});

test('a menu that cannot load its candidates reports the error and stays closed', () => {
  const { controller, errors } = createHarness({ modelInfo: { error: 'LLM 配置缺少 models' } });
  controller.open('model');

  assert.equal(controller.isActive(), false);
  assert.deepEqual(errors, ['LLM 配置缺少 models']);
});
