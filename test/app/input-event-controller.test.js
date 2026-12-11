const test = require('node:test');
const assert = require('node:assert/strict');

const {ActiveInputResolver} = require('../../src/app/active-input-resolver');
const {InputEventController} = require('../../src/app/input-event-controller');
const composerOps = require('../../src/input/composer');
const {INPUT_EVENTS} = require('../../src/input/event-types');
const {createAppContext} = require('./controller-test-helpers');

function createHarness(overrides = {}) {
  const appContext = createAppContext();
  appContext.setMcpBootstrapStatus('ready');
  const calls = [];
  let localSurfaceActive = Boolean(overrides.localSurfaceActive);
  const userQuestion = overrides.userQuestion || {
    isActive: () => false,
    handleEvent: () => calls.push('question')
  };
  const toolApproval = overrides.toolApproval || {
    isActive: () => false,
    handleEvent: () => calls.push('approval'),
    toggleAllowAllForSession: () => calls.push('toggle-approval')
  };
  const filePicker = overrides.filePicker || {
    isActive: () => false,
    handleEvent: () => calls.push('picker-event'),
    open: (index) => calls.push(`picker-open:${index}`)
  };
  const autoUpdate = overrides.autoUpdate || {
    isActive: () => false,
    handleEvent: () => calls.push('auto-update-event')
  };
  const subagentView = overrides.subagentView || {
    isActive: () => false,
    toggle: () => calls.push('subagent-view-toggle'),
    handleEvent: () => false
  };
  const command = overrides.command || {
    hasActiveSession: () => false,
    handleEvent: () => undefined
  };
  const localSurface = {
    hasActive: () => localSurfaceActive,
    dismiss() {
      calls.push('dismiss-local');
      localSurfaceActive = false;
    }
  };
  const resolver = new ActiveInputResolver([
    {id: 'question', isActive: userQuestion.isActive, handleEvent(event) { userQuestion.handleEvent(event); return true; }},
    {id: 'approval', isActive: toolApproval.isActive, handleEvent(event) { toolApproval.handleEvent(event); return true; }},
    {id: 'picker', isActive: filePicker.isActive, handleEvent(event) { filePicker.handleEvent(event); return true; }},
    {id: 'auto-update', isActive: autoUpdate.isActive, handleEvent(event) { autoUpdate.handleEvent(event); return true; }},
    {id: 'subagent-view', isActive: subagentView.isActive, handleEvent: subagentView.handleEvent},
    {
      id: 'command',
      isActive: command.hasActiveSession,
      handleEvent(event) {
        const result = command.handleEvent(event);
        const dispatchAfterClose = () => {
          if (!command.hasActiveSession()) void (overrides.dispatchPendingMessage || (async () => { calls.push('dispatch-pending'); }))();
        };
        if (result) return result.then(() => {
          dispatchAfterClose();
          return true;
        });
        dispatchAfterClose();
        return true;
      }
    },
    {
      id: 'reference',
      isActive: () => appContext.conversationReferenceContext.isPreparing(),
      handleEvent(event) {
        if (event.type === INPUT_EVENTS.ESCAPE) calls.push('cancel-reference-preparation');
        else if (event.type === INPUT_EVENTS.EXIT) calls.push('exit');
        return true;
      }
    },
    {
      id: 'local',
      isActive: localSurface.hasActive,
      handleEvent(event) {
        if (event.type === INPUT_EVENTS.EXIT) calls.push('exit');
        else if (event.type === INPUT_EVENTS.ESCAPE || event.type === INPUT_EVENTS.SUBMIT) {
          localSurface.dismiss();
          calls.push('render');
        }
        return true;
      }
    },
    {
      id: 'slash',
      isActive: () => appContext.slashSuggestionContext.isVisible(),
      handleEvent(event) {
        const handled = appContext.slashSuggestionContext.handleEvent(event);
        if (handled) calls.push('render');
        return handled;
      }
    }
  ]);
  const controller = new InputEventController({
    exit: () => calls.push('exit'),
    overlay: overrides.overlay,
    // 端口按标签提供：控制器只保存取值函数，标签切换不需要重建 key parser。
    ports: () => ({
      appContext,
      resolver,
      openFilePicker: (index) => filePicker.open(index),
      openSubagentView: () => subagentView.toggle(),
      submitComposer: overrides.submitComposer || (async () => { calls.push('submit'); }),
      interruptActiveShellCommand: overrides.interruptActiveShellCommand || (() => {
        calls.push('interrupt-shell');
        return false;
      }),
      interruptActiveTurn: overrides.interruptActiveTurn || (() => {
        calls.push('interrupt-turn');
        return false;
      }),
      render: () => calls.push('render'),
      toggleAllowAllForSession: () => toolApproval.toggleAllowAllForSession(),
      clearTranscriptSelection: overrides.clearTranscriptSelection || (() => false)
    })
  });

  return {appContext, calls, controller};
}

