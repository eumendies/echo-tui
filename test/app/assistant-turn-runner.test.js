const test = require('node:test');
const assert = require('node:assert/strict');

const {runAssistantTurn} = require('../../src/app/assistant-turn-runner');
const {AgentAbortError} = require('../../src/types/agent');
const composerOps = require('../../src/input/composer');

const {createHarness, createUserConfigSnapshot, createFakeTranscriptStore, createFakeSessionModelSettingsStore} = require('./assistant-turn-test-helpers');

test('runAssistantTurn generates a session title only for the first user record', async () => {
  const harness = createHarness();
  const generated = [];

  await runAssistantTurn({
    ...harness.input,
    sessionTitleGenerator: async (input) => {
      generated.push(input.firstUserMessage);
      return '优化 undo 机制';
    },
    async runAgent(_session, callbacks) {
      callbacks.onComplete('done');
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(generated, ['hello']);
  assert.equal(harness.appContext.transcriptContext.getSessionTitle(), '优化 undo 机制');
});

test('runAssistantTurn keeps the unnamed placeholder until the generated title arrives', async () => {
  const harness = createHarness();
  let resolveTitle;
  const pending = new Promise((resolve) => {
    resolveTitle = resolve;
  });

  const turn = runAssistantTurn({
    ...harness.input,
    sessionTitleGenerator: () => pending,
    async runAgent(_session, callbacks) {
      callbacks.onComplete('done');
    }
  });
  await turn;
  await new Promise((resolve) => setTimeout(resolve, 0));

  // 生成未返回前不展示派生标题，避免"派生 → 生成"的跳变。
  assert.equal(harness.appContext.transcriptContext.getSessionTitle(), '未命名对话');

  resolveTitle('生成的会话标题');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(harness.appContext.transcriptContext.getSessionTitle(), '生成的会话标题');
});

test('runAssistantTurn falls back to the derived title only after generation returns empty', async () => {
  const harness = createHarness();
  let resolveTitle;
  const pending = new Promise((resolve) => {
    resolveTitle = resolve;
  });

  const turn = runAssistantTurn({
    ...harness.input,
    sessionTitleGenerator: () => pending,
    async runAgent(_session, callbacks) {
      callbacks.onComplete('done');
    }
  });
  await turn;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(harness.appContext.transcriptContext.getSessionTitle(), '未命名对话');

  resolveTitle(null);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(harness.appContext.transcriptContext.getSessionTitle(), 'hello');
});

test('runAssistantTurn skips the placeholder when title generation is disabled', async () => {
  const harness = createHarness({appSettings: {
    activeTurnMessagePolicy: 'pending',
    agentInstructionFileName: 'AGENTS.md',
    autoCompressImages: true,
    checkUpdatesOnStartup: true,
    compactionThresholdRatio: 0.8,
    defaultInteractionMode: 'normal',
    historyRenderLineLimit: 1000,
    mouseControls: false,
    skillCatalogContextRatio: 0.02,
    slashSuggestionMaxVisible: 8,
    showReasoningSummary: true,
    titleGenerationEnabled: false,
    toolApprovalMode: 'manual'
  }});
  let calls = 0;

  await runAssistantTurn({
    ...harness.input,
    sessionTitleGenerator: async () => {
      calls += 1;
      return '不应生成';
    },
    async runAgent(_session, callbacks) {
      callbacks.onComplete('done');
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(calls, 0);
  assert.equal(harness.appContext.transcriptContext.getSessionTitle(), 'hello');
});

test('runAssistantTurn skips session title generation when the session already has history', async () => {
  const harness = createHarness();
  // 预置历史模拟 /resume 后的会话：首条用户记录已不在本轮。
  harness.appContext.transcriptContext.appendRecord({role: 'user', text: 'earlier'});
  harness.appContext.transcriptContext.appendRecord({role: 'assistant', text: 'earlier answer'});
  let calls = 0;

  await runAssistantTurn({
    ...harness.input,
    sessionTitleGenerator: async () => {
      calls += 1;
      return '不应生成';
    },
    async runAgent(_session, callbacks) {
      callbacks.onComplete('done');
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(calls, 0);
});

test('runAssistantTurn keeps the derived title when title generation returns null', async () => {
  const harness = createHarness();

  await runAssistantTurn({
    ...harness.input,
    sessionTitleGenerator: async () => null,
    async runAgent(_session, callbacks) {
      callbacks.onComplete('done');
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  // 生成失败时保留首条用户消息派生的标题，而不是空的"未命名对话"。
  assert.equal(harness.appContext.transcriptContext.getSessionTitle(), 'hello');
});

test('runAssistantTurn repaints after a late session title arrives', async () => {
  const harness = createHarness();
  let repaints = 0;

  await runAssistantTurn({
    ...harness.input,
    // 只统计无 finalizeRecord 的整屏重绘；带 record 的调用属于 transcript 追加。
    render: (record) => {
      if (!record) repaints += 1;
    },
    sessionTitleGenerator: async () => '生成的会话标题',
    async runAgent(_session, callbacks) {
      callbacks.onComplete('done');
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(harness.appContext.transcriptContext.getSessionTitle(), '生成的会话标题');
  assert.ok(repaints >= 2);
});

test('runAssistantTurn clears the reasoning preview when the provider retries', async () => {
  const pendingSnapshots = [];
  const harness = createHarness();

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      callbacks.onReasoningUpdate({kind: 'draft', text: 'first attempt'});
      pendingSnapshots.push(harness.appContext.turnContext.getPending());

      // 执行器在重试前发出空 draft，app 必须丢弃上一 attempt 的预览。
      callbacks.onReasoningUpdate({kind: 'draft', text: ''});
      pendingSnapshots.push(harness.appContext.turnContext.getPending());

      callbacks.onToken('a', 'answer');
      callbacks.onComplete('answer');
      return 'answer';
    }
  });

  assert.deepEqual(pendingSnapshots[0], {kind: 'reasoning_streaming', text: 'first attempt'});
  assert.equal(pendingSnapshots[1].kind, 'thinking');
  assert.equal(pendingSnapshots[1].text, undefined);
});

test('runAssistantTurn keeps manual approval unchanged and does not call auto reviewer', async () => {
  const harness = createHarness({appSettings: {
    agentInstructionFileName: 'AGENTS.md', autoCompressImages: true, compactionThresholdRatio: 0.8,
    defaultInteractionMode: 'normal', skillCatalogContextRatio: 0.02,
    showReasoningSummary: true, slashSuggestionMaxVisible: 8, toolApprovalMode: 'manual'
  }});
  let reviews = 0;

  await runAssistantTurn({
    ...harness.input,
    toolApprovalReviewer: async () => { reviews += 1; return true; },
    async runAgent(_session, callbacks) {
      const pending = callbacks.onToolApprovalRequest({callId: 'patch-1', toolName: 'apply_patch', argumentsText: '*** patch'});
      assert.equal(harness.input.toolApproval.isActive(), true);
      harness.input.toolApproval.handleEvent({type: 'submit'});
      assert.deepEqual(await pending, {kind: 'allow_once'});
      callbacks.onComplete('done');
    }
  });

  assert.equal(reviews, 0);
  assert.deepEqual(harness.hookEvents.map((event) => event.event), [
    'assistant_turn_start',
    'tool_approval_request',
    'tool_approval_response',
    'assistant_turn_end'
  ]);
  assert.equal(harness.hookEvents[1].payload.toolName, 'apply_patch');
  assert.equal(harness.hookEvents[2].payload.decision, 'allow_once');
});

test('runAssistantTurn forwards workflow run policies into the agent session', async () => {
  const harness = createHarness();
  let session;

  await runAssistantTurn({
    ...harness.input,
    toolPolicy: 'readonly',
    sandboxModeOverride: 'read-only',
    async runAgent(runSession, callbacks) {
      session = runSession;
      callbacks.onComplete('done');
    }
  });

  assert.equal(session.toolPolicy, 'readonly');
  assert.equal(session.sandboxModeOverride, 'read-only');
});

test('runAssistantTurn auto approval allows once for file, bash, and MCP calls without opening modal', async () => {
  for (const call of [
    {callId: 'patch-1', toolName: 'apply_patch', argumentsText: '*** patch'},
    {callId: 'bash-1', toolName: 'run_bash_command', argumentsText: '{"command":"rm -rf tmp"}'},
    {callId: 'mcp-1', toolName: 'mcp__docs__write', argumentsText: '{"id":"1"}'}
  ]) {
    const harness = createHarness({appSettings: {
      agentInstructionFileName: 'AGENTS.md', autoCompressImages: true, compactionThresholdRatio: 0.8,
      defaultInteractionMode: 'normal', skillCatalogContextRatio: 0.02,
      showReasoningSummary: true, slashSuggestionMaxVisible: 8, toolApprovalMode: 'auto', toolApprovalModelProfileId: 'reviewer'
    }});
    let reviews = 0;
    await runAssistantTurn({
      ...harness.input,
      toolApprovalReviewer: async (input) => { reviews += 1; assert.equal(input.call.toolName, call.toolName); return true; },
      async runAgent(_session, callbacks) {
        assert.deepEqual(await callbacks.onToolApprovalRequest(call), {kind: 'allow_once'});
        assert.equal(harness.input.toolApproval.isActive(), false);
        callbacks.onComplete('done');
      }
    });
    assert.equal(reviews, 1);
    assert.deepEqual(harness.hookEvents.map((event) => event.event), [
      'assistant_turn_start',
      'assistant_turn_end'
    ]);
  }
});

test('runAssistantTurn gives the main agent and auto reviewer the exact same revision snapshot', async () => {
  const snapshot = createUserConfigSnapshot(42);
  const harness = createHarness({
    appSettings: snapshot.getAppSettings(),
    userConfigContext: {capture() { return snapshot; }}
  });
  let agentSnapshot;
  let reviewerSnapshot;

  await runAssistantTurn({
    ...harness.input,
    toolApprovalReviewer: async (input) => {
      reviewerSnapshot = input.userConfigSnapshot;
      return true;
    },
    async runAgent(session, callbacks) {
      agentSnapshot = session.userConfigSnapshot;
      assert.deepEqual(await callbacks.onToolApprovalRequest({
        callId: 'same-revision',
        toolName: 'apply_patch',
        argumentsText: 'patch'
      }), {kind: 'allow_once'});
      callbacks.onComplete('done');
    }
  });

  assert.equal(agentSnapshot, snapshot);
  assert.equal(reviewerSnapshot, snapshot);
  assert.equal(agentSnapshot.revision, 42);
});

test('runAssistantTurn forwards explicit raw user request to auto reviewer', async () => {
  const harness = createHarness({appSettings: {
    agentInstructionFileName: 'AGENTS.md', autoCompressImages: true, compactionThresholdRatio: 0.8,
    defaultInteractionMode: 'normal', skillCatalogContextRatio: 0.02,
    showReasoningSummary: true, slashSuggestionMaxVisible: 8, toolApprovalMode: 'auto', toolApprovalModelProfileId: 'reviewer'
  }});
  let reviewerInput;

  await runAssistantTurn({
    ...harness.input,
    userText: 'fix it\n<selected_files>private expanded content</selected_files>',
    userRequestText: 'fix @src/a.ts',
    toolApprovalReviewer: async (input) => { reviewerInput = input; return true; },
    async runAgent(_session, callbacks) {
      assert.deepEqual(await callbacks.onToolApprovalRequest({
        callId: 'patch', toolName: 'apply_patch', argumentsText: JSON.stringify({patch: '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-old\n+new\n*** End Patch'})
      }), {kind: 'allow_once'});
      callbacks.onComplete('done');
    }
  });

  assert.equal(reviewerInput.currentUserRequest, 'fix @src/a.ts');
  assert.match(reviewerInput.records[reviewerInput.turnUserRecordIndex].text, /private expanded content/);
});

test('runAssistantTurn auto no falls back to the existing manual surface and session cache bypasses review', async () => {
  const harness = createHarness({appSettings: {
    agentInstructionFileName: 'AGENTS.md', autoCompressImages: true, compactionThresholdRatio: 0.8,
    defaultInteractionMode: 'normal', skillCatalogContextRatio: 0.02,
    showReasoningSummary: true, slashSuggestionMaxVisible: 8, toolApprovalMode: 'auto', toolApprovalModelProfileId: 'reviewer'
  }});
  let reviews = 0;

  await runAssistantTurn({
    ...harness.input,
    toolApprovalReviewer: async () => { reviews += 1; return false; },
    async runAgent(_session, callbacks) {
      const firstPending = callbacks.onToolApprovalRequest({callId: 'mcp-1', toolName: 'mcp__docs__write', argumentsText: '{}'}, {preview: 'server docs'});
      await new Promise((resolve) => setImmediate(resolve));
      const surface = harness.input.toolApproval.getView();
      assert.equal(surface.title, 'PERMISSION');
      assert.equal(surface.message, 'server docs');
      harness.input.toolApproval.handleEvent({type: 'move_down'});
      harness.input.toolApproval.handleEvent({type: 'submit'});
      assert.deepEqual(await firstPending, {kind: 'allow_tool_for_session', toolName: 'mcp__docs__write'});

      assert.deepEqual(await callbacks.onToolApprovalRequest({callId: 'mcp-2', toolName: 'mcp__docs__write', argumentsText: '{}'}), {
        kind: 'allow_tool_for_session', toolName: 'mcp__docs__write'
      });
      callbacks.onComplete('done');
    }
  });

  assert.equal(reviews, 1);
  assert.deepEqual(harness.hookEvents.map((event) => event.event), [
    'assistant_turn_start',
    'tool_approval_request',
    'tool_approval_response',
    'assistant_turn_end'
  ]);
  assert.equal(harness.hookEvents[1].payload.toolName, 'mcp__docs__write');
  assert.equal(harness.hookEvents[1].payload.preview, 'server docs');
  assert.equal(harness.hookEvents[2].payload.decision, 'allow_tool_for_session');
});

test('runAssistantTurn propagates reviewer abort without opening a late manual surface', async () => {
  const harness = createHarness({appSettings: {
    agentInstructionFileName: 'AGENTS.md', autoCompressImages: true, compactionThresholdRatio: 0.8,
    defaultInteractionMode: 'normal', skillCatalogContextRatio: 0.02,
    showReasoningSummary: true, slashSuggestionMaxVisible: 8, toolApprovalMode: 'auto', toolApprovalModelProfileId: 'reviewer'
  }});

  await runAssistantTurn({
    ...harness.input,
    toolApprovalReviewer: async () => { throw new AgentAbortError(); },
    async runAgent(_session, callbacks) {
      await callbacks.onToolApprovalRequest({callId: 'patch-1', toolName: 'apply_patch', argumentsText: 'patch'});
    }
  });

  assert.equal(harness.input.toolApproval.isActive(), false);
  assert.equal(harness.appended.some((record) => record.role === 'local_notice' && /中断/.test(record.text)), true);
  assert.deepEqual(harness.hookEvents.map((event) => event.event), [
    'assistant_turn_start',
    'assistant_turn_cancelled'
  ]);
});

test('runAssistantTurn ignores a late auto no after the turn is interrupted', async () => {
  const harness = createHarness({appSettings: {
    agentInstructionFileName: 'AGENTS.md', autoCompressImages: true, compactionThresholdRatio: 0.8,
    defaultInteractionMode: 'normal', skillCatalogContextRatio: 0.02,
    showReasoningSummary: true, slashSuggestionMaxVisible: 8, toolApprovalMode: 'auto', toolApprovalModelProfileId: 'reviewer'
  }});
  let resolveReview;
  const reviewer = () => new Promise((resolve) => { resolveReview = resolve; });
  const running = runAssistantTurn({
    ...harness.input,
    toolApprovalReviewer: reviewer,
    async runAgent(_session, callbacks) {
      const decision = await callbacks.onToolApprovalRequest({callId: 'patch-1', toolName: 'apply_patch', argumentsText: 'patch'});
      assert.equal(decision.kind, 'deny');
    }
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.appContext.interruptActiveAssistantTurn().interrupted, true);
  resolveReview(false);
  await running;
  assert.equal(harness.input.toolApproval.isActive(), false);
  assert.deepEqual(harness.hookEvents.map((event) => event.event), ['assistant_turn_start']);
});

test('runAssistantTurn continues with its in-memory selection when initial session settings persistence fails', async () => {
  const harness = createHarness({
    sessionModelSettingsStore: {
      getFilePath() { return '/tmp/session-1.settings.json'; },
      read() { return {kind: 'missing'}; },
      write() { throw new Error('settings write failed sk-secret'); }
    }
  });
  let agentCalls = 0;

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      agentCalls += 1;
      callbacks.onComplete('done');
      return 'done';
    }
  });

  assert.equal(agentCalls, 1);
  assert.deepEqual(harness.appended.map((record) => record.role), ['user', 'assistant']);
  assert.equal(harness.appContext.transcriptContext.getCurrentSessionId(), 'session-1');
  assert.deepEqual(harness.hookEvents.map((event) => event.event), ['assistant_turn_start', 'assistant_turn_end']);
  assert.equal(harness.appContext.createRenderState().statusLine.model.error, undefined);
});

test('runAssistantTurn writes initial settings after journal creation without delaying provider startup', async () => {
  const events = [];
  const transcriptStore = createFakeTranscriptStore();
  const createSession = transcriptStore.createSession;
  transcriptStore.createSession = (...args) => {
    events.push('journal');
    return createSession(...args);
  };
  const settingsStore = createFakeSessionModelSettingsStore();
  const write = settingsStore.write;
  settingsStore.write = (...args) => {
    events.push('settings');
    return write(...args);
  };
  const harness = createHarness({transcriptStore, sessionModelSettingsStore: settingsStore});

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      events.push('provider');
      callbacks.onComplete('done');
      return 'done';
    }
  });

  assert.deepEqual(events.slice(0, 3), ['journal', 'settings', 'provider']);
});

test('runAssistantTurn emits start and end hooks without adding hook records', async () => {
  const harness = createHarness();

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      callbacks.onComplete('done');
      return 'done';
    }
  });

  assert.deepEqual(harness.hookEvents.map((event) => event.event), [
    'assistant_turn_start',
    'assistant_turn_end'
  ]);
  assert.deepEqual(harness.hookEvents.map((event) => event.payload.status), ['started', 'completed']);
  assert.deepEqual(harness.appended.map((record) => record.role), ['user', 'assistant']);
  assert.deepEqual(harness.debugEvents.map((event) => event.event), [
    'assistant_turn_start',
    'assistant_turn_end'
  ]);
  assert.equal(harness.debugEvents[0].payload.userText.length, 5);
  assert.equal(harness.appContext.turnContext.responding, false);
});

test('runAssistantTurn does not own live composer consumption', async () => {
  const harness = createHarness();
  harness.appContext.composerContext.setText('later draft');
  harness.appContext.composerContext.recordInput(composerOps.captureSnapshot(composerOps.createComposer('queued message')));

  await runAssistantTurn({
    ...harness.input,
    userText: 'queued message',
    async runAgent(_session, callbacks) {
      callbacks.onComplete('done');
      return 'done';
    }
  });

  assert.equal(harness.appContext.composerContext.getText(), 'later draft');
  assert.deepEqual(harness.appContext.composerContext.getInputHistory(), ['queued message']);
  assert.deepEqual(harness.appended.map((record) => record.role), ['user', 'assistant']);
  assert.equal(harness.appended[0].text, 'queued message');
});

test('runAssistantTurn queues drafts for the app activity clock and redraws structural events immediately', async () => {
  const harness = createHarness();
  const renderedStates = [];
  let synchronousDrains = 0;
  await runAssistantTurn({
    ...harness.input,
    render(finalizeRecord) {
      harness.input.render(finalizeRecord);
      synchronousDrains += 1;
      renderedStates.push(harness.appContext.createRenderState());
    },
    async runAgent(_session, callbacks) {
      callbacks.onReasoningUpdate({kind: 'draft', text: 'thinking'});
      callbacks.onReasoningUpdate({kind: 'draft', text: 'thinking more'});

      assert.equal(renderedStates.length, 0);
      assert.deepEqual(harness.appContext.createRenderState().pending, {kind: 'reasoning_streaming', text: 'thinking more'});

      callbacks.onReasoningUpdate({kind: 'complete', text: 'thinking more'});
      assert.equal(harness.appContext.turnContext.getPending(), null);
      const drainsBeforeTokens = synchronousDrains;
      callbacks.onToken('a', 'a');
      callbacks.onToken('b', 'ab');
      assert.deepEqual(harness.appContext.turnContext.getPending(), {kind: 'streaming', text: 'ab'});
      assert.equal(synchronousDrains, drainsBeforeTokens + 1);

      const renderCountBeforeToolCall = renderedStates.length;
      callbacks.onToolCall({callId: 'call-1', toolName: 'grep', argumentsText: '{"pattern":"ab"}'});
      assert.equal(renderedStates.length, renderCountBeforeToolCall + 1);
      assert.deepEqual(renderedStates.at(-1).pending, {
        kind: 'tool_call',
        toolName: 'grep',
        argumentsText: '{"pattern":"ab"}'
      });

      callbacks.onComplete('ab');
      return 'ab';
    }
  });

  assert.equal(harness.appContext.turnContext.hasTimedActivity(), false);
  assert.deepEqual(harness.appended.map((record) => record.role), ['user', 'reasoning_summary', 'assistant']);
  assert.equal(harness.appended[2].text, 'ab');
});

test('runAssistantTurn persists subagent events, restores pending after permission, and rejects late callbacks', async () => {
  const harness = createHarness({appSettings: {
    agentInstructionFileName: 'AGENTS.md', autoCompressImages: true, compactionThresholdRatio: 0.8,
    defaultInteractionMode: 'normal', skillCatalogContextRatio: 0.02,
    showReasoningSummary: true, slashSuggestionMaxVisible: 8, toolApprovalMode: 'manual'
  }});
  let capturedCallbacks;
  const base = {role: 'subagent', agentName: 'explorer', parentToolCallId: 'outer-1', runId: 'run-1'};

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      capturedCallbacks = callbacks;
      callbacks.onToolCall({callId: 'outer-1', toolName: 'run_subagent', argumentsText: '{"agent":"explorer","task":"inspect"}'});
      callbacks.onSubagentRecords([{...base, text: 'inspect', event: {kind: 'start', task: 'inspect'}}]);
      callbacks.onSubagentActivity({agentName: 'explorer', phase: 'reasoning', runId: 'run-1', task: 'inspect', draft: 'checking'});
      assert.equal(harness.appContext.createRenderState().pending.kind, 'subagent');
      assert.equal(harness.appContext.createRenderState().pending.draft, 'checking');

      const approval = callbacks.onToolApprovalRequest({
        callId: 'inner-bash', toolName: 'run_bash_command', argumentsText: '{"command":"node inspect.js"}'
      }, {
        preview: 'node inspect.js',
        origin: {kind: 'subagent', agentName: 'explorer', runId: 'run-1'}
      });
      assert.equal(harness.input.toolApproval.isActive(), true);
      harness.input.toolApproval.handleEvent({type: 'escape'});
      assert.deepEqual(await approval, {kind: 'deny'});
      assert.equal(harness.appContext.createRenderState().pending.kind, 'subagent');

      callbacks.onSubagentRecords([
        {...base, text: 'grep', event: {kind: 'tool_call', toolCallId: 'inner-1', toolName: 'grep', argumentsText: '{}'}},
        {...base, text: 'match', event: {kind: 'tool_result', toolCallId: 'inner-1', toolName: 'grep', ok: true, details: {kind: 'grep', truncated: false}}}
      ]);
      callbacks.onSubagentRecords([{...base, text: 'report', event: {kind: 'assistant'}}]);
      callbacks.onSubagentRecords([{...base, text: '', event: {kind: 'completed', durationMs: 15}}]);
      callbacks.onToolResult({callId: 'outer-1', toolName: 'run_subagent', ok: true, text: 'report', details: {kind: 'generic'}});
      callbacks.onComplete('parent answer');
      return 'parent answer';
    }
  });

  assert.deepEqual(harness.appContext.transcriptContext.getResidentRecords().map((record) => record.role), [
    'user', 'subagent', 'subagent', 'subagent', 'subagent', 'subagent', 'tool_call', 'tool_result', 'assistant'
  ]);
  assert.equal(harness.appContext.subagentRunContext.getPending(), null);
  assert.equal(harness.appContext.turnContext.responding, false);
  const approvalHooks = harness.hookEvents.filter((event) => event.event === 'tool_approval_request' || event.event === 'tool_approval_response');
  assert.equal(approvalHooks.length, 2);
  assert.equal(approvalHooks.every((event) => event.payload.conversationKind === 'subagent'), true);
  assert.equal(approvalHooks.every((event) => event.payload.agentName === 'explorer'), true);
  assert.equal(approvalHooks.every((event) => Object.hasOwn(event.payload, 'runId') === false), true);
  assert.equal(approvalHooks.every((event) => Object.hasOwn(event.payload, 'parentToolCallId') === false), true);
  const recordCount = harness.appContext.transcriptContext.getResidentRecords().length;
  capturedCallbacks.onSubagentRecords([{...base, text: 'late', event: {kind: 'assistant'}}]);
  capturedCallbacks.onSubagentActivity({agentName: 'explorer', phase: 'streaming', runId: 'run-1', task: 'late'});
  assert.deepEqual(await capturedCallbacks.onToolApprovalRequest({callId: 'late', toolName: 'run_bash_command', argumentsText: '{}'}, {
    origin: {kind: 'subagent', agentName: 'explorer', runId: 'run-1'}
  }), {kind: 'deny', message: 'Tool execution was interrupted.'});
  assert.equal(harness.appContext.transcriptContext.getResidentRecords().length, recordCount);
  assert.equal(harness.appContext.subagentRunContext.getPending(), null);
});

test('runAssistantTurn bridges Worker questions with run identity and rejects late requests', async () => {
  const harness = createHarness();
  let capturedCallbacks;
  const metadata = {agentName: 'worker', depth: 1, parentToolCallId: 'outer-worker', runId: 'worker-run'};
  const base = {role: 'subagent', text: 'ask user', agentName: 'worker', parentToolCallId: 'outer-worker', runId: 'worker-run'};

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      capturedCallbacks = callbacks;
      callbacks.onSubagentRecords([{...base, event: {kind: 'start', task: 'ask user'}}]);
      callbacks.onSubagentActivity({agentName: 'worker', phase: 'waiting_question', runId: 'worker-run', task: 'ask user', toolName: 'ask_user_questions'});
      const pending = callbacks.onSubagentUserQuestionRequest(metadata, {
        callId: 'worker-question', toolName: 'ask_user_questions', argumentsText: '{}'
      }, {questions: [{question: 'Proceed?', options: [{label: 'Yes'}, {label: 'No'}]}]});
      assert.equal(harness.input.userQuestion.getView().title, 'QUESTION · WORKER');
      assert.equal(harness.appContext.subagentRunContext.getPending().phase, 'waiting_question');
      harness.input.userQuestion.handleEvent({type: 'submit'});
      const result = await pending;
      assert.equal(result.ok, true);
      assert.match(result.text, /"selected":"Yes"/u);
      callbacks.onSubagentActivity({agentName: 'worker', phase: 'thinking', runId: 'worker-run', task: 'ask user'});
      assert.equal(harness.appContext.subagentRunContext.getPending().phase, 'thinking');
      callbacks.onSubagentRecords([{...base, text: '', event: {kind: 'completed', durationMs: 10}}]);
      callbacks.onComplete('done');
    }
  });

  const late = await capturedCallbacks.onSubagentUserQuestionRequest(metadata, {
    callId: 'late-question', toolName: 'ask_user_questions', argumentsText: '{}'
  }, {questions: [{question: 'Late?', options: [{label: 'Yes'}]}]});
  assert.equal(late.ok, false);
  assert.equal(harness.input.userQuestion.getView(), null);
});

