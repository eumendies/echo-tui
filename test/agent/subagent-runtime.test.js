const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const agentSetupModule = require('../../src/agent/agent-setup');
const sandboxProviderModule = require('../../src/sandbox/provider');
const {createAgentLoopRuntime} = require('../../src/agent/loop-runtime/agent-loop-runtime');
const {createSubagentSchemaPort, createSubagentToolPort} = require('../../src/agent/subagent/runtime');
const {createObservation} = require('../../src/observation/observation-projector');
const {disabledObservation} = require('../../src/observation/observation');
const {UserConfigContext} = require('../../src/config/user-config-context');
const {AgentAbortError} = require('../../src/types/agent');
const {createDefaultToolRegistry} = require('../../src/tools/tool-registry');
const {createToolExecutor} = require('../../src/tools/tool-executor');
const {createToolCallTranscriptRecord, createToolResultTranscriptRecord} = require('../../src/tools/tool-transcript-record');
const {createAskUserQuestionsSuccessResult} = require('../../src/tools/ask-user-questions-tool-handler');

const TEST_CONFIG = {
  agentType: 'fake',
  apiKey: '',
  model: 'fake-subagent',
  contextWindow: 128000,
  tools: {
    bash: {timeoutMs: 1000, maxOutputBytes: 4096},
    sandbox: {mode: 'off', network: false, extraWritablePaths: []}
  }
};

function createConfigSnapshot(overrides = {}) {
  const profiles = overrides.profiles || {
    'parent-profile': {...TEST_CONFIG, model: 'parent-model', reasoningEffort: 'low'},
    'review-profile': {...TEST_CONFIG, model: 'review-model', reasoningEffort: 'high'}
  };
  return {
    revision: overrides.revision || 7,
    getMainAgentToolsConfig() { return {disabledTools: overrides.disabledTools || []}; },
    getAppSettings() {
      return {
        agentInstructionFileName: 'AGENTS.md',
        compactionThresholdRatio: 0.8,
        skillCatalogContextRatio: 0.02,
        toolApprovalMode: 'manual'
      };
    },
    getLlmModelConfigInfo() {
      return {
        kind: 'profiles',
        selectedModelId: 'parent-profile',
        models: Object.entries(profiles).map(([id, config]) => ({
          id,
          provider: 'fake',
          model: config.model,
          ...(config.reasoningEffort ? {reasoningEffort: config.reasoningEffort} : {})
        }))
      };
    },
    resolveLlmConfig(options = {}) {
      const config = profiles[options.modelProfileId] || profiles['parent-profile'] || TEST_CONFIG;
      return {
        ...config,
        ...(options.reasoningEffortOverride !== undefined ? {reasoningEffort: options.reasoningEffortOverride} : {})
      };
    },
    resolveLlmConfigStrict(options) {
      const config = profiles[options.modelProfileId];
      if (!config) throw new Error(`missing profile: ${options.modelProfileId}`);
      overrides.onStrictResolve?.(options);
      return {
        ...config,
        ...(options.reasoningEffortOverride !== undefined ? {reasoningEffort: options.reasoningEffortOverride} : {})
      };
    },
    resolveLlmConfigForProfile(modelProfileId) {
      const config = profiles[modelProfileId];
      if (!config) throw new Error(`missing profile: ${modelProfileId}`);
      const {reasoningEffort, ...withoutEffort} = config;
      return withoutEffort;
    }
  };
}

function writeCustomAgent(cwd, name, overrides = {}) {
  const agentsDir = path.join(cwd, '.echo', 'agents');
  fs.mkdirSync(agentsDir, {recursive: true});
  const description = overrides.description || `${name} description`;
  const capability = overrides.capability || 'readonly';
  const tools = overrides.tools || ['read_files'];
  const mcp = Object.hasOwn(overrides, 'mcp') ? `mcp: ${String(overrides.mcp)}\n` : '';
  const model = Object.hasOwn(overrides, 'model') ? `model: ${overrides.model}\n` : '';
  const effort = Object.hasOwn(overrides, 'effort') ? `effort: ${overrides.effort}\n` : '';
  const body = overrides.body || `Custom Agent Instructions: ${name}`;
  const filePath = path.join(agentsDir, `${name}.md`);
  fs.writeFileSync(filePath, [
    '---',
    `description: ${description}`,
    `capability: ${capability}`,
    model.trimEnd(),
    effort.trimEnd(),
    'tools:',
    ...tools.map((tool) => `  - ${tool}`),
    mcp.trimEnd(),
    '---',
    '',
    body
  ].filter((line, index) => line !== '' || index > 0).join('\n'), 'utf8');
  return filePath;
}

function createTestAgentLoopRuntime(cwd, configContext, mcpManager, observation, usageStore) {
  return createAgentLoopRuntime(cwd, configContext, mcpManager, observation, usageStore);
}

function createDeferred() {
  let resolve;
  const promise = new Promise((resolvePromise) => {
    resolve = resolvePromise;
  });
  return {promise, resolve};
}

async function withPatchedAgents(cwd, createAgent, callback) {
  const originalPrepareAgent = agentSetupModule.prepareAgent;
  const preparations = [];
  agentSetupModule.prepareAgent = (options) => {
    const {registry} = originalPrepareAgent({...options, config: TEST_CONFIG});
    const kind = options.allowedToolNames ? 'subagent' : 'primary';
    preparations.push({kind, options, registry});
    return {agent: createAgent(kind, registry, preparations), config: TEST_CONFIG, registry};
  };

  try {
    return await callback(preparations);
  } finally {
    agentSetupModule.prepareAgent = originalPrepareAgent;
  }
}

async function withPatchedSandboxEffectiveness(effective, callback) {
  const original = sandboxProviderModule.resolveRunSandboxFacts;
  sandboxProviderModule.resolveRunSandboxFacts = () => ({readonlyEffective: effective});

  try {
    return await callback();
  } finally {
    sandboxProviderModule.resolveRunSandboxFacts = original;
  }
}