test('InputEventController gives active modals and command sessions priority', async () => {
  const question = createHarness({
    userQuestion: {
      isActive: () => true,
      handleEvent: () => question.calls.push('question')
    }
  });
  await question.controller.handleEvent({type: INPUT_EVENTS.SUBMIT});
  assert.deepEqual(question.calls, ['question']);

  const command = createHarness({
    command: {
      hasActiveSession: () => true,
      async handleEvent() {
        command.calls.push('command-start');
        await Promise.resolve();
        command.calls.push('command-end');
      }
    }
  });
  await command.controller.handleChunk('\r');
  assert.deepEqual(command.calls, ['command-start', 'command-end']);
});

test('InputEventController consumes terminal pointer reports before modal or composer routing', () => {
  const pointerEvents = [];
  const appContext = createAppContext();
  appContext.setMcpBootstrapStatus('ready');
  const controller = new InputEventController({
    exit() {},
    pointer: {handleEvent(event) { pointerEvents.push(event.type); return true; }},
    ports: () => ({
      appContext,
      resolver: new ActiveInputResolver([{
        id: 'question',
        isActive: () => true,
        handleEvent: () => {
          pointerEvents.push('question');
          return true;
        }
      }]),
      openFilePicker() {},
      openSubagentView() {},
      submitComposer: async () => {},
      interruptActiveShellCommand: () => false,
      interruptActiveTurn: () => false,
      render() {},
      toggleAllowAllForSession() {},
      clearTranscriptSelection: () => false
    })
  });

  controller.handleEvent({type: INPUT_EVENTS.MOUSE, phase: 'move', button: 'left', row: 1, column: 1, shift: false, alt: false, ctrl: false});
  assert.deepEqual(pointerEvents, [INPUT_EVENTS.MOUSE]);
});

test('AppContext completes a hovered slash suggestion without submitting it', () => {
  const appContext = createAppContext();
  appContext.setMcpBootstrapStatus('ready');
  appContext.configureSlashSuggestions({
    commands: [
    {name: 'help', description: '帮助'},
    {name: 'history', description: '历史'}
  ],
    hasActiveCommandSession: () => false
  });
  appContext.composerContext.setText('/h');

  assert.equal(appContext.slashSuggestionContext.handlePointer(1, false), true);
  assert.equal(appContext.slashSuggestionContext.getState().selectedIndex, 1);
  assert.equal(appContext.slashSuggestionContext.handlePointer(1, true), true);
  assert.equal(composerOps.getText(appContext.composerContext.composer), '/history ');
});

