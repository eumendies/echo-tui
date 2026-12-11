const test = require('node:test');
const assert = require('node:assert/strict');

const composerOps = require('../../src/input/composer');
const {INPUT_EVENTS} = require('../../src/input/event-types');
const {CdCommandHandler} = require('../../src/commands/cd-command-handler');
const {SlashSuggestionContext} = require('../../src/app/state/slash-suggestion-context');
const {resolveWorkspacePath} = require('../../src/app/command/workspace-command-port');

const EMPTY_WORKSPACE = {
  resolvePath: (raw) => resolveWorkspacePath(raw, '/work/app'),
  listDirectories: () => [],
  isDirectory: () => false
};

function createHarness(commands, options = {}) {
  const composer = {
    composer: composerOps.createComposer(),
    setText(text) {
      composerOps.setText(this.composer, text);
    },
    leaveHistoryBrowsing() {
      this.historyLeaves += 1;
    },
    historyLeaves: 0
  };
  const context = new SlashSuggestionContext(composer, commands, {
    hasActiveCommandSession: options.hasActiveCommandSession || (() => false),
    isAssistantTurnActive: options.isAssistantTurnActive || (() => false),
    workspace: options.workspace || EMPTY_WORKSPACE
  });

  return {
    composer,
    context,
    getText: () => composerOps.getText(composer.composer),
    setText: (text) => composerOps.setText(composer.composer, text)
  };
}

/** 工作目录桩：`/work/app` 下有 src 与 docs，src 已存在。 */
function createWorkspace() {
  return {
    resolvePath: (raw) => resolveWorkspacePath(raw, '/work/app'),
    listDirectories: (directory) => directory === '/work/app' ? ['docs', 'src'] : [],
    isDirectory: (target) => target === '/work/app/src'
  };
}

const cdHandler = new CdCommandHandler();
const commands = [
  {name: 'cd', description: '切换目录', suggestArguments: cdHandler.suggestArguments},
  {name: 'help', description: '查看帮助'}
];

test('command name suggestions keep the existing shape', () => {
  const harness = createHarness(commands);
  harness.setText('/he');

  assert.deepEqual(harness.context.getState(), {
    options: [{label: '/help', description: '查看帮助'}],
    selectedIndex: 0
  });
  assert.equal(harness.context.handleEvent({type: INPUT_EVENTS.TAB}), true);
  assert.equal(harness.getText(), '/help ');
});

test('a space switches to the argument phase and lists directories', () => {
  const harness = createHarness(commands, {workspace: createWorkspace()});
  harness.setText('/cd ');

  assert.deepEqual(harness.context.getState(), {
    options: [
      {label: '../'},
      {label: 'docs/'},
      {label: 'src/'}
    ],
    selectedIndex: 0
  });
});

test('commands without a suggester show nothing after the space', () => {
  const harness = createHarness(commands, {workspace: createWorkspace()});
  harness.setText('/help ');

  assert.equal(harness.context.getState(), null);
  assert.equal(harness.context.isVisible(), false);
});

test('prefix-similar commands do not enter the argument phase', () => {
  const harness = createHarness(commands, {workspace: createWorkspace()});
  harness.setText('/cdx /work');

  assert.equal(harness.context.getState(), null);
});

test('Tab completes an argument candidate and consumes the event', () => {
  const harness = createHarness(commands, {workspace: createWorkspace()});
  harness.setText('/cd /work/app/sr');

  assert.equal(harness.context.handleEvent({type: INPUT_EVENTS.TAB}), true);
  assert.equal(harness.getText(), '/cd /work/app/src/');
  // 参数候选自带完整命令文本，不再追加分隔空格。
  assert.doesNotMatch(harness.getText(), /\/ $/);
});

test('Enter rewrites an incomplete argument before submitting', () => {
  const harness = createHarness(commands, {workspace: createWorkspace()});
  harness.setText('/cd /work/app/sr');

  assert.equal(harness.context.handleEvent({type: INPUT_EVENTS.SUBMIT}), false);
  assert.equal(harness.getText(), '/cd /work/app/src/');
});

test('Enter keeps a complete argument untouched', () => {
  const harness = createHarness(commands, {workspace: createWorkspace()});
  harness.setText('/cd /work/app/src');

  assert.equal(harness.context.handleEvent({type: INPUT_EVENTS.SUBMIT}), false);
  assert.equal(harness.getText(), '/cd /work/app/src');
});

test('Enters command-name completion still rewrites before submitting', () => {
  const harness = createHarness(commands);
  harness.setText('/he');

  assert.equal(harness.context.handleEvent({type: INPUT_EVENTS.SUBMIT}), false);
  assert.equal(harness.getText(), '/help');
});

test('clicking an argument candidate completes without submitting', () => {
  const harness = createHarness(commands, {workspace: createWorkspace()});
  harness.setText('/cd /work/app/');

  // 空前缀下候选是 `../`、`docs/`、`src/`：hover 只移动焦点，点击才补全。
  assert.equal(harness.context.handlePointer(1, false), true);
  assert.equal(harness.getText(), '/cd /work/app/');
  assert.equal(harness.context.handlePointer(1, true), true);
  assert.equal(harness.getText(), '/cd /work/app/docs/');
});

test('switching phase resets the selection', () => {
  const harness = createHarness(commands, {workspace: createWorkspace()});
  harness.setText('/');
  assert.equal(harness.context.handleEvent({type: INPUT_EVENTS.MOVE_DOWN}), true);
  assert.equal(harness.context.getState().selectedIndex, 1);

  harness.setText('/cd ');
  assert.equal(harness.context.getState().selectedIndex, 0);
});

test('assistant turn hides argument suggestions for commands without opt-in', () => {
  const harness = createHarness(commands, {
    workspace: createWorkspace(),
    isAssistantTurnActive: () => true
  });
  harness.setText('/cd ');

  assert.equal(harness.context.getState(), null);
});

test('mode suggests its own enum values with the same protocol', () => {
  const {ModeCommandHandler} = require('../../src/commands/mode-command-handler');
  const handler = new ModeCommandHandler();
  const harness = createHarness([{name: 'mode', description: '切换交互模式', suggestArguments: handler.suggestArguments}]);

  harness.setText('/mode ');
  assert.deepEqual(harness.context.getState().options.map((option) => option.label), ['normal', 'plan', 'shell', 'shell-local']);

  harness.setText('/mode sh');
  assert.deepEqual(harness.context.getState().options.map((option) => option.label), ['shell', 'shell-local']);

  assert.equal(harness.context.handleEvent({type: INPUT_EVENTS.TAB}), true);
  assert.equal(harness.getText(), '/mode shell');

  // 参数已是完整枚举值时 Enter 不改写输入。
  harness.setText('/mode plan');
  assert.equal(harness.context.handleEvent({type: INPUT_EVENTS.SUBMIT}), false);
  assert.equal(harness.getText(), '/mode plan');

  // 非枚举参数不产生候选，也不会被改写。
  harness.setText('/mode unknown');
  assert.equal(harness.context.getState(), null);
  assert.equal(harness.context.handleEvent({type: INPUT_EVENTS.SUBMIT}), false);
  assert.equal(harness.getText(), '/mode unknown');
});