test('runAssistantTurn cancels an active Worker question when the parent turn is interrupted', async () => {
  const harness = createHarness();
  let questionResult;
  const running = runAssistantTurn({
    ...harness.input,
    async runAgent(session, callbacks) {
      const metadata = {agentName: 'worker', depth: 1, parentToolCallId: 'outer', runId: 'worker-cancel'};
      callbacks.onSubagentRecords([{
        role: 'subagent', text: 'ask', agentName: 'worker', parentToolCallId: 'outer', runId: 'worker-cancel',
        event: {kind: 'start', task: 'ask'}
      }]);
      questionResult = await callbacks.onSubagentUserQuestionRequest(metadata, {
        callId: 'question-cancel', toolName: 'ask_user_questions', argumentsText: '{}'
      }, {questions: [{question: 'Wait?', options: [{label: 'Yes'}]}]});
      if (session.abortSignal.aborted) {
        throw new AgentAbortError();
      }
    }
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.input.userQuestion.isActive(), true);
  assert.equal(harness.appContext.interruptActiveAssistantTurn().interrupted, true);
  await running;
  assert.equal(questionResult.ok, false);
  assert.match(questionResult.text, /interrupted/u);
  assert.equal(harness.input.userQuestion.isActive(), false);
  assert.equal(harness.appContext.turnContext.responding, false);
});

test('父回合中断时同时结算当前与排队的审批和用户问题', {timeout: 5000}, async () => {
  const harness = createHarness();
  let results;
  const request = {questions: [{question: '继续?', options: [{label: '是'}]}]};
  const running = runAssistantTurn({
    ...harness.input,
    async runAgent(session, callbacks) {
      const approvals = ['approval-a', 'approval-b'].map((callId) => callbacks.onToolApprovalRequest({
        callId, toolName: 'apply_patch', argumentsText: 'patch'
      }));
      const questions = ['question-a', 'question-b'].map((callId) => callbacks.onUserQuestionRequest({
        callId, toolName: 'ask_user_questions', argumentsText: '{}'
      }, request));
      results = await Promise.all([...approvals, ...questions]);
      if (session.abortSignal.aborted) throw new AgentAbortError();
    }
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.input.toolApproval.isActive(), true);
  assert.equal(harness.input.userQuestion.isActive(), true);
  assert.equal(harness.appContext.interruptActiveAssistantTurn().interrupted, true);
  await running;
  assert.deepEqual(results.slice(0, 2).map((result) => result.kind), ['deny', 'deny']);
  assert.deepEqual(results.slice(2).map((result) => result.callId), ['question-a', 'question-b']);
  assert.ok(results.slice(2).every((result) => result.ok === false));
  assert.equal(harness.input.toolApproval.isActive(), false);
  assert.equal(harness.input.userQuestion.isActive(), false);
});

test('runAssistantTurn closes an interrupted tool call as a paired result and drops the late result', async () => {
  const harness = createHarness();
  let capturedCallbacks;
  let toolResult;
  const call = {callId: 'call-interrupt', toolName: 'run_bash_command', argumentsText: JSON.stringify({command: 'sleep 30'})};
  const running = runAssistantTurn({
    ...harness.input,
    async runAgent(session, callbacks) {
      capturedCallbacks = callbacks;
      callbacks.onToolCall(call);
      await new Promise((resolve, reject) => {
        session.abortSignal.addEventListener('abort', () => {
          reject(new AgentAbortError());
        }, {once: true});
      });
    }
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.appContext.turnContext.responding, true);
  assert.equal(harness.appContext.interruptActiveAssistantTurn().interrupted, true);
  await running;

  const records = harness.appContext.transcriptContext.getResidentRecords();
  const callIndex = records.findIndex((record) => record.role === 'tool_call');
  assert.deepEqual(records.slice(callIndex).map((record) => [record.role, record.toolCallId || null]), [
    ['tool_call', 'call-interrupt'],
    ['tool_result', 'call-interrupt'],
    ['local_notice', null]
  ]);
  assert.equal(records[callIndex + 1].ok, false);
  assert.equal(records[callIndex + 1].details.kind, 'generic');
  assert.match(records[callIndex + 1].text, /interrupted by the user/u);

  const recordCount = harness.appContext.transcriptContext.getResidentRecords().length;
  toolResult = capturedCallbacks.onToolResult({
    callId: 'call-interrupt',
    toolName: 'run_bash_command',
    ok: true,
    text: 'done',
    details: {kind: 'bash', exitCode: 0}
  });
  assert.equal(toolResult, undefined);
  assert.equal(harness.appContext.transcriptContext.getResidentRecords().length, recordCount);
});

test('runAssistantTurn leaves high-frequency subagent activity rendering to the timer', async () => {
  const harness = createHarness();
  let renderCount = 0;

  await runAssistantTurn({
    ...harness.input,
    render(finalizeRecord) {
      renderCount += 1;
      harness.input.render(finalizeRecord);
    },
    async runAgent(_session, callbacks) {
      callbacks.onSubagentRecords([{
        role: 'subagent', text: 'inspect', agentName: 'explorer', parentToolCallId: 'outer', runId: 'run-timer',
        event: {kind: 'start', task: 'inspect'}
      }]);
      const beforeActivity = renderCount;
      callbacks.onSubagentActivity({agentName: 'explorer', phase: 'streaming', runId: 'run-timer', task: 'inspect', draft: 'a'});
      callbacks.onSubagentActivity({agentName: 'explorer', phase: 'streaming', runId: 'run-timer', task: 'inspect', draft: 'ab'});
      callbacks.onSubagentActivity({agentName: 'explorer', phase: 'reasoning', runId: 'run-timer', task: 'inspect', draft: 'checking'});
      assert.equal(renderCount, beforeActivity);
      callbacks.onSubagentRecords([{
        role: 'subagent', text: '', agentName: 'explorer', parentToolCallId: 'outer', runId: 'run-timer',
        event: {kind: 'completed', durationMs: 10}
      }]);
      callbacks.onComplete('done');
    }
  });
});

test('runAssistantTurn clears subagent pending and releases response lock after parent cancellation', async () => {
  const harness = createHarness();
  let capturedCallbacks;
  const running = runAssistantTurn({
    ...harness.input,
    async runAgent(session, callbacks) {
      capturedCallbacks = callbacks;
      callbacks.onSubagentRecords([{
        role: 'subagent', text: 'inspect', agentName: 'explorer', parentToolCallId: 'outer', runId: 'run-cancel',
        event: {kind: 'start', task: 'inspect'}
      }]);
      callbacks.onSubagentActivity({agentName: 'explorer', phase: 'thinking', runId: 'run-cancel', task: 'inspect'});
      await new Promise((resolve, reject) => {
        session.abortSignal.addEventListener('abort', () => {
          callbacks.onSubagentRecords([{
            role: 'subagent', text: 'Explorer cancelled.', agentName: 'explorer', parentToolCallId: 'outer', runId: 'run-cancel',
            event: {kind: 'cancelled', durationMs: 12}
          }]);
          reject(new AgentAbortError());
        }, {once: true});
      });
    }
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.appContext.createRenderState().pending.kind, 'subagent');
  assert.equal(harness.appContext.interruptActiveAssistantTurn().interrupted, true);
  await running;
  assert.equal(harness.appContext.subagentRunContext.getPending(), null);
  assert.equal(harness.appContext.turnContext.responding, false);
  assert.equal(harness.appContext.transcriptContext.getResidentRecords().some((record) => record.role === 'subagent' && record.event.kind === 'cancelled'), true);
  const count = harness.appContext.transcriptContext.getResidentRecords().length;
  capturedCallbacks.onSubagentActivity({agentName: 'explorer', phase: 'streaming', runId: 'run-cancel', task: 'late'});
  assert.equal(harness.appContext.transcriptContext.getResidentRecords().length, count);
  assert.equal(harness.appContext.subagentRunContext.getPending(), null);
});

test('runAssistantTurn asks the renderer to flush reasoning when assistant text starts', async () => {
  const harness = createHarness();
  const pendingAtFlush = [];

  await runAssistantTurn({
    ...harness.input,
    render(finalizeRecord) {
      harness.input.render(finalizeRecord);
      pendingAtFlush.push(harness.appContext.turnContext.getPending());
    },
    async runAgent(_session, callbacks) {
      callbacks.onReasoningUpdate({kind: 'draft', text: 'short reasoning'});
      callbacks.onToken('a', 'answer');
      callbacks.onReasoningUpdate({kind: 'complete', text: 'short reasoning'});
      callbacks.onComplete('answer');
      return 'answer';
    }
  });

  assert.deepEqual(pendingAtFlush[0], {
    kind: 'streaming',
    text: 'answer',
    reasoningText: 'short reasoning'
  });
  assert.deepEqual(harness.appended.map((record) => record.role), ['user', 'reasoning_summary', 'assistant']);
  assert.deepEqual(harness.appendedProjections.filter(Boolean), ['reasoning', 'assistant']);
});

test('runAssistantTurn sends completed streaming records to the renderer by content kind', async () => {
  const harness = createHarness();

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      callbacks.onToken('x', 'alpha\n\nbeta');
      callbacks.onComplete('alpha\n\nbeta');
      return 'alpha\n\nbeta';
    }
  });

  assert.equal(harness.appended.at(-1).text, 'alpha\n\nbeta');
  assert.equal(harness.appendedProjections.at(-1), 'assistant');
});

test('runAssistantTurn resets streaming progress between tool-call assistant segments', async () => {
  const harness = createHarness();

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      callbacks.onToken('x', 'first segment');
      callbacks.onAssistantSegment('first segment');
      callbacks.onToolCall({callId: 'call-1', toolName: 'grep', argumentsText: '{}'});
      callbacks.onToolResult({callId: 'call-1', toolName: 'grep', ok: true, text: 'done', details: {kind: 'grep', truncated: false}});
      callbacks.onToken('y', 'second segment');
      callbacks.onComplete('second segment');
      return 'second segment';
    }
  });

  assert.deepEqual(harness.appended.filter((record) => record.role === 'assistant').map((record) => record.text), [
    'first segment',
    'second segment'
  ]);
  assert.deepEqual(harness.appendedProjections.filter(Boolean), ['assistant', 'assistant']);
});