test('InputEventController keeps the auto update prompt below other modals and consumes its input', async () => {
  let pickerActive = true;
  const harness = createHarness({
    filePicker: {
      isActive: () => pickerActive,
      handleEvent() {
        harness.calls.push('picker-event');
        pickerActive = false;
      },
      open: () => harness.calls.push('picker-open')
    },
    autoUpdate: {
      isActive: () => true,
      handleEvent: (event) => harness.calls.push(`auto-update:${event.type}`)
    }
  });

  await harness.controller.handleEvent({type: INPUT_EVENTS.MOVE_DOWN});
  assert.deepEqual(harness.calls, ['picker-event']);
  await harness.controller.handleEvent({type: INPUT_EVENTS.MOVE_DOWN});
  assert.deepEqual(harness.calls, ['picker-event', 'auto-update:move_down']);
  await harness.controller.handleEvent({type: INPUT_EVENTS.TEXT, value: 'draft'});
  assert.deepEqual(harness.calls, ['picker-event', 'auto-update:move_down', 'auto-update:text']);
  assert.equal(composerOps.getText(harness.appContext.composerContext.composer), '');
});

test('InputEventController records the latest input timestamp for idle gating', async () => {
  const harness = createHarness();
  assert.equal(harness.controller.getLastInputAt(), 0);

  await harness.controller.handleEvent({type: INPUT_EVENTS.MOVE_UP});
  const afterEvent = harness.controller.getLastInputAt();
  assert.ok(afterEvent > 0);

  await harness.controller.handleChunk('\r');
  assert.ok(harness.controller.getLastInputAt() >= afterEvent);
});

test('InputEventController keeps tab shortcuts out of composer and interaction mode without a tab boundary', async () => {
  const harness = createHarness();
  const composer = harness.appContext.composerContext.composer;
  const mode = harness.appContext.getInteractionMode();

  await harness.controller.handleEvent({type: INPUT_EVENTS.NEW_TAB});
  await harness.controller.handleEvent({type: INPUT_EVENTS.PREVIOUS_TAB});
  await harness.controller.handleEvent({type: INPUT_EVENTS.NEXT_TAB});
  await harness.controller.handleEvent({type: INPUT_EVENTS.SELECT_TAB, index: 2});

  // 没有标签外壳的后端（inline / headless 输入路径）不该把标签键退化成 composer 编辑或模式切换。
  assert.equal(composerOps.getText(composer), '');
  assert.equal(harness.appContext.getInteractionMode(), mode);
  assert.deepEqual(harness.calls, []);
});

test('InputEventController withholds overlay-consumed tab shortcuts from the session chain', async () => {
  const consumed = [];
  const harness = createHarness({
    // 外壳级标签边界：只认标签快捷键，其余按键必须原样下传。
    overlay: (event) => {
      const isTabShortcut = event.type === INPUT_EVENTS.NEW_TAB
        || event.type === INPUT_EVENTS.PREVIOUS_TAB
        || event.type === INPUT_EVENTS.NEXT_TAB
        || event.type === INPUT_EVENTS.SELECT_TAB;
      if (isTabShortcut) consumed.push(event.type);
      return isTabShortcut;
    },
    userQuestion: {
      isActive: () => true,
      handleEvent: () => harness.calls.push('question')
    }
  });

  await harness.controller.handleEvent({type: INPUT_EVENTS.NEXT_TAB});
  await harness.controller.handleEvent({type: INPUT_EVENTS.SELECT_TAB, index: 2});
  assert.deepEqual(consumed, [INPUT_EVENTS.NEXT_TAB, INPUT_EVENTS.SELECT_TAB]);
  // 高优先级 modal 仍然拿不到这些事件：外壳边界在 resolver 之前。
  assert.deepEqual(harness.calls, []);

  // 未消费的普通按键继续按既有优先级交给会话输入链。
  await harness.controller.handleEvent({type: INPUT_EVENTS.TEXT, value: 'x'});
  assert.deepEqual(harness.calls, ['question']);
});

test('InputEventController lets a modal consume Esc before an active BTW command session', () => {
  let questionActive = true;
  const harness = createHarness({
    userQuestion: {
      isActive: () => questionActive,
      handleEvent() {
        harness.calls.push('question');
        questionActive = false;
      }
    },
    command: {
      hasActiveSession: () => true,
      handleEvent() {
        harness.calls.push('btw');
      }
    }
  });

  harness.controller.handleEvent({type: INPUT_EVENTS.ESCAPE});
  harness.controller.handleEvent({type: INPUT_EVENTS.ESCAPE});
  assert.deepEqual(harness.calls, ['question', 'btw']);
});

