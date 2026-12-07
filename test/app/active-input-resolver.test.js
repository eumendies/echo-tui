const assert = require('node:assert/strict');
const test = require('node:test');

const {ActiveInputResolver, createActiveInputRouting} = require('../../src/app/active-input-resolver');
const {ContextPopoverController} = require('../../src/app/fullscreen/ui-controller/context-popover-controller');
const {SubagentViewController} = require('../../src/app/ui-controller/subagent-view-controller');
const {InputEventController} = require('../../src/app/input-event-controller');
const {INPUT_EVENTS} = require('../../src/input/event-types');
const {createAppContext} = require('./controller-test-helpers');

test('ActiveInputResolver returns the first active consumer and restores the next one', () => {
  let questionActive = true;
  let approvalActive = true;
  const resolver = new ActiveInputResolver([
    {
      id: 'question',
      isActive: () => questionActive,
      handleEvent: () => true,
      isModal: true,
      getView: () => ({kind: 'info', title: 'question', lines: []})
    },
    {
      id: 'approval',
      isActive: () => approvalActive,
      handleEvent: () => true,
      isModal: true,
      getView: () => ({kind: 'info', title: 'approval', lines: []})
    }
  ]);

  assert.equal(resolver.resolve().id, 'question');
  assert.equal(resolver.getActiveModalSurface().title, 'question');

  questionActive = false;
  assert.equal(resolver.resolve().id, 'approval');
  assert.equal(resolver.getActiveModalSurface().title, 'approval');

  approvalActive = false;
  assert.equal(resolver.resolve(), null);
  assert.equal(resolver.getActiveModalSurface(), null);
});

test('ActiveInputResolver exposes pass-through consumer results and matching pointer consumers', () => {
  const calls = [];
  const resolver = new ActiveInputResolver([{
    id: 'slash',
    isActive: () => true,
    handleEvent: (event) => {
      calls.push(event.type);
      return false;
    },
    handlePointer: (target, phase) => calls.push(`${target.target.kind}:${phase}`)
  }]);

  const consumer = resolver.resolve();
  assert.equal(consumer.handleEvent({type: INPUT_EVENTS.SUBMIT}), false);
  assert.equal(resolver.getPointerConsumer().id, 'slash');
  resolver.getPointerConsumer().handlePointer({kind: 'command', target: {kind: 'slash_suggestion', index: 0}}, 'activate');
  assert.deepEqual(calls, ['submit', 'slash_suggestion:activate']);
  assert.equal(resolver.hasActiveExcept('slash'), false);
});

test('ActiveInputResolver keeps a pointer-capable consumer disabled until its current surface opts in', () => {
  let enabled = false;
  const calls = [];
  const resolver = new ActiveInputResolver([{
    id: 'command-session',
    isActive: () => true,
    handleEvent: () => true,
    canHandlePointer: () => enabled,
    handlePointer(target, phase) { calls.push(`${target.target.kind}:${phase}`); }
  }]);

  assert.equal(resolver.getPointerConsumer(), null);
  enabled = true;
  resolver.getPointerConsumer().handlePointer({kind: 'command', target: {kind: 'command_diff_file', id: 'file-3.ts'}}, 'hover');
  assert.deepEqual(calls, ['command_diff_file:hover']);
});

test('ActiveInputResolver exposes wheel-only consumers independently of click opt-in and falls back for nonwheel consumers', () => {
  const calls = [];
  let wheelEnabled = false;
  let pointerEnabled = false;
  let modal = true;
  const resolver = new ActiveInputResolver([
    {id: 'modal', isActive: () => modal, handleEvent: () => true},
    {
      id: 'preview', isActive: () => true, handleEvent: () => true,
      canHandlePointer: () => pointerEnabled,
      canHandleWheel: () => wheelEnabled,
      handlePointer() { calls.push('click'); },
      handleWheel(target, direction) { calls.push(`${target.pane}:${direction}`); }
    }
  ]);
  assert.equal(resolver.getPointerConsumer(), null);
  modal = false;
  assert.equal(resolver.getPointerConsumer(), null);
  wheelEnabled = true;
  assert.equal(resolver.getPointerConsumer().id, 'preview');
  resolver.getPointerConsumer().handleWheel({pane: 'secondary'}, 'up');
  wheelEnabled = false;
  pointerEnabled = true;
  assert.equal(resolver.getPointerConsumer().id, 'preview');
  assert.deepEqual(calls, ['secondary:up']);
  assert.equal(new ActiveInputResolver([{id: 'keyboard', isActive: () => true, handleEvent: () => true}]).getPointerConsumer(), null);
});

