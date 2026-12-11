const test = require('node:test');
const assert = require('node:assert/strict');

const {DirPickerController} = require('../../../../src/app/fullscreen/ui-controller/dir-picker-controller');
const {INPUT_EVENTS} = require('../../../../src/input/event-types');

const DEFAULT_TREE = {
  '/': ['work'],
  '/work': ['alpha', 'beta'],
  '/work/alpha': ['deep'],
  '/work/alpha/deep': []
};
const COMMIT_ROW = {label: '切换到此目录'};

function createHarness(options = {}) {
  const calls = [];
  const notices = [];
  const tree = options.tree || DEFAULT_TREE;
  const directories = new Set(Object.keys(tree));
  const workspace = {
    getCurrent: () => options.cwd || '/work',
    isDirectory: (target) => directories.has(target),
    listDirectories: (target) => tree[target] || []
  };
  const controller = new DirPickerController({
    workspace: () => workspace,
    switchTo: (target) => {
      calls.push(`switch:${target}`);
      return options.switchResult ? options.switchResult(target) : {ok: true, cwd: target, changed: true, migrated: false};
    },
    onChange: () => calls.push('render'),
    onNotice: (message, level) => notices.push({message, level})
  });

  return {calls, controller, notices};
}

function key(type) {
  return {type};
}

test('opening lists the action row first and focuses the first enterable child', () => {
  const {calls, controller} = createHarness();

  assert.equal(controller.isActive(), false);
  assert.equal(controller.getView(), null);

  controller.open();

  assert.equal(controller.isActive(), true);
  assert.deepEqual(controller.getView(), {
    kind: 'list-picker',
    title: '选择目录 · /work',
    items: [COMMIT_ROW, {label: '../'}, {label: 'alpha/'}, {label: 'beta/'}],
    selectedIndex: 2
  });
  assert.deepEqual(calls, ['render']);
});

test('the filesystem root omits the parent entry and still lists the action row', () => {
  const {controller} = createHarness({cwd: '/'});

  controller.open();

  assert.deepEqual(controller.getView().items, [COMMIT_ROW, {label: 'work/'}]);
  assert.equal(controller.getView().selectedIndex, 1);
});

test('focus never starts on the action row and stops at both ends', () => {
  const {controller} = createHarness();
  controller.open();

  controller.handleEvent(key(INPUT_EVENTS.MOVE_UP));
  controller.handleEvent(key(INPUT_EVENTS.MOVE_UP));
  assert.equal(controller.getView().selectedIndex, 0);

  controller.handleEvent(key(INPUT_EVENTS.MOVE_UP));
  assert.equal(controller.getView().selectedIndex, 0);

  for (let step = 0; step < 5; step += 1) controller.handleEvent(key(INPUT_EVENTS.MOVE_DOWN));
  assert.equal(controller.getView().selectedIndex, 3);
});

test('enter on a child only descends; the workspace stays untouched', () => {
  const {calls, controller} = createHarness();
  controller.open();
  calls.length = 0;

  // 打开时焦点就在 alpha。
  controller.handleEvent(key(INPUT_EVENTS.SUBMIT));

  assert.deepEqual(controller.getView(), {
    kind: 'list-picker',
    title: '选择目录 · /work/alpha',
    items: [COMMIT_ROW, {label: '../'}, {label: 'deep/'}],
    selectedIndex: 2
  });
  assert.deepEqual(calls, ['render']);
});

test('enter on a directory with no children falls back to the parent entry', () => {
  const {controller} = createHarness({cwd: '/work/alpha'});
  controller.open();
  // 打开时焦点在 deep（唯一子目录）。
  assert.equal(controller.getView().selectedIndex, 2);

  controller.handleEvent(key(INPUT_EVENTS.SUBMIT));

  // 进入 deep 后没有子目录，焦点落到上级入口而不是动作行。
  assert.equal(controller.getView().title, '选择目录 · /work/alpha/deep');
  assert.equal(controller.getView().selectedIndex, 1);
  assert.deepEqual(controller.getView().items, [COMMIT_ROW, {label: '../'}]);
});