test('runtime synchronously delegates through an isolated explorer and commits process before the outer pair', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-subagent-runtime-'));
  fs.writeFileSync(path.join(cwd, 'evidence.txt'), 'isolated evidence\n', 'utf8');
  const parentRequests = [];
  const childRequests = [];
  const hookEvents = [];
  let parentTurn = 0;
  let childTurn = 0;

  try {
    await withPatchedAgents(cwd, (kind, registry) => ({
      async runTurn(records, callbacks) {
        if (kind === 'primary') {
          parentRequests.push(records);
          parentTurn += 1;
          if (parentTurn === 1) {
            assert.ok(registry.getHandler('run_subagent'));
            fs.writeFileSync(path.join(cwd, 'AGENTS.md'), 'changed after parent initialization', 'utf8');
            return {
              draft: '',
              toolCalls: [{callId: 'outer_1', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'explorer', task: 'find isolated evidence'})}]
            };
          }
          return {draft: 'parent continued', toolCalls: []};
        }

        childRequests.push(records);
        childTurn += 1;
        const names = new Set(registry.listDefinitions().map((definition) => definition.name));
        assert.deepEqual(names, new Set(['read_files', 'glob', 'grep', 'run_bash_command', 'web_fetch', 'web_search', 'use_skill']));
        assert.equal(registry.getHandler('run_subagent'), undefined);
        assert.equal(registry.getHandler('apply_patch'), undefined);
        assert.equal(registry.getHandler('edit_file'), undefined);
        if (childTurn === 1) {
          assert.match(records[0].text, /Explorer Subagent/);
          assert.doesNotMatch(records[0].text, /only the read-only resource tools .* are available/u);
          assert.match(records[0].text, /Omit search narration, redundant excerpts/u);
          assert.match(records[0].text, /stable parent instructions/);
          assert.doesNotMatch(records[0].text, /changed after parent initialization/);
          assert.equal(records.some((record) => record.text.includes('parent-only secret')), false);
          assert.equal(records.filter((record) => record.role === 'user').at(-1).text, 'find isolated evidence');
          callbacks?.onReasoningUpdate?.({kind: 'complete', text: 'Need direct file evidence.'});
          return {
            draft: '',
            toolCalls: [{
              callId: 'inner_read',
              toolName: 'read_files',
              argumentsText: JSON.stringify({files: [{path: 'evidence.txt'}]})
            }]
          };
        }
        assert.ok(records.some((record) => record.role === 'tool_result' && record.toolCallId === 'inner_read'));
        return {draft: 'Found `evidence.txt` with isolated evidence.', toolCalls: []};
      }
    }), async (preparations) => {
      fs.writeFileSync(path.join(cwd, 'AGENTS.md'), 'stable parent instructions', 'utf8');
      const snapshot = createConfigSnapshot();
      const observation = createObservation(undefined, {emit(event, payload) { hookEvents.push({event, payload}); }});
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot}, undefined, observation);
      const persisted = [];
      let pendingOuterCall = null;
      let finalText = '';
      const result = await runAgent({
        records: [{role: 'user', text: 'parent-only secret'}],
        userConfigSnapshot: snapshot
      }, {
        onToolCall(call) {
          pendingOuterCall = call;
        },
        onSubagentRecords(records) {
          persisted.push(...records);
        },
        onToolResult(toolResult) {
          persisted.push(createToolCallTranscriptRecord(pendingOuterCall), createToolResultTranscriptRecord(toolResult));
          pendingOuterCall = null;
        },
        onComplete(text) {
          finalText = text;
        }
      });

      assert.equal(result, 'parent continued');
      assert.equal(finalText, 'parent continued');
      assert.equal(preparations.filter((entry) => entry.kind === 'subagent').length, 1);
      assert.deepEqual(persisted.slice(-2).map((record) => record.role), ['tool_call', 'tool_result']);
      const failedSubagentRecord = persisted.find((record) => record.role === 'subagent' && record.event.kind === 'failed');
      assert.equal(failedSubagentRecord, undefined, failedSubagentRecord?.text);
      const innerReadResult = persisted.find((record) => record.role === 'subagent' && record.event.kind === 'tool_result');
      assert.match(innerReadResult.text, /isolated evidence/);
      assert.deepEqual(persisted.filter((record) => record.role === 'subagent').map((record) => record.event.kind), [
        'start',
        'reasoning_summary',
        'tool_call',
        'tool_result',
        'assistant',
        'completed'
      ]);
      assert.equal(persisted.find((record) => record.role === 'subagent' && record.event.kind === 'completed').text, '');
      assert.equal(persisted.filter((record) => record.text === 'Found `evidence.txt` with isolated evidence.').length, 2);
      assert.equal(persisted.at(-1).text, 'Found `evidence.txt` with isolated evidence.');
      assert.equal(parentRequests[1].some((record) => record.role === 'subagent'), false);
      assert.ok(parentRequests[1].some((record) => record.role === 'tool_call' && record.toolName === 'run_subagent'));
      assert.ok(parentRequests[1].some((record) => record.role === 'tool_result' && record.text.includes('Found `evidence.txt`')));
      assert.equal(childRequests.length, 2);
      const outerStart = hookEvents.find((event) => event.event === 'tool_call_start' && event.payload.toolCallId === 'outer_1');
      const innerStart = hookEvents.find((event) => event.event === 'tool_call_start' && event.payload.toolCallId === 'inner_read');
      const innerEnd = hookEvents.find((event) => event.event === 'tool_call_end' && event.payload.toolCallId === 'inner_read');
      assert.equal(outerStart.payload.conversationKind, 'primary');
      assert.equal(Object.hasOwn(outerStart.payload, 'agentName'), false);
      assert.equal(innerStart.payload.conversationKind, 'subagent');
      assert.equal(innerStart.payload.agentName, 'explorer');
      assert.equal(innerEnd.payload.conversationKind, 'subagent');
      assert.equal(innerEnd.payload.agentName, 'explorer');
      assert.equal(Object.hasOwn(innerStart.payload, 'runId'), false);
      assert.equal(Object.hasOwn(innerStart.payload, 'parentToolCallId'), false);
    });
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('runtime returns a bounded failure handoff with stable work and the interrupted assistant draft', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-subagent-handoff-runtime-'));
  fs.writeFileSync(path.join(cwd, 'evidence.txt'), 'preserved evidence\n', 'utf8');
  const snapshot = createConfigSnapshot();
  const parentRequests = [];
  const processRecords = [];
  const outerResults = [];
  let parentTurn = 0;
  let childTurn = 0;

  try {
    await withPatchedAgents(cwd, (kind) => ({
      async runTurn(records, callbacks) {
        if (kind === 'primary') {
          parentRequests.push(records);
          parentTurn += 1;
          if (parentTurn === 1) {
            return {
              draft: '',
              toolCalls: [{
                callId: 'outer-handoff', toolName: 'run_subagent',
                argumentsText: '{"agent":"explorer","task":"inspect evidence before termination"}'
              }]
            };
          }
          const outer = records.find((record) => record.role === 'tool_result' && record.toolName === 'run_subagent');
          assert.equal(outer.ok, false);
          assert.match(outer.text, /Subagent failure:/u);
          assert.match(outer.text, /Stable investigation segment/u);
          assert.match(outer.text, /preserved evidence/u);
          assert.match(outer.text, /Partial final report before termination/u);
          assert.equal(records.some((record) => record.role === 'subagent'), false);
          assert.equal(JSON.stringify(records).includes('inner-evidence'), false);
          assert.equal(JSON.stringify(records).includes('RAW_PRIVATE_REASONING'), false);
          return {draft: 'parent continued from partial work', toolCalls: []};
        }

        childTurn += 1;
        if (childTurn === 1) {
          callbacks.onToken?.('Stable', 'Stable investigation segment.');
          return {
            draft: 'Stable investigation segment.',
            providerRecords: [{role: 'extension', text: '', extension: {kind: 'unknown', name: 'private', payload: {secret: 'RAW_PRIVATE_RECORD'}}}],
            toolCalls: [{
              callId: 'inner-evidence', toolName: 'read_files',
              argumentsText: '{"files":[{"path":"evidence.txt"}]}'
            }]
          };
        }
        callbacks.onReasoningUpdate?.({kind: 'draft', text: 'RAW_PRIVATE_REASONING'});
        callbacks.onToken?.('Partial', 'Partial final report before termination...');
        throw new Error('termination error');
      }
    }), async () => {
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot});
      const result = await runAgent({
        records: [{role: 'user', text: 'delegate and continue'}],
        userConfigSnapshot: snapshot
      }, {
        onSubagentRecords(records) { processRecords.push(...records); },
        onToolResult(result) { outerResults.push(result); }
      });

      assert.equal(result, 'parent continued from partial work');
    });

    assert.equal(outerResults.length, 1);
    assert.equal(outerResults[0].ok, false);
    assert.match(outerResults[0].text, /Subagent failure:/u);
    assert.match(outerResults[0].text, /Explorer failed：termination error/u);
    assert.doesNotMatch(outerResults[0].text, /RAW_PRIVATE_REASONING|RAW_PRIVATE_RECORD/u);
    assert.deepEqual(processRecords.map((record) => record.event.kind), [
      'start', 'assistant', 'tool_call', 'tool_result', 'failed'
    ]);
    const terminal = processRecords.at(-1);
    assert.match(terminal.text, /Explorer failed：termination error/u);
    assert.doesNotMatch(terminal.text, /Subagent failure:/u);
    assert.equal(parentRequests.length, 2);
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('runtime runs two readonly delegations concurrently and records the parallel group size', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-subagent-parallel-'));
  const childEvents = [];
  const releases = {
    'first investigation': createDeferred(),
    'second investigation': createDeferred()
  };
  const allStarted = createDeferred();
  const persisted = [];
  const outerEvents = [];
  let parentTurn = 0;

  try {
    await withPatchedAgents(cwd, (kind) => ({
      async runTurn(records) {
        if (kind === 'primary') {
          parentTurn += 1;
          if (parentTurn === 1) {
            return {
              draft: '',
              toolCalls: [
                {callId: 'outer-1', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'explorer', task: 'first investigation'})},
                {callId: 'outer-2', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'explorer', task: 'second investigation'})}
              ]
            };
          }
          return {draft: 'parent continued', toolCalls: []};
        }

        const task = records.filter((record) => record.role === 'user').at(-1).text;
        childEvents.push(`start:${task}`);
        if (childEvents.length === 2) allStarted.resolve();
        await releases[task].promise;
        childEvents.push(`end:${task}`);
        return {draft: `report for ${task}`, toolCalls: []};
      }
    }), async () => {
      const snapshot = createConfigSnapshot();
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot});
      const runPromise = runAgent({
        records: [{role: 'user', text: 'delegate twice'}],
        userConfigSnapshot: snapshot
      }, {
        onSubagentRecords(records) {
          persisted.push(...records);
        },
        onToolCall(call) {
          outerEvents.push(`call:${call.callId}`);
        },
        onToolResult(result) {
          outerEvents.push(`result:${result.callId}:${result.ok}`);
        }
      });

      await allStarted.promise;
      // 两个子运行同时处于运行中，任何一个都未结束
      assert.deepEqual(childEvents, ['start:first investigation', 'start:second investigation']);
      releases['first investigation'].resolve();
      releases['second investigation'].resolve();
      const result = await runPromise;

      assert.equal(result, 'parent continued');
      const startRecords = persisted.filter((record) => record.event.kind === 'start');
      assert.equal(startRecords.length, 2);
      assert.deepEqual(startRecords.map((record) => record.event.parallelSize), [2, 2]);
      // 结果按 provider 原始顺序成对提交
      assert.deepEqual(outerEvents, [
        'call:outer-1',
        'call:outer-2',
        'result:outer-1:true',
        'result:outer-2:true'
      ]);
    });
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('runtime keeps exclusive delegations as barriers and omits parallelSize for single delegations', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-subagent-barrier-'));
  const events = [];
  const explorerStarted = createDeferred();
  const explorerReleased = createDeferred();
  const workerStarted = createDeferred();
  const workerReleased = createDeferred();
  const persisted = [];
  let parentTurn = 0;

  try {
    await withPatchedAgents(cwd, (kind) => ({
      async runTurn(records) {
        if (kind === 'primary') {
          parentTurn += 1;
          if (parentTurn === 1) {
            return {
              draft: '',
              toolCalls: [
                {callId: 'outer-explore', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'explorer', task: 'solo investigation'})},
                {callId: 'outer-worker', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'worker', task: 'exclusive work'})}
              ]
            };
          }
          return {draft: 'parent continued', toolCalls: []};
        }

        const task = records.filter((record) => record.role === 'user').at(-1).text;
        events.push(`start:${task}`);
        if (task === 'solo investigation') {
          explorerStarted.resolve();
          await explorerReleased.promise;
        } else {
          workerStarted.resolve();
          await workerReleased.promise;
        }
        events.push(`end:${task}`);
        return {draft: `report for ${task}`, toolCalls: []};
      }
    }), async () => {
      const snapshot = createConfigSnapshot();
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot});
      const runPromise = runAgent({
        records: [{role: 'user', text: 'delegate in sequence'}],
        userConfigSnapshot: snapshot
      }, {
        onSubagentRecords(records) {
          persisted.push(...records);
        }
      });

      await explorerStarted.promise;
      // worker 是 exclusive 屏障，不得与 explorer 重叠执行
      assert.equal(events.includes('start:exclusive work'), false);
      explorerReleased.resolve();
      await workerStarted.promise;
      assert.ok(events.indexOf('end:solo investigation') < events.indexOf('start:exclusive work'));
      workerReleased.resolve();
      const result = await runPromise;

      assert.equal(result, 'parent continued');
      const startRecords = persisted.filter((record) => record.event.kind === 'start');
      assert.equal(startRecords.length, 2);
      assert.equal(startRecords.every((record) => record.event.parallelSize === undefined), true);
    });
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('external disablement keeps parallel tasks active until parent cancellation still aborts all delegates', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-subagent-parallel-abort-'));
  const originalHomedir = os.homedir;
  const home = path.join(cwd, 'home');
  fs.mkdirSync(path.join(home, '.echo'), {recursive: true});
  os.homedir = () => home;
  const settingsPath = path.join(home, '.echo', 'agents.settings.json');
  fs.writeFileSync(settingsPath, JSON.stringify({schemaVersion: 3, enabled: {explorer: true}, overrides: {}}));
  const controller = new AbortController();
  const childSignals = [];
  const allStarted = createDeferred();
  const persisted = [];
  let parentTurn = 0;

  try {
    await withPatchedAgents(cwd, (kind) => ({
      async runTurn(records, _callbacks, options) {
        if (kind === 'primary') {
          parentTurn += 1;
          if (parentTurn === 1) {
            return {
              draft: '',
              toolCalls: [
                {callId: 'outer-1', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'explorer', task: 'first investigation'})},
                {callId: 'outer-2', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'explorer', task: 'second investigation'})}
              ]
            };
          }
          return {draft: 'parent continued', toolCalls: []};
        }

        childSignals.push(options.abortSignal);
        if (childSignals.length === 2) allStarted.resolve();
        await new Promise((resolve, reject) => {
          if (options.abortSignal.aborted) {
            reject(new AgentAbortError());
            return;
          }
          options.abortSignal.addEventListener('abort', () => reject(new AgentAbortError()), {once: true});
        });
        return {draft: 'unreachable', toolCalls: []};
      }
    }), async () => {
      const snapshot = createConfigSnapshot();
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot});
      const runPromise = runAgent({
        records: [{role: 'user', text: 'delegate twice'}],
        userConfigSnapshot: snapshot,
        abortSignal: controller.signal
      }, {
        onSubagentRecords(records) {
          persisted.push(...records);
        }
      });

      await allStarted.promise;
      fs.writeFileSync(settingsPath, JSON.stringify({schemaVersion: 3, enabled: {explorer: false}, overrides: {}}));
      assert.equal(childSignals.every((signal) => !signal.aborted), true);
      assert.equal(persisted.some((record) => record.event.kind === 'cancelled'), false);
      controller.abort();
      await assert.rejects(runPromise, AgentAbortError);

      assert.equal(childSignals.length, 2);
      assert.equal(childSignals.every((signal) => signal.aborted), true);
      assert.equal(persisted.filter((record) => record.event.kind === 'cancelled').length, 2);
    });
  } finally {
    os.homedir = originalHomedir;
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('delegated runs inherit the parent session identity for setup and provider turns', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-subagent-session-'));
  const childTurnOptions = [];
  let parentTurn = 0;

  try {
    await withPatchedAgents(cwd, (kind) => ({
      async runTurn(_records, _callbacks, options) {
        if (kind === 'primary') {
          parentTurn += 1;
          if (parentTurn === 1) {
            return {
              draft: '',
              toolCalls: [{callId: 'outer-session', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'explorer', task: 'investigate'})}]
            };
          }
          return {draft: 'parent continued', toolCalls: []};
        }

        childTurnOptions.push(options);
        return {draft: 'child report', toolCalls: []};
      }
    }), async (preparations) => {
      const snapshot = createConfigSnapshot();
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot});
      const result = await runAgent({
        records: [{role: 'user', text: 'delegate'}],
        userConfigSnapshot: snapshot,
        sessionId: 'session-parent'
      }, {});

      assert.equal(result, 'parent continued');
      const childPreparation = preparations.find((preparation) => preparation.kind === 'subagent');
      assert.equal(childPreparation.options.sessionId, 'session-parent');
    });
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }

  assert.equal(childTurnOptions.length, 1);
  assert.equal(childTurnOptions[0].sessionId, 'session-parent');
});