test('只读 context 控制器直接参与仲裁，点击关闭且不声明滚轮', () => {
  const usage = {usedTokens: 1, contextWindow: 2, source: 'provider'};
  let changes = 0;
  const controller = new ContextPopoverController({getUsage: () => usage, onChange: () => { changes += 1; }});
  const resolver = new ActiveInputResolver([controller]);
  controller.open();

  assert.strictEqual(resolver.resolve(), controller);
  assert.equal(resolver.createPopoverPointerHandlers(() => true)[0].id, controller.id);
  assert.equal(controller.handleWheel, undefined);
  assert.equal(resolver.createPopoverPointerHandlers(() => true)[0].handleWheel, undefined);
  assert.equal(resolver.getActivePopover().snapshot.kind, 'context-usage');
  resolver.createPopoverPointerHandlers(() => true)[0].handlePointer({kind: 'popover', action: 'select', index: 0}, 'activate');
  assert.equal(controller.isActive(), false);
  assert.equal(resolver.getPointerConsumer(), null);
  assert.equal(changes, 2);
});

test('浮层点击与滚轮能力独立，路由在派发时重新检查能力与赢家', () => {
  let enabled = true;
  let covered = false;
  const calls = [];
  const wheelOnly = {
    id: 'wheel-only', viewKind: 'popover', isActive: () => true, handleEvent: () => true,
    getView: () => ({kind: 'list-picker', title: 'list', items: [], selectedIndex: 0}),
    canHandleWheel: () => enabled,
    handleWheel(target, direction) { calls.push(`${target.pane}:${direction}`); }
  };
  const resolver = new ActiveInputResolver([
    {id: 'higher', isActive: () => covered, handleEvent: () => true},
    wheelOnly
  ]);
  const [handler] = resolver.createPopoverPointerHandlers(() => true);
  assert.equal(handler.handlePointer, undefined);
  handler.handleWheel({pane: 'popover'}, 'down');
  enabled = false;
  handler.handleWheel({pane: 'popover'}, 'up');
  enabled = true;
  covered = true;
  handler.handleWheel({pane: 'popover'}, 'up');
  assert.deepEqual(calls, ['popover:down']);
});

test('直接接入的控制器保持 modal 优先级和指针语义', () => {
  const calls = [];
  let approvalActive = true;
  let questionActive = true;
  const snapshot = {kind: 'list-picker', title: '推理强度', items: [{label: 'low'}], selectedIndex: 0};
  const statusLinePopover = {
    id: 'status-line-popover', viewKind: 'popover', isActive: () => true,
    handleEvent: () => true, getView: () => snapshot,
    handlePointer(target, phase) {
      if (target.kind !== 'popover' || phase !== 'activate') return;
      calls.push(target.action === 'dismiss' ? 'dismiss' : `select:${target.index}`);
    },
    handleWheel(target, direction) { if (target.pane === 'popover') calls.push(direction); }
  };
  const question = {
    id: 'user-question', isModal: true, isActive: () => questionActive,
    getView: () => ({kind: 'info', title: 'question', lines: []}), handleEvent: () => true,
    handlePointer(target, phase) {
      if (target.kind === 'command' && target.target.kind === 'choice_option') calls.push(`option:${target.target.index}:${phase}`);
    }
  };
  const approval = {
    id: 'tool-approval', isModal: true, isActive: () => approvalActive,
    getView: () => ({kind: 'info', title: 'approval', lines: []}), handleEvent: () => true
  };
  const routing = createActiveInputRouting({
    appContext: {},
    autoUpdate: {id: 'auto-update', isModal: true, getView: () => null, handleEvent: () => false, isActive: () => false},
    cancelReferencePreparation() {},
    command: {getSurface: () => null, handleEvent: () => undefined, hasActiveSession: () => false},
    dispatchPendingMessage: async () => {}, exit() {},
    filePicker: {id: 'file-picker', isModal: true, getView: () => null, handleEvent() {}, isActive: () => false},
    localSurface: {dismiss() {}, getSurface: () => null},
    popoverConsumers: [statusLinePopover], render() {},
    subagentView: {id: 'subagent-view', viewKind: 'session-view', getView: () => null, handleEvent: () => false, isActive: () => false},
    toolApproval: approval, userQuestion: question
  });

  assert.strictEqual(routing.resolve(), question);
  assert.equal(routing.getSurface('btw').title, 'question');
  routing.getPointerConsumer().handlePointer({kind: 'command', target: {kind: 'choice_option', index: 1, inlineInput: false}}, 'activate');
  assert.deepEqual(calls, ['option:1:activate']);
  assert.equal(routing.getActivePopover(), null);
  questionActive = false;
  assert.strictEqual(routing.resolve(), approval);
  assert.equal(routing.getSurface('main').title, 'approval');
  assert.equal(routing.getActivePopover(), null);

  approvalActive = false;
  assert.strictEqual(routing.resolve(), statusLinePopover);
  assert.deepEqual(routing.getActivePopover(), {owner: 'status-line-popover', snapshot});
  assert.equal(routing.getPointerConsumer(), null);
  const [pointer] = routing.createPopoverPointerHandlers(() => true);
  pointer.handlePointer({kind: 'popover', action: 'select', index: 0}, 'hover');
  pointer.handlePointer({kind: 'popover', action: 'select', index: 0}, 'activate');
  pointer.handlePointer({kind: 'popover', action: 'dismiss'}, 'activate');
  pointer.handleWheel({pane: 'popover'}, 'down');
  assert.deepEqual(calls, ['option:1:activate', 'select:0', 'dismiss', 'down']);
});

