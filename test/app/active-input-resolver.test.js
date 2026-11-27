const assert = require('node:assert/strict');
const test = require('node:test');

const {ActiveInputResolver, createActiveInputRouting, createInfoPopoverConsumer, createListPopoverConsumer} = require('../../src/app/active-input-resolver');
const {INPUT_EVENTS} = require('../../src/input/event-types');

test('ActiveInputResolver returns the first active consumer and restores the next one', () => {
  let questionActive = true;
  let approvalActive = true;
  const resolver = new ActiveInputResolver([
    {
      id: 'question',
      isActive: () => questionActive,
      handleEvent: () => true,
      isModal: true,
      getSurface: () => ({kind: 'info', title: 'question', lines: []})
    },
    {
      id: 'approval',
      isActive: () => approvalActive,
      handleEvent: () => true,
      isModal: true,
      getSurface: () => ({kind: 'info', title: 'approval', lines: []})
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
    handlePointer: (target, activate) => calls.push(`${target.kind}:${activate}`)
  }]);

  const consumer = resolver.resolve();
  assert.equal(consumer.handleEvent({type: INPUT_EVENTS.SUBMIT}), false);
  assert.equal(resolver.getPointerConsumer().id, 'slash');
  resolver.getPointerConsumer().handlePointer({kind: 'slash_suggestion', index: 0}, true);
  assert.deepEqual(calls, ['submit', 'slash_suggestion:true']);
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
    handlePointer(target, activate) { calls.push(`${target.kind}:${activate}`); }
  }]);

  assert.equal(resolver.getPointerConsumer(), null);
  enabled = true;
  resolver.getPointerConsumer().handlePointer({kind: 'command_diff_file', id: 'file-3.ts'}, false);
  assert.deepEqual(calls, ['command_diff_file:false']);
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
      handleWheel(pane, direction) { calls.push(`${pane}:${direction}`); }
    }
  ]);
  assert.equal(resolver.getPointerConsumer(), null);
  modal = false;
  assert.equal(resolver.getPointerConsumer(), null);
  wheelEnabled = true;
  assert.equal(resolver.getPointerConsumer().id, 'preview');
  resolver.getPointerConsumer().handleWheel('secondary', 'up');
  wheelEnabled = false;
  pointerEnabled = true;
  assert.equal(resolver.getPointerConsumer().id, 'preview');
  assert.deepEqual(calls, ['secondary:up']);
  assert.equal(new ActiveInputResolver([{id: 'keyboard', isActive: () => true, handleEvent: () => true}]).getPointerConsumer(), null);
});

test('createInfoPopoverConsumer maps any popover click to close and never declares wheel', () => {
  const calls = [];
  let opened = true;
  const consumer = createInfoPopoverConsumer('context-popover', {
    isActive: () => opened,
    handleEvent: (event) => {
      calls.push(`key:${event.type}`);
      return true;
    },
    getSnapshot: () => (opened ? {kind: 'context-usage', title: '上下文占用', usage: {usedTokens: 1, contextWindow: 2, source: 'provider'}} : null),
    close: () => {
      opened = false;
      calls.push('close');
    }
  });
  const resolver = new ActiveInputResolver([consumer]);

  assert.equal(consumer.id, 'context-popover');
  assert.equal(resolver.getActivePopover().snapshot.kind, 'context-usage');
  assert.equal(resolver.resolve().handleEvent({type: INPUT_EVENTS.ESCAPE}), true);

  // 只读卡片没有选项：select 与 dismiss 都只表示关闭，且不声明滚轮能力。
  resolver.createPopoverPointerHandlers()[0].handlePointer({kind: 'popover', action: 'select', index: 0}, 'activate');
  assert.equal(opened, false);
  assert.equal(resolver.getPointerConsumer(), null);
  assert.deepEqual(calls, [`key:${INPUT_EVENTS.ESCAPE}`, 'close']);
});

test('createActiveInputRouting keeps modal priority and exposes modal pointer semantics', () => {
  const calls = [];
  let approvalActive = true;
  let questionActive = true;
  const snapshot = {kind: 'list-picker', title: '推理强度', items: [{label: 'low'}], selectedIndex: 0};
  // 浮层消费者由模式装配注入；优先级链位置仍由共享 resolver 决定。
  const statusLinePopover = createListPopoverConsumer('status-line-popover', {
    isActive: () => calls.length >= 0,
    handleEvent: () => true,
    getSnapshot: () => snapshot,
    close: () => calls.push('dismiss'),
    activate: (index) => calls.push(`select:${index}`),
    handleWheel: (direction) => calls.push(direction)
  });
  const routing = createActiveInputRouting({
    appContext: {},
    autoUpdate: {getSurface: () => null, handleEvent: () => false, hasActiveRequest: () => false},
    cancelReferencePreparation() {},
    command: {getSurface: () => null, handleEvent: () => undefined, hasActiveSession: () => false},
    dispatchPendingMessage: async () => {},
    exit() {},
    filePicker: {getSurface: () => null, handleEvent() {}, handlePointerEntry: () => false, hasActiveRequest: () => false},
    localSurface: {dismiss() {}, getSurface: () => null},
    popoverConsumers: [statusLinePopover],
    render() {},
    subagentView: {handleEvent: () => false, isActive: () => false},
    toolApproval: {
      getSurface: () => ({kind: 'info', title: 'approval', lines: []}),
      handleEvent: () => true,
      handlePointerOption: () => false,
      hasActiveRequest: () => approvalActive
    },
    userQuestion: {
      getSurface: () => ({kind: 'info', title: 'question', lines: []}),
      handleEvent: () => true,
      handlePointerOption(index, activate) { calls.push(`option:${index}:${activate}`); return true; },
      handlePointerTab: () => false,
      hasActiveRequest: () => questionActive
    }
  });

  assert.equal(routing.resolve().id, 'user-question');
  assert.equal(routing.getSurface('btw').title, 'question');
  routing.getPointerConsumer().handlePointer({kind: 'choice_option', index: 1, inlineInput: false}, true);
  assert.deepEqual(calls, ['option:1:true']);
  assert.equal(routing.getActivePopover(), null);
  questionActive = false;
  assert.equal(routing.getSurface('main').title, 'approval');
  assert.equal(routing.getActivePopover(), null);

  approvalActive = false;
  assert.deepEqual(routing.getActivePopover(), {owner: 'status-line-popover', snapshot});
  assert.equal(routing.getPointerConsumer(), null); // 浮层不占 footer 的鼠标身份。
  const [pointer] = routing.createPopoverPointerHandlers();
  assert.equal(pointer.id, 'status-line-popover');
  pointer.handlePointer({kind: 'popover', action: 'select', index: 0}, 'hover');
  pointer.handlePointer({kind: 'popover', action: 'select', index: 0}, 'activate');
  pointer.handlePointer({kind: 'popover', action: 'dismiss'}, 'activate');
  pointer.handleWheel({pane: 'popover'}, 'down');
  assert.deepEqual(calls, ['option:1:true', 'select:0', 'dismiss', 'down']);
});