test('headless Worker failure handoff needs no app callbacks and warns about an uncertain MCP call', async () => {
  const snapshot = createConfigSnapshot();
  const records = [];
  const port = createSubagentToolPort({
    callbacks: {},
    configSnapshot: snapshot,
    createRuntime(_inherited, definition) {
      assert.equal(definition.name, 'worker');
      return async (_input, callbacks) => {
        callbacks.onThinking?.();
        callbacks.onToolCall?.({
          callId: 'inner-mcp-uncertain', toolName: 'mcp__docs__write',
          argumentsText: '{"document":"doc-1","text":"update"}'
        });
        callbacks.onToken?.('Partial', 'Partial Worker report');
        throw new Error('termination error');
      };
    },
    cwd: '/tmp/echo-subagent-handoff-headless',
    executionMode: {kind: 'headless', approvalPolicy: 'deny'},
    interactionMode: 'normal',
    getInheritedContext() { return {}; },
    observation: disabledObservation,
    publishRecords(batch) { records.push(...batch); }
  });

  const result = await port.run('worker', 'update documentation', {
    callId: 'outer-worker-handoff', toolName: 'run_subagent',
    argumentsText: '{"agent":"worker","task":"update documentation"}'
  });

  assert.equal(result.ok, false);
  assert.match(result.text, /Subagent failure:/u);
  assert.match(result.text, /Worker failed：termination error/u);
  assert.match(result.text, /`mcp__docs__write` — result status unknown/u);
  assert.match(result.text, /may have produced side effects/u);
  assert.match(result.text, /Partial Worker report/u);
  assert.deepEqual(records.map((record) => record.event.kind), ['start', 'tool_call', 'failed']);
  assert.equal(records.at(-1).text, 'Worker failed：termination error');
});