test('runAssistantTurn freezes preempted previews until reasoning and assistant segments are committed before guidance', async () => {
  const store = createFakeTranscriptStore();
  const harness = createHarness({transcriptStore: store, appSettings: {activeTurnMessagePolicy: 'steer'}});

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      callbacks.onReasoningUpdate({kind: 'draft', text: 'local reasoning'});
      callbacks.onToken('body', 'retained body');
      callbacks.onRequestPreempted();
      callbacks.onRequestPreempted();
      assert.equal(harness.appContext.turnContext.streamingDraft, 'retained body');
      assert.equal(harness.appContext.turnContext.reasoningDraft, 'local reasoning');
      assert.deepEqual(harness.appContext.turnContext.getPending(), {
        kind: 'streaming', text: 'retained body', reasoningText: 'local reasoning'
      });
      assert.equal(harness.appContext.turnContext.responding, true);
      assert.deepEqual(store.loadSession().session.records.map((r) => r.role), ['user']);
      assert.deepEqual(harness.appendedProjections, []);

      callbacks.onReasoningUpdate({kind: 'complete', text: 'local reasoning'});
      assert.equal(harness.appContext.turnContext.streamingDraft, 'retained body');
      callbacks.onAssistantSegment('retained body');
      assert.equal(harness.appContext.turnContext.streamingDraft, '');
      assert.equal(harness.appContext.turnContext.reasoningDraft, '');
      assert.equal(harness.appContext.turnContext.responding, true);
      assert.deepEqual(store.loadSession().session.records.slice(-2), [
        {role: 'reasoning_summary', text: 'local reasoning'},
        {role: 'assistant', text: 'retained body'}
      ]);
      callbacks.onUserMessage({role: 'user', text: 'guidance', metadata: {interactionMode: 'normal'}});
      callbacks.onToken('next', 'next body');
      callbacks.onComplete('next body');
      return 'next body';
    }
  });

  const records = harness.appContext.transcriptContext.getResidentRecords();
  assert.deepEqual(records.map((r) => [r.role, r.text]), [
    ['user', 'hello'], ['reasoning_summary', 'local reasoning'], ['assistant', 'retained body'],
    ['user', 'guidance'], ['assistant', 'next body']
  ]);
  assert.deepEqual(harness.appendedProjections.filter(Boolean), ['reasoning', 'assistant', 'assistant']);
  assert.deepEqual(store.loadSession().session.records, records);
  assert.equal(harness.appContext.turnContext.getPending(), null);
});