test('InputEventController retries pending dispatch after a command session closes', async () => {
  let active = true;
  const harness = createHarness({
    command: {
      hasActiveSession: () => active,
      handleEvent() {
        active = false;
        return undefined;
      }
    }
  });

  harness.controller.handleEvent({type: INPUT_EVENTS.ESCAPE});
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(harness.calls, ['dispatch-pending']);
});

test('InputEventController consumes reference preparation and local surfaces before composer actions', () => {
  const preparing = createHarness();
  preparing.appContext.conversationReferenceContext.beginPreparation();
  preparing.controller.handleEvent({type: INPUT_EVENTS.ESCAPE});
  assert.deepEqual(preparing.calls, ['cancel-reference-preparation']);

  const local = createHarness({localSurfaceActive: true});
  local.controller.handleEvent({type: INPUT_EVENTS.SUBMIT});
  assert.deepEqual(local.calls, ['dismiss-local', 'render']);
});

test('InputEventController preserves pending, reference, shell, and assistant Esc order', () => {
  const harness = createHarness({
    interruptActiveShellCommand: () => {
      harness.calls.push('interrupt-shell');
      return true;
    },
    interruptActiveTurn: () => {
      harness.calls.push('interrupt-turn');
      return true;
    }
  });
  harness.appContext.pendingMessageContext.enqueue('queued');
  harness.appContext.conversationReferenceContext.setPending({
    projectionMode: 'full', sourcePath: '/tmp/a', sourceSessionId: 's', title: 'ref', materialSegments: []
  });

  harness.controller.handleEvent({type: INPUT_EVENTS.ESCAPE});
  assert.equal(harness.appContext.pendingMessageContext.getPending(), null);
  assert.ok(harness.appContext.conversationReferenceContext.getPending());
  harness.controller.handleEvent({type: INPUT_EVENTS.ESCAPE});
  assert.equal(harness.appContext.conversationReferenceContext.getPending(), null);
  harness.controller.handleEvent({type: INPUT_EVENTS.ESCAPE});

  assert.deepEqual(harness.calls, ['render', 'render', 'interrupt-shell']);
});

test('InputEventController clears a transcript selection before interrupting the turn', () => {
  const harness = createHarness({
    clearTranscriptSelection: () => {
      harness.calls.push('clear-selection');
      return true;
    }
  });

  harness.controller.handleEvent({type: INPUT_EVENTS.ESCAPE});

  // 选区是最轻的可见状态：Esc 先撤掉它，assistant turn 不受影响。
  assert.deepEqual(harness.calls, ['clear-selection', 'render']);
});

test('InputEventController ignores an empty transcript selection when routing Esc', () => {
  const harness = createHarness();

  harness.controller.handleEvent({type: INPUT_EVENTS.ESCAPE});

  // 没有选区时 Esc 继续走原有的中断链，不被选区拦住。
  assert.deepEqual(harness.calls, ['interrupt-shell', 'interrupt-turn']);
});

test('InputEventController routes picker, composer editing, mode, submit, and exit', async () => {
  const harness = createHarness();

  harness.controller.handleEvent({type: INPUT_EVENTS.TEXT, value: '@'});
  assert.equal(composerOps.getText(harness.appContext.composerContext.composer), '@');
  assert.deepEqual(harness.calls, ['picker-open:0']);

  harness.controller.handleEvent({type: INPUT_EVENTS.TEXT, value: 'a'});
  assert.equal(composerOps.getText(harness.appContext.composerContext.composer), '@a');
  harness.controller.handleEvent({type: INPUT_EVENTS.INSERT_NEWLINE});
  harness.controller.handleEvent({type: INPUT_EVENTS.TAB});
  await harness.controller.handleEvent({type: INPUT_EVENTS.SUBMIT});
  harness.controller.handleEvent({type: INPUT_EVENTS.EXIT});

  assert.equal(harness.appContext.getInteractionMode(), 'plan');
  assert.deepEqual(harness.calls, ['picker-open:0', 'render', 'render', 'render', 'submit', 'exit']);
});