test('custom catalog schema and execution share one frozen load per primary run and reload on the next run', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-custom-catalog-freeze-'));
  const snapshot = createConfigSnapshot();
  const reviewerPath = writeCustomAgent(cwd, 'reviewer', {
    description: 'first schema',
    body: 'first runtime'
  });
  const brokenPath = path.join(cwd, '.echo', 'agents', 'broken.md');
  fs.writeFileSync(brokenPath, '---\ndescription: broken\n---\nbody', 'utf8');
  let primaryRuns = 0;
  const childPrompts = [];
  const debugEvents = [];
  const observation = createObservation({
    enabled: true,
    logPath: '/tmp/custom-catalog-debug.jsonl',
    emit(event, payload) { debugEvents.push({event, payload}); },
    close() {}
  });

  try {
    await withPatchedAgents(cwd, (kind, registry) => {
      if (kind === 'subagent') {
        return {
          async runTurn(records) {
            childPrompts.push(records[0].text);
            return {draft: 'custom done', toolCalls: []};
          }
        };
      }

      primaryRuns += 1;
      const thisRun = primaryRuns;
      let turn = 0;
      return {
        async runTurn(records) {
          assert.equal(JSON.stringify(records).includes('Missing required frontmatter field'), false);
          turn += 1;
          if (turn === 1) {
            const schema = registry.getHandler('run_subagent').definition;
            assert.equal(schema.parameters.properties.agent.enum.includes(thisRun === 1 ? 'reviewer' : 'reviewer-next'), true);
            assert.equal(schema.parameters.properties.agent.enum.includes(thisRun === 1 ? 'reviewer-next' : 'reviewer'), false);
            if (thisRun === 1) {
              fs.rmSync(reviewerPath);
              writeCustomAgent(cwd, 'reviewer-next', {description: 'second schema', body: 'second runtime'});
              fs.rmSync(brokenPath);
            }
            return {
              draft: '',
              toolCalls: [{
                callId: `outer-${thisRun}`,
                toolName: 'run_subagent',
                argumentsText: JSON.stringify({agent: thisRun === 1 ? 'reviewer' : 'reviewer-next', task: 'review'})
              }]
            };
          }
          assert.ok(records.some((record) => record.role === 'tool_result' && record.toolName === 'run_subagent' && record.ok));
          return {draft: `parent ${thisRun} done`, toolCalls: []};
        }
      };
    }, async (preparations) => {
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot}, undefined, observation);
      const runInput = {
        records: [{role: 'user', text: 'delegate'}],
        modelProfileId: 'parent-profile',
        reasoningEffortOverride: 'high',
        userConfigSnapshot: snapshot
      };

      assert.equal(await runAgent(runInput), 'parent 1 done');
      assert.equal(await runAgent(runInput), 'parent 2 done');
      const diagnosticEvents = debugEvents.filter(({event, payload}) => event === 'subagent_catalog_diagnostic' && payload.sourcePath === brokenPath);
      assert.equal(diagnosticEvents.length, 1);
      assert.equal(diagnosticEvents[0].payload.code, 'missing_field');
      assert.equal(diagnosticEvents[0].payload.sourcePath, brokenPath);
      assert.match(childPrompts[0], /first runtime/u);
      assert.doesNotMatch(childPrompts[0], /second runtime/u);
      assert.match(childPrompts[1], /second runtime/u);
      const parentPreparation = preparations.find(({kind}) => kind === 'primary');
      const childPreparations = preparations.filter(({kind}) => kind === 'subagent');
      assert.equal(parentPreparation.options.modelProfileId, 'parent-profile');
      assert.equal(parentPreparation.options.reasoningEffortOverride, 'high');
      assert.deepEqual(childPreparations.map(({options}) => [options.config.model, options.config.reasoningEffort]), [
        ['parent-model', 'high'],
        ['parent-model', 'high']
      ]);
    });
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('subagent runtime resolves inherit, target default, and fixed effort from one frozen definition', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-subagent-model-policy-'));
  writeCustomAgent(cwd, 'inherit-agent');
  writeCustomAgent(cwd, 'default-agent', {model: 'review-profile', effort: 'default'});
  writeCustomAgent(cwd, 'fixed-agent', {model: 'review-profile', effort: 'none'});
  const strictResolutions = [];
  const snapshot = createConfigSnapshot({onStrictResolve(options) { strictResolutions.push(options); }});
  let parentTurn = 0;

  try {
    await withPatchedAgents(cwd, (kind) => ({
      async runTurn(records) {
        if (kind === 'subagent') {
          return {draft: 'child done', toolCalls: []};
        }
        parentTurn += 1;
        if (parentTurn === 1) {
          return {
            draft: '',
            toolCalls: [
              {callId: 'inherit', toolName: 'run_subagent', argumentsText: '{"agent":"inherit-agent","task":"one"}'},
              {callId: 'default', toolName: 'run_subagent', argumentsText: '{"agent":"default-agent","task":"two"}'},
              {callId: 'fixed', toolName: 'run_subagent', argumentsText: '{"agent":"fixed-agent","task":"three"}'}
            ]
          };
        }
        assert.equal(records.filter((record) => record.role === 'tool_result' && record.ok).length, 3);
        return {draft: 'parent done', toolCalls: []};
      }
    }), async (preparations) => {
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot});
      assert.equal(await runAgent({
        records: [{role: 'user', text: 'delegate policies'}],
        modelProfileId: 'parent-profile',
        reasoningEffortOverride: 'medium',
        userConfigSnapshot: snapshot
      }), 'parent done');

      const childConfigs = preparations.filter(({kind}) => kind === 'subagent').map(({options}) => options.config);
      assert.deepEqual(childConfigs.map(({model, reasoningEffort}) => [model, reasoningEffort]), [
        ['parent-model', 'medium'],
        ['review-model', 'high'],
        ['review-model', 'none']
      ]);
      assert.deepEqual(strictResolutions, [
        {modelProfileId: 'parent-profile', reasoningEffortOverride: 'medium'},
        {modelProfileId: 'review-profile'},
        {modelProfileId: 'review-profile', reasoningEffortOverride: 'none'}
      ]);
    });
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('subagent explicit model keeps the parent user-config revision after the context refreshes', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-subagent-config-revision-'));
  writeCustomAgent(cwd, 'reviewer', {model: 'review-profile', effort: 'default'});
  const createRoot = (model) => JSON.stringify({
    llm: {
      selectedModel: 'parent-profile',
      providers: {fake: {preset: 'fake-agent'}},
      models: [
        {id: 'parent-profile', provider: 'fake', model: 'parent-model'},
        {id: 'review-profile', provider: 'fake', model, reasoning: {effort: 'low'}}
      ]
    }
  });
  let rawConfig = createRoot('review-model-v1');
  const context = new UserConfigContext({
    configPath: path.join(cwd, 'config.json'),
    readFile() { return rawConfig; }
  });
  const parentSnapshot = context.capture();
  let parentTurn = 0;

  try {
    await withPatchedAgents(cwd, (kind) => ({
      async runTurn() {
        if (kind === 'subagent') return {draft: 'review done', toolCalls: []};
        parentTurn += 1;
        if (parentTurn === 1) {
          rawConfig = createRoot('review-model-v2');
          context.refresh();
          return {draft: '', toolCalls: [{callId: 'revision', toolName: 'run_subagent', argumentsText: '{"agent":"reviewer","task":"review"}'}]};
        }
        return {draft: 'parent done', toolCalls: []};
      }
    }), async (preparations) => {
      const runAgent = createTestAgentLoopRuntime(cwd, context);
      assert.equal(await runAgent({records: [{role: 'user', text: 'delegate'}], userConfigSnapshot: parentSnapshot}), 'parent done');
      assert.equal(context.capture().revision, 2);
      assert.equal(preparations.find(({kind}) => kind === 'subagent').options.config.model, 'review-model-v1');
    });
  } finally {
    context.close();
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('custom readonly exposes only configured real handlers and rejects forged tools', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-custom-readonly-'));
  const snapshot = createConfigSnapshot();
  writeCustomAgent(cwd, 'minimal-reader');
  let parentTurn = 0;
  let childTurn = 0;

  try {
    await withPatchedAgents(cwd, (kind, registry) => ({
      async runTurn(records) {
        if (kind === 'primary') {
          parentTurn += 1;
          return parentTurn === 1
            ? {draft: '', toolCalls: [{callId: 'outer-readonly', toolName: 'run_subagent', argumentsText: '{"agent":"minimal-reader","task":"inspect"}'}]}
            : {draft: 'parent done', toolCalls: []};
        }
        childTurn += 1;
        assert.deepEqual(registry.listDefinitions().map(({name}) => name), ['read_files']);
        assert.equal(registry.getHandler('grep'), undefined);
        if (childTurn === 1) {
          return {draft: '', toolCalls: [{callId: 'forged-grep', toolName: 'grep', argumentsText: '{"pattern":"secret"}'}]};
        }
        const rejected = records.find((record) => record.role === 'tool_result' && record.toolCallId === 'forged-grep');
        assert.equal(rejected.ok, false);
        assert.match(rejected.text, /Unknown tool: grep/u);
        return {draft: 'readonly done', toolCalls: []};
      }
    }), async () => {
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot});
      assert.equal(await runAgent({records: [{role: 'user', text: 'delegate'}], userConfigSnapshot: snapshot}), 'parent done');
    });
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('custom general file_edit exposes both editors without inheriting main disables or broadening its allowlist', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-custom-general-'));
  const snapshot = createConfigSnapshot({disabledTools: ['apply_patch', 'edit_file', 'mcp__docs__read']});
  writeCustomAgent(cwd, 'custom-worker', {capability: 'general', tools: ['file_edit'], mcp: true});
  let parentTurn = 0;
  let childTurn = 0;
  let mcpCalls = 0;
  const manager = {
    listTools() {
      return [{serverName: 'docs', toolName: 'read', namespacedName: 'mcp__docs__read', readOnly: true, description: 'read docs', inputSchema: {type: 'object'}}];
    },
    listReadonlyToolNames() {
      return new Set(this.listTools().filter((tool) => tool.readOnly).map((tool) => tool.namespacedName));
    },
    listServerNames() {
      return ['docs'];
    },
    getToolReference(name) { return name === 'mcp__docs__read' ? this.listTools()[0] : null; },
    async callTool() { mcpCalls += 1; return {content: [{type: 'text', text: 'mcp result'}]}; }
  };

  try {
    await withPatchedAgents(cwd, (kind, registry) => ({
    async runTurn(records) {
      if (kind === 'primary') {
        for (const name of ['apply_patch', 'edit_file', 'mcp__docs__read']) {
          assert.equal(registry.getHandler(name), undefined);
        }
        parentTurn += 1;
        return parentTurn === 1
          ? {draft: '', toolCalls: [{callId: 'outer-general', toolName: 'run_subagent', argumentsText: '{"agent":"custom-worker","task":"work"}'}]}
          : {draft: 'parent done', toolCalls: []};
      }
      childTurn += 1;
      const names = registry.listDefinitions().map(({name}) => name);
      assert.equal(names.includes('apply_patch'), true);
      assert.equal(names.includes('edit_file'), true);
      assert.equal(names.includes('mcp__docs__read'), true);
      assert.equal(names.includes('read_files'), false);
      assert.equal(names.includes('run_bash_command'), false);
      if (childTurn === 1) {
        return {draft: '', toolCalls: [{callId: 'forged-read', toolName: 'read_files', argumentsText: '{}'}]};
      }
      if (childTurn === 2) {
        const forged = records.find((record) => record.role === 'tool_result' && record.toolCallId === 'forged-read');
        assert.equal(forged.ok, false);
        assert.match(forged.text, /Unknown tool: read_files/u);
        return {draft: '', toolCalls: [{callId: 'custom-mcp', toolName: 'mcp__docs__read', argumentsText: '{}'}]};
      }
      assert.match(records.find((record) => record.role === 'tool_result' && record.toolCallId === 'custom-mcp').text, /mcp result/u);
      return {draft: 'general done', toolCalls: []};
    }
    }), async () => {
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot}, manager);
      assert.equal(await runAgent({records: [{role: 'user', text: 'delegate'}], userConfigSnapshot: snapshot}), 'parent done');
    });
    assert.equal(mcpCalls, 1);
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('runtime accepts more than four delegations per parent run', async () => {
  const snapshot = createConfigSnapshot();
  let parentTurn = 0;
  let childRuns = 0;
  let outerResults = [];

  await withPatchedAgents('/tmp/echo-subagent-budget', (kind) => ({
    async runTurn(records) {
      if (kind === 'subagent') {
        childRuns += 1;
        return {draft: `child ${childRuns}`, toolCalls: []};
      }
      parentTurn += 1;
      if (parentTurn === 1) {
        return {
          draft: '',
          toolCalls: Array.from({length: 5}, (_, index) => ({
            callId: `outer_${index}`,
            toolName: 'run_subagent',
            argumentsText: JSON.stringify({agent: 'explorer', task: `task ${index}`})
          }))
        };
      }
      outerResults = records.filter((record) => record.role === 'tool_result' && record.toolName === 'run_subagent');
      return {draft: 'done', toolCalls: []};
    }
  }), async () => {
    const runAgent = createTestAgentLoopRuntime('/tmp/echo-subagent-budget', {capture: () => snapshot});
    await runAgent({records: [{role: 'user', text: 'delegate five'}], userConfigSnapshot: snapshot});
  });

  assert.equal(childRuns, 5);
  assert.equal(outerResults.length, 5);
  assert.equal(outerResults.every((record) => record.ok), true);
});

test('runtime creates a fresh loop runtime for every accepted delegation', async () => {
  const snapshot = createConfigSnapshot();
  let parentTurn = 0;
  const childAgents = [];
  const debugEvents = [];
  const debug = {
    enabled: true,
    logPath: '/tmp/subagent-debug.jsonl',
    emit(event, payload) {
      debugEvents.push({event, payload});
    },
    close() {}
  };

  await withPatchedAgents('/tmp/echo-subagent-runtime-instances', (kind) => {
    if (kind === 'subagent') {
      const instance = {turns: 0};
      childAgents.push(instance);
      return {
        async runTurn() {
          instance.turns += 1;
          return {draft: `child runtime ${childAgents.length}`, toolCalls: []};
        }
      };
    }

    return {
      async runTurn(records) {
        parentTurn += 1;
        if (parentTurn === 1) {
          return {
            draft: '',
            toolCalls: [
              {callId: 'outer-a', toolName: 'run_subagent', argumentsText: '{"agent":"explorer","task":"first"}'},
              {callId: 'outer-b', toolName: 'run_subagent', argumentsText: '{"agent":"explorer","task":"second"}'}
            ]
          };
        }
        assert.equal(records.filter((record) => record.role === 'tool_result' && record.toolName === 'run_subagent').length, 2);
        return {draft: 'parent done', toolCalls: []};
      }
    };
  }, async (preparations) => {
    const observation = createObservation(debug);
    const runAgent = createTestAgentLoopRuntime('/tmp/echo-subagent-runtime-instances', {capture: () => snapshot}, undefined, observation);
    assert.equal(await runAgent({records: [{role: 'user', text: 'delegate twice'}], userConfigSnapshot: snapshot}), 'parent done');
    assert.equal(preparations.filter((entry) => entry.kind === 'subagent').length, 2);
  });

  assert.equal(childAgents.length, 2);
  assert.notEqual(childAgents[0], childAgents[1]);
  assert.deepEqual(childAgents.map((agent) => agent.turns), [1, 1]);
  const childRequestEvents = debugEvents.filter((event) => event.event === 'provider_request_built' && event.payload.conversationKind === 'subagent');
  assert.equal(childRequestEvents.length, 2);
  assert.equal(new Set(childRequestEvents.map((event) => event.payload.runId)).size, 2);
  assert.equal(childRequestEvents.every((event) => event.payload.agentName === 'explorer'), true);
  assert.deepEqual(new Set(childRequestEvents.map((event) => event.payload.parentToolCallId)), new Set(['outer-a', 'outer-b']));
});

test('parent abort propagates to the child provider and leaves no outer tool pair', async () => {
  const snapshot = createConfigSnapshot();
  const controller = new AbortController();
  const processEvents = [];
  let outerResults = 0;
  let childSignal;

  await withPatchedAgents('/tmp/echo-subagent-abort', (kind) => ({
    async runTurn(_records, _callbacks, options) {
      if (kind === 'primary') {
        return {draft: '', toolCalls: [{callId: 'outer-abort', toolName: 'run_subagent', argumentsText: '{"agent":"explorer","task":"wait"}'}]};
      }
      childSignal = options.abortSignal;
      return new Promise((_resolve, reject) => {
        options.abortSignal.addEventListener('abort', () => reject(new AgentAbortError()), {once: true});
      });
    }
  }), async () => {
    const runAgent = createTestAgentLoopRuntime('/tmp/echo-subagent-abort', {capture: () => snapshot});
    const running = runAgent({
      records: [{role: 'user', text: 'delegate'}],
      abortSignal: controller.signal,
      userConfigSnapshot: snapshot
    }, {
      onSubagentRecords(records) {
        processEvents.push(...records.map((record) => record.event.kind));
      },
      onToolResult() {
        outerResults += 1;
      }
    });
    await new Promise((resolve) => setImmediate(resolve));
    controller.abort();
    await assert.rejects(running, AgentAbortError);
  });

  assert.equal(childSignal.aborted, true);
  assert.deepEqual(processEvents, ['start', 'cancelled']);
  assert.equal(outerResults, 0);
});

test('subagent approval-required Bash remains denied in headless full-access mode', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-subagent-headless-'));
  const snapshot = createConfigSnapshot();
  let childTurn = 0;
  let approvalRequests = 0;

  try {
    await withPatchedAgents(cwd, (kind) => ({
      async runTurn(records) {
        if (kind === 'primary') {
          const outerResult = records.find((record) => record.role === 'tool_result' && record.toolName === 'run_subagent');
          return outerResult
            ? {draft: 'parent done', toolCalls: []}
            : {draft: '', toolCalls: [{callId: 'outer_bash', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'explorer', task: 'inspect with script'})}]};
        }

        childTurn += 1;
        if (childTurn === 1) {
          return {
            draft: '',
            toolCalls: [{
              callId: 'inner_bash',
              toolName: 'run_bash_command',
              argumentsText: JSON.stringify({command: 'printf changed > should-not-exist.txt'})
            }]
          };
        }
        const denied = records.find((record) => record.role === 'tool_result' && record.toolCallId === 'inner_bash');
        assert.equal(denied.ok, false);
        assert.match(denied.text, /interactive manual approval/);
        return {draft: 'Command was not executed.', toolCalls: []};
      }
    }), async () => {
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot});
      await runAgent({
        records: [{role: 'user', text: 'delegate bash'}],
        executionMode: {kind: 'headless', approvalPolicy: 'full-access'},
        userConfigSnapshot: snapshot
      }, {
        onToolApprovalRequest() {
          approvalRequests += 1;
          return {kind: 'allow_once'};
        }
      });
    });

    assert.equal(approvalRequests, 0);
    assert.equal(fs.existsSync(path.join(cwd, 'should-not-exist.txt')), false);
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('readonly run lets readonly subagent run arbitrary bash without approval when the sandbox is effective', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-subagent-readonly-sandboxed-'));
  const snapshot = createConfigSnapshot();
  let childTurn = 0;
  let approvalRequests = 0;

  try {
    await withPatchedSandboxEffectiveness(true, () => withPatchedAgents(cwd, (kind) => ({
      async runTurn(records) {
        if (kind === 'primary') {
          const outerResult = records.find((record) => record.role === 'tool_result' && record.toolName === 'run_subagent');
          return outerResult
            ? {draft: 'parent done', toolCalls: []}
            : {draft: '', toolCalls: [{callId: 'outer_bash', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'explorer', task: 'inspect with script'})}]};
        }

        childTurn += 1;
        if (childTurn === 1) {
          return {draft: '', toolCalls: [{callId: 'inner_sandboxed', toolName: 'run_bash_command', argumentsText: JSON.stringify({command: 'true'})}]};
        }
        // 沙箱生效时子运行的 bash 交由内核边界兜底,既有白名单与审批都不再参与。
        const executed = records.find((record) => record.role === 'tool_result' && record.toolCallId === 'inner_sandboxed');
        assert.equal(executed.ok, true);
        return {draft: 'Sandboxed inspection done.', toolCalls: []};
      }
    }), async () => {
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot});
      await runAgent({
        records: [{role: 'user', text: 'review this diff'}],
        userConfigSnapshot: snapshot,
        toolPolicy: 'readonly'
      }, {
        onToolApprovalRequest() {
          approvalRequests += 1;
          return {kind: 'allow_once'};
        }
      });
    }));

    assert.equal(approvalRequests, 0);
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('Worker keeps apply_patch and local Todo but rejects edit_file and nested delegation', async () => {
  const snapshot = createConfigSnapshot({disabledTools: ['apply_patch', 'edit_file', 'create_todos', 'read_files']});
  let parentTurn = 0;
  let childTurn = 0;
  let parentTodoUpdates = 0;
  const processRecords = [];
  const {estimateRecordsTokens} = require('../../src/agent/context/context-compaction');
  const decisions = [];
  const observation = {...disabledObservation, compactionDecided({scope, decision}) {
    if (scope.conversationKind === 'subagent') decisions.push(decision);
  }};
  let suffixCost;
  // Worker 候选段需要探测真实 cwd；不存在的目录会被判为无法映射执行目录。
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-worker-todo-'));

  try {
    await withPatchedAgents(cwd, (kind, registry) => ({
    async runTurn(records) {
      if (kind === 'primary') {
        for (const name of ['apply_patch', 'edit_file', 'create_todos', 'complete_todo', 'read_files']) {
          assert.equal(registry.getHandler(name), undefined);
        }
        parentTurn += 1;
        if (parentTurn === 1) {
          return {draft: '', toolCalls: [{callId: 'worker-outer', toolName: 'run_subagent', argumentsText: '{"agent":"worker","task":"implement isolated task"}'}]};
        }
        assert.ok(records.some((record) => record.role === 'tool_result' && record.toolCallId === 'worker-outer' && record.ok));
        return {draft: 'parent done', toolCalls: []};
      }

      childTurn += 1;
      const names = new Set(registry.listDefinitions().map((definition) => definition.name));
      assert.deepEqual(names, new Set([
        'apply_patch', 'ask_user_questions', 'complete_todo', 'create_todos', 'glob', 'grep',
        'read_files', 'run_bash_command', 'use_skill', 'web_fetch', 'web_search'
      ]));
      assert.ok(registry.getHandler('apply_patch'));
      assert.equal(registry.getHandler('edit_file'), undefined);
      assert.equal(registry.getHandler('run_subagent'), undefined);
      if (childTurn === 1) {
        assert.match(records[0].text, /Worker Subagent/u);
        assert.doesNotMatch(records[0].text, /parent todo/u);
        return {draft: '', usageInputTokens: 1000, toolCalls: [{callId: 'worker-todos', toolName: 'create_todos', argumentsText: '{"items":["local worker todo"]}'}]};
      }
      if (childTurn === 2) {
        assert.ok(records.some((record) => record.text.includes('[todo_1] local worker todo')));
        suffixCost = estimateRecordsTokens(records.slice(-1));
        assert.equal(decisions[1].estimated, 1000 + estimateRecordsTokens(records.slice(2)));
        return {draft: '', usageInputTokens: 1500, toolCalls: [{callId: 'worker-complete', toolName: 'complete_todo', argumentsText: '{"ids":["todo_1"]}'}]};
      }
      if (childTurn === 3) {
        assert.equal(records.some((record) => record.text.includes('[todo_1] local worker todo') && record.text.includes('## Todos')), false);
        assert.equal(decisions[2].estimated, 1500 - suffixCost + estimateRecordsTokens(records.slice(4)));
        return {draft: '', toolCalls: [{callId: 'forged-edit', toolName: 'edit_file', argumentsText: '{"path":"forged.txt","old_string":"before","new_string":"after"}'}]};
      }
      if (childTurn === 4) {
        const edit = records.find((record) => record.role === 'tool_result' && record.toolCallId === 'forged-edit');
        assert.equal(edit.toolName, 'edit_file');
        assert.equal(edit.ok, false);
        assert.match(edit.text, /Unknown tool: edit_file/u);
        return {draft: '', toolCalls: [{callId: 'nested', toolName: 'run_subagent', argumentsText: '{"agent":"worker","task":"nested"}'}]};
      }
      const nested = records.find((record) => record.role === 'tool_result' && record.toolCallId === 'nested');
      assert.equal(nested.ok, false);
      assert.match(nested.text, /Unknown tool: run_subagent/u);
      return {draft: 'worker done', toolCalls: []};
    }
    }), async () => {
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot}, undefined, observation);
      assert.equal(await runAgent({
        records: [{role: 'user', text: 'delegate worker'}],
        todoState: {updatedAt: 'now', items: [{id: 'parent', text: 'parent todo', status: 'open'}]},
        userConfigSnapshot: snapshot
      }, {
        onSubagentRecords(records) { processRecords.push(...records); },
        onTodoStateChange() { parentTodoUpdates += 1; },
        onToolApprovalRequest() { assert.fail('Unregistered Worker tools must not request approval'); }
      }), 'parent done');
    });
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }

  assert.equal(parentTodoUpdates, 0);
  assert.equal(childTurn, 5);
  assert.deepEqual(processRecords.filter((record) => record.event.kind === 'tool_call').map((record) => record.event.toolName), [
    'create_todos', 'complete_todo', 'edit_file', 'run_subagent'
  ]);
});