test('runAssistantTurn does not resave a committed preempted segment on immediate whole-turn cancellation or late callbacks', async () => {
  const store = createFakeTranscriptStore();
  const harness = createHarness({transcriptStore: store, appSettings: {activeTurnMessagePolicy: 'steer'}});
  let capturedCallbacks;

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      capturedCallbacks = callbacks;
      callbacks.onReasoningUpdate({kind: 'draft', text: 'local reasoning'});
      callbacks.onToken('body', 'retained body');
      callbacks.onRequestPreempted();
      callbacks.onReasoningUpdate({kind: 'complete', text: 'local reasoning'});
      callbacks.onAssistantSegment('retained body');
      const interrupted = harness.appContext.interruptActiveAssistantTurn();
      assert.equal(interrupted.interrupted, true);
      assert.equal(interrupted.partialRecord, undefined);
      assert.equal(interrupted.reasoningRecord, undefined);
      harness.input.renderRecords([interrupted.noticeRecord]);
      throw new AgentAbortError();
    }
  });

  const records = structuredClone(harness.appContext.transcriptContext.getResidentRecords());
  assert.deepEqual(records.map((r) => r.role), ['user', 'reasoning_summary', 'assistant', 'local_notice']);
  assert.deepEqual(records[2], {role: 'assistant', text: 'retained body'});
  assert.deepEqual(harness.appendedProjections.filter(Boolean), ['reasoning', 'assistant']);
  capturedCallbacks.onRequestPreempted();
  capturedCallbacks.onToken('late', 'late body');
  capturedCallbacks.onReasoningUpdate({kind: 'complete', text: 'late reasoning'});
  capturedCallbacks.onAssistantSegment('late segment');
  capturedCallbacks.onUserMessage({role: 'user', text: 'late guidance'});
  capturedCallbacks.onComplete('late final');
  assert.deepEqual(harness.appContext.transcriptContext.getResidentRecords(), records);
  assert.deepEqual(store.loadSession().session.records, records);
  assert.equal(harness.appContext.turnContext.getPending(), null);
  assert.equal(harness.appContext.turnContext.streamingDraft, '');
});