test('enter on the parent entry walks up and focuses the directory just left', () => {
  const {calls, controller} = createHarness({cwd: '/work/alpha'});
  controller.open();
  controller.handleEvent(key(INPUT_EVENTS.MOVE_UP));
  assert.equal(controller.getView().selectedIndex, 1);
  calls.length = 0;

  controller.handleEvent(key(INPUT_EVENTS.SUBMIT));

  assert.equal(controller.getView().title, '选择目录 · /work');
  // 回到 /work 后焦点落回刚离开的 alpha，而不是第一个子目录以外的位置。
  assert.equal(controller.getView().selectedIndex, 2);
  assert.deepEqual(calls, ['render']);
});

test('enter on the action row commits the browsed directory', () => {
  const {calls, controller} = createHarness({cwd: '/work/alpha'});
  controller.open();
  controller.handleEvent(key(INPUT_EVENTS.MOVE_UP));
  controller.handleEvent(key(INPUT_EVENTS.MOVE_UP));
  assert.equal(controller.getView().selectedIndex, 0);
  calls.length = 0;

  controller.handleEvent(key(INPUT_EVENTS.SUBMIT));

  assert.equal(controller.isActive(), false);
  assert.deepEqual(calls, ['render', 'switch:/work/alpha']);
});

test('arrow right descends, is inert on the action row and mirrors left on the parent row', () => {
  const {controller} = createHarness();
  controller.open();

  // 焦点在动作行：右移不产生效果。
  controller.handleEvent(key(INPUT_EVENTS.MOVE_UP));
  controller.handleEvent(key(INPUT_EVENTS.MOVE_UP));
  controller.handleEvent(key(INPUT_EVENTS.MOVE_RIGHT));
  assert.equal(controller.getView().title, '选择目录 · /work');
  assert.equal(controller.getView().selectedIndex, 0);

  // 焦点在上级入口：右移等同左移，回退到 /。
  controller.handleEvent(key(INPUT_EVENTS.MOVE_DOWN));
  controller.handleEvent(key(INPUT_EVENTS.MOVE_RIGHT));
  assert.equal(controller.getView().title, '选择目录 · /');
});

test('arrow left walks up and stops at the filesystem root without extra renders', () => {
  const {calls, controller} = createHarness({cwd: '/work/alpha'});
  controller.open();
  calls.length = 0;

  controller.handleEvent(key(INPUT_EVENTS.MOVE_LEFT));
  assert.equal(controller.getView().title, '选择目录 · /work');
  assert.equal(controller.getView().selectedIndex, 2);

  controller.handleEvent(key(INPUT_EVENTS.MOVE_LEFT));
  assert.equal(controller.getView().title, '选择目录 · /');

  const before = calls.length;
  controller.handleEvent(key(INPUT_EVENTS.MOVE_LEFT));
  assert.equal(controller.getView().title, '选择目录 · /');
  assert.equal(calls.length, before);
});

test('clicking a child descends, clicking the action row commits, the backdrop only closes', () => {
  const {calls, controller} = createHarness();
  controller.open();
  calls.length = 0;

  // hover 不改变状态。
  controller.handlePointer({kind: 'popover', action: 'select', index: 3}, 'hover');
  assert.equal(controller.getView().selectedIndex, 2);
  assert.deepEqual(calls, []);

  // 点击子目录：只进入，不提交。
  controller.handlePointer({kind: 'popover', action: 'select', index: 2}, 'activate');
  assert.equal(controller.getView().title, '选择目录 · /work/alpha');
  assert.deepEqual(calls, ['render']);

  // 点击动作行：提交当前浏览目录。
  controller.handlePointer({kind: 'popover', action: 'select', index: 0}, 'activate');
  assert.equal(controller.isActive(), false);
  assert.deepEqual(calls, ['render', 'render', 'switch:/work/alpha']);

  // 遮罩只关闭。
  controller.open();
  calls.length = 0;
  controller.handlePointer({kind: 'popover', action: 'dismiss'}, 'activate');
  assert.equal(controller.isActive(), false);
  assert.deepEqual(calls, ['render']);
});