test('explorer reads MCP resources without receiving mcp__ tools or approval prompts', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-explorer-resources-'));
  const snapshot = createConfigSnapshot();
  let parentTurn = 0;
  let childTurn = 0;
  let approvals = 0;
  const resourceCalls = [];
  const manager = {
    listTools() {
      return [{serverName: 'docs', toolName: 'search', namespacedName: 'mcp__docs__search', readOnly: false, description: 'Search docs', inputSchema: {type: 'object'}}];
    },
    listReadonlyToolNames() {
      return new Set();
    },
    listResources() {
      return [{serverName: 'docs', uri: 'file:///guide.md', name: 'guide'}];
    },
    listResourceTemplates() {
      return [];
    },
    listServerNames() {
      return ['docs'];
    },
    async readResource(serverName, uri) {
      resourceCalls.push({serverName, uri});
      return {contents: [{uri, text: 'explorer resource body'}]};
    },
    async callTool() {
      throw new Error('MCP tools must stay unavailable to explorer');
    }
  };

  try {
    await withPatchedAgents(cwd, (kind, registry) => ({
      async runTurn(records) {
        if (kind === 'primary') {
          parentTurn += 1;
          return parentTurn === 1
            ? {draft: '', toolCalls: [{callId: 'outer-resource', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'explorer', task: 'read the shared guide'})}]}
            : {draft: 'parent done', toolCalls: []};
        }

        childTurn += 1;
        const names = registry.listDefinitions().map(({name}) => name);
        assert.equal(names.includes('list_mcp_resources'), true);
        assert.equal(names.includes('read_mcp_resource'), true);
        assert.equal(names.some((name) => name.startsWith('mcp__')), false);

        if (childTurn === 1) {
          return {draft: '', toolCalls: [{callId: 'inner-resource', toolName: 'read_mcp_resource', argumentsText: JSON.stringify({server: 'docs', uri: 'file:///guide.md'})}]};
        }

        assert.match(records.find((record) => record.role === 'tool_result' && record.toolCallId === 'inner-resource').text, /explorer resource body/u);
        return {draft: 'guide read', toolCalls: []};
      }
    }), async () => {
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot}, manager);
      assert.equal(await runAgent({records: [{role: 'user', text: 'delegate'}], userConfigSnapshot: snapshot}, {
        onToolApprovalRequest() {
          approvals += 1;
          return {kind: 'deny', message: 'unexpected approval'};
        }
      }), 'parent done');
    });

    // 资源读取是只读观察:explorer 不拿到 mcp__ 工具,也不产生任何审批请求。
    assert.equal(approvals, 0);
    assert.deepEqual(resourceCalls, [{serverName: 'docs', uri: 'file:///guide.md'}]);
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('explorer runtime supports local reads alongside an empty MCP resource catalog', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-explorer-empty-resources-'));
  const snapshot = createConfigSnapshot();
  let parentTurn = 0;
  let childTurn = 0;
  const manager = {
    listTools() { return []; },
    listReadonlyToolNames() { return new Set(); },
    listResources() { return []; },
    listResourceTemplates() { return []; },
    listServerNames() { return ['docs']; }
  };

  try {
    fs.writeFileSync(path.join(cwd, 'evidence.txt'), 'local evidence without MCP resources\n', 'utf8');
    await withPatchedAgents(cwd, (kind, registry) => ({
      async runTurn(records) {
        if (kind === 'primary') {
          parentTurn += 1;
          if (parentTurn === 1) {
            return {draft: '', toolCalls: [{callId: 'outer-local', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'explorer', task: 'review local evidence.txt without modifying it'})}]};
          }
          const result = records.find((record) => record.role === 'tool_result' && record.toolCallId === 'outer-local');
          assert.equal(result.ok, true);
          assert.match(result.text, /local evidence without MCP resources/u);
          return {draft: 'parent done', toolCalls: []};
        }

        childTurn += 1;
        const names = new Set(registry.listDefinitions().map(({name}) => name));
        for (const name of ['glob', 'grep', 'read_files', 'list_mcp_resources', 'read_mcp_resource']) {
          assert.equal(names.has(name), true);
        }
        assert.equal([...names].some((name) => name.startsWith('mcp__')), false);

        // 模拟 provider 输出只验证工具执行通路，不代表真实模型会选择相同的调用顺序。
        if (childTurn === 1) {
          return {draft: '', toolCalls: [{callId: 'inner-list', toolName: 'list_mcp_resources', argumentsText: '{"server":null}'}]};
        }
        if (childTurn === 2) {
          const result = records.find((record) => record.role === 'tool_result' && record.toolCallId === 'inner-list');
          assert.equal(result.ok, true);
          assert.match(result.text, /no MCP resources available/u);
          return {draft: '', toolCalls: [{callId: 'inner-local', toolName: 'read_files', argumentsText: JSON.stringify({files: [{path: 'evidence.txt'}]})}]};
        }

        const result = records.find((record) => record.role === 'tool_result' && record.toolCallId === 'inner-local');
        assert.equal(result.ok, true);
        assert.match(result.text, /local evidence without MCP resources/u);
        return {draft: 'Read evidence.txt: local evidence without MCP resources.', toolCalls: []};
      }
    }), async () => {
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot}, manager);
      assert.equal(await runAgent({records: [{role: 'user', text: 'delegate local review'}], userConfigSnapshot: snapshot}, {
        onToolApprovalRequest() {
          assert.fail('Read-only local and MCP resource tools must not request approval');
        }
      }), 'parent done');
    });
    assert.equal(childTurn, 3);
    assert.equal(fs.readFileSync(path.join(cwd, 'evidence.txt'), 'utf8'), 'local evidence without MCP resources\n');
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('Worker reuses initialized MCP tools without owning the manager lifecycle', async () => {
  const snapshot = createConfigSnapshot();
  let parentTurn = 0;
  let childTurn = 0;
  let calls = 0;
  let closes = 0;
  let approval;
  const manager = {
    listTools() {
      return [{serverName: 'docs', toolName: 'write', namespacedName: 'mcp__docs__write', description: 'write docs', inputSchema: {type: 'object'}}];
    },
    listReadonlyToolNames() {
      return new Set(this.listTools().filter((tool) => tool.readOnly).map((tool) => tool.namespacedName));
    },
    listServerNames() {
      return ['docs'];
    },
    getToolReference(name) {
      return name === 'mcp__docs__write' ? this.listTools()[0] : null;
    },
    async callTool(serverName, toolName, args) {
      calls += 1;
      assert.deepEqual({serverName, toolName, args}, {serverName: 'docs', toolName: 'write', args: {id: 1}});
      return {content: [{type: 'text', text: 'mcp wrote docs'}]};
    },
    async close() { closes += 1; }
  };

  // Worker 候选段需要探测真实 cwd；不存在的目录会被判为无法映射执行目录。
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-worker-mcp-'));
  await withPatchedAgents(cwd, (kind, registry) => ({
    async runTurn(records) {
      if (kind === 'primary') {
        parentTurn += 1;
        return parentTurn === 1
          ? {draft: '', toolCalls: [{callId: 'worker-mcp', toolName: 'run_subagent', argumentsText: '{"agent":"worker","task":"write docs"}'}]}
          : {draft: 'parent done', toolCalls: []};
      }
      childTurn += 1;
      assert.ok(registry.getHandler('mcp__docs__write'));
      assert.equal(registry.getHandler('run_subagent'), undefined);
      if (childTurn === 1) {
        return {draft: '', toolCalls: [{callId: 'inner-mcp', toolName: 'mcp__docs__write', argumentsText: '{"id":1}'}]};
      }
      assert.match(records.find((record) => record.role === 'tool_result' && record.toolCallId === 'inner-mcp').text, /mcp wrote docs/u);
      return {draft: 'worker mcp done', toolCalls: []};
    }
  }), async () => {
    const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot}, manager);
    assert.equal(await runAgent({records: [{role: 'user', text: 'delegate'}], userConfigSnapshot: snapshot}, {
      onToolApprovalRequest(_call, request) {
        approval = request;
        return {kind: 'allow_once'};
      }
    }), 'parent done');
  });

  assert.equal(calls, 1);
  assert.equal(closes, 0);
  assert.equal(approval.origin.agentName, 'worker');
  assert.equal(approval.previewTitle, 'mcp tool');
  fs.rmSync(cwd, {recursive: true, force: true});
});