test('InputEventController allows choosing submission mode during an assistant turn without interrupting it', () => {
  const harness = createHarness();
  harness.appContext.beginUserTurn('original');
  const turn = harness.appContext.beginAssistantTurn();
  harness.controller.handleEvent({type: INPUT_EVENTS.TAB});
  assert.equal(harness.appContext.getInteractionMode(), 'plan');
  assert.equal(harness.appContext.turnContext.activeAssistantTurn.id, turn.id);
  assert.equal(turn.abortSignal.aborted, false);
  assert.equal(harness.appContext.transcriptContext.getResidentRecords().length, 1);
});

test('InputEventController does not cycle mode under a non-assistant response lock', () => {
  const harness = createHarness();
  harness.appContext.beginUserTurn('blocked');
  harness.controller.handleEvent({type: INPUT_EVENTS.TAB});
  assert.equal(harness.appContext.getInteractionMode(), 'normal');
});

test('InputEventController keeps parser state across split bracketed paste chunks', async () => {
  const harness = createHarness();
  await harness.controller.handleChunk('\x1b[200~hello');
  assert.equal(composerOps.getText(harness.appContext.composerContext.composer), '');
  await harness.controller.handleChunk(' world\x1b[201~');
  assert.equal(composerOps.getText(harness.appContext.composerContext.composer), 'hello world');
});

test('InputEventController only opens the picker at whitespace boundaries in normal and plan modes', () => {
  for (const mode of ['normal', 'plan']) {
    for (const prefix of ['', '请看 ', '🙂\t', 'e\u0301\n', '正文　']) {
      const harness = createHarness();
      harness.appContext.setInteractionMode(mode);
      harness.appContext.composerContext.setText(`${prefix}tail`);
      const composer = harness.appContext.composerContext.composer;
      composer.cursor = composerOps.createComposer(prefix).chars.length;
      const triggerStart = composer.cursor;

      harness.controller.handleEvent({type: INPUT_EVENTS.TEXT, value: '@'});

      assert.equal(composerOps.getText(composer), `${prefix}@tail`);
      assert.deepEqual(harness.calls, [`picker-open:${triggerStart}`]);
      assert.deepEqual(composer.fileMentions, []);
    }
  }
});

test('InputEventController treats email, version and unseparated Chinese @ as literal input', async () => {
  for (const text of ['user@example.com', 'pkg@version', '请看@这里']) {
    const harness = createHarness();
    await harness.controller.handleChunk(text);
    assert.equal(composerOps.getText(harness.appContext.composerContext.composer), text);
    assert.equal(harness.calls.some((call) => call.startsWith('picker-open:')), false);
    assert.deepEqual(harness.appContext.composerContext.composer.fileMentions, []);
  }
});

test('InputEventController leaves @ literal in shell and shell-local modes', () => {
  for (const mode of ['shell', 'shell-local']) {
    const harness = createHarness();
    harness.appContext.setInteractionMode(mode);
    harness.controller.handleEvent({type: INPUT_EVENTS.TEXT, value: '@'});
    assert.equal(composerOps.getText(harness.appContext.composerContext.composer), '@');
    assert.deepEqual(harness.calls, ['render']);
    assert.deepEqual(harness.appContext.composerContext.composer.fileMentions, []);
  }
});

test('InputEventController never opens a picker for bracketed paste, including a split single @', async () => {
  for (const text of ['@', '@README.md', '@"my note.md"', '请看 @README.md\nnext']) {
    const harness = createHarness();
    await harness.controller.handleChunk('\x1b[20');
    await harness.controller.handleChunk(`0~${text}\x1b[2`);
    assert.equal(composerOps.getText(harness.appContext.composerContext.composer), '');
    await harness.controller.handleChunk('01~');
    assert.equal(composerOps.getText(harness.appContext.composerContext.composer), text);
    assert.deepEqual(harness.calls, ['render']);
    assert.deepEqual(harness.appContext.composerContext.composer.fileMentions, []);
  }
});