test('wheel moves the focus by one row and never submits', () => {
  const {calls, controller} = createHarness();
  controller.open();
  calls.length = 0;

  controller.handleWheel({pane: 'popover'}, 'down');
  assert.equal(controller.getView().selectedIndex, 3);
  controller.handleWheel({pane: 'list'}, 'down');
  assert.equal(controller.getView().selectedIndex, 3);
  controller.handleWheel({pane: 'popover'}, 'up');
  assert.equal(controller.getView().selectedIndex, 2);
  assert.deepEqual(calls, ['render', 'render']);
});

test('escape closes without switching and other keys fall through', () => {
  const {calls, controller} = createHarness();
  controller.open();
  calls.length = 0;

  assert.equal(controller.handleEvent(key(INPUT_EVENTS.ESCAPE)), true);
  assert.equal(controller.isActive(), false);
  assert.deepEqual(calls, ['render']);

  controller.open();
  calls.length = 0;
  assert.equal(controller.handleEvent({type: INPUT_EVENTS.TEXT, value: 'x'}), false);
  assert.equal(controller.isActive(), false);
  assert.deepEqual(calls, ['render']);
});

test('an inaccessible starting directory keeps the picker closed and reports an error', () => {
  const {calls, controller, notices} = createHarness({cwd: '/missing', tree: {}});

  controller.open();

  assert.equal(controller.isActive(), false);
  assert.equal(controller.getView(), null);
  assert.deepEqual(calls, []);
  assert.deepEqual(notices, [{message: '无法读取目录内容：/missing', level: 'error'}]);
});

test('a readable directory without children reports an info notice instead of opening', () => {
  const {calls, controller, notices} = createHarness({cwd: '/', tree: {'/': []}});

  controller.open();

  assert.equal(controller.isActive(), false);
  assert.deepEqual(calls, []);
  assert.deepEqual(notices, [{message: '当前目录没有可浏览的子目录：/', level: 'info'}]);
});

test('descending into a directory that disappeared keeps the current list', () => {
  const tree = {'/work': ['alpha']};
  const {controller, notices} = createHarness({tree});
  controller.open();

  // 打开后目录被删除：条目还在快照里，但端口已判定它不存在。
  delete tree['/work'];
  controller.handleEvent(key(INPUT_EVENTS.SUBMIT));

  assert.equal(controller.getView().title, '选择目录 · /work');
  assert.equal(controller.getView().selectedIndex, 2);
  assert.deepEqual(notices, [{message: '无法进入目录：/work/alpha', level: 'error'}]);
});

test('committing reports failures at error level and the no-op switch at info level', () => {
  const failed = createHarness({switchResult: () => ({ok: false, error: '目录不存在：/work'})});
  failed.controller.open();
  failed.controller.handlePointer({kind: 'popover', action: 'select', index: 0}, 'activate');
  assert.equal(failed.controller.isActive(), false);
  assert.deepEqual(failed.notices, [{message: '目录不存在：/work', level: 'error'}]);

  const unchanged = createHarness({switchResult: (target) => ({ok: true, cwd: target, changed: false, migrated: false})});
  unchanged.controller.open();
  unchanged.controller.handlePointer({kind: 'popover', action: 'select', index: 0}, 'activate');
  assert.deepEqual(unchanged.notices, [{message: '已在当前目录：/work', level: 'info'}]);

  const ok = createHarness();
  ok.controller.open();
  ok.controller.handlePointer({kind: 'popover', action: 'select', index: 0}, 'activate');
  assert.deepEqual(ok.notices, []);
});