test('runAssistantTurn preserves final streamed text without an activity tick', async () => {
  const harness = createHarness();

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      callbacks.onToken('o', 'ok');
      callbacks.onComplete('ok');
      return 'ok';
    }
  });

  assert.equal(harness.appContext.turnContext.getPending(), null);
  assert.equal(harness.appended.at(-1).role, 'assistant');
  assert.equal(harness.appended.at(-1).text, 'ok');
});

test('runAssistantTurn stores plan transition prompt, display, metadata, and attachments without owning composer history', async () => {
  const harness = createHarness();
  harness.appContext.setInteractionMode('plan');
  const attachments = [{kind: 'image', mediaType: 'image/png', dataBase64: 'aGVsbG8=', sizeBytes: 5}];
  let capturedSession;

  await runAssistantTurn({
    ...harness.input,
    userText: 'expanded request',
    displayText: '@request.png',
    attachments,
    metadata: {
      skillInvocation: {
        skillName: 'example'
      }
    },
    async runAgent(session, callbacks) {
      capturedSession = session;
      callbacks.onComplete('done');
      return 'done';
    }
  });

  const userRecord = harness.appended[0];
  assert.equal(userRecord.role, 'user');
  assert.match(userRecord.text, /\[Interaction Mode Transition\]/);
  assert.match(userRecord.text, /from: normal/);
  assert.match(userRecord.text, /to: plan/);
  assert.match(userRecord.text, /\[User Request\]\nexpanded request$/);
  assert.equal(userRecord.displayText, '@request.png');
  assert.equal(userRecord.metadata.interactionMode, 'plan');
  assert.deepEqual(userRecord.metadata.modeTransition, {from: 'normal', to: 'plan'});
  assert.deepEqual(userRecord.metadata.skillInvocation, {skillName: 'example'});
  assert.deepEqual(userRecord.attachments, attachments);
  assert.equal(capturedSession.interactionMode, 'plan');
  assert.equal(capturedSession.records[0].text, userRecord.text);
  assert.deepEqual(harness.appContext.composerContext.getInputHistory(), []);
});