test('InputEventController disambiguates a first-byte split paste marker from standalone Escape', async () => {
  const pasted = createHarness({localSurfaceActive: true});
  const first = pasted.controller.handleChunk('\x1b');
  assert.deepEqual(pasted.calls, []);
  await pasted.controller.handleChunk('[200~@\x1b[201~');
  await first;
  assert.deepEqual(pasted.calls, []);

  const escaped = createHarness({localSurfaceActive: true});
  await escaped.controller.handleChunk('\x1b');
  assert.deepEqual(escaped.calls, ['dismiss-local', 'render']);
});

test('InputEventController cancels deferred Escape delivery when detached', async () => {
  const harness = createHarness({localSurfaceActive: true});
  const pending = harness.controller.handleChunk('\x1b');
  harness.controller.cancelEscapeWait();
  await pending;
  await new Promise((resolve) => setTimeout(resolve, 45));
  assert.deepEqual(harness.calls, []);
});

for (const asynchronous of [false, true]) {
  test(`InputEventController propagates ${asynchronous ? 'asynchronous' : 'synchronous'} deferred Escape failures`, async () => {
    const error = new Error('Escape handler failed');
    const fail = () => { throw error; };
    const harness = createHarness({command: {
      hasActiveSession: () => true,
      handleEvent: asynchronous ? async () => fail() : fail
    }});
    await assert.rejects(harness.controller.handleChunk('\x1b'), error);
  });
}

test('InputEventController does not open a picker inside a confirmed quoted path even after whitespace', () => {
  const harness = createHarness();
  const composer = harness.appContext.composerContext.composer;
  composerOps.replaceWithFileMentions(composer, 0, 0, ['my note.md']);
  composer.cursor = composer.chars.indexOf(' ') + 1;
  harness.controller.handleEvent({type: INPUT_EVENTS.TEXT, value: '@'});

  assert.equal(composerOps.getText(composer), '@"my @note.md" ');
  assert.deepEqual(composer.fileMentions, []);
  assert.deepEqual(harness.calls, ['render']);
});

test('InputEventController permits @ at a confirmed reference start boundary without revoking the reference', () => {
  const harness = createHarness();
  const composer = harness.appContext.composerContext.composer;
  composerOps.insertText(composer, ' ');
  composerOps.replaceWithFileMentions(composer, 1, 1, ['my note.md']);
  const mention = {...composer.fileMentions[0]};
  composer.cursor = mention.start;
  harness.controller.handleEvent({type: INPUT_EVENTS.TEXT, value: '@'});

  assert.equal(composerOps.getText(composer), ' @@"my note.md" ');
  assert.deepEqual(composer.fileMentions, [{...mention, start: mention.start + 1, end: mention.end + 1}]);
  assert.deepEqual(harness.calls, ['picker-open:1']);
});

test('InputEventController routes @ to active surfaces before considering a picker', () => {
  for (const surface of ['userQuestion', 'toolApproval', 'filePicker', 'autoUpdate', 'command', 'localSurfaceActive']) {
    const harness = createHarness(surface === 'localSurfaceActive' ? {[surface]: true} : {
      [surface]: {
        isActive: () => true,
        hasActiveSession: () => true,
        handleEvent: () => { harness.calls.push('surface'); },
        open: () => harness.calls.push('picker-open')
      }
    });
    harness.controller.handleEvent({type: INPUT_EVENTS.TEXT, value: '@'});
    assert.equal(composerOps.getText(harness.appContext.composerContext.composer), '');
    assert.equal(harness.calls.some((call) => call.startsWith('picker-open')), false);
  }
});