test('normal Worker uses shared approval callbacks with Worker origin', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-worker-approval-'));
  const snapshot = createConfigSnapshot();
  const delegatedTask = `write approved file ${'x'.repeat(2_500)} task-tail`;
  let parentTurn = 0;
  let childTurn = 0;
  let approval;
  let invalidations = 0;
  let untracked = 0;
  try {
    await withPatchedAgents(cwd, (kind) => ({
      async runTurn(records) {
        if (kind === 'primary') {
          parentTurn += 1;
          return parentTurn === 1
            ? {draft: '', toolCalls: [{callId: 'worker-write', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'worker', task: delegatedTask})}]}
            : {draft: 'parent done', toolCalls: []};
        }
        childTurn += 1;
        if (childTurn === 1) {
          return {draft: '', toolCalls: [{callId: 'inner-write', toolName: 'run_bash_command', argumentsText: '{"command":"printf worker > approved.txt"}'}]};
        }
        assert.equal(records.find((record) => record.role === 'tool_result' && record.toolCallId === 'inner-write').ok, true);
        return {draft: 'worker wrote file', toolCalls: []};
      }
    }), async () => {
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot});
      await runAgent({records: [{role: 'user', text: 'delegate'}], userConfigSnapshot: snapshot}, {
        changeRecorder: {
          captureFileBefore() {},
          captureFileAfter() {},
          invalidate() { invalidations += 1; },
          markUntracked() { untracked += 1; }
        },
        onToolApprovalRequest(_call, request) {
          approval = request;
          return {kind: 'allow_once'};
        }
      });
    });
    assert.equal(fs.readFileSync(path.join(cwd, 'approved.txt'), 'utf8'), 'worker');
    assert.equal(approval.origin.agentName, 'worker');
    assert.equal(approval.origin.task, delegatedTask);
    assert.equal(invalidations, 0);
    assert.equal(untracked, 1);
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('Worker plan and headless policies match the parent general-purpose boundary', async () => {
  for (const scenario of [
    {name: 'plan', interactionMode: 'plan', executionMode: {kind: 'interactive'}, expectedOk: false},
    {name: 'deny', interactionMode: 'normal', executionMode: {kind: 'headless', approvalPolicy: 'deny'}, expectedOk: false},
    {name: 'full', interactionMode: 'normal', executionMode: {kind: 'headless', approvalPolicy: 'full-access'}, expectedOk: true}
  ]) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), `echo-worker-${scenario.name}-`));
    const snapshot = createConfigSnapshot();
    let parentTurn = 0;
    let childTurn = 0;
    try {
      await withPatchedAgents(cwd, (kind) => ({
        async runTurn(records) {
          if (kind === 'primary') {
            parentTurn += 1;
            return parentTurn === 1
              ? {draft: '', toolCalls: [{callId: `outer-${scenario.name}`, toolName: 'run_subagent', argumentsText: `{"agent":"worker","task":"${scenario.name} write"}`}]}
              : {draft: 'parent done', toolCalls: []};
          }
          childTurn += 1;
          if (childTurn === 1) {
            return {draft: '', toolCalls: [{callId: `inner-${scenario.name}`, toolName: 'run_bash_command', argumentsText: `{"command":"printf ${scenario.name} > result.txt"}`}]};
          }
          assert.equal(records.find((record) => record.role === 'tool_result' && record.toolCallId === `inner-${scenario.name}`).ok, scenario.expectedOk);
          return {draft: 'worker policy done', toolCalls: []};
        }
      }), async () => {
        const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot});
        await runAgent({
          records: [{role: 'user', text: 'delegate'}], interactionMode: scenario.interactionMode,
          executionMode: scenario.executionMode, userConfigSnapshot: snapshot
        }, {onToolApprovalRequest() { throw new Error('headless/plan must not request interactive approval'); }});
      });
      assert.equal(fs.existsSync(path.join(cwd, 'result.txt')), scenario.expectedOk);
    } finally {
      fs.rmSync(cwd, {recursive: true, force: true});
    }
  }
});