test('runAssistantTurn injects only effective mode transitions across turns', async () => {
  const harness = createHarness();

  harness.appContext.setInteractionMode('plan');
  await runAssistantTurn({
    ...harness.input,
    userText: 'plan first',
    async runAgent(_session, callbacks) {
      callbacks.onComplete('planned');
      return 'planned';
    }
  });

  await runAssistantTurn({
    ...harness.input,
    userText: 'plan second',
    async runAgent(_session, callbacks) {
      callbacks.onComplete('still planned');
      return 'still planned';
    }
  });

  harness.appContext.setInteractionMode('normal');
  await runAssistantTurn({
    ...harness.input,
    userText: 'implement now',
    async runAgent(_session, callbacks) {
      callbacks.onComplete('implemented');
      return 'implemented';
    }
  });

  const userRecords = harness.appContext.transcriptContext.getResidentRecords().filter((record) => record.role === 'user');
  assert.deepEqual(userRecords.map((record) => record.metadata?.modeTransition), [
    {from: 'normal', to: 'plan'},
    undefined,
    {from: 'plan', to: 'normal'}
  ]);
  assert.equal(userRecords[1].text, 'plan second');
  assert.match(userRecords[2].text, /Previous Plan Mode restrictions no longer apply/);
  assert.equal(userRecords[2].displayText, 'implement now');
});

test('runAssistantTurn persists provider records without visible assistant text', async () => {
  const harness = createHarness();
  const reasoningContentRecord = {
    role: 'extension',
    text: '',
    extension: {kind: 'openai_chat_reasoning', reasoningContent: 'hidden'}
  };

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      callbacks.onProviderRecords([reasoningContentRecord]);
      callbacks.onComplete('done');
      return 'done';
    }
  });

  assert.deepEqual(harness.appended.map((record) => record.role), ['user', 'extension', 'assistant']);
  assert.deepEqual(harness.appContext.transcriptContext.getResidentRecords().map((record) => record.role), ['user', 'extension', 'assistant']);
});