test('InputEventController handles the approval shortcut, slash completion, and history browsing', () => {
  const harness = createHarness();
  harness.controller.handleEvent({type: INPUT_EVENTS.SHIFT_TAB});
  assert.deepEqual(harness.calls, ['toggle-approval']);

  harness.appContext.configureSlashSuggestions({
    commands: [
    {name: 'help', description: 'Show help'}
  ],
    hasActiveCommandSession: () => false
  });
  harness.appContext.composerContext.setText('/he');
  harness.controller.handleEvent({type: INPUT_EVENTS.TAB});
  assert.equal(composerOps.getText(harness.appContext.composerContext.composer), '/help ');

  harness.appContext.composerContext.setText('/he');
  harness.controller.handleEvent({type: INPUT_EVENTS.SUBMIT});
  assert.equal(composerOps.getText(harness.appContext.composerContext.composer), '/help');
  assert.equal(harness.calls.includes('submit'), true);

  harness.appContext.composerContext.reset();
  harness.appContext.composerContext.recordInput(composerOps.captureSnapshot(composerOps.createComposer('previous input')));
  harness.controller.handleEvent({type: INPUT_EVENTS.MOVE_UP});
  assert.equal(composerOps.getText(harness.appContext.composerContext.composer), 'previous input');
});

test('InputEventController routes Esc to the subagent view without touching turn interruption', () => {
  const viewEvents = [];
  const harness = createHarness({
    subagentView: {
      isActive: () => true,
      toggle: () => {},
      handleEvent: (event) => {
        viewEvents.push(event.type);
        return event.type !== INPUT_EVENTS.EXIT;
      }
    }
  });
  harness.controller.handleEvent({type: INPUT_EVENTS.ESCAPE});
  harness.controller.handleEvent({type: INPUT_EVENTS.TEXT, value: 'x'});

  assert.deepEqual(viewEvents, ['escape', 'text']);
  assert.deepEqual(harness.calls, []);
});

test('InputEventController opens the subagent view with Ctrl+O and keeps it exclusive with command sessions', () => {
  const toggles = [];
  const first = createHarness({
    subagentView: {
      isActive: () => false,
      toggle: () => toggles.push('toggle'),
      handleEvent: () => false
    }
  });
  first.controller.handleEvent({type: INPUT_EVENTS.OPEN_SUBAGENT_VIEW});
  assert.deepEqual(toggles, ['toggle']);

  const commandEvents = [];
  const busy = createHarness({
    command: {
      hasActiveSession: () => true,
      handleEvent: (event) => {
        commandEvents.push(event.type);
        return undefined;
      }
    },
    subagentView: {
      isActive: () => false,
      toggle: () => toggles.push('toggle-busy'),
      handleEvent: () => false
    }
  });
  busy.controller.handleEvent({type: INPUT_EVENTS.OPEN_SUBAGENT_VIEW});
  assert.deepEqual(toggles, ['toggle']);
  assert.deepEqual(commandEvents, ['open_subagent_view']);
});

test('InputEventController keeps tool approval above the subagent view', () => {
  let viewEvents = 0;
  const harness = createHarness({
    toolApproval: {
      isActive: () => true,
      handleEvent: () => harness.calls.push('approval'),
      toggleAllowAllForSession: () => harness.calls.push('toggle-approval')
    },
    subagentView: {
      isActive: () => true,
      toggle: () => {},
      handleEvent: () => {
        viewEvents += 1;
        return true;
      }
    }
  });
  harness.controller.handleEvent({type: INPUT_EVENTS.ESCAPE});
  assert.deepEqual(harness.calls, ['approval']);
  assert.equal(viewEvents, 0);
});

test('InputEventController releases EXIT through the subagent view to the exit path', () => {
  const harness = createHarness({
    subagentView: {
      isActive: () => true,
      toggle: () => {},
      handleEvent: (event) => event.type !== INPUT_EVENTS.EXIT
    }
  });
  harness.controller.handleEvent({type: INPUT_EVENTS.EXIT});
  assert.deepEqual(harness.calls, ['exit']);
});