test('plan Worker inherits the parent read-only sandbox tightening for bash', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-worker-plan-sandbox-'));
  const snapshot = createConfigSnapshot();
  let parentTurn = 0;
  let childTurn = 0;
  let approvals = 0;
  try {
    // 父运行在 plan 下派生 read-only 收紧;Worker 的越界 Bash 由继承的同一边界直接执行,不进入审批。
    await withPatchedSandboxEffectiveness(true, () => withPatchedAgents(cwd, (kind) => ({
      async runTurn() {
        if (kind === 'primary') {
          parentTurn += 1;
          return parentTurn === 1
            ? {draft: '', toolCalls: [{callId: 'outer-plan-sandbox', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'worker', task: 'inspect workspace'})}]}
            : {draft: 'parent done', toolCalls: []};
        }
        childTurn += 1;
        return childTurn === 1
          ? {draft: '', toolCalls: [{callId: 'inner-plan-sandbox', toolName: 'run_bash_command', argumentsText: JSON.stringify({command: 'printf worker > worker-sandboxed.txt'})}]}
          : {draft: 'worker done', toolCalls: []};
      }
    }), async (preparations) => {
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot});
      await runAgent({
        records: [{role: 'user', text: 'delegate'}], interactionMode: 'plan', userConfigSnapshot: snapshot
      }, {onToolApprovalRequest() { approvals += 1; return {kind: 'allow_once'}; }});

      assert.deepEqual(preparations.map((entry) => entry.options.sandboxModeOverride), ['read-only', 'read-only']);
    }));
    assert.equal(approvals, 0);
    assert.equal(fs.readFileSync(path.join(cwd, 'worker-sandboxed.txt'), 'utf8'), 'worker');
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('headless custom catalog uses the public runtime path and preserves readonly and general approval boundaries', async () => {
  for (const scenario of [
    {agent: 'readonly-shell', policy: 'full-access', expectedOk: false},
    {agent: 'general-shell', policy: 'deny', expectedOk: false},
    {agent: 'general-shell', policy: 'full-access', expectedOk: true}
  ]) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), `echo-custom-headless-${scenario.policy}-`));
    writeCustomAgent(cwd, 'readonly-shell', {tools: ['run_bash_command']});
    writeCustomAgent(cwd, 'general-shell', {capability: 'general', tools: ['run_bash_command']});
    const snapshot = createConfigSnapshot();
    let parentTurn = 0;
    let childTurn = 0;
    try {
      await withPatchedAgents(cwd, (kind) => ({
        async runTurn(records) {
          if (kind === 'primary') {
            parentTurn += 1;
            return parentTurn === 1
              ? {draft: '', toolCalls: [{callId: 'outer-headless', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: scenario.agent, task: 'run unknown readonly bash'})}]}
              : {draft: 'parent done', toolCalls: []};
          }
          childTurn += 1;
          if (childTurn === 1) {
            return {draft: '', toolCalls: [{callId: 'inner-headless', toolName: 'run_bash_command', argumentsText: '{"command":"printf custom > result.txt"}'}]};
          }
          const result = records.find((record) => record.role === 'tool_result' && record.toolCallId === 'inner-headless');
          assert.equal(result.ok, scenario.expectedOk);
          return {draft: 'child done', toolCalls: []};
        }
      }), async () => {
        const runAgent = createAgentLoopRuntime(cwd, {capture: () => snapshot});
        assert.equal(await runAgent({
          records: [{role: 'user', text: 'delegate'}],
          executionMode: {kind: 'headless', approvalPolicy: scenario.policy},
          userConfigSnapshot: snapshot
        }), 'parent done');
      });
      assert.equal(fs.existsSync(path.join(cwd, 'result.txt')), scenario.expectedOk);
    } finally {
      fs.rmSync(cwd, {recursive: true, force: true});
    }
  }
});

test('custom runtime failure and cancellation labels use the shared safe display name', async () => {
  for (const scenario of [
    {name: 'security-reviewer', error: new Error('provider failed'), expected: /Security reviewer failed/u},
    {name: 'security-reviewer', error: new AgentAbortError(), expected: /Security reviewer cancelled\./u}
  ]) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-custom-terminal-label-'));
    const snapshot = createConfigSnapshot();
    writeCustomAgent(cwd, scenario.name);
    let parentTurn = 0;
    const toolResults = [];
    try {
      await withPatchedAgents(cwd, (kind) => ({
        async runTurn() {
          if (kind === 'subagent') {
            throw scenario.error;
          }
          parentTurn += 1;
          return parentTurn === 1
            ? {draft: '', toolCalls: [{callId: 'outer-terminal', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: scenario.name, task: 'fail safely'})}]}
            : {draft: 'parent done', toolCalls: []};
        }
      }), async () => {
        const runAgent = createAgentLoopRuntime(cwd, {capture: () => snapshot});
        await runAgent({records: [{role: 'user', text: 'delegate'}], userConfigSnapshot: snapshot}, {
          onToolResult(result) { toolResults.push(result); }
        });
      });
      assert.match(toolResults[0].text, scenario.expected);
    } finally {
      fs.rmSync(cwd, {recursive: true, force: true});
    }
  }
});

test('Worker asks through the run-aware callback while headless returns cancellation', async () => {
  for (const headless of [false, true]) {
    const snapshot = createConfigSnapshot();
    let parentTurn = 0;
    let childTurn = 0;
    let questions = 0;
    const activities = [];
    const records = [];
    // Worker 候选段需要探测真实 cwd；每轮使用独立临时目录避免并行冲突。
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), `echo-worker-question-${headless}-`));
    await withPatchedAgents(cwd, (kind) => ({
      async runTurn(providerRecords) {
        if (kind === 'primary') {
          parentTurn += 1;
          return parentTurn === 1
            ? {draft: '', toolCalls: [{callId: 'outer-question', toolName: 'run_subagent', argumentsText: '{"agent":"worker","task":"ask when necessary"}'}]}
            : {draft: 'parent done', toolCalls: []};
        }
        childTurn += 1;
        if (childTurn === 1) {
          return {draft: '', toolCalls: [{callId: 'inner-question', toolName: 'ask_user_questions', argumentsText: '{"questions":[{"question":"Choose?","options":[{"label":"A"},{"label":"B"}]}]}'}]};
        }
        const result = providerRecords.find((record) => record.role === 'tool_result' && record.toolCallId === 'inner-question');
        assert.equal(result.ok, !headless);
        assert.match(result.text, headless ? /cancelled/u : /"selected":"A"/u);
        return {draft: 'worker question done', toolCalls: []};
      }
    }), async () => {
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot});
      await runAgent({
        records: [{role: 'user', text: 'delegate'}], userConfigSnapshot: snapshot,
        ...(headless ? {executionMode: {kind: 'headless', approvalPolicy: 'deny'}} : {})
      }, {
        onSubagentActivity(activity) { if (activity) activities.push(activity); },
        onSubagentRecords(batch) { records.push(...batch); },
        onSubagentUserQuestionRequest(metadata, call, request) {
          questions += 1;
          assert.equal(metadata.agentName, 'worker');
          return createAskUserQuestionsSuccessResult(call, [{question: request.questions[0].question, selectedOption: request.questions[0].options[0]}]);
        }
      });
    });
    assert.equal(questions, headless ? 0 : 1);
    assert.equal(activities.some((activity) => activity.phase === 'waiting_question'), !headless);
    assert.equal(records.some((record) => record.event.kind === 'tool_result' && record.event.toolName === 'ask_user_questions'), true);
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('subagent port publishes the resolved model facts in the start record and hands them to the child loop', async () => {
  const snapshot = createConfigSnapshot();
  const records = [];
  const childInputs = [];
  const port = createSubagentToolPort({
    callbacks: {},
    configSnapshot: snapshot,
    createRuntime(_inherited, definition) {
      assert.equal(definition.name, 'worker');
      return async (input) => {
        childInputs.push(input);
        return 'done';
      };
    },
    cwd: '/tmp/echo-subagent-model-info',
    executionMode: {kind: 'headless', approvalPolicy: 'deny'},
    interactionMode: 'normal',
    getInheritedContext() { return {}; },
    observation: disabledObservation,
    publishRecords(batch) { records.push(...batch); }
  });

  const result = await port.run('worker', 'inspect docs', {
    callId: 'outer-model-info', toolName: 'run_subagent',
    argumentsText: '{"agent":"worker","task":"inspect docs"}'
  });

  assert.equal(result.ok, true);
  assert.equal(result.text, 'done');
  assert.deepEqual(records.map((record) => record.event.kind), ['start', 'completed']);
  // start record 携带解析后的实际模型与 effort
  assert.equal(records[0].event.model, 'parent-model');
  assert.equal(records[0].event.reasoningEffort, 'low');
  // 子 loop 复用预解析配置，窗口展示与实际请求使用同一份结果
  assert.equal(childInputs[0].resolvedLlmConfig.model, 'parent-model');
  assert.equal(childInputs[0].resolvedLlmConfig.reasoningEffort, 'low');
});

test('schema-only subagent port projects the same run_subagent definition as the execution port', async () => {
  const snapshot = createConfigSnapshot();
  const cwd = '/tmp/echo-subagent-schema-port';
  const runtimePort = createSubagentToolPort({
    callbacks: {},
    configSnapshot: snapshot,
    createRuntime() {
      throw new Error('schema-only comparison must not start a subagent');
    },
    cwd,
    executionMode: {kind: 'interactive'},
    interactionMode: 'normal',
    getInheritedContext() { return {}; },
    observation: disabledObservation,
    publishRecords() {}
  });
  const schemaPort = createSubagentSchemaPort({configSnapshot: snapshot, cwd});

  // 同一 cwd 与 snapshot 下，schema-only 端口的目录投影与运行端口逐条一致。
  assert.deepEqual(schemaPort.listDefinitions(), runtimePort.listDefinitions());
  assert.deepEqual(
    createDefaultToolRegistry(TEST_CONFIG, cwd, undefined, {subagentPort: schemaPort}).getHandler('run_subagent').definition,
    createDefaultToolRegistry(TEST_CONFIG, cwd, undefined, {subagentPort: runtimePort}).getHandler('run_subagent').definition
  );

  // schema-only 端口不承载执行；调用方（手动压缩）只投影定义，这里只锁定失败形态。
  const result = await schemaPort.run('explorer', 'inspect', {
    callId: 'schema-only-probe',
    toolName: 'run_subagent',
    argumentsText: '{"agent":"explorer","task":"inspect"}'
  });
  assert.equal(result.ok, false);
  assert.match(result.text, /unavailable/u);
});