test('真实窗口控制器直接参与固定输入顺序，窗口快照不会投影为面板或浮层', () => {
  const records = [{role: 'subagent', runId: 'r', parentToolCallId: 'c', agentName: 'worker', text: 'task', event: {kind: 'start', task: 'task'}}];
  const view = new SubagentViewController({getRecords: () => records, getActivity: () => null, hasActiveRuns: () => false, repaint() {}});
  let questionActive = true;
  let approvalActive = true;
  let popoverActive = true;
  const question = {id: 'question', isModal: true, isActive: () => questionActive, getView: () => ({kind: 'info', title: 'question', lines: []}), handleEvent() {}};
  const approval = {id: 'approval', isModal: true, isActive: () => approvalActive, getView: () => ({kind: 'info', title: 'approval', lines: []}), handleEvent() {}};
  const popover = {id: 'popover', viewKind: 'popover', isActive: () => popoverActive, getView: () => ({kind: 'context-usage'}), handleEvent() {}};
  const inactive = (id) => ({id, isActive: () => false, getView: () => null, handleEvent() {}});
  const routing = createActiveInputRouting({
    appContext: {}, autoUpdate: inactive('update'), cancelReferencePreparation() {},
    command: {hasActiveSession: () => true, getSurface: () => ({kind: 'info', title: 'command', lines: []})},
    dispatchPendingMessage: async () => {}, exit() {}, filePicker: inactive('picker'),
    localSurface: {getSurface: () => null, dismiss() {}}, popoverConsumers: [popover], render() {},
    subagentView: view, toolApproval: approval, userQuestion: question
  });
  view.toggle();
  assert.strictEqual(routing.resolve(), question);
  questionActive = false;
  assert.strictEqual(routing.resolve(), approval);
  approvalActive = false;
  assert.strictEqual(routing.resolve(), popover);
  popoverActive = false;
  assert.strictEqual(routing.resolve(), view);
  assert.equal(view.getView().selectedRun.runId, 'r');
  assert.equal(routing.getSurface('view'), null);
  assert.equal(routing.getActivePopover(), null);
  assert.equal(routing.getPointerConsumer(), null);
  view.close();
  assert.equal(routing.resolve().id, 'command-session');
});

test('真实窗口放行 EXIT 后直接走全局 fallback，不触发较低优先级消费者', () => {
  const view = new SubagentViewController({
    getRecords: () => [{role: 'subagent', runId: 'r', parentToolCallId: 'c', agentName: 'worker', text: '', event: {kind: 'start', task: 'task'}}],
    getActivity: () => null, hasActiveRuns: () => false, repaint() {}
  });
  view.toggle();
  let lowerCalls = 0;
  let exits = 0;
  const resolver = new ActiveInputResolver([view, {id: 'lower', isActive: () => true, handleEvent() { lowerCalls += 1; }}]);
  const input = new InputEventController({
    exit: () => { exits += 1; },
    ports: () => ({appContext: createAppContext(), resolver})
  });
  input.handleEvent({type: INPUT_EVENTS.EXIT});
  assert.equal(exits, 1);
  assert.equal(lowerCalls, 0);
  assert.equal(view.isActive(), true);
});