test('runAssistantTurn persists shared tool records with result metadata', async () => {
  const harness = createHarness();
  const attachments = [{
    kind: 'image',
    mediaType: 'image/png',
    dataBase64: 'aGVsbG8=',
    path: '/tmp/screenshot.png',
    sizeBytes: 5
  }];

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      callbacks.onToolCall({
        callId: 'call_search',
        toolName: 'web_search',
        argumentsText: '{"query":"Echo TUI"}'
      });
      callbacks.onToolResult({
        callId: 'call_search',
        toolName: 'web_search',
        ok: true,
        text: 'search result',
        details: {kind: 'web_search', timedOut: false, truncated: true},
        attachments
      });
      callbacks.onComplete('done');
      return 'done';
    }
  });

  const [toolCall, toolResult] = harness.appContext.transcriptContext.getResidentRecords().slice(1, 3);
  assert.deepEqual(harness.appContext.transcriptContext.getResidentRecords().map((record) => record.role), [
    'user',
    'tool_call',
    'tool_result',
    'assistant'
  ]);
  assert.equal(toolCall.text, 'web_search({"query":"Echo TUI"})');
  assert.equal(toolResult.details.timedOut, false);
  assert.equal(toolResult.details.truncated, true);
  assert.deepEqual(toolResult.attachments, attachments);
});

test('runAssistantTurn keeps multiple pending calls and persists matching pairs in result order', async () => {
  const harness = createHarness();
  const first = {callId: 'call-1', toolName: 'grep', argumentsText: '{"pattern":"one"}'};
  const second = {callId: 'call-2', toolName: 'glob', argumentsText: '{"pattern":"two"}'};

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      callbacks.onToolCall(first);
      callbacks.onToolCall(second);
      assert.deepEqual(harness.appContext.turnContext.getPending(), {kind: 'tool_calls', calls: [first, second]});

      callbacks.onToolResult({callId: 'call-1', toolName: 'grep', ok: true, text: 'one', details: {kind: 'generic'}});
      assert.deepEqual(harness.appContext.turnContext.getPending(), {
        kind: 'tool_call',
        toolName: second.toolName,
        argumentsText: second.argumentsText
      });
      callbacks.onToolResult({callId: 'call-2', toolName: 'glob', ok: false, text: 'two failed', details: {kind: 'generic'}});
      assert.equal(harness.appContext.turnContext.getPending(), null);
      callbacks.onComplete('done');
      return 'done';
    }
  });

  assert.deepEqual(harness.appContext.transcriptContext.getResidentRecords().map((record) => [record.role, record.toolCallId]), [
    ['user', undefined],
    ['tool_call', 'call-1'], ['tool_result', 'call-1'],
    ['tool_call', 'call-2'], ['tool_result', 'call-2'],
    ['assistant', undefined]
  ]);
});

test('runAssistantTurn emits error hook while preserving error transcript behavior', async () => {
  const harness = createHarness();

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      callbacks.onReasoningUpdate({kind: 'draft', text: 'partial reasoning'});
      throw new Error('upstream failed');
    }
  });

  assert.deepEqual(harness.hookEvents.map((event) => event.event), [
    'assistant_turn_start',
    'assistant_turn_error'
  ]);
  assert.equal(harness.hookEvents[1].payload.status, 'error');
  assert.deepEqual(harness.appended.map((record) => record.role), ['user', 'reasoning_summary', 'error']);
  assert.deepEqual(harness.debugEvents.map((event) => event.event), [
    'assistant_turn_start',
    'assistant_turn_error'
  ]);
  assert.equal(harness.debugEvents[1].payload.errorMessage, 'upstream failed');
  assert.match(harness.appended.at(-1).text, /upstream failed/);
  assert.equal(harness.appContext.turnContext.getPending(), null);
  assert.equal(harness.appContext.turnContext.responding, false);
});

test('runAssistantTurn commits completed reasoning without clearing an active assistant draft', async () => {
  const harness = createHarness();

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      callbacks.onReasoningUpdate({kind: 'draft', text: 'thinking'});
      callbacks.onToken('d', 'draft');
      assert.deepEqual(harness.appContext.turnContext.getPending(), {kind: 'streaming', text: 'draft', reasoningText: 'thinking'});

      callbacks.onReasoningUpdate({kind: 'complete', text: 'thinking'});
      assert.deepEqual(harness.appContext.turnContext.getPending(), {kind: 'streaming', text: 'draft'});
      callbacks.onComplete('draft');
      return 'draft';
    }
  });

  assert.deepEqual(harness.appended.map((record) => record.role), [
    'user',
    'reasoning_summary',
    'assistant'
  ]);
  assert.equal(harness.appended[1].text, 'thinking');
  assert.equal(harness.appended[2].text, 'draft');
});

test('runAssistantTurn preserves completed reasoning and partial assistant text when the later stream fails', async () => {
  const harness = createHarness();

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      callbacks.onReasoningUpdate({kind: 'complete', text: 'complete reasoning'});
      assert.ok(harness.appContext.turnContext.getWorking());
      callbacks.onToken('p', 'partial');
      throw new Error('upstream failed');
    }
  });

  assert.deepEqual(harness.appended.map((record) => record.role), [
    'user',
    'reasoning_summary',
    'assistant',
    'error'
  ]);
  assert.equal(harness.appended[1].text, 'complete reasoning');
  assert.equal(harness.appended[2].text, 'partial');
});

test('runAssistantTurn ignores late reasoning update callbacks after completion', async () => {
  const harness = createHarness();
  let capturedCallbacks;

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      capturedCallbacks = callbacks;
      callbacks.onReasoningUpdate({kind: 'draft', text: 'live reasoning'});
      assert.deepEqual(harness.appContext.turnContext.getPending(), {kind: 'reasoning_streaming', text: 'live reasoning'});
      callbacks.onComplete('done');
      return 'done';
    }
  });

  capturedCallbacks.onReasoningUpdate({kind: 'draft', text: 'late reasoning'});

  assert.equal(harness.appContext.turnContext.getPending(), null);
  assert.deepEqual(harness.appended.map((record) => record.role), ['user', 'assistant']);
});

test('runAssistantTurn passes model and effort overrides only to the current session across all outcomes', async () => {
  const harness = createHarness();
  const captured = [];
  harness.appContext.modelContext = {
    persistCurrentSessionSettings() {},
    getAgentSelection() { return null; },
    resolveAgentSelection({modelProfileIdOverride, reasoningEffortOverride}) {
      return modelProfileIdOverride === undefined
        ? null
        : {
            modelProfileId: modelProfileIdOverride,
            ...(reasoningEffortOverride !== undefined ? {reasoningEffortOverride} : {})
          };
    },
    refreshModelState() {
      return false;
    },
    getStatusLineModelState() {
      return {modelLabel: 'global-model', reasoningEffort: 'low'};
    },
    resolveSkillOverrideStatusLineModelState({modelProfileIdOverride, reasoningEffortOverride}) {
      return {
        modelLabel: modelProfileIdOverride || 'global-model',
        reasoningEffort: reasoningEffortOverride || 'low',
        skillOverride: true
      };
    }
  };

  async function run(modelProfileId, reasoningEffortOverride, outcome) {
    await runAssistantTurn({
      ...harness.input,
      userText: `${outcome}-${modelProfileId || 'current'}`,
      modelProfileIdOverride: modelProfileId,
      reasoningEffortOverride,
      async runAgent(session, callbacks) {
        captured.push([session.modelProfileId, session.reasoningEffortOverride]);

        if (outcome === 'error') {
          throw new Error('failed');
        }

        if (outcome === 'abort') {
          throw new AgentAbortError();
        }

        callbacks.onComplete('done');
        return 'done';
      }
    });
    assert.equal(harness.appContext.createRenderState().statusLine.model.label, 'global-model');
    assert.equal(harness.appContext.createRenderState().statusLine.model.effort, 'low');
    assert.equal(harness.appContext.createRenderState().statusLine.model.skillOverride, undefined);
  }

  await run('fixed-complete', 'high', 'complete');
  await run(undefined, undefined, 'complete');
  await run('fixed-error', 'none', 'error');
  await run(undefined, undefined, 'complete');
  await run('fixed-abort', 'xhigh', 'abort');
  await run(undefined, undefined, 'complete');

  assert.deepEqual(captured, [
    ['fixed-complete', 'high'], [undefined, undefined],
    ['fixed-error', 'none'], [undefined, undefined],
    ['fixed-abort', 'xhigh'], [undefined, undefined]
  ]);
});