test('global false rejects project policy targets before runtime, model resolution, activity or approval even in full-access', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-subagent-enablement-boundary-'));
  const originalHomedir = os.homedir;
  const home = path.join(cwd, 'home');
  fs.mkdirSync(path.join(home, '.echo'), {recursive: true});
  fs.mkdirSync(path.join(cwd, '.echo'));
  writeCustomAgent(cwd, 'reviewer');
  fs.writeFileSync(path.join(home, '.echo', 'agents.settings.json'), JSON.stringify({
    schemaVersion: 3, enabled: {worker: false, reviewer: false}, overrides: {}
  }));
  fs.writeFileSync(path.join(cwd, '.echo', 'agents.settings.json'), JSON.stringify({
    schemaVersion: 2, overrides: {worker: {effort: 'high'}}
  }));
  const effects = [];
  try {
    os.homedir = () => home;
    for (const executionMode of [{kind: 'interactive'}, {kind: 'headless', approvalPolicy: 'deny'}, {kind: 'headless', approvalPolicy: 'full-access'}]) {
      const port = createSubagentToolPort({
        callbacks: {
          onSubagentActivity() { effects.push('activity'); },
          onToolApprovalRequest() { effects.push('approval'); return {kind: 'approve'}; }
        },
        configSnapshot: createConfigSnapshot({onStrictResolve() { effects.push('resolve'); }}),
        createRuntime() { effects.push('runtime'); throw new Error('must not create a disabled runtime'); },
        cwd,
        executionMode,
        interactionMode: 'normal',
        getInheritedContext() { effects.push('context'); return {}; },
        observation: disabledObservation,
        publishRecords() { effects.push('records'); }
      });
      assert.deepEqual(port.listDefinitions().map(({name}) => name), ['explorer']);
      const registry = createDefaultToolRegistry(TEST_CONFIG, cwd, undefined, {executionMode, subagentPort: port});
      assert.deepEqual(registry.getHandler('run_subagent').definition.parameters.properties.agent.enum, ['explorer']);
      for (const agent of ['worker', 'reviewer']) {
        const call = {callId: `disabled-${agent}`, toolName: 'run_subagent', argumentsText: JSON.stringify({agent, task: 'work'})};
        assert.equal((await port.run(agent, 'work', call)).ok, false);
        const forged = await createToolExecutor(registry).execute(call);
        assert.equal(forged.ok, false);
        assert.equal(forged.callId, call.callId);
        assert.equal(forged.toolName, call.toolName);
        assert.equal(forged.details.kind, 'generic');
      }
      assert.deepEqual(effects, []);
    }
  } finally {
    os.homedir = originalHomedir;
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('runtime and schema-only registries omit delegation for empty or invalid settings catalogs', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-subagent-empty-schema-'));
  const originalHomedir = os.homedir;
  const home = path.join(cwd, 'home');
  fs.mkdirSync(path.join(home, '.echo'), {recursive: true});
  os.homedir = () => home;
  writeCustomAgent(cwd, 'reviewer');
  const filePath = path.join(home, '.echo', 'agents.settings.json');
  const snapshot = createConfigSnapshot();
  try {
    for (const content of [
      JSON.stringify({schemaVersion: 3, enabled: {explorer: false, worker: false, reviewer: false}, overrides: {}}),
      '{BROKEN_SECRET'
    ]) {
      fs.writeFileSync(filePath, content);
      const runtimePort = createSubagentToolPort({
        callbacks: {}, configSnapshot: snapshot,
        createRuntime() { assert.fail('empty catalog must not create child runtime'); },
        cwd, executionMode: {kind: 'headless', approvalPolicy: 'full-access'}, interactionMode: 'normal',
        getInheritedContext() { assert.fail('empty catalog must not read inherited context'); },
        observation: disabledObservation,
        publishRecords() { assert.fail('empty catalog must not publish start'); }
      });
      const schemaPort = createSubagentSchemaPort({configSnapshot: snapshot, cwd});
      for (const subagentPort of [runtimePort, schemaPort]) {
        assert.deepEqual(subagentPort.listDefinitions(), []);
        const registry = createDefaultToolRegistry(TEST_CONFIG, cwd, undefined, {subagentPort});
        assert.equal(registry.getHandler('run_subagent'), undefined);
        assert.equal(registry.listDefinitions().some(({name}) => name === 'run_subagent'), false);
        assert.ok(registry.getHandler('read_files'));
        const call = {callId: 'empty-catalog', toolName: 'run_subagent', argumentsText: '{"agent":"worker","task":"work"}'};
        const result = await createToolExecutor(registry).execute(call);
        assert.equal(result.ok, false);
        assert.equal(result.callId, call.callId);
        assert.equal(result.toolName, call.toolName);
        assert.match(result.text, /Unknown tool: run_subagent/);
      }
      assert.equal((await runtimePort.run('worker', 'work', {callId: 'direct', toolName: 'run_subagent'})).ok, false);
    }
  } finally {
    os.homedir = originalHomedir;
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('external enablement edits affect only the next port and do not cancel active or later current-port delegates', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-subagent-enablement-freeze-'));
  const originalHomedir = os.homedir;
  const home = path.join(cwd, 'home');
  fs.mkdirSync(path.join(home, '.echo'), {recursive: true});
  os.homedir = () => home;
  const filePath = path.join(home, '.echo', 'agents.settings.json');
  fs.writeFileSync(filePath, JSON.stringify({schemaVersion: 3, enabled: {worker: true}, overrides: {}}));
  const started = createDeferred();
  const finish = createDeferred();
  const runs = [];
  const events = [];
  const options = {
    callbacks: {}, configSnapshot: createConfigSnapshot(), cwd,
    executionMode: {kind: 'headless', approvalPolicy: 'deny'}, interactionMode: 'normal',
    getInheritedContext() { return {}; }, observation: disabledObservation,
    createRuntime(_context, definition) {
      return async () => {
        runs.push(definition.name);
        started.resolve();
        await finish.promise;
        return 'finished';
      };
    },
    publishRecords(records) { events.push(...records); }
  };
  try {
    const port = createSubagentToolPort(options);
    const call = {callId: 'active-worker', toolName: 'run_subagent', argumentsText: '{"agent":"worker","task":"work"}'};
    const pending = port.run('worker', 'work', call);
    await started.promise;
    fs.writeFileSync(filePath, JSON.stringify({schemaVersion: 3, enabled: {worker: false}, overrides: {}}));
    const next = createSubagentToolPort(options);
    assert.equal(next.listDefinitions().some(({name}) => name === 'worker'), false);
    assert.equal((await next.run('worker', 'work', call)).ok, false);
    finish.resolve();
    assert.deepEqual(await pending, {ok: true, text: 'finished'});
    assert.deepEqual(await port.run('worker', 'again', {...call, callId: 'later-worker'}), {ok: true, text: 'finished'});
    assert.deepEqual(runs, ['worker', 'worker']);
    assert.deepEqual(events.map(({event}) => event.kind), ['start', 'completed', 'start', 'completed']);
    assert.equal(port.listDefinitions().some(({name}) => name === 'worker'), true);
  } finally {
    finish.resolve();
    os.homedir = originalHomedir;
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('main tool disablement still rejects delegation when agents default to enabled', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-subagent-enablement-main-disabled-'));
  fs.mkdirSync(path.join(cwd, '.echo'));
  fs.writeFileSync(path.join(cwd, '.echo', 'agents.settings.json'), JSON.stringify({
    schemaVersion: 2, overrides: {}
  }));
  const snapshot = createConfigSnapshot({disabledTools: ['run_subagent']});
  let turn = 0;
  try {
    await withPatchedAgents(cwd, (kind, registry) => ({
      async runTurn(records) {
        assert.equal(kind, 'primary');
        assert.equal(registry.getHandler('run_subagent'), undefined);
        turn += 1;
        if (turn === 1) {
          return {draft: '', toolCalls: [{callId: 'main-disabled', toolName: 'run_subagent', argumentsText: '{"agent":"worker","task":"work"}'}]};
        }
        const result = records.find((record) => record.role === 'tool_result' && record.toolCallId === 'main-disabled');
        assert.equal(result.ok, false);
        assert.match(result.text, /Unknown tool: run_subagent/);
        return {draft: 'primary continued', toolCalls: []};
      }
    }), async (preparations) => {
      const run = createAgentLoopRuntime(cwd, {capture: () => snapshot});
      assert.equal(await run({
        records: [{role: 'user', text: 'delegate'}], userConfigSnapshot: snapshot,
        executionMode: {kind: 'headless', approvalPolicy: 'full-access'}
      }), 'primary continued');
      assert.deepEqual(preparations.map(({kind}) => kind), ['primary']);
    });
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('readonly run delegates only to readonly subagents and lets the child inherit the sandbox override', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-subagent-readonly-run-'));
  const outerResults = [];
  let parentTurn = 0;

  try {
    await withPatchedAgents(cwd, (kind) => ({
      async runTurn() {
        if (kind === 'primary') {
          parentTurn += 1;
          if (parentTurn === 1) {
            return {
              draft: '',
              toolCalls: [
                {callId: 'outer-explorer', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'explorer', task: 'inspect'})},
                {callId: 'outer-worker', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'worker', task: 'edit code'})}
              ]
            };
          }
          return {draft: 'parent continued', toolCalls: []};
        }
        return {draft: 'child report', toolCalls: []};
      }
    }), async (preparations) => {
      const snapshot = createConfigSnapshot();
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot});
      const result = await runAgent({
        records: [{role: 'user', text: 'review this diff'}],
        userConfigSnapshot: snapshot,
        toolPolicy: 'readonly',
        sandboxModeOverride: 'read-only'
      }, {
        onToolResult(toolResult) {
          outerResults.push(toolResult);
        }
      });

      assert.equal(result, 'parent continued');
      const allowed = outerResults.find((toolResult) => toolResult.callId === 'outer-explorer');
      assert.equal(allowed.ok, true);
      assert.equal(allowed.text, 'child report');
      // general_purpose 目标在只读运行中被拒绝,且不产生子运行
      const denied = outerResults.find((toolResult) => toolResult.callId === 'outer-worker');
      assert.equal(denied.ok, false);
      assert.match(denied.text, /read-only subagents/);
      // 父 run 与子运行使用同一沙箱收紧
      assert.equal(preparations.find((entry) => entry.kind === 'primary').options.sandboxModeOverride, 'read-only');
      assert.equal(preparations.find((entry) => entry.kind === 'subagent').options.sandboxModeOverride, 'read-only');
    });
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('readonly run makes readonly subagent unknown bash fail closed without an approval path', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-subagent-readonly-fail-closed-'));
  const snapshot = createConfigSnapshot();
  let childTurn = 0;
  let approvalRequests = 0;

  try {
    await withPatchedAgents(cwd, (kind) => ({
      async runTurn(records) {
        if (kind === 'primary') {
          const outerResult = records.find((record) => record.role === 'tool_result' && record.toolName === 'run_subagent');
          return outerResult
            ? {draft: 'parent done', toolCalls: []}
            : {draft: '', toolCalls: [{callId: 'outer_bash', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'explorer', task: 'inspect with script'})}]};
        }

        childTurn += 1;
        if (childTurn === 1) {
          return {
            draft: '',
            toolCalls: [
              {callId: 'inner_unknown', toolName: 'run_bash_command', argumentsText: JSON.stringify({command: 'printf changed > should-not-exist.txt'})},
              {callId: 'inner_allowed', toolName: 'run_bash_command', argumentsText: JSON.stringify({command: 'echo readonly-allowed'})}
            ]
          };
        }
        // 父 run 为 readonly 时,未知 Bash 在子运行中直接 fail-closed,不进入人工审批。
        const denied = records.find((record) => record.role === 'tool_result' && record.toolCallId === 'inner_unknown');
        assert.equal(denied.ok, false);
        assert.match(denied.text, /only allows read-only tools/);
        // 严格只读 allowlist 内的命令照常放行并执行。
        const allowed = records.find((record) => record.role === 'tool_result' && record.toolCallId === 'inner_allowed');
        assert.equal(allowed.ok, true);
        assert.match(allowed.text, /readonly-allowed/);
        return {draft: 'Readonly inspection done.', toolCalls: []};
      }
    }), async () => {
      const runAgent = createTestAgentLoopRuntime(cwd, {capture: () => snapshot});
      await runAgent({
        records: [{role: 'user', text: 'review this diff'}],
        userConfigSnapshot: snapshot,
        toolPolicy: 'readonly'
      }, {
        onToolApprovalRequest() {
          approvalRequests += 1;
          return {kind: 'allow_once'};
        }
      });
    });

    assert.equal(approvalRequests, 0);
    assert.equal(fs.existsSync(path.join(cwd, 'should-not-exist.txt')), false);
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});