test('runAssistantTurn emits a local model-switch notice and restores the global status model', async () => {
  const harness = createHarness();
  const renderedModels = [];
  harness.appContext.modelContext = {
    persistCurrentSessionSettings() {},
    getAgentSelection() { return null; },
    resolveAgentSelection({modelProfileIdOverride, reasoningEffortOverride}) {
      return {
        modelProfileId: modelProfileIdOverride,
        ...(reasoningEffortOverride !== undefined ? {reasoningEffortOverride} : {})
      };
    },
    refreshModelState() {
      return false;
    },
    getStatusLineModelState() {
      return {modelLabel: 'gpt-global'};
    },
    resolveSkillOverrideStatusLineModelState() {
      return {modelLabel: 'claude-sonnet-4-6', reasoningEffort: 'high', skillOverride: true};
    }
  };

  await runAssistantTurn({
    ...harness.input,
    modelProfileIdOverride: 'skill-model',
    reasoningEffortOverride: 'high',
    render(finalizeRecord) {
      harness.input.render(finalizeRecord);
      renderedModels.push(harness.appContext.createRenderState().statusLine);
    },
    async runAgent(_session, callbacks) {
      callbacks.onThinking();
      callbacks.onComplete('done');
      return 'done';
    }
  });

  assert.equal(renderedModels[0].model.label, 'claude-sonnet-4-6');
  assert.equal(renderedModels[0].model.effort, 'high');
  assert.equal(renderedModels[0].model.skillOverride, true);
  assert.equal(renderedModels.at(-1).model.label, 'gpt-global');
  assert.equal(renderedModels.at(-1).model.skillOverride, undefined);
  assert.deepEqual(harness.appended.map((record) => record.role), ['user', 'local_notice', 'assistant']);
  assert.equal(harness.appended[1].text, '当前 skill 本轮使用 claude-sonnet-4-6，effort high。');
  assert.equal(harness.appContext.transcriptContext.getResidentRecords()[1].role, 'local_notice');
});

test('runAssistantTurn reports provider retry as a transient notice without a record', async () => {
  const harness = createHarness();

  await runAssistantTurn({
    ...harness.input,
    async runAgent(_session, callbacks) {
      callbacks.onProviderRetry({
        retryCount: 1,
        maxRetries: 7,
        delayMs: 1000,
        message: '模型响应临时失败，正在重试第 1/7 次。'
      });
      callbacks.onComplete('done');
      return 'done';
    }
  });

  // 重试是瞬时状态：不落 transcript，也不改变记录序列。
  assert.deepEqual(harness.appended.map((record) => record.role), ['user', 'assistant']);
  assert.deepEqual(harness.notifiedNotices, [{level: 'warning', text: '模型响应临时失败，正在重试第 1/7 次。'}]);
  assert.equal(harness.appContext.transcriptContext.getResidentRecords().length, 2);
});

test('repeated provider retries leave the committed records identical to a clean turn', async () => {
  const retried = createHarness();
  const clean = createHarness();
  const retry = (retryCount) => ({retryCount, maxRetries: 7, delayMs: 500, message: `重试第 ${retryCount}/7 次`});

  await runAssistantTurn({
    ...retried.input,
    async runAgent(_session, callbacks) {
      callbacks.onProviderRetry(retry(1));
      callbacks.onProviderRetry(retry(2));
      callbacks.onProviderRetry(retry(3));
      callbacks.onComplete('done');
      return 'done';
    }
  });
  await runAssistantTurn({
    ...clean.input,
    async runAgent(_session, callbacks) {
      callbacks.onComplete('done');
      return 'done';
    }
  });

  // 三次重试不得在会话里留下任何记录，也不得改变本轮提交的 records 序列。
  assert.deepEqual(retried.appended.map((record) => record.role), clean.appended.map((record) => record.role));
  assert.deepEqual(retried.appContext.transcriptContext.getResidentRecords(), clean.appContext.transcriptContext.getResidentRecords());
  assert.deepEqual(retried.notifiedNotices.map((notice) => notice.text), ['重试第 1/7 次', '重试第 2/7 次', '重试第 3/7 次']);
});

test('runAssistantTurn does not emit a model-switch notice when a stale override falls back', async () => {
  const harness = createHarness();
  harness.appContext.modelContext = {
    persistCurrentSessionSettings() {},
    getAgentSelection() { return null; },
    resolveAgentSelection() { return null; },
    refreshModelState() {
      return false;
    },
    getStatusLineModelState() {
      return {modelLabel: 'gpt-global'};
    },
    resolveSkillOverrideStatusLineModelState() {
      return {modelLabel: 'gpt-global'};
    }
  };

  await runAssistantTurn({
    ...harness.input,
    modelProfileIdOverride: 'deleted-profile',
    async runAgent(_session, callbacks) {
      callbacks.onComplete('done');
      return 'done';
    }
  });

  assert.deepEqual(harness.appended.map((record) => record.role), ['user', 'assistant']);
});

test('runAssistantTurn emits one notice for an effort-only override after stale model fallback', async () => {
  const harness = createHarness();
  harness.appContext.modelContext = {
    persistCurrentSessionSettings() {},
    getAgentSelection() { return null; },
    resolveAgentSelection() { return null; },
    refreshModelState() {
      return false;
    },
    getStatusLineModelState() {
      return {modelLabel: 'gpt-global', reasoningEffort: 'low'};
    },
    resolveSkillOverrideStatusLineModelState({reasoningEffortOverride}) {
      return {modelLabel: 'gpt-global', reasoningEffort: reasoningEffortOverride, skillOverride: true};
    }
  };

  await runAssistantTurn({
    ...harness.input,
    modelProfileIdOverride: 'deleted-profile',
    reasoningEffortOverride: 'none',
    async runAgent(_session, callbacks) {
      callbacks.onModelResolved({model: 'gpt-global', reasoningEffort: 'none'});
      callbacks.onComplete('done');
      return 'done';
    }
  });

  assert.deepEqual(harness.appended.map((record) => record.role), ['user', 'local_notice', 'assistant']);
  assert.equal(harness.appended[1].text, '当前 skill 本轮使用 gpt-global，effort none。');
  assert.equal(harness.appContext.createRenderState().statusLine.model.skillOverride, undefined);
});

test('ordinary usage anchors reach the next turn but late callbacks cannot replace them', async () => {
  const harness = createHarness();
  let late;
  const anchor = {version: 1, activeStartIndex: 0, measuredEndExclusive: 1, usageInputTokens: 163716, projectionHash: 'ab'.repeat(32), suffixTokens: 0};
  await runAssistantTurn({...harness.input, async runAgent(session, callbacks) {
    late = callbacks.onUsageAnchor;
    late(anchor);
    callbacks.onComplete('answer');
  }});
  await runAssistantTurn({...harness.input, async runAgent(session, callbacks) {
    assert.deepEqual(session.usageAnchor, anchor);
    late(null);
    assert.deepEqual(harness.appContext.transcriptContext.usageAnchor, anchor);
    callbacks.onComplete('done');
  }});
});


test('a changed session generation rejects usage even before the active turn finishes', async () => {
  const harness = createHarness();
  const transcript = harness.appContext.transcriptContext;
  await runAssistantTurn({...harness.input, async runAgent(session, callbacks) {
    const anchor = {version: 1, activeStartIndex: 0, measuredEndExclusive: 1, usageInputTokens: 400, projectionHash: 'ab'.repeat(32), suffixTokens: 0};
    callbacks.onUsageAnchor(anchor);
    assert.deepEqual(transcript.usageAnchor, anchor);
    transcript.clearRecords();
    transcript.appendRecord({role: 'user', text: 'replacement'});
    callbacks.onUsageAnchor(anchor);
    assert.equal(transcript.usageAnchor, null);
    callbacks.onComplete('done');
  }});
});
