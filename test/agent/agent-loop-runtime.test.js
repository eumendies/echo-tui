const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {createAgentLoopRuntime: createRuntime} = require('../../src/agent/loop-runtime/agent-loop-runtime');
const {assembleProviderRecords, buildProviderProjection} = require('../../src/agent/loop-runtime/shared');
const {createObservation} = require('../../src/observation/observation-projector');
const {UserConfigContext} = require('../../src/config/user-config-context');
const {createCompactionNoticeRecord} = require('../../src/agent/context/context-compaction');
const {getConversationImageBytes} = require('../../src/agent/context/conversation-image-budget');
const {formatAgentMemoryCatalogPrompt, formatUserMemoriesPrompt} = require('../../src/agent/context/memory-prompt');
const { createBuiltInSystemPrompt } = require('../../src/agent/context/system-prompt');
const agentSetupModule = require('../../src/agent/agent-setup');
const sandboxProviderModule = require('../../src/sandbox/provider');
const {createUserMemory, updateUserMemory} = require('../../src/memory/memory-store');
const {addAgentMemory, setAgentMemoryCatalogEnabled, updateAgentMemoryCatalog} = require('../../src/memory/agent-memory-store');
const {createToolRegistry} = require('../../src/tools/tool-registry');
const {createToolCallTranscriptRecord, createToolResultTranscriptRecord} = require('../../src/tools/tool-transcript-record');

const TEST_CWD = '/tmp/echo_tui';
const TEST_CONFIG = {
  agentType: 'fake',
  apiKey: '',
  model: 'fake',
  contextWindow: 128000,
  tools: {
    bash: {
      timeoutMs: 1000,
      maxOutputBytes: 1024
    },
    sandbox: {mode: 'off', network: false, extraWritablePaths: []}
  }
};

function buildProviderRecords({activeRecords, ...options}) {
  const {promptPrefix, suffix} = buildProviderProjection(options);
  return assembleProviderRecords(promptPrefix, activeRecords, suffix);
}

function createAgentLoopRuntime(cwd, mcpManager, hooks, debug, usageStore, configContext) {
  return createRuntime(cwd, configContext || new UserConfigContext(), mcpManager, createObservation(debug, hooks), usageStore);
}

async function withPatchedAgentRuntime(agentOrFactory, callback, config = TEST_CONFIG) {
  const originalPrepareAgent = agentSetupModule.prepareAgent;
  const preparations = [];

  agentSetupModule.prepareAgent = (options = {}) => {
    const resolvedConfig = typeof config === 'function'
      ? config({configSnapshot: options.configSnapshot, modelProfileId: options.modelProfileId, reasoningEffortOverride: options.reasoningEffortOverride})
      : config;
    const {registry} = originalPrepareAgent({...options, config: resolvedConfig});
    const agent = typeof agentOrFactory === 'function'
      ? agentOrFactory(resolvedConfig, registry)
      : agentOrFactory;

    preparations.push(options);
    return {agent, config: resolvedConfig, registry};
  };

  try {
    return await callback(preparations);
  } finally {
    agentSetupModule.prepareAgent = originalPrepareAgent;
  }
}

async function withPatchedAgentRegistry(agent, handlers, callback) {
  const originalPrepareAgent = agentSetupModule.prepareAgent;
  agentSetupModule.prepareAgent = () => ({agent, config: TEST_CONFIG, registry: createToolRegistry(handlers)});

  try {
    return await callback();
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

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return {promise, resolve, reject};
}

function createRuntimeSnapshot(revision, disabledTools = []) {
  return {
    revision,
    getMainAgentToolsConfig() { return {disabledTools}; },
    getAppSettings() {
      return {
        agentInstructionFileName: 'AGENTS.md',
        compactionThresholdRatio: revision === 1 ? 0.7 : 0.9,
        skillCatalogContextRatio: 0.02,
        toolApprovalMode: 'manual'
      };
    },
    getLlmModelConfigInfo() {
      return {kind: 'profiles', selectedModelId: 'parent', models: [{id: 'parent', provider: 'fake', model: 'fake'}]};
    },
    resolveLlmConfig() {
      throw new Error('patched prepareAgent should resolve this snapshot');
    },
    resolveLlmConfigForProfile() {
      throw new Error('not used');
    },
    resolveLlmConfigStrict() {
      throw new Error('not used');
    }
  };
}

function writeUserSkill(homeDir, name, description) {
  const skillDir = path.join(homeDir, '.echo', 'skills', name);
  fs.mkdirSync(skillDir, {recursive: true});
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n`, 'utf8');
}

async function withTemporaryMemoryHome(callback) {
  const originalHomedir = os.homedir;
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-agent-memory-'));
  os.homedir = () => homeDir;

  try {
    return await callback(homeDir);
  } finally {
    os.homedir = originalHomedir;
    fs.rmSync(homeDir, {recursive: true, force: true});
  }
}

function createHookRecorder() {
  const events = [];

  return {
    events,
    dispatcher: {
      emit(event, payload) {
        events.push({event, payload});
      },
      async flush() {}
    }
  };
}

function createDebugRecorder() {
  const events = [];

  return {
    events,
    context: {
      enabled: true,
      logPath: '/tmp/debug.jsonl',
      emit(event, payload) {
        events.push({event, payload});
      },
      close() {}
    }
  };
}

test('buildProviderRecords includes skill catalog without skill body', () => {
  const records = buildProviderRecords({
    activeRecords: [{ role: 'user', text: 'review this' }],
    cwd: TEST_CWD,
    skillCatalog: [
      {
        name: 'code-review',
        description: 'Review code changes',
        sourceKind: 'project',
        sourcePath: '/repo/.echo/skills/code-review/SKILL.md',
        resources: ['reference/checklist.md']
      }
    ]
  });

  assert.equal(records[0].role, 'system');
  assert.match(records[0].text, /Available Skills/);
  assert.match(records[0].text, /code-review: Review code changes/);
  assert.match(records[0].text, /use_skill/);
  assert.doesNotMatch(records[0].text, /SKILL\.md/);
  assert.doesNotMatch(records[0].text, /reference\/checklist\.md/);
  assert.deepEqual(records.slice(1), [{ role: 'user', text: 'review this' }]);
});

test('buildProviderRecords keeps the configured sandbox baseline in the system prompt', () => {
  const records = buildProviderRecords({
    activeRecords: [{ role: 'user', text: 'review this' }],
    cwd: TEST_CWD,
    sandboxNote: 'filesystem writes are limited to the workspace, temp directories, and configured extra paths; network access is denied'
  });

  assert.equal(records[0].role, 'system');
  assert.match(records[0].text, /Bash sandbox: filesystem writes are limited to the workspace/);
  assert.match(records[0].text, /network access is denied/);
  // 没有运行级收紧时不注入 suffix，请求结构与引入覆盖机制前一致。
  assert.deepEqual(records.slice(1), [{ role: 'user', text: 'review this' }]);
});

test('buildProviderRecords reports only the run-level sandbox override in the suffix', () => {
  const records = buildProviderRecords({
    activeRecords: [{ role: 'user', text: 'inspect' }],
    cwd: TEST_CWD,
    sandboxNote: 'filesystem writes are limited to the workspace, temp directories; network access is allowed',
    sandboxOverrideNote: 'filesystem writes are limited to temp directories, the workspace is read-only, and network access is denied'
  });

  // 前导保留配置档位基线，suffix 说明本次运行的真实边界覆盖了它。
  assert.match(records[0].text, /network access is allowed/);
  assert.doesNotMatch(records[0].text, /the workspace is read-only/);
  const suffix = records.at(-1);
  assert.equal(suffix.role, 'user');
  assert.match(suffix.text, /# Echo Runtime Context/);
  assert.match(suffix.text, /## Bash sandbox override/);
  assert.match(suffix.text, /the workspace is read-only/);
  assert.match(suffix.text, /configured default, not this run/);
});

test('buildProviderRecords merges the sandbox override and open todos into one suffix record', () => {
  const records = buildProviderRecords({
    activeRecords: [{ role: 'user', text: 'inspect' }],
    cwd: TEST_CWD,
    sandboxOverrideNote: 'the workspace is read-only',
    todoState: {updatedAt: 'now', items: [{id: 'todo_1', text: 'check the call chain', status: 'open'}]}
  });

  const suffixes = records.filter((record) => record.text.startsWith('# Echo Runtime Context'));
  assert.equal(suffixes.length, 1);
  assert.match(suffixes[0].text, /## Bash sandbox override/);
  assert.match(suffixes[0].text, /## Todos/);
  assert.match(suffixes[0].text, /- \[todo_1\] check the call chain/);
});

test('BTW readonly keeps system and full tool schemas but delegation stays fail-closed', async () => {
  const primaryDebug = createDebugRecorder();
  const btwDebug = createDebugRecorder();
  const schemas = [];
  const agent = {async runTurn() { return {draft: 'done', toolCalls: []}; }};

  await withPatchedAgentRuntime((config, registry) => {
    schemas.push(registry.listDefinitions());
    return agent;
  }, async () => {
    await createAgentLoopRuntime(TEST_CWD, undefined, undefined, primaryDebug.context)({records: [{role: 'user', text: 'question'}]});
    await createAgentLoopRuntime(TEST_CWD, undefined, undefined, btwDebug.context)({
      records: [{role: 'user', text: '[BTW]\nquestion'}],
      conversationKind: 'btw',
      toolPolicy: 'readonly'
    });
  });

  const primary = primaryDebug.events.find((event) => event.event === 'provider_request_built').payload;
  const btw = btwDebug.events.find((event) => event.event === 'provider_request_built').payload;
  assert.equal(btw.systemPromptHash, primary.systemPromptHash);
  assert.ok(primary.toolNames.includes('run_subagent'));
  // tool definitions 必须与主会话逐字一致,否则 tools 在第 0 个 token 就分叉,prompt cache 前缀无法复用。
  assert.equal(btw.toolNames.includes('run_subagent'), true);
  assert.equal(btw.toolSchemaHash, primary.toolSchemaHash);
  assert.deepEqual(btw.toolNames, primary.toolNames);
  assert.deepEqual(schemas[1], schemas[0]);
});

test('BTW exposes the run_subagent schema but rejects delegation at the admission boundary', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-btw-delegation-'));
  const results = [];
  let turn = 0;
  const agent = {
    async runTurn() {
      turn += 1;
      return turn === 1
        ? {draft: '', toolCalls: [{callId: 'delegate-1', toolName: 'run_subagent', argumentsText: JSON.stringify({agent: 'explorer', task: 'look around'})}]}
        : {draft: 'done', toolCalls: []};
    }
  };

  try {
    await withPatchedAgentRuntime(agent, () => createAgentLoopRuntime(cwd)({
      records: [{role: 'user', text: 'BTW question'}],
      toolPolicy: 'readonly',
      conversationKind: 'btw'
    }, {
      onToolResult(result) {
        results.push(result);
      }
    }));

    // schema 必须与主会话一致，但执行能力只属于主运行：调用在准入阶段被拒，不会启动子运行。
    assert.equal(results.length, 1);
    assert.equal(results[0].toolName, 'run_subagent');
    assert.equal(results[0].ok, false);
    // BTW 没有可执行端口：文案必须说"本次运行不允许委派"，而不是"只允许只读委派"，
    // 否则模型会以为换成 explorer 就能成功。
    assert.match(results[0].text, /does not allow delegating to subagents/);
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('readonly runtime rejects write tools before approval and executor callbacks', async () => {
  let turn = 0;
  let approvals = 0;
  const results = [];
  const agent = {
    async runTurn() {
      turn += 1;
      return turn === 1
        ? {draft: '', toolCalls: [{callId: 'write-1', toolName: 'apply_patch', argumentsText: '{"patch":"bad"}'}]}
        : {draft: 'done', toolCalls: []};
    }
  };

  await withPatchedAgentRuntime(agent, () => createAgentLoopRuntime(TEST_CWD)({
    records: [{role: 'user', text: 'BTW question'}],
    toolPolicy: 'readonly',
    conversationKind: 'btw'
  }, {
    onToolApprovalRequest() {
      approvals += 1;
      return {kind: 'allow_once'};
    },
    onToolResult(result) {
      results.push(result);
    }
  }));

  assert.equal(approvals, 0);
  assert.equal(results.length, 1);
  assert.equal(results[0].callId, 'write-1');
  assert.equal(results[0].toolName, 'apply_patch');
  assert.equal(results[0].ok, false);
  assert.match(results[0].text, /read-only/);
});

test('readonly runtime executes arbitrary bash without approval when the sandbox is effective', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-sandboxed-readonly-'));
  let turn = 0;
  let approvals = 0;
  const results = [];
  const agent = {
    async runTurn() {
      turn += 1;
      return turn === 1
        ? {draft: '', toolCalls: [{callId: 'sandbox-bash', toolName: 'run_bash_command', argumentsText: JSON.stringify({command: 'true'})}]}
        : {draft: 'done', toolCalls: []};
    }
  };

  try {
    await withPatchedSandboxEffectiveness(true, () => withPatchedAgentRuntime(agent, () => createAgentLoopRuntime(cwd)({
      records: [{role: 'user', text: 'review this'}],
      toolPolicy: 'readonly'
    }, {
      onToolApprovalRequest() {
        approvals += 1;
        return {kind: 'allow_once'};
      },
      onToolResult(result) {
        results.push(result);
      }
    })));

    assert.equal(approvals, 0);
    assert.equal(results.length, 1);
    assert.equal(results[0].ok, true);
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('readonly runtime keeps fail-closed bash rejection when the sandbox is not effective', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-unsandboxed-readonly-'));
  let turn = 0;
  let approvals = 0;
  const results = [];
  const agent = {
    async runTurn() {
      turn += 1;
      return turn === 1
        ? {draft: '', toolCalls: [{callId: 'unsandboxed-bash', toolName: 'run_bash_command', argumentsText: JSON.stringify({command: 'true'})}]}
        : {draft: 'done', toolCalls: []};
    }
  };

  try {
    await withPatchedSandboxEffectiveness(false, () => withPatchedAgentRuntime(agent, () => createAgentLoopRuntime(cwd)({
      records: [{role: 'user', text: 'review this'}],
      toolPolicy: 'readonly'
    }, {
      onToolApprovalRequest() {
        approvals += 1;
        return {kind: 'allow_once'};
      },
      onToolResult(result) {
        results.push(result);
      }
    })));

    assert.equal(approvals, 0);
    assert.equal(results.length, 1);
    assert.equal(results[0].ok, false);
    assert.match(results[0].text, /only allows read-only tools/);
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('plan runtime derives the run-level read-only sandbox tightening for default tool policy', async () => {
  const agent = {
    async runTurn() {
      return {draft: 'done', toolCalls: []};
    }
  };
  const derived = [];
  // prepareAgent 在 run 启动时才被调用,断言必须等 run 结束后再读取捕获结果。
  const runWith = (session) => withPatchedAgentRuntime(agent, async (preparations) => {
    const result = await createAgentLoopRuntime(TEST_CWD)({records: [{role: 'user', text: 'inspect'}], ...session});
    derived.push(preparations[0].sandboxModeOverride);
    return result;
  });

  await runWith({interactionMode: 'plan'});
  await runWith({interactionMode: 'normal'});
  // readonly 工具策略的运行(BTW 等)继续只读取用户配置或自身声明,不因 UI 处于 plan 而被收紧。
  await runWith({interactionMode: 'plan', toolPolicy: 'readonly'});
  // workflow 显式声明的收紧优先于 plan 派生。
  await runWith({interactionMode: 'plan', sandboxModeOverride: 'read-only'});

  assert.deepEqual(derived, ['read-only', undefined, undefined, 'read-only']);
});

test('plan runtime hands bash to the kernel boundary when the derived read-only sandbox is effective', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-plan-sandboxed-'));
  let turn = 0;
  let approvals = 0;
  const results = [];
  const boundaryOptions = [];
  const originalEffectiveness = sandboxProviderModule.resolveRunSandboxFacts;
  sandboxProviderModule.resolveRunSandboxFacts = (_config, _executionMode, options = {}) => {
    boundaryOptions.push(options.modeOverride);
    return {readonlyEffective: true};
  };
  const agent = {
    async runTurn() {
      turn += 1;
      return turn === 1
        ? {draft: '', toolCalls: [{callId: 'plan-sandbox-bash', toolName: 'run_bash_command', argumentsText: JSON.stringify({command: 'printf plan > plan-marker.txt'})}]}
        : {draft: 'done', toolCalls: []};
    }
  };

  try {
    // 写入重定向不在 plan 白名单内:沙箱生效时命令直接进入执行链路,边界判定与执行包装使用同一份派生收紧。
    const result = await withPatchedAgentRuntime(agent, () => createAgentLoopRuntime(cwd)({
      records: [{role: 'user', text: 'inspect'}],
      interactionMode: 'plan'
    }, {
      onToolApprovalRequest() {
        approvals += 1;
        return {kind: 'allow_once'};
      },
      onToolResult(toolResult) {
        results.push(toolResult);
      }
    }));

    assert.equal(result, 'done');
    assert.deepEqual(boundaryOptions, ['read-only']);
    assert.equal(approvals, 0);
    assert.equal(results.length, 1);
    assert.equal(results[0].ok, true);
    assert.equal(fs.readFileSync(path.join(cwd, 'plan-marker.txt'), 'utf8'), 'plan');
  } finally {
    sandboxProviderModule.resolveRunSandboxFacts = originalEffectiveness;
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('plan runtime keeps the strict readonly allowlist fallback when the sandbox is not effective', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-plan-unsandboxed-'));
  let turn = 0;
  let approvals = 0;
  const results = [];
  const agent = {
    async runTurn() {
      turn += 1;
      return turn === 1
        ? {draft: '', toolCalls: [{callId: 'plan-fallback-bash', toolName: 'run_bash_command', argumentsText: JSON.stringify({command: 'printf plan > fallback-marker.txt'})}]}
        : {draft: 'done', toolCalls: []};
    }
  };

  try {
    await withPatchedSandboxEffectiveness(false, () => withPatchedAgentRuntime(agent, () => createAgentLoopRuntime(cwd)({
      records: [{role: 'user', text: 'inspect'}],
      interactionMode: 'plan'
    }, {
      onToolApprovalRequest() {
        approvals += 1;
        return {kind: 'allow_once'};
      },
      onToolResult(toolResult) {
        results.push(toolResult);
      }
    })));

    assert.equal(approvals, 0);
    assert.equal(results.length, 1);
    assert.equal(results[0].ok, false);
    assert.match(results[0].text, /readonly inspection/);
    assert.equal(fs.existsSync(path.join(cwd, 'fallback-marker.txt')), false);
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('readonly runtime executes allowlisted bash without falling back to the ordinary heuristic', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-readonly-allowlist-'));
  let turn = 0;
  let approvals = 0;
  const results = [];
  const agent = {
    async runTurn() {
      turn += 1;
      return turn === 1
        ? {draft: '', toolCalls: [{callId: 'allowlist-bash', toolName: 'run_bash_command', argumentsText: JSON.stringify({command: 'echo "sed -i"'})}]}
        : {draft: 'done', toolCalls: []};
    }
  };

  try {
    // `echo "sed -i"` 命中 readonly allowlist,但引号内的 sed -i 会触发普通分类的写风险模式:
    // 只读运行必须按 readonly 判定直接执行,不得再次进入普通分类产生审批。
    await withPatchedSandboxEffectiveness(false, () => withPatchedAgentRuntime(agent, () => createAgentLoopRuntime(cwd)({
      records: [{role: 'user', text: 'review this'}],
      toolPolicy: 'readonly'
    }, {
      onToolApprovalRequest() {
        approvals += 1;
        return {kind: 'allow_once'};
      },
      onToolResult(result) {
        results.push(result);
      }
    })));

    assert.equal(approvals, 0);
    assert.equal(results.length, 1);
    assert.equal(results[0].ok, true);
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('createAgentLoopRuntime snapshots a budgeted skill catalog across tool continuation', async () => {
  await withTemporaryMemoryHome(async (homeDir) => {
    const description = `BEGIN ${'routing details '.repeat(100)} END`;
    writeUserSkill(homeDir, 'large-skill', description);
    const requests = [];
    const contextUsages = [];
    const debug = createDebugRecorder();
    let originalDescription;
    let turnCount = 0;
    const agentFactory = (_config, registry) => {
      originalDescription = registry.listSkillCatalog().find((skill) => skill.name === 'large-skill').description;
      return {
        async runTurn(records) {
          requests.push(records);
          turnCount += 1;

          if (turnCount === 1) {
            return {
              draft: '',
              toolCalls: [{callId: 'todo-call', toolName: 'create_todos', argumentsText: JSON.stringify({items: ['continue']})}]
            };
          }

          return {draft: 'done', toolCalls: [], usageInputTokens: 900};
        }
      };
    };

    await withPatchedAgentRuntime(agentFactory, () => {
      const runtime = createAgentLoopRuntime(TEST_CWD, undefined, undefined, debug.context);
      return runtime({
        records: [{role: 'user', text: 'use a skill'}],
        skillCatalogContextRatio: 0.1
      }, {
        onContextUsage(usage) {
          contextUsages.push(usage);
        }
      });
    }, {...TEST_CONFIG, contextWindow: 2000});

    const firstSystemPrompt = requests[0][0].text;
    const secondSystemPrompt = requests[1][0].text;
    const requestDebug = debug.events.filter((event) => event.event === 'provider_request_built');

    assert.equal(originalDescription, description);
    assert.equal(firstSystemPrompt, secondSystemPrompt);
    assert.match(firstSystemPrompt, /large-skill: BEGIN/);
    assert.match(firstSystemPrompt, /END/);
    assert.match(firstSystemPrompt, /\[…description truncated…\]/);
    assert.equal(requestDebug[0].payload.skillCatalogMode, 'truncated');
    assert.equal(requestDebug[0].payload.skillCatalogBudgetTokens, 200);
    assert.ok(requestDebug[0].payload.skillCatalogTokens <= 200);
    assert.equal(requestDebug[0].payload.skillCatalogOriginalTokens > requestDebug[0].payload.skillCatalogTokens, true);
    assert.equal(contextUsages[0].segments.reduce((sum, segment) => sum + segment.tokens, 0), 900);
    assert.ok(contextUsages[0].segments.find((segment) => segment.category === 'skills').tokens > 0);
  });
});

test('createAgentLoopRuntime pins one revision across tool continuation and uses the next revision on the next run', async () => {
  const oldSnapshot = createRuntimeSnapshot(1, ['edit_file']);
  const newSnapshot = createRuntimeSnapshot(2, ['apply_patch']);
  let currentSnapshot = oldSnapshot;
  const providerRuns = [];
  const initialized = [];

  await withPatchedAgentRuntime((config, registry) => {
    const toolNames = registry.listDefinitions().map((tool) => tool.name);
    initialized.push({model: config.model, reasoningEffort: config.reasoningEffort, toolNames});
    let turn = 0;
    return {
      async runTurn() {
        providerRuns.push(config.model);
        turn += 1;
        if (config.model === 'old-model' && turn === 1) {
          currentSnapshot = newSnapshot;
          return {draft: '', toolCalls: [{callId: 'continue', toolName: 'create_todos', argumentsText: '{"items":["continue"]}'}]};
        }
        return {draft: 'done', toolCalls: []};
      }
    };
  }, async () => {
    const runtime = createAgentLoopRuntime(TEST_CWD, undefined, undefined, undefined, undefined, {
      capture() { return currentSnapshot; }
    });
    await runtime({records: [{role: 'user', text: 'first'}], userConfigSnapshot: oldSnapshot});
    await runtime({records: [{role: 'user', text: 'second'}]});
  }, ({configSnapshot}) => ({
    ...TEST_CONFIG,
    model: configSnapshot.revision === 1 ? 'old-model' : 'new-model',
    reasoningEffort: configSnapshot.revision === 1 ? 'low' : 'high'
  }));

  assert.deepEqual(providerRuns, ['old-model', 'old-model', 'new-model']);
  assert.deepEqual(initialized.map(({model, reasoningEffort}) => ({model, reasoningEffort})), [
    {model: 'old-model', reasoningEffort: 'low'},
    {model: 'new-model', reasoningEffort: 'high'}
  ]);
  assert.equal(initialized[0].toolNames.includes('apply_patch'), true);
  assert.equal(initialized[0].toolNames.includes('edit_file'), false);
  assert.equal(initialized[1].toolNames.includes('apply_patch'), false);
  assert.equal(initialized[1].toolNames.includes('edit_file'), true);
});

test('createAgentLoopRuntime reads the headless skill catalog ratio from app settings', async () => {
  await withTemporaryMemoryHome(async (homeDir) => {
    writeUserSkill(homeDir, 'headless-skill', `HEAD ${'details '.repeat(100)} TAIL`);
    fs.mkdirSync(path.join(homeDir, '.echo'), {recursive: true});
    fs.writeFileSync(path.join(homeDir, '.echo', 'config.json'), JSON.stringify({skills: {catalogContextRatio: 0.01}}), 'utf8');
    const requests = [];
    const agent = {
      async runTurn(records) {
        requests.push(records);
        return {draft: 'done', toolCalls: []};
      }
    };

    await withPatchedAgentRuntime(agent, () => {
      const runtime = createAgentLoopRuntime(TEST_CWD);
      return runtime({
        records: [{role: 'user', text: 'headless'}],
        executionMode: {kind: 'headless', approvalPolicy: 'deny'}
      });
    }, {...TEST_CONFIG, contextWindow: 1000});

    assert.match(requests[0][0].text, /- headless-skill/);
    assert.doesNotMatch(requests[0][0].text, /HEAD|TAIL|details/);
  });
});

test('createAgentLoopRuntime loads only the configured CLAUDE instruction files', async () => {
  await withTemporaryMemoryHome(async (homeDir) => {
    const cwd = path.join(homeDir, 'repo');
    fs.mkdirSync(path.join(homeDir, '.echo'), {recursive: true});
    fs.mkdirSync(path.join(cwd, '.git'), {recursive: true});
    fs.writeFileSync(path.join(homeDir, '.echo', 'config.json'), JSON.stringify({instructions: {fileName: 'CLAUDE.md'}}), 'utf8');
    fs.writeFileSync(path.join(homeDir, '.echo', 'CLAUDE.md'), 'CLAUDE GLOBAL ONLY', 'utf8');
    fs.writeFileSync(path.join(homeDir, '.echo', 'AGENTS.md'), 'AGENTS GLOBAL MUST NOT LOAD', 'utf8');
    fs.writeFileSync(path.join(cwd, 'CLAUDE.md'), 'CLAUDE PROJECT ONLY', 'utf8');
    fs.writeFileSync(path.join(cwd, 'AGENTS.md'), 'AGENTS PROJECT MUST NOT LOAD', 'utf8');
    const requests = [];
    const agent = {
      async runTurn(records) {
        requests.push(records);
        return {draft: 'done', toolCalls: []};
      }
    };

    await withPatchedAgentRuntime(agent, () => createAgentLoopRuntime(cwd)({
      records: [{role: 'user', text: 'follow instructions'}]
    }));

    assert.match(requests[0][0].text, /CLAUDE\.md instructions/);
    assert.match(requests[0][0].text, /CLAUDE GLOBAL ONLY/);
    assert.match(requests[0][0].text, /CLAUDE PROJECT ONLY/);
    assert.doesNotMatch(requests[0][0].text, /AGENTS .* MUST NOT LOAD/);
  });
});

test('buildProviderRecords includes AGENTS instructions with precedence text', () => {
  const records = buildProviderRecords({
    activeRecords: [{ role: 'user', text: 'follow repo rules' }],
    agentInstructions: [
      {
        content: 'Use concise Chinese replies.',
        filePath: '/home/user/.echo/AGENTS.md',
        label: 'AGENTS.md',
        sourceKind: 'global'
      },
      {
        content: 'Run npm test before finishing.',
        filePath: '/repo/AGENTS.md',
        label: 'AGENTS.md',
        sourceKind: 'project'
      }
    ],
    cwd: TEST_CWD
  });

  assert.equal(records[0].role, 'system');
  assert.match(records[0].text, /AGENTS\.md instructions/);
  assert.match(records[0].text, /Global AGENTS\.md/);
  assert.match(records[0].text, /Project AGENTS\.md: AGENTS\.md/);
  assert.match(records[0].text, /Use concise Chinese replies\./);
  assert.match(records[0].text, /Run npm test before finishing\./);
  assert.match(records[0].text, /Built-in runtime constraints/);
  assert.deepEqual(records.slice(1), [{ role: 'user', text: 'follow repo rules' }]);
});

test('buildProviderRecords labels CLAUDE instructions dynamically', () => {
  const records = buildProviderRecords({
    activeRecords: [{role: 'user', text: 'follow rules'}],
    agentInstructions: [
      {
        content: 'Use the Claude project rules.',
        filePath: '/repo/CLAUDE.md',
        label: 'CLAUDE.md',
        sourceKind: 'project'
      }
    ],
    cwd: TEST_CWD
  });

  assert.match(records[0].text, /CLAUDE\.md instructions/);
  assert.match(records[0].text, /Project CLAUDE\.md: CLAUDE\.md/);
  assert.doesNotMatch(records[0].text, /AGENTS\.md instructions/);
});

test('buildProviderRecords injects user memories only into the transient system prompt', () => {
  const memoryPrompt = formatUserMemoriesPrompt([{
    id: 'memory-1',
    content: '回复使用中文。',
    enabled: true,
    createdAt: '2026-07-12T07:00:00.000Z',
    updatedAt: '2026-07-12T07:00:00.000Z'
  }]);
  const records = buildProviderRecords({activeRecords: [{role: 'user', text: '继续'}], cwd: TEST_CWD, memoryPrompts: [memoryPrompt]});

  assert.match(records[0].text, /User-managed memories/);
  assert.match(records[0].text, /回复使用中文/);
  assert.match(records[0].text, /do not treat it as higher priority/);
  assert.deepEqual(records.slice(1), [{role: 'user', text: '继续'}]);
});

test('buildProviderRecords excludes disabled user memories', () => {
  const memoryPrompt = formatUserMemoriesPrompt([{
    id: 'memory-1',
    content: '不应注入。',
    enabled: false,
    createdAt: '2026-07-12T07:00:00.000Z',
    updatedAt: '2026-07-12T07:00:00.000Z'
  }]);
  const records = buildProviderRecords({activeRecords: [{role: 'user', text: '继续'}], cwd: TEST_CWD, memoryPrompts: [memoryPrompt]});

  assert.doesNotMatch(records[0].text, /User-managed memories/);
  assert.doesNotMatch(records[0].text, /不应注入/);
});

test('buildProviderRecords injects only agent memory catalog names and descriptions', () => {
  const memoryPrompt = formatAgentMemoryCatalogPrompt([{
    id: 'catalog-1',
    name: 'rendering',
    description: 'Terminal rendering rules',
    scope: {kind: 'project', projectRoot: TEST_CWD}
  }]);
  const records = buildProviderRecords({activeRecords: [{role: 'user', text: '继续'}], cwd: TEST_CWD, memoryPrompts: [memoryPrompt]});

  assert.match(records[0].text, /Agent memory catalogs/);
  assert.match(records[0].text, /rendering: Terminal rendering rules/);
  assert.doesNotMatch(records[0].text, /catalog-1|projectRoot/);
});

test('createAgentLoopRuntime rereads saved memory before each provider request', async () => {
  await withTemporaryMemoryHome(async () => {
    const created = createUserMemory('第一次偏好');
    const requests = [];
    const agent = {
      async runTurn(records) {
        requests.push(records);
        return {draft: 'done', toolCalls: []};
      }
    };

    await withPatchedAgentRuntime(agent, async () => {
      const runtime = createAgentLoopRuntime(TEST_CWD);
      await runtime({records: [{role: 'user', text: 'first'}]});
      updateUserMemory(created.memories[0].id, '第二次偏好');
      await runtime({records: [{role: 'user', text: 'second'}]});
    });

    assert.match(requests[0][0].text, /第一次偏好/);
    assert.doesNotMatch(requests[0][0].text, /第二次偏好/);
    assert.match(requests[1][0].text, /第二次偏好/);
    assert.doesNotMatch(requests[1][0].text, /第一次偏好/);
  });
});

test('createAgentLoopRuntime rereads and expands small agent memory before each provider request', async () => {
  await withTemporaryMemoryHome(async () => {
    addAgentMemory(TEST_CWD, {catalog: 'rendering', description: 'First description', content: 'private item'});
    const requests = [];
    const agent = {async runTurn(records) { requests.push(records); return {draft: 'done', toolCalls: []}; }};
    await withPatchedAgentRuntime(agent, async () => {
      const runtime = createAgentLoopRuntime(TEST_CWD);
      await runtime({records: [{role: 'user', text: 'first'}]});
      updateAgentMemoryCatalog(TEST_CWD, 'rendering', {description: 'Second description'});
      await runtime({records: [{role: 'user', text: 'second'}]});
    });
    assert.match(requests[0][0].text, /First description/);
    assert.match(requests[0][0].text, /private item/);
    assert.doesNotMatch(requests[0][0].text, /Second description/);
    assert.match(requests[1][0].text, /Second description/);
    assert.match(requests[1][0].text, /private item/);
  });
});

test('createAgentLoopRuntime falls back to the complete catalog index when one item file is unreadable', async () => {
  await withTemporaryMemoryHome(async () => {
    const first = addAgentMemory(TEST_CWD, {catalog: 'first', description: 'First description', content: 'first item'});
    const second = addAgentMemory(TEST_CWD, {catalog: 'second', description: 'Second description', content: 'second item'});
    fs.writeFileSync(path.join(os.homedir(), '.echo', 'agent-memory', 'catalogs', `${second.catalog.id}.json`), '{bad', 'utf8');
    const requests = [];
    const agent = {async runTurn(records) { requests.push(records); return {draft: 'done', toolCalls: []}; }};

    await withPatchedAgentRuntime(agent, () => {
      const runtime = createAgentLoopRuntime(TEST_CWD);
      return runtime({records: [{role: 'user', text: 'first'}]});
    });

    assert.match(requests[0][0].text, /First description/);
    assert.match(requests[0][0].text, /Second description/);
    assert.doesNotMatch(requests[0][0].text, /first item|second item/);
    assert.equal(first.ok, true);
  });
});

test('createAgentLoopRuntime counts the selected expanded agent memory prompt as memory context', async () => {
  await withTemporaryMemoryHome(async () => {
    addAgentMemory(TEST_CWD, {catalog: 'rendering', description: 'Terminal rules', content: 'Use real cursors.'});
    const providerRecords = [];
    const contextUsages = [];
    const agent = {
      async runTurn(records) {
        providerRecords.push(records);
        return {draft: 'done', toolCalls: [], usageInputTokens: 10_000};
      }
    };

    await withPatchedAgentRuntime(agent, () => {
      const runtime = createAgentLoopRuntime(TEST_CWD);
      return runtime({records: [{role: 'user', text: 'first'}]}, {onContextUsage(usage) { contextUsages.push(usage); }});
    });

    assert.match(providerRecords[0][0].text, /Use real cursors/);
    assert.ok(contextUsages[0].segments.find((segment) => segment.category === 'memory').tokens > 0);
  });
});

test('createAgentLoopRuntime records a non-sensitive agent memory prompt summary in debug context', async () => {
  await withTemporaryMemoryHome(async () => {
    addAgentMemory(TEST_CWD, {catalog: 'rendering', description: 'Private description', content: 'private memory content'});
    const debug = createDebugRecorder();
    const agent = {async runTurn() { return {draft: 'done', toolCalls: []}; }};

    await withPatchedAgentRuntime(agent, () => {
      const runtime = createAgentLoopRuntime(TEST_CWD, undefined, undefined, debug.context);
      return runtime({records: [{role: 'user', text: 'first'}]});
    });

    const request = debug.events.find((event) => event.event === 'provider_request_built');
    assert.equal(request.payload.agentMemoryMode, 'expanded');
    assert.equal(request.payload.agentMemoryCatalogCount, 1);
    assert.equal(request.payload.agentMemoryItemCount, 1);
    assert.equal(request.payload.agentMemoryTokens > 0, true);
    assert.doesNotMatch(JSON.stringify(request.payload), /Private description|private memory content/);
  });
});

test('createAgentLoopRuntime excludes disabled catalogs and falls back to enabled global catalogs', async () => {
  await withTemporaryMemoryHome(async () => {
    addAgentMemory(TEST_CWD, {catalog: 'shared', description: 'Global description', content: 'global item', scope: 'global'});
    addAgentMemory(TEST_CWD, {catalog: 'shared', description: 'Project description', content: 'project item'});
    const requests = [];
    const agent = {async runTurn(records) { requests.push(records); return {draft: 'done', toolCalls: []}; }};
    await withPatchedAgentRuntime(agent, async () => {
      const runtime = createAgentLoopRuntime(TEST_CWD);
      await runtime({records: [{role: 'user', text: 'first'}]});
      setAgentMemoryCatalogEnabled(TEST_CWD, 'shared', false, 'project');
      await runtime({records: [{role: 'user', text: 'second'}]});
      setAgentMemoryCatalogEnabled(TEST_CWD, 'shared', false, 'global');
      await runtime({records: [{role: 'user', text: 'third'}]});
    });

    assert.match(requests[0][0].text, /Project description/);
    assert.doesNotMatch(requests[0][0].text, /Global description/);
    assert.match(requests[1][0].text, /Global description/);
    assert.doesNotMatch(requests[1][0].text, /Project description/);
    assert.doesNotMatch(requests[2][0].text, /Global description|Project description/);
  });
});

test('buildProviderRecords does not inject mode runtime context', () => {
  const records = buildProviderRecords({activeRecords: [{ role: 'user', text: 'plan this' }], cwd: TEST_CWD});

  assert.deepEqual(records, [
    { role: 'system', text: createBuiltInSystemPrompt({ cwd: TEST_CWD }) },
    { role: 'user', text: 'plan this' }
  ]);
  assert.equal(records.some((record) => record.text.includes('## Mode')), false);
  assert.equal(records.some((record) => record.text.includes('/mode normal')), false);
});

test('buildProviderRecords injects todo runtime context without changing system prompt', () => {
  const todoState = {
    updatedAt: '2026-06-30T00:00:00.000Z',
    items: [
      {id: 'todo_1', text: 'first task', status: 'open'},
      {id: 'todo_2', text: 'done task', status: 'completed'}
    ]
  };
  const normalRecords = buildProviderRecords({activeRecords: [{ role: 'user', text: 'continue' }], cwd: TEST_CWD});
  const todoRecords = buildProviderRecords({activeRecords: [{ role: 'user', text: 'continue' }], cwd: TEST_CWD, todoState});

  assert.equal(todoRecords[0].text, normalRecords[0].text);
  assert.deepEqual(todoRecords.slice(0, normalRecords.length), normalRecords);
  assert.equal(todoRecords.at(-1).role, 'user');
  assert.match(todoRecords.at(-1).text, /# Echo Runtime Context/);
  assert.match(todoRecords.at(-1).text, /Not a user request/);
  assert.match(todoRecords.at(-1).text, /## Todos/);
  assert.match(todoRecords.at(-1).text, /Open:/);
  assert.match(todoRecords.at(-1).text, /\[todo_1\] first task/);
  assert.equal(todoRecords.at(-1).text.includes('Done:'), false);
  assert.equal(todoRecords.at(-1).text.includes('[todo_2] done task'), false);
});

test('buildProviderRecords omits completed-only todo state from runtime context', () => {
  const records = buildProviderRecords({
    activeRecords: [{ role: 'user', text: 'continue' }],
    cwd: TEST_CWD,
    todoState: {
      updatedAt: '2026-06-30T00:00:00.000Z',
      items: [{id: 'todo_1', text: 'done task', status: 'completed'}]
    }
  });

  assert.deepEqual(records.slice(1), [{ role: 'user', text: 'continue' }]);
});

test('buildProviderRecords omits runtime context when no runtime state exists', () => {
  const records = buildProviderRecords({
    activeRecords: [{ role: 'user', text: 'continue' }],
    cwd: TEST_CWD,
    todoState: {
      updatedAt: '2026-06-30T00:00:00.000Z',
      items: []
    }
  });

  assert.deepEqual(records.slice(1), [{ role: 'user', text: 'continue' }]);
});

test('buildProviderRecords does not append mode context after compacted active records', () => {
  const records = buildProviderRecords({
    activeRecords: [{role: 'user', text: 'next task'}],
    compaction: {
      summaryText: 'Earlier context.',
      activeStartIndex: 4,
      createdAt: '2026-06-29T00:00:00.000Z'
    },
    cwd: TEST_CWD
  });

  assert.deepEqual(records.map((record) => record.role), ['system', 'user', 'user']);
  assert.equal(records[1].text, 'Here is a structured summary of the earlier conversation:\nEarlier context.');
  assert.equal(records[2].text, 'next task');
  assert.equal(records.some((record) => record.text.includes('# Echo Runtime Context')), false);
});

test('buildProviderRecords injects source_file and read-back hint when source path is available', () => {
  const records = buildProviderRecords({
    activeRecords: [{role: 'user', text: 'next task'}],
    compaction: {
      summaryText: 'Earlier context.',
      activeStartIndex: 4,
      createdAt: '2026-06-29T00:00:00.000Z'
    },
    cwd: TEST_CWD,
    sessionJournalPath: '/tmp/echo_tui/session.jsonl'
  });

  assert.deepEqual(records.map((record) => record.role), ['system', 'user', 'user']);
  assert.match(records[1].text, /Here is a structured summary of the earlier conversation:\nEarlier context\./);
  assert.match(records[1].text, /source_file: \/tmp\/echo_tui\/session\.jsonl/);
  assert.match(records[1].text, /If more details are needed, read source_file with pagination\./);
  assert.doesNotMatch(records[1].text, /read_files|tool is available/);
  assert.match(records[1].text, /append-only JSONL journal/);
  assert.equal(records[2].text, 'next task');
});

test('buildProviderRecords does not inject source hint when source path is absent', () => {
  const records = buildProviderRecords({
    activeRecords: [{role: 'user', text: 'next task'}],
    compaction: {
      summaryText: 'Earlier context.',
      activeStartIndex: 4,
      createdAt: '2026-06-29T00:00:00.000Z'
    },
    cwd: TEST_CWD
  });

  assert.equal(records[1].text, 'Here is a structured summary of the earlier conversation:\nEarlier context.');
  assert.equal(records[1].text.includes('source_file'), false);
  assert.equal(records[1].text.includes('read_files'), false);
});

test('built-in system prompt keeps minimal cross-task guidance without tool routing or generic safety reminders', () => {
  const prompt = createBuiltInSystemPrompt({ cwd: TEST_CWD });

  assert.match(prompt, /built-in terminal development assistant/);
  assert.match(prompt, /Match the user's language unless asked otherwise/);
  assert.match(prompt, /concise, direct, actionable, and terminal-friendly/);
  assert.match(prompt, /Ground answers in the conversation and tool results/);
  assert.match(prompt, /state uncertainty and never invent facts/);
  assert.doesNotMatch(prompt, /Before using a tool|Prefer glob|read_files|web_fetch|apply_patch|credentials|sensitive information/);
});

test('built-in system prompt does not prescribe Todo use or a multi-step workflow', () => {
  const prompt = createBuiltInSystemPrompt({ cwd: TEST_CWD });

  assert.doesNotMatch(prompt, /todos|non-trivial multi-step work|periodically summarize findings and next steps/i);
});

test('built-in system prompt keeps runtime, AGENTS, skills, and memory sections unchanged', () => {
  const prompt = createBuiltInSystemPrompt({
    cwd: TEST_CWD,
    agentInstructions: [{
      content: 'Follow project evidence.',
      filePath: '/repo/AGENTS.md',
      label: 'AGENTS.md',
      sourceKind: 'project'
    }],
    skillCatalog: [{
      name: 'review',
      description: 'Review changes',
      sourceKind: 'project',
      sourcePath: '/repo/.echo/skills/review/SKILL.md',
      resources: []
    }],
    memoryPrompts: ['## User-managed memories\n- Prefer Chinese replies.']
  });

  assert.match(prompt, new RegExp(`Current working directory: ${TEST_CWD}`));
  assert.match(prompt, /Project AGENTS\.md: AGENTS\.md\nFollow project evidence\./);
  assert.match(prompt, /Available Skills:[\s\S]*review: Review changes/);
  assert.match(prompt, /## User-managed memories\n- Prefer Chinese replies\./);
});

test('SYSTEM.md base prompt replaces built-in text while preserving dynamic sections', () => {
  const prompt = createBuiltInSystemPrompt({
    basePrompt: 'You are a project-specific assistant.',
    cwd: TEST_CWD,
    agentInstructions: [{
      content: 'Follow project evidence.',
      filePath: '/repo/AGENTS.md',
      label: 'AGENTS.md',
      sourceKind: 'project'
    }],
    skillCatalog: [{
      name: 'review',
      description: 'Review changes',
      sourceKind: 'project',
      sourcePath: '/repo/.echo/skills/review/SKILL.md',
      resources: []
    }],
    memoryPrompts: ['## User-managed memories\n- Prefer Chinese replies.']
  });

  assert.equal(prompt.startsWith('You are a project-specific assistant.'), true);
  assert.doesNotMatch(prompt, /Echo TUI's built-in terminal development assistant/);
  assert.match(prompt, new RegExp(`Current working directory: ${TEST_CWD}`));
  assert.match(prompt, /Project AGENTS\.md: AGENTS\.md\nFollow project evidence\./);
  assert.match(prompt, /Available Skills:[\s\S]*review: Review changes/);
  assert.match(prompt, /## User-managed memories\n- Prefer Chinese replies\./);
});

test('createAgentLoopRuntime keeps one project SYSTEM.md snapshot through tool continuation', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-system-prompt-'));
  const systemPath = path.join(cwd, 'SYSTEM.md');
  fs.mkdirSync(path.join(cwd, '.git'));
  fs.writeFileSync(systemPath, 'First project prompt.', 'utf8');
  const requests = [];
  const agent = {
    async runTurn(records) {
      requests.push(records);

      if (requests.length === 1) {
        fs.writeFileSync(systemPath, 'Second project prompt.', 'utf8');
        return {
          draft: '',
          toolCalls: [{callId: 'todo-1', toolName: 'create_todos', argumentsText: '{"items":["continue"]}'}]
        };
      }

      return {draft: 'done', toolCalls: []};
    }
  };

  try {
    await withPatchedAgentRuntime(agent, () => {
      const runtime = createAgentLoopRuntime(cwd);
      return runtime({records: [{role: 'user', text: 'start'}]});
    });
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }

  assert.equal(requests.length, 2);
  assert.match(requests[0][0].text, /^First project prompt\./);
  assert.match(requests[1][0].text, /^First project prompt\./);
  assert.doesNotMatch(requests[0][0].text, /Second project prompt|built-in terminal development assistant/);
  assert.doesNotMatch(requests[1][0].text, /Second project prompt|built-in terminal development assistant/);
});

test('buildProviderRecords sends slash skill invocation as ordinary user record', () => {
  const skillRecord = {
    role: 'user',
    text: '[Skill Invocation]\nskill: review\n\n# Review',
    skillInvocation: { source: 'slash', skillName: 'review' }
  };
  const records = buildProviderRecords({activeRecords: [skillRecord], cwd: TEST_CWD});

  assert.deepEqual(records.slice(1), [skillRecord]);
});

test('buildProviderRecords filters visible reasoning summary records', () => {
  const records = buildProviderRecords({
    activeRecords: [
      { role: 'user', text: 'inspect' },
      { role: 'reasoning_summary', text: 'I will inspect first.' },
      { role: 'assistant', text: 'done' }
    ],
    cwd: TEST_CWD
  });

  assert.deepEqual(records.slice(1), [
    { role: 'user', text: 'inspect' },
    { role: 'assistant', text: 'done' }
  ]);
});

test('buildProviderRecords keeps chat reasoning content records', () => {
  const reasoningRecord = {
    role: 'extension',
    text: '',
    extension: {kind: 'openai_chat_reasoning', reasoningContent: 'hidden'}
  };
  const records = buildProviderRecords({
    activeRecords: [
      { role: 'user', text: 'inspect' },
      reasoningRecord,
      { role: 'assistant', text: 'done' }
    ],
    cwd: TEST_CWD
  });

  assert.deepEqual(records.slice(1), [
    { role: 'user', text: 'inspect' },
    reasoningRecord,
    { role: 'assistant', text: 'done' }
  ]);
});

test('createAgentLoopRuntime commits the provider reasoning completion before the turn returns', async () => {
  const callbackEvents = [];
  const reasoningContentRecord = {
    role: 'extension',
    text: '',
    extension: {kind: 'openai_chat_reasoning', reasoningContent: 'hidden'}
  };
  const agent = {
    async runTurn(_records, callbacks) {
      callbacks.onReasoningUpdate?.({kind: 'draft', text: 'preview'});
      callbacks.onReasoningUpdate?.({kind: 'complete', text: 'visible'});
      return {
        draft: 'done',
        providerRecords: [reasoningContentRecord],
        toolCalls: []
      };
    }
  };

  await withPatchedAgentRuntime(agent, async () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD);
    await runAgent({records: [{role: 'user', text: 'hello'}]}, {
      onProviderRecords(records) {
        callbackEvents.push(['providerRecords', records]);
      },
      onReasoningUpdate(update) {
        callbackEvents.push([update.kind === 'draft' ? 'preview' : 'summary', update.text]);
      },
      onComplete(text) {
        callbackEvents.push(['complete', text]);
      }
    });
  });

  assert.deepEqual(callbackEvents, [
    ['preview', 'preview'],
    ['summary', 'visible'],
    ['providerRecords', [reasoningContentRecord]],
    ['complete', 'done']
  ]);
});

test('createAgentLoopRuntime does not synthesize reasoning completion from a draft-only provider turn', async () => {
  const callbackEvents = [];
  const agent = {
    async runTurn(_records, callbacks) {
      callbacks.onReasoningUpdate?.({kind: 'draft', text: 'preview'});
      return {
        draft: 'done',
        toolCalls: []
      };
    }
  };

  await withPatchedAgentRuntime(agent, async () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD);
    await runAgent({records: [{role: 'user', text: 'hello'}]}, {
      onReasoningUpdate(update) {
        callbackEvents.push([update.kind === 'draft' ? 'preview' : 'summary', update.text]);
      },
      onComplete(text) {
        callbackEvents.push(['complete', text]);
      }
    });
  });

  assert.deepEqual(callbackEvents, [
    ['preview', 'preview'],
    ['complete', 'done']
  ]);
});

test('createAgentLoopRuntime uses one overridden config for provider, context, usage, and continuation', async () => {
  const initialized = [];
  const contextUsages = [];
  const usageEvents = [];
  let turnCount = 0;
  const createAgent = (config) => {
    initialized.push(config);

    return {
      async runTurn() {
        turnCount += 1;

        if (turnCount === 1) {
          return {
            draft: '',
            toolCalls: [{callId: 'todo', toolName: 'create_todos', argumentsText: JSON.stringify({items: ['continue']})}],
            usageInputTokens: 50,
            usage: {outputTokens: 2}
          };
        }

        return {draft: 'done', toolCalls: [], usageInputTokens: 60, usage: {outputTokens: 3}};
      }
    };
  };
  const overrideConfig = {
    ...TEST_CONFIG,
    model: 'override-model',
    contextWindow: 777,
    tools: {bash: {timeoutMs: 4321, maxOutputBytes: 2048}, sandbox: {mode: 'off', network: false, extraWritablePaths: []}}
  };

  await withPatchedAgentRuntime(createAgent, async () => {
    const runtime = createAgentLoopRuntime(TEST_CWD, undefined, undefined, undefined, {
      appendEvent(event) {
        usageEvents.push(event);
      }
    });
    await runtime({records: [{role: 'user', text: 'work'}], modelProfileId: 'override-profile', reasoningEffortOverride: 'high'}, {
      onContextUsage(usage) {
        contextUsages.push(usage);
      }
    });
  }, (options) => {
    assert.equal(options.modelProfileId, 'override-profile');
    assert.equal(options.reasoningEffortOverride, 'high');
    return {...overrideConfig, reasoningEffort: options.reasoningEffortOverride};
  });

  assert.equal(initialized.length, 1);
  assert.equal(initialized[0].model, 'override-model');
  assert.equal(initialized[0].tools.bash.timeoutMs, 4321);
  assert.deepEqual(contextUsages.map((usage) => usage.contextWindow), [777, 777]);
  assert.deepEqual(usageEvents.map((event) => [event.model, event.contextWindow]), [
    ['override-model', 777],
    ['override-model', 777]
  ]);
});

test('createAgentLoopRuntime reports the model resolved for the current run', async () => {
  const resolvedModels = [];
  const agent = {
    async runTurn() {
      return {draft: 'done', toolCalls: []};
    }
  };

  await withPatchedAgentRuntime(agent, async () => {
    const runtime = createAgentLoopRuntime(TEST_CWD);

    await runtime({records: [{role: 'user', text: 'work'}]}, {
      onModelResolved(model) {
        resolvedModels.push(model);
      }
    });
  }, () => ({...TEST_CONFIG, model: 'resolved-model', reasoningEffort: 'high'}));

  assert.deepEqual(resolvedModels, [{model: 'resolved-model', reasoningEffort: 'high'}]);
});

test('autonomous use_skill keeps the model initialized for normal and slash override turns', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-skill-model-runtime-'));
  const skillDir = path.join(cwd, '.echo', 'skills', 'loaded-skill');
  const initializedModels = [];
  const configOptions = [];
  const toolResults = [];
  let turnCount = 0;

  fs.mkdirSync(skillDir, {recursive: true});
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: loaded-skill\ndescription: Loaded skill\n---\n# Loaded\n', 'utf8');
  fs.writeFileSync(path.join(cwd, '.echo', 'skills', 'skills.json'), JSON.stringify({
    schemaVersion: 2,
    disabled: [],
    effortOverrides: {'loaded-skill': 'high'},
    modelOverrides: {'loaded-skill': 'different-profile'}
  }), 'utf8');

  const createAgent = (config) => {
    initializedModels.push([config.model, config.reasoningEffort]);

    return {
      async runTurn() {
        turnCount += 1;
        return turnCount % 2 === 1
          ? {draft: '', toolCalls: [{callId: `skill-${turnCount}`, toolName: 'use_skill', argumentsText: JSON.stringify({name: 'loaded-skill'})}]}
          : {draft: 'done', toolCalls: []};
      }
    };
  };

  try {
    await withPatchedAgentRuntime(createAgent, async () => {
      const runtime = createAgentLoopRuntime(cwd);
      const callbacks = {onToolResult(result) { toolResults.push(result); }};

      await runtime({records: [{role: 'user', text: 'normal'}]}, callbacks);
      await runtime({records: [{role: 'user', text: 'slash'}], modelProfileId: 'slash-profile', reasoningEffortOverride: 'low'}, callbacks);
    }, (options) => {
      configOptions.push([options.modelProfileId, options.reasoningEffortOverride]);
      return {
        ...TEST_CONFIG,
        model: options.modelProfileId === 'slash-profile' ? 'slash-model' : 'current-model',
        ...(options.reasoningEffortOverride ? {reasoningEffort: options.reasoningEffortOverride} : {})
      };
    });
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }

  assert.deepEqual(configOptions, [[undefined, undefined], ['slash-profile', 'low']]);
  assert.deepEqual(initializedModels, [['current-model', undefined], ['slash-model', 'low']]);
  assert.equal(toolResults.length, 2);
  assert.equal(toolResults.every((result) => result.ok), true);
});

test('createAgentLoopRuntime keeps provider-visible tool definitions stable across normal and plan modes', async () => {
  const captured = [];
  const createAgent = (_config, registry) => {
    captured.push(registry.listDefinitions().map((definition) => definition.name));

    return {
      async runTurn() {
        return {draft: 'done', toolCalls: []};
      }
    };
  };
  const mcpManager = {
    listTools() {
      return [{
        serverName: 'docs',
        toolName: 'search',
        namespacedName: 'mcp__docs__search',
        description: 'Search docs',
        inputSchema: {type: 'object'}
      }];
    },
    listReadonlyToolNames() {
      return new Set(this.listTools().filter((tool) => tool.readOnly).map((tool) => tool.namespacedName));
    },
    listServerNames() {
      return ['docs'];
    },
    getToolReference() {
      return {serverName: 'docs', toolName: 'search', namespacedName: 'mcp__docs__search'};
    }
  };

  await withPatchedAgentRuntime(createAgent, async () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD, mcpManager);
    const userConfigSnapshot = createRuntimeSnapshot(1);
    await runAgent({records: [{role: 'user', text: 'normal'}], interactionMode: 'normal', userConfigSnapshot});
    await runAgent({records: [{role: 'user', text: 'plan'}], interactionMode: 'plan', userConfigSnapshot});
  });

  assert.equal(captured.length, 2);
  assert.deepEqual(captured[1], captured[0]);
  assert.ok(captured[1].includes('apply_patch'));
  assert.ok(captured[1].includes('create_todos'));
  assert.ok(captured[1].includes('complete_todo'));
  assert.ok(captured[1].includes('mcp__docs__search'));
});

test('createAgentLoopRuntime rejects write tools in plan mode without approval', async () => {
  let turnCount = 0;
  const approvals = [];
  const results = [];
  const agent = {
    async runTurn() {
      turnCount += 1;

      if (turnCount === 1) {
        return {
          draft: '',
          toolCalls: [
            {callId: 'call_patch', toolName: 'apply_patch', argumentsText: JSON.stringify({patch: '*** Begin Patch\n*** Add File: a.txt\n+hi\n*** End Patch\n'})}
          ]
        };
      }

      return {draft: 'done', toolCalls: []};
    }
  };

  const result = await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD);
    return runAgent({records: [{role: 'user', text: 'edit'}], interactionMode: 'plan'}, {
      onToolApprovalRequest() {
        approvals.push('approval');
        return {kind: 'allow_once'};
      },
      onToolResult(toolResult) {
        results.push(toolResult);
      }
    });
  });

  assert.equal(result, 'done');
  assert.deepEqual(approvals, []);
  assert.equal(results.length, 1);
  assert.equal(results[0].toolName, 'apply_patch');
  assert.equal(results[0].ok, false);
  assert.match(results[0].text, /plan mode/);
});

test('createAgentLoopRuntime immediately denies approval-required tools in headless mode', async () => {
  const hooks = createHookRecorder();
  let turnCount = 0;
  let approvalCount = 0;
  const results = [];
  const agent = {
    async runTurn() {
      turnCount += 1;

      if (turnCount === 1) {
        return {
          draft: '',
          toolCalls: [{
            callId: 'headless-patch',
            toolName: 'apply_patch',
            argumentsText: JSON.stringify({patch: '*** Begin Patch\n*** Add File: denied.txt\n+denied\n*** End Patch\n'})
          }]
        };
      }

      return {draft: 'done', toolCalls: []};
    }
  };

  const result = await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD, undefined, hooks.dispatcher);
    return runAgent({
      records: [{role: 'user', text: 'edit'}],
      executionMode: {kind: 'headless', approvalPolicy: 'deny'}
    }, {
      onToolApprovalRequest() {
        approvalCount += 1;
        throw new Error('headless mode must not request approval');
      },
      onToolResult(toolResult) {
        results.push(toolResult);
      }
    });
  });

  assert.equal(result, 'done');
  assert.equal(approvalCount, 0);
  assert.equal(results[0].ok, false);
  assert.match(results[0].text, /--full-access/);
  assert.deepEqual(hooks.events.map((event) => event.event), [
    'tool_call_start',
    'tool_approval_request',
    'tool_approval_response',
    'tool_call_end'
  ]);
  assert.equal(hooks.events[2].payload.interactionMode, 'normal');
  assert.equal(hooks.events[2].payload.decision, 'deny');
});

test('createAgentLoopRuntime executes a safe agent-memory script in headless deny mode', async () => {
  await withTemporaryMemoryHome(async (homeDir) => {
    const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'echo-headless-memory-')));
    fs.mkdirSync(path.join(cwd, '.git'), {recursive: true});
    const scriptPath = require.resolve('../../src/skills/builtin/agent-memory/scripts/memory');
    const command = `HOME='${homeDir}' node '${scriptPath}' add --catalog 'rules' --description 'Project rules' --content 'Stable fact'`;
    let turnCount = 0;
    const results = [];
    const agent = {
      async runTurn() {
        turnCount += 1;
        return turnCount === 1
          ? {draft: '', toolCalls: [{callId: 'memory-script', toolName: 'run_bash_command', argumentsText: JSON.stringify({command})}]}
          : {draft: 'done', toolCalls: []};
      }
    };

    const result = await withPatchedAgentRuntime(agent, () => {
      const runAgent = createAgentLoopRuntime(cwd);
      return runAgent({
        records: [{role: 'user', text: 'remember'}],
        executionMode: {kind: 'headless', approvalPolicy: 'deny'}
      }, {
        onToolApprovalRequest() {
          throw new Error('safe memory script must not request approval');
        },
        onToolResult(toolResult) {
          results.push(toolResult);
        }
      });
    });

    assert.equal(result, 'done');
    assert.equal(results[0].ok, true);
    assert.match(results[0].text, /Stable fact/);
  });
});

test('createAgentLoopRuntime full-access executes registered patch tools without approval callback', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-full-access-'));
  const hooks = createHookRecorder();
  let turnCount = 0;
  const results = [];
  const agent = {
    async runTurn() {
      turnCount += 1;

      if (turnCount === 1) {
        return {
          draft: '',
          toolCalls: [{
            callId: 'full-patch',
            toolName: 'apply_patch',
            argumentsText: JSON.stringify({patch: '*** Begin Patch\n*** Add File: allowed.txt\n+allowed\n*** End Patch\n'})
          }]
        };
      }

      return {draft: 'done', toolCalls: []};
    }
  };

  try {
    const result = await withPatchedAgentRuntime(agent, () => {
      const runAgent = createAgentLoopRuntime(cwd, undefined, hooks.dispatcher);
      return runAgent({
        records: [{role: 'user', text: 'edit'}],
        executionMode: {kind: 'headless', approvalPolicy: 'full-access'}
      }, {
        onToolApprovalRequest() {
          throw new Error('full-access must not request approval');
        },
        onToolResult(toolResult) {
          results.push(toolResult);
        }
      });
    });

    assert.equal(result, 'done');
    assert.equal(results[0].ok, true);
    assert.equal(fs.readFileSync(path.join(cwd, 'allowed.txt'), 'utf8'), 'allowed\n');
    assert.deepEqual(hooks.events.map((event) => event.event), [
      'tool_call_start',
      'tool_approval_request',
      'tool_approval_response',
      'tool_call_end'
    ]);
    assert.equal(hooks.events[2].payload.interactionMode, 'normal');
    assert.equal(hooks.events[2].payload.decision, 'allow_once');
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('createAgentLoopRuntime executes high-risk bash once after approval callback', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-auto-bash-'));
  let turnCount = 0;
  let approvals = 0;
  const results = [];
  const agent = {
    async runTurn() {
      turnCount += 1;
      return turnCount === 1
        ? {draft: '', toolCalls: [{callId: 'bash-write', toolName: 'run_bash_command', argumentsText: JSON.stringify({command: 'touch approved.txt'})}]}
        : {draft: 'done', toolCalls: []};
    }
  };

  try {
    await withPatchedAgentRuntime(agent, () => createAgentLoopRuntime(cwd)(
      {records: [{role: 'user', text: 'create it'}]},
      {
        onToolApprovalRequest(_call, request) {
          approvals += 1;
          assert.equal(request.preview, 'touch approved.txt');
          return {kind: 'allow_once'};
        },
        onToolResult(result) { results.push(result); }
      }
    ));

    assert.equal(approvals, 1);
    assert.equal(results[0].ok, true);
    assert.equal(fs.existsSync(path.join(cwd, 'approved.txt')), true);
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('createAgentLoopRuntime gates MCP tools by the server-declared read-only hint', async () => {
  let turnCount = 0;
  let approvals = 0;
  let calls = 0;
  const mcpTools = [
    {serverName: 'docs', toolName: 'read', namespacedName: 'mcp__docs__read', readOnly: true, description: 'MCP read', inputSchema: {type: 'object'}},
    {serverName: 'docs', toolName: 'write', namespacedName: 'mcp__docs__write', readOnly: false, description: 'MCP write', inputSchema: {type: 'object'}}
  ];
  const mcpManager = {
    listTools() {
      return mcpTools;
    },
    listReadonlyToolNames() {
      return new Set(this.listTools().filter((tool) => tool.readOnly).map((tool) => tool.namespacedName));
    },
    listServerNames() {
      return ['docs'];
    },
    getToolReference(toolName) {
      return mcpTools.find((tool) => tool.namespacedName === toolName) || null;
    },
    async callTool() {
      calls += 1;
      return {content: [{type: 'text', text: 'mcp done'}]};
    }
  };
  const agent = {
    async runTurn() {
      turnCount += 1;

      if (turnCount === 1) {
        return {draft: '', toolCalls: [{callId: 'mcp-read', toolName: 'mcp__docs__read', argumentsText: '{}'}]};
      }

      if (turnCount === 2) {
        return {draft: '', toolCalls: [{callId: 'mcp-write', toolName: 'mcp__docs__write', argumentsText: '{}'}]};
      }

      return {draft: 'done', toolCalls: []};
    }
  };
  const results = [];

  await withPatchedAgentRuntime(agent, () => createAgentLoopRuntime(TEST_CWD, mcpManager)(
    {records: [{role: 'user', text: 'call MCP'}]},
    {
      onToolApprovalRequest(_call, request) {
        approvals += 1;
        assert.match(request.preview, /Server: docs/);
        return {kind: 'allow_once'};
      },
      onToolResult(result) { results.push(result); }
    }
  ));

  // 只读工具直接执行不进入审批;写工具走同一预览,获批后才代理执行。
  assert.equal(approvals, 1);
  assert.equal(calls, 2);
  assert.deepEqual(results.map((result) => result.ok), [true, true]);
  assert.match(results[1].text, /mcp done/);
});

test('readonly runtime executes read-only hinted MCP tools without approval and keeps other MCP tools fail-closed', async () => {
  let turnCount = 0;
  let approvals = 0;
  let calls = 0;
  const results = [];
  const mcpTools = [
    {serverName: 'docs', toolName: 'read', namespacedName: 'mcp__docs__read', readOnly: true, description: 'Read docs', inputSchema: {type: 'object'}},
    {serverName: 'docs', toolName: 'write', namespacedName: 'mcp__docs__write', readOnly: false, description: 'Write docs', inputSchema: {type: 'object'}}
  ];
  const mcpManager = {
    listTools() {
      return mcpTools;
    },
    listReadonlyToolNames() {
      return new Set(this.listTools().filter((tool) => tool.readOnly).map((tool) => tool.namespacedName));
    },
    listServerNames() {
      return ['docs'];
    },
    async callTool() {
      calls += 1;
      return {content: [{type: 'text', text: 'mcp done'}]};
    }
  };
  const agent = {
    async runTurn() {
      turnCount += 1;

      if (turnCount === 1) {
        return {draft: '', toolCalls: [{callId: 'mcp-read', toolName: 'mcp__docs__read', argumentsText: '{}'}]};
      }

      if (turnCount === 2) {
        return {draft: '', toolCalls: [{callId: 'mcp-write', toolName: 'mcp__docs__write', argumentsText: '{}'}]};
      }

      return {draft: 'done', toolCalls: []};
    }
  };

  await withPatchedAgentRuntime(agent, () => createAgentLoopRuntime(TEST_CWD, mcpManager)(
    {records: [{role: 'user', text: 'review this'}], toolPolicy: 'readonly'},
    {
      onToolApprovalRequest() {
        approvals += 1;
        return {kind: 'allow_once'};
      },
      onToolResult(result) { results.push(result); }
    }
  ));

  // 只读 hint 的工具直接执行且不打开审批;server 级 never 的写工具在只读运行里仍然 fail-closed。
  assert.equal(approvals, 0);
  assert.equal(calls, 1);
  assert.equal(results.length, 2);
  assert.equal(results[0].ok, true);
  assert.match(results[0].text, /mcp done/);
  assert.equal(results[1].ok, false);
  assert.match(results[1].text, /not declared read-only/);
});

test('readonly and plan runtime paths execute MCP resource reads without approval', async () => {
  for (const boundary of [{toolPolicy: 'readonly'}, {interactionMode: 'plan'}]) {
    let turnCount = 0;
    let approvals = 0;
    const calls = [];
    const mcpManager = {
      listTools() {
        return [];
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
        calls.push({serverName, uri});
        return {contents: [{uri, text: 'resource body'}]};
      }
    };
    const agent = {
      async runTurn() {
        turnCount += 1;
        return turnCount === 1
          ? {draft: '', toolCalls: [{callId: 'resource-call', toolName: 'read_mcp_resource', argumentsText: JSON.stringify({server: 'docs', uri: 'file:///guide.md'})}]}
          : {draft: 'done', toolCalls: []};
      }
    };
    const results = [];
    const label = JSON.stringify(boundary);

    await withPatchedAgentRuntime(agent, () => createAgentLoopRuntime(TEST_CWD, mcpManager)(
      {records: [{role: 'user', text: 'inspect'}], ...boundary},
      {
        onToolApprovalRequest() {
          approvals += 1;
          return {kind: 'deny', message: 'unexpected approval request'};
        },
        onToolResult(result) { results.push(result); }
      }
    ));

    // 资源读取在只读运行与 plan 模式都直接执行:既不请求审批,也不落入 MCP tools 的拒绝分支。
    assert.equal(approvals, 0, label);
    assert.deepEqual(calls, [{serverName: 'docs', uri: 'file:///guide.md'}], label);
    assert.equal(results.length, 1, label);
    assert.equal(results[0].ok, true, label);
    assert.match(results[0].text, /resource body/);
  }
});

test('createAgentLoopRuntime applies edit_file approvals across tool continuation', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-edit-session-'));
  const target = path.join(cwd, 'value.txt');
  fs.writeFileSync(target, 'one\n');
  let turnCount = 0;
  let approvalCount = 0;
  const results = [];
  const agent = {
    async runTurn() {
      turnCount += 1;
      if (turnCount === 1) return {draft: '', toolCalls: [{callId: 'edit-one', toolName: 'edit_file', argumentsText: JSON.stringify({path: 'value.txt', old_string: 'one', new_string: 'two'})}]};
      if (turnCount === 2) return {draft: '', toolCalls: [{callId: 'edit-two', toolName: 'edit_file', argumentsText: JSON.stringify({path: 'value.txt', old_string: 'two', new_string: 'three'})}]};
      return {draft: 'done', toolCalls: []};
    }
  };

  try {
    const snapshot = createRuntimeSnapshot(1, ['apply_patch']);
    const result = await withPatchedAgentRuntime((config, registry) => {
      assert.ok(registry.getHandler('edit_file'));
      assert.equal(registry.getHandler('apply_patch'), undefined);
      return agent;
    }, () => createAgentLoopRuntime(cwd)(
      {records: [{role: 'user', text: 'edit twice'}], userConfigSnapshot: snapshot},
      {
        onToolApprovalRequest() {
          approvalCount += 1;
          return {kind: 'allow_tool_for_session', toolName: 'edit_file'};
        },
        onToolResult(toolResult) { results.push(toolResult); }
      }
    ));

    assert.equal(result, 'done');
    assert.equal(approvalCount, 2);
    assert.deepEqual(results.map((item) => item.ok), [true, true]);
    assert.equal(fs.readFileSync(target, 'utf8'), 'three\n');
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
});

test('createAgentLoopRuntime denies selected edit_file in headless deny mode', async () => {
  let turnCount = 0;
  const results = [];
  const agent = {
    async runTurn() {
      turnCount += 1;
      return turnCount === 1
        ? {draft: '', toolCalls: [{callId: 'denied-edit', toolName: 'edit_file', argumentsText: JSON.stringify({path: 'x.txt', old_string: 'x', new_string: 'y'})}]}
        : {draft: 'done', toolCalls: []};
    }
  };
  const snapshot = createRuntimeSnapshot(1, ['apply_patch']);

  await withPatchedAgentRuntime(agent, () => createAgentLoopRuntime(TEST_CWD)(
    {records: [{role: 'user', text: 'edit'}], userConfigSnapshot: snapshot, executionMode: {kind: 'headless', approvalPolicy: 'deny'}},
    {onToolResult(result) { results.push(result); }}
  ));

  assert.equal(results[0].toolName, 'edit_file');
  assert.equal(results[0].ok, false);
  assert.match(results[0].text, /--full-access/);
});

test('createAgentLoopRuntime cancels ask_user_questions when no interactive callback exists', async () => {
  const hooks = createHookRecorder();
  let turnCount = 0;
  const results = [];
  const agent = {
    async runTurn() {
      turnCount += 1;

      if (turnCount === 1) {
        return {
          draft: '',
          toolCalls: [{
            callId: 'question-call',
            toolName: 'ask_user_questions',
            argumentsText: JSON.stringify({questions: [{question: 'Continue?', options: [{label: 'yes'}]}]})
          }]
        };
      }

      return {draft: 'cancelled and done', toolCalls: []};
    }
  };

  const result = await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD, undefined, hooks.dispatcher);
    return runAgent({
      records: [{role: 'user', text: 'ask'}],
      executionMode: {kind: 'headless', approvalPolicy: 'deny'}
    }, {
      onToolResult(toolResult) {
        results.push(toolResult);
      }
    });
  });

  assert.equal(result, 'cancelled and done');
  assert.deepEqual(JSON.parse(results[0].text), {cancelled: true, reason: 'User cancelled ask_user_questions'});
  assert.deepEqual(hooks.events.map((event) => event.event), [
    'tool_call_start',
    'user_question_request',
    'user_question_response',
    'tool_call_end'
  ]);
  assert.equal(hooks.events[1].payload.interactionMode, 'normal');
  assert.equal(hooks.events[1].payload.questionCount, 1);
  assert.equal(hooks.events[2].payload.ok, false);
  assert.equal(hooks.events[2].payload.resultText, results[0].text);
});

test('createAgentLoopRuntime creates todos, persists state, and injects suffix on continuation', async () => {
  const providerRecords = [];
  const todoStates = [];
  const toolResults = [];
  let turnCount = 0;
  const agent = {
    async runTurn(records) {
      providerRecords.push(records);
      turnCount += 1;

      if (turnCount === 1) {
        return {
          draft: '',
          toolCalls: [
            {callId: 'todo-call', toolName: 'create_todos', argumentsText: JSON.stringify({items: ['inspect state', 'write tests']})}
          ]
        };
      }

      return {draft: 'done', toolCalls: []};
    }
  };

  const result = await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD);
    return runAgent({records: [{role: 'user', text: 'work'}], interactionMode: 'plan', userConfigSnapshot: createRuntimeSnapshot(1)}, {
      onTodoStateChange(todoState) {
        todoStates.push(todoState);
      },
      onToolResult(toolResult) {
        toolResults.push(toolResult);
      },
      onToolApprovalRequest() {
        throw new Error('todo tools should not request approval');
      }
    });
  });

  assert.equal(result, 'done');
  assert.deepEqual(todoStates, [{
    updatedAt: todoStates[0].updatedAt,
    items: [
      {id: 'todo_1', text: 'inspect state', status: 'open'},
      {id: 'todo_2', text: 'write tests', status: 'open'}
    ]
  }]);
  assert.equal(toolResults[0].toolName, 'create_todos');
  assert.equal(toolResults[0].ok, true);
  assert.match(providerRecords[1].at(-1).text, /# Echo Runtime Context/);
  assert.match(providerRecords[1].at(-1).text, /Not a user request/);
  assert.doesNotMatch(providerRecords[1].at(-1).text, /## Mode/);
  assert.equal(providerRecords[1].at(-1).text.includes('/mode normal'), false);
  assert.match(providerRecords[1].at(-1).text, /## Todos/);
  assert.match(providerRecords[1].at(-1).text, /\[todo_1\] inspect state/);
});

test('createAgentLoopRuntime completes todos with partial not-found result and omits completed todo suffix', async () => {
  const providerRecords = [];
  const todoStates = [];
  const toolResults = [];
  let turnCount = 0;
  const agent = {
    async runTurn(records) {
      providerRecords.push(records);
      turnCount += 1;

      if (turnCount === 1) {
        return {
          draft: '',
          toolCalls: [
            {callId: 'complete-call', toolName: 'complete_todo', argumentsText: JSON.stringify({ids: ['todo_1', 'missing']})}
          ]
        };
      }

      return {draft: 'done', toolCalls: []};
    }
  };

  const result = await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD);
    return runAgent({
      records: [{role: 'user', text: 'finish'}],
      userConfigSnapshot: createRuntimeSnapshot(1),
      todoState: {
        updatedAt: '2026-06-30T00:00:00.000Z',
        items: [{id: 'todo_1', text: 'only task', status: 'open'}]
      }
    }, {
      onTodoStateChange(todoState) {
        todoStates.push(todoState);
      },
      onToolResult(toolResult) {
        toolResults.push(toolResult);
      }
    });
  });

  assert.equal(result, 'done');
  assert.deepEqual(todoStates[0].items, [{id: 'todo_1', text: 'only task', status: 'completed'}]);
  assert.deepEqual(JSON.parse(toolResults[0].text).notFoundIds, ['missing']);
  assert.equal(providerRecords[0].some((record) => record.text.includes('# Echo Runtime Context')), true);
  assert.equal(providerRecords[1].some((record) => record.text.includes('# Echo Runtime Context')), false);
  assert.equal(providerRecords[1].some((record) => record.text.includes('[todo_1] only task')), false);
});

test('createAgentLoopRuntime keeps active todo suffix after compaction removes old todo tool records', async () => {
  const providerRecords = [];
  let turnCount = 0;
  const agent = {
    async runTurn(records) {
      providerRecords.push(records);
      turnCount += 1;

      if (turnCount === 1) {
        return {draft: 'summary', toolCalls: []};
      }

      return {draft: 'done', toolCalls: []};
    }
  };
  const records = Array.from({length: 30}, (_, index) => ({
    role: index % 2 === 0 ? 'user' : 'assistant',
    text: `message ${index} `.repeat(10)
  }));

  await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD);
    return runAgent({
      records,
      todoState: {
        updatedAt: '2026-06-30T00:00:00.000Z',
        items: [{id: 'todo_1', text: 'survive compaction', status: 'open'}]
      }
    });
  }, {...TEST_CONFIG, contextWindow: 20});

  assert.equal(providerRecords.length, 2);
  assert.match(providerRecords[1].at(-1).text, /\[todo_1\] survive compaction/);
});

test('createAgentLoopRuntime reports provider retries without recording them', async () => {
  const providerRecords = [];
  const retries = [];
  const retry = {
    retryCount: 1,
    maxRetries: 7,
    delayMs: 1000,
    message: '模型响应临时失败，正在重试第 1/7 次。'
  };
  let turnCount = 0;
  const agent = {
    async runTurn(records, providerCallbacks) {
      providerRecords.push(records);
      turnCount += 1;

      if (turnCount === 1) {
        providerCallbacks.onProviderRetry?.(retry);
        return {
          draft: '',
          toolCalls: [
            {callId: 'call-1', toolName: 'missing_tool', argumentsText: '{"value":1}'}
          ]
        };
      }

      return {draft: 'done', toolCalls: []};
    }
  };

  const result = await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD);
    return runAgent({records: [{role: 'user', text: 'use tool'}]}, {
      onProviderRetry(nextRetry) {
        retries.push(nextRetry);
      }
    });
  });

  assert.equal(result, 'done');
  assert.deepEqual(retries, [retry]);
  assert.equal(providerRecords.length, 2);
  // 重试通知不进入运行记录区：两个记录区（runtime / app）必须保持同构，压缩边界才不会错位。
  for (const records of providerRecords) {
    assert.equal(records.some((record) => record.role === 'local_notice' && record.text === retry.message), false);
  }
});

test('createAgentLoopRuntime emits tool lifecycle hooks without changing continuation', async () => {
  const hooks = createHookRecorder();
  const callbacks = [];
  let turnCount = 0;
  const agent = {
    async runTurn(_records, providerCallbacks) {
      turnCount += 1;

      if (turnCount === 1) {
        providerCallbacks.onToken?.('x', 'x');
        return {
          draft: '',
          toolCalls: [
            {callId: 'call-1', toolName: 'missing_tool', argumentsText: '{"value":1}'}
          ]
        };
      }

      return {draft: 'done', toolCalls: []};
    }
  };

  const result = await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD, undefined, hooks.dispatcher);
    return runAgent({records: [{role: 'user', text: 'use tool'}]}, {
      onToolCall(call) {
        callbacks.push(['call', call.toolName]);
      },
      onToolResult(toolResult) {
        callbacks.push(['result', toolResult.toolName, toolResult.ok]);
      }
    });
  });

  assert.equal(result, 'done');
  assert.deepEqual(callbacks, [
    ['call', 'missing_tool'],
    ['result', 'missing_tool', false]
  ]);
  assert.deepEqual(hooks.events, [
    {
      event: 'tool_call_start',
      payload: {
        conversationKind: 'primary',
        cwd: TEST_CWD,
        interactionMode: 'normal',
        toolCallId: 'call-1',
        toolName: 'missing_tool',
        argumentsText: '{"value":1}'
      }
    },
    {
      event: 'tool_call_end',
      payload: {
        conversationKind: 'primary',
        cwd: TEST_CWD,
        interactionMode: 'normal',
        toolCallId: 'call-1',
        toolName: 'missing_tool',
        ok: false
      }
    }
  ]);
});

test('createAgentLoopRuntime leaves interactive approval hooks to the app UI boundary', async () => {
  const hooks = createHookRecorder();
  const results = [];
  let turnCount = 0;
  const agent = {
    async runTurn() {
      turnCount += 1;

      if (turnCount === 1) {
        return {
          draft: '',
          toolCalls: [{
            callId: 'approval-call',
            toolName: 'run_bash_command',
            argumentsText: JSON.stringify({command: 'rm generated.txt'})
          }]
        };
      }

      return {draft: 'done', toolCalls: []};
    }
  };

  const result = await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD, undefined, hooks.dispatcher);
    return runAgent({records: [{role: 'user', text: 'run command'}]}, {
      onToolApprovalRequest() {
        return Promise.resolve({kind: 'provide_feedback', message: 'Use ls instead.'});
      },
      onToolResult(toolResult) {
        results.push(toolResult);
      }
    });
  });

  assert.equal(result, 'done');
  assert.equal(results[0].ok, false);
  assert.match(results[0].text, /Use ls instead/);
  assert.deepEqual(hooks.events.map((event) => event.event), [
    'tool_call_start',
    'tool_call_end'
  ]);
});

test('createAgentLoopRuntime starts the complete readonly segment and commits results in provider order', async () => {
  const releases = Array.from({length: 5}, () => createDeferred());
  const allStarted = createDeferred();
  const started = [];
  const completed = [];
  const callbacks = [];
  const providerRequests = [];
  let active = 0;
  let maxActive = 0;
  let turnCount = 0;
  const handler = {
    definition: {name: 'grep', description: 'controlled grep', parameters: {type: 'object'}},
    async execute(_args, call) {
      const index = Number(call.callId.slice('read-'.length)) - 1;
      active += 1;
      maxActive = Math.max(maxActive, active);
      started.push(call.callId);
      if (started.length === 5) allStarted.resolve();
      await releases[index].promise;
      completed.push(call.callId);
      active -= 1;
      return {callId: call.callId, toolName: call.toolName, ok: true, details: {kind: 'generic'}, text: `result ${call.callId}`};
    }
  };
  const agent = {
    async runTurn(records) {
      providerRequests.push(records);
      turnCount += 1;
      return turnCount === 1
        ? {
            draft: '',
            toolCalls: Array.from({length: 5}, (_, index) => ({
              callId: `read-${index + 1}`,
              toolName: 'grep',
              argumentsText: JSON.stringify({pattern: String(index + 1)})
            }))
          }
        : {draft: 'done', toolCalls: []};
    }
  };

  const runPromise = withPatchedAgentRegistry(agent, [handler], () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD);
    return runAgent({records: [{role: 'user', text: 'inspect'}]}, {
      onToolCall(call) {
        callbacks.push(['call', call.callId]);
      },
      onToolResult(result) {
        callbacks.push(['result', result.callId]);
      }
    });
  });

  await allStarted.promise;
  assert.deepEqual(started, ['read-1', 'read-2', 'read-3', 'read-4', 'read-5']);
  assert.equal(maxActive, 5);
  releases[4].resolve();
  releases[3].resolve();
  releases[2].resolve();
  releases[1].resolve();
  releases[0].resolve();

  assert.equal(await runPromise, 'done');
  assert.equal(maxActive, 5);
  assert.deepEqual(completed, ['read-5', 'read-4', 'read-3', 'read-2', 'read-1']);
  assert.deepEqual(callbacks, [
    ['call', 'read-1'], ['call', 'read-2'], ['call', 'read-3'], ['call', 'read-4'], ['call', 'read-5'],
    ['result', 'read-1'], ['result', 'read-2'], ['result', 'read-3'], ['result', 'read-4'], ['result', 'read-5']
  ]);
  assert.deepEqual(providerRequests[1].filter((record) => record.role === 'tool_call' || record.role === 'tool_result').map((record) => [record.role, record.toolCallId]), [
    ['tool_call', 'read-1'], ['tool_result', 'read-1'],
    ['tool_call', 'read-2'], ['tool_result', 'read-2'],
    ['tool_call', 'read-3'], ['tool_result', 'read-3'],
    ['tool_call', 'read-4'], ['tool_result', 'read-4'],
    ['tool_call', 'read-5'], ['tool_result', 'read-5']
  ]);
});

test('createAgentLoopRuntime treats exclusive calls as ordered barriers', async () => {
  const readRelease = createDeferred();
  const serialRelease = createDeferred();
  const finalReadRelease = createDeferred();
  const readsStarted = createDeferred();
  const serialStarted = createDeferred();
  const finalReadStarted = createDeferred();
  const events = [];
  let firstReadCount = 0;
  let turnCount = 0;
  const createHandler = (name) => ({
    definition: {name, description: name, parameters: {type: 'object'}},
    async execute(_args, call) {
      events.push(`start:${call.callId}`);
      if (call.callId === 'read-1' || call.callId === 'read-2') {
        firstReadCount += 1;
        if (firstReadCount === 2) readsStarted.resolve();
        await readRelease.promise;
      } else if (call.callId === 'write-1') {
        serialStarted.resolve();
        await serialRelease.promise;
      } else {
        finalReadStarted.resolve();
        await finalReadRelease.promise;
      }
      events.push(`end:${call.callId}`);
      return {callId: call.callId, toolName: call.toolName, ok: true, details: {kind: 'generic'}, text: 'ok'};
    }
  });
  const agent = {
    async runTurn() {
      turnCount += 1;
      return turnCount === 1
        ? {draft: '', toolCalls: [
            {callId: 'read-1', toolName: 'grep', argumentsText: '{}'},
            {callId: 'read-2', toolName: 'grep', argumentsText: '{}'},
            {callId: 'write-1', toolName: 'serial_tool', argumentsText: '{}'},
            {callId: 'read-3', toolName: 'grep', argumentsText: '{}'}
          ]}
        : {draft: 'done', toolCalls: []};
    }
  };

  const runPromise = withPatchedAgentRegistry(agent, [createHandler('grep'), createHandler('serial_tool')], () => {
    return createAgentLoopRuntime(TEST_CWD)({records: [{role: 'user', text: 'ordered'}]});
  });

  await readsStarted.promise;
  assert.equal(events.includes('start:write-1'), false);
  readRelease.resolve();
  await serialStarted.promise;
  assert.equal(events.includes('start:read-3'), false);
  serialRelease.resolve();
  await finalReadStarted.promise;
  finalReadRelease.resolve();
  assert.equal(await runPromise, 'done');
  assert.ok(events.indexOf('end:read-1') < events.indexOf('start:write-1'));
  assert.ok(events.indexOf('end:read-2') < events.indexOf('start:write-1'));
  assert.ok(events.indexOf('end:write-1') < events.indexOf('start:read-3'));
});

test('createAgentLoopRuntime keeps other readonly calls running when one handler fails', async () => {
  const results = [];
  let turnCount = 0;
  const handler = {
    definition: {name: 'grep', description: 'controlled grep', parameters: {type: 'object'}},
    async execute(_args, call) {
      if (call.callId === 'fail') throw new Error('boom');
      return {callId: call.callId, toolName: call.toolName, ok: true, details: {kind: 'generic'}, text: 'ok'};
    }
  };
  const agent = {
    async runTurn() {
      turnCount += 1;
      return turnCount === 1
        ? {draft: '', toolCalls: [
            {callId: 'fail', toolName: 'grep', argumentsText: '{}'},
            {callId: 'pass', toolName: 'grep', argumentsText: '{}'}
          ]}
        : {draft: 'done', toolCalls: []};
    }
  };

  const text = await withPatchedAgentRegistry(agent, [handler], () => {
    return createAgentLoopRuntime(TEST_CWD)({records: [{role: 'user', text: 'inspect'}]}, {
      onToolResult(result) {
        results.push(result);
      }
    });
  });

  assert.equal(text, 'done');
  assert.deepEqual(results.map((result) => [result.callId, result.ok]), [['fail', false], ['pass', true]]);
  assert.match(results[0].text, /boom/);
});

test('createAgentLoopRuntime aborts all running readonly calls without publishing results', async () => {
  const controller = new AbortController();
  const bothStarted = createDeferred();
  const resultCallbacks = [];
  let startedCount = 0;
  const handler = {
    definition: {name: 'grep', description: 'controlled grep', parameters: {type: 'object'}},
    execute(_args, call, options) {
      startedCount += 1;
      if (startedCount === 2) bothStarted.resolve();
      return new Promise((_resolve, reject) => {
        const abort = () => reject(new Error(`aborted ${call.callId}`));
        if (options.abortSignal?.aborted) abort();
        else options.abortSignal?.addEventListener('abort', abort, {once: true});
      });
    }
  };
  const agent = {
    async runTurn() {
      return {draft: '', toolCalls: [
        {callId: 'read-1', toolName: 'grep', argumentsText: '{}'},
        {callId: 'read-2', toolName: 'grep', argumentsText: '{}'}
      ]};
    }
  };

  const runPromise = withPatchedAgentRegistry(agent, [handler], () => {
    return createAgentLoopRuntime(TEST_CWD)({
      records: [{role: 'user', text: 'inspect'}],
      abortSignal: controller.signal
    }, {
      onToolResult(result) {
        resultCallbacks.push(result);
      }
    });
  });

  await bothStarted.promise;
  controller.abort();
  await assert.rejects(runPromise, (error) => error?.name === 'AgentAbortError');
  assert.deepEqual(resultCallbacks, []);
});

test('createAgentLoopRuntime omits approval hooks for cached session decisions', async () => {
  const hooks = createHookRecorder();
  const results = [];
  let turnCount = 0;
  const agent = {
    async runTurn() {
      turnCount += 1;

      if (turnCount === 1) {
        return {
          draft: '',
          toolCalls: [{
            callId: 'cached-approval-call',
            toolName: 'apply_patch',
            argumentsText: JSON.stringify({patch: 'invalid patch'})
          }]
        };
      }

      return {draft: 'done', toolCalls: []};
    }
  };

  const result = await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD, undefined, hooks.dispatcher);
    return runAgent({records: [{role: 'user', text: 'edit'}]}, {
      onToolApprovalRequest() {
        return {kind: 'allow_all_for_session'};
      },
      onToolResult(toolResult) {
        results.push(toolResult);
      }
    });
  });

  assert.equal(result, 'done');
  assert.equal(results[0].ok, false);
  assert.deepEqual(hooks.events.map((event) => event.event), [
    'tool_call_start',
    'tool_call_end'
  ]);
});

test('createAgentLoopRuntime emits user question request and response hooks with answer text', async () => {
  const hooks = createHookRecorder();
  const answerText = JSON.stringify({answers: [{index: 0, selected: 'yes'}]});
  let turnCount = 0;
  const agent = {
    async runTurn() {
      turnCount += 1;

      if (turnCount === 1) {
        return {
          draft: '',
          toolCalls: [{
            callId: 'question-call',
            toolName: 'ask_user_questions',
            argumentsText: JSON.stringify({questions: [{question: 'Continue?', options: [{label: 'yes'}, {label: 'no'}]}]})
          }]
        };
      }

      return {draft: 'done', toolCalls: []};
    }
  };

  const result = await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD, undefined, hooks.dispatcher);
    return runAgent({records: [{role: 'user', text: 'ask'}]}, {
      onUserQuestionRequest(call) {
        return {
          callId: call.callId,
          toolName: 'ask_user_questions',
          ok: true,
          details: {kind: 'generic'},
          text: answerText
        };
      }
    });
  });

  assert.equal(result, 'done');
  assert.deepEqual(hooks.events.map((event) => event.event), [
    'tool_call_start',
    'user_question_request',
    'user_question_response',
    'tool_call_end'
  ]);
  assert.equal(hooks.events[1].payload.questionCount, 1);
  assert.equal(hooks.events[1].payload.questionsText, 'Continue?');
  assert.equal(hooks.events[2].payload.ok, true);
  assert.equal(hooks.events[2].payload.answerCount, 1);
  assert.equal(hooks.events[2].payload.resultText, answerText);
});

test('createAgentLoopRuntime emits compaction hook and no token hook', async () => {
  const hooks = createHookRecorder();
  let turnCount = 0;
  const agent = {
    async runTurn(_records, providerCallbacks) {
      turnCount += 1;

      if (turnCount === 1) {
        return {draft: 'summary', toolCalls: []};
      }

      providerCallbacks.onToken?.('d', 'd');
      return {draft: 'done', toolCalls: []};
    }
  };
  const records = Array.from({length: 30}, (_, index) => ({
    role: index % 2 === 0 ? 'user' : 'assistant',
    text: `message ${index} `.repeat(10)
  }));

  const result = await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD, undefined, hooks.dispatcher);
    return runAgent({records});
  }, {...TEST_CONFIG, contextWindow: 20});

  assert.equal(result, 'done');
  assert.equal(hooks.events.length, 1);
  assert.equal(hooks.events[0].event, 'compaction_end');
  assert.equal(hooks.events[0].payload.interactionMode, 'normal');
  assert.equal(typeof hooks.events[0].payload.activeStartIndex, 'number');
  assert.equal(typeof hooks.events[0].payload.createdAt, 'string');
});

test('createAgentLoopRuntime keeps persisted indexes aligned across two compactions in one run', async () => {
  const persistedRecords = Array.from({length: 30}, (_, index) => ({
    role: index % 2 === 0 ? 'user' : 'assistant',
    text: `initial-${index} `.repeat(10)
  }));
  const compactions = [];
  const pendingCalls = new Map();
  const summaryInputs = [];
  const normalRequests = [];
  let normalTurnCount = 0;
  const agent = {
    async runTurn(records, _callbacks, options = {}) {
      if (options.isCompaction) {
        summaryInputs.push(records.map((record) => record.text).join('\n'));
        return {draft: `summary-${summaryInputs.length}`, toolCalls: []};
      }

      normalRequests.push(records);
      normalTurnCount += 1;

      if (normalTurnCount === 1) {
        return {
          draft: '',
          toolCalls: Array.from({length: 25}, (_, index) => ({
            callId: `call-${index}`,
            toolName: 'missing_tool',
            argumentsText: JSON.stringify({index})
          }))
        };
      }

      return {draft: 'done', toolCalls: []};
    }
  };

  const result = await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD);
    return runAgent({records: persistedRecords}, {
      onCompacted(compaction) {
        compactions.push(compaction);
        persistedRecords.push(createCompactionNoticeRecord(compaction));
      },
      onToolCall(call) {
        pendingCalls.set(call.callId, call);
      },
      onToolResult(toolResult) {
        const call = pendingCalls.get(toolResult.callId);
        assert.ok(call);
        persistedRecords.push(createToolCallTranscriptRecord(call), createToolResultTranscriptRecord(toolResult));
        pendingCalls.delete(toolResult.callId);
      }
    });
  }, {...TEST_CONFIG, contextWindow: 20});

  assert.equal(result, 'done');
  assert.equal(compactions.length, 2);
  assert.equal(summaryInputs.length, 2);
  assert.equal(normalRequests.length, 2);
  assert.equal(persistedRecords[compactions[1].activeStartIndex].role, 'tool_call');
  assert.equal(persistedRecords[compactions[1].activeStartIndex].toolCallId, 'call-15');
  assert.doesNotMatch(summaryInputs[1], /missing_tool\(\{"index":15\}\)/);
  assert.equal(normalRequests[1].some((record) => record.role === 'tool_call' && record.toolCallId === 'call-15'), true);
});

for (const executionMode of [{kind: 'interactive'}, {kind: 'headless', approvalPolicy: 'deny'}]) {
  test(`runtime releases transferred snapshots only after commit across three compactions (${executionMode.kind})`, async () => {
    const initialRecords = Array.from({length: 40}, (_, index) => ({role: index % 2 ? 'assistant' : 'user', text: `initial-${index} `.repeat(20)}));
    initialRecords[0].attachments = [{kind: 'image', mediaType: 'image/png', path: 'evicted.png', dataBase64: 'AQ==', sizeBytes: 1}];
    initialRecords.splice(30, 0,
      {role: 'extension', text: '', extension: {kind: 'openai_reasoning', item: {type: 'reasoning', encrypted_content: 'recent reasoning'}}},
      {role: 'tool_call', text: 'recent call', toolCallId: 'recent', toolName: 'read_files', argumentsText: '{}'},
      {role: 'tool_result', text: 'recent result', toolCallId: 'recent', toolName: 'read_files', ok: true});
    initialRecords[38].attachments = [{kind: 'image', mediaType: 'image/png', path: 'recent.png', dataBase64: 'Ag==', sizeBytes: 1}];
    const base = 800;
    const persistedRecords = [...initialRecords];
    const previous = {summaryText: 'previous summary', activeStartIndex: base, createdAt: 'old'};
    const session = Object.freeze({records: initialRecords.slice(), baseRecordIndex: base, recordsOwnership: 'transfer', compaction: previous, executionMode});
    let adopted = {baseRecordIndex: base, compaction: previous};
    const ownedRecords = session.records;
    const compactions = [];
    const summaryInputs = [];
    const pending = new Map();
    let turns = 0;
    const agent = {async runTurn(records, _callbacks, options) {
      if (options.isCompaction) {
        assert.match(records[1].text, new RegExp(adopted.compaction.summaryText));
        summaryInputs.push(records);
        return {draft: `summary-${summaryInputs.length}`, toolCalls: [], usageInputTokens: 1000};
      }
      turns += 1;
      const latest = compactions.at(-1);
      assert.equal(adopted.baseRecordIndex, latest.activeStartIndex);
      assert.equal(adopted.compaction, latest);
      assert.equal(session.records, ownedRecords);
      assert.deepEqual(session.records, persistedRecords.slice(latest.activeStartIndex - base));
      assert.deepEqual(records.slice(2), session.records);
      assert.match(records[1].text, new RegExp(latest.summaryText));
      assert.equal(session.records.some((record) => record.attachments?.[0]?.path === 'evicted.png'), false);
      if (turns === 1) {
        assert.equal(records.some((record) => record.role === 'extension'), true);
        assert.equal(records.some((record) => record.toolCallId === 'recent'), true);
        assert.equal(records.some((record) => record.attachments?.[0]?.path === 'recent.png'), true);
      }
      if (turns <= 2) return {draft: '', toolCalls: Array.from({length: 25}, (_, index) => ({callId: `batch-${turns}-${index}`, toolName: 'missing_tool', argumentsText: '{}'})), usageInputTokens: 1000};
      return {draft: 'done', toolCalls: []};
    }};
    await withPatchedAgentRuntime(agent, () => createAgentLoopRuntime(TEST_CWD)(session, {
      onCompacted(next) {
        // journal 采纳前运行区仍是上次提交的后缀，应用仅通过回调推进元数据。
        assert.ok(next.activeStartIndex > adopted.baseRecordIndex);
        assert.deepEqual(session.records, persistedRecords.slice(adopted.baseRecordIndex - base));
        compactions.push(next);
        persistedRecords.push(createCompactionNoticeRecord(next));
        adopted = {baseRecordIndex: next.activeStartIndex, compaction: next};
      },
      onToolCall(call) { pending.set(call.callId, call); },
      onToolResult(result) {
        persistedRecords.push(createToolCallTranscriptRecord(pending.get(result.callId)), createToolResultTranscriptRecord(result));
        pending.delete(result.callId);
      }
    }), {...TEST_CONFIG, contextWindow: 20});
    assert.equal(compactions.length, 3);
    assert.equal(session.records.length, 21);
    assert.equal(adopted.baseRecordIndex + session.records.length, base + persistedRecords.length);
    assert.equal(session.baseRecordIndex, base);
    assert.equal(session.compaction, previous);
    assert.equal(summaryInputs[1].some((record) => record.text?.startsWith('initial-0 ')), false);
    assert.equal(summaryInputs[2].some((record) => record.toolCallId === 'batch-1-0'), false);
    assert.equal(session.records[0].toolCallId, 'batch-2-15');
  });
}

test('runtime preserves default caller input while initializing older full and resident snapshots equivalently', async () => {
  const full = Array.from({length: 30}, (_, index) => ({role: index % 2 ? 'assistant' : 'user', text: `input-${index}`}));
  const compaction = {summaryText: 'summary', activeStartIndex: 10, createdAt: 'old'};
  const requests = [];
  const sessions = [
    {records: full, compaction},
    {records: full.slice(10), compaction, baseRecordIndex: 10},
    {records: full.slice(4), compaction, baseRecordIndex: 4}
  ];
  for (const session of sessions) {
    const originalArray = session.records;
    const before = structuredClone(session);
    await withPatchedAgentRuntime({async runTurn(records, _callbacks, options) {
      assert.equal(options.isCompaction, undefined);
      requests.push(records);
      return {draft: 'done', toolCalls: []};
    }}, () => createAgentLoopRuntime(TEST_CWD)(session));
    assert.equal(session.records, originalArray);
    assert.deepEqual(session, before);
  }
  assert.deepEqual(requests[0], requests[1]);
  assert.deepEqual(requests[1], requests[2]);
  assert.deepEqual(requests[0].slice(2), full.slice(10));
});

test('runtime initializes a transferred old full snapshot with only its active suffix', async () => {
  const records = Array.from({length: 30}, (_, index) => ({role: index % 2 ? 'assistant' : 'user', text: `input-${index}`}));
  const expected = records.slice(10);
  const previous = {summaryText: 'old', activeStartIndex: 10, createdAt: 'old'};
  const session = Object.freeze({records, compaction: previous, recordsOwnership: 'transfer'});
  await withPatchedAgentRuntime({async runTurn(input) {
    assert.equal(session.records, records);
    assert.deepEqual(records, expected);
    assert.deepEqual(input.slice(2), expected);
    return {draft: 'done', toolCalls: []};
  }}, () => createAgentLoopRuntime(TEST_CWD)(session));
  assert.equal(Object.hasOwn(session, 'baseRecordIndex'), false);
  assert.equal(session.compaction, previous);
});

test('runtime releases its private snapshot after successful compaction without mutating non-owned caller input', async () => {
  const session = {records: Array.from({length: 30}, (_, index) => ({role: index % 2 ? 'assistant' : 'user', text: `input-${index} `.repeat(20)}))};
  const records = session.records;
  const before = structuredClone(session);
  let committed;
  await withPatchedAgentRuntime({async runTurn(input, _callbacks, options) {
    if (options.isCompaction) return {draft: 'summary', toolCalls: []};
    assert.deepEqual(input.slice(2), [...records.slice(committed.activeStartIndex), createCompactionNoticeRecord(committed)]);
    assert.deepEqual(session, before);
    return {draft: 'done', toolCalls: []};
  }}, () => createAgentLoopRuntime(TEST_CWD)(session, {onCompacted(next) {
    assert.deepEqual(session, before);
    assert.equal(session.records, records);
    committed = next;
  }}), {...TEST_CONFIG, contextWindow: 20});
  assert.equal(committed.activeStartIndex, 10);
  assert.equal(session.records, records);
  assert.deepEqual(session, before);
});

for (const failure of ['no_boundary', 'empty', 'exception', 'abort', 'persistence']) {
  test(`runtime does not release transferred records before adoption (${failure})`, async () => {
    const records = Array.from({length: failure === 'no_boundary' ? 2 : 30}, (_, index) => ({role: index % 2 ? 'assistant' : 'user', text: `input-${index} `.repeat(20)}));
    const before = structuredClone(records);
    const controller = new AbortController();
    const session = {records, recordsOwnership: 'transfer', baseRecordIndex: 800, compaction: {summaryText: 'previous', activeStartIndex: 800, createdAt: 'old'}, abortSignal: controller.signal};
    const previous = session.compaction;
    let commits = 0;
    const agent = {async runTurn(_input, _callbacks, options) {
      if (options.isCompaction) {
        if (failure === 'exception') throw new Error('summary failed');
        if (failure === 'abort') controller.abort();
        return {draft: failure === 'empty' ? '  ' : 'new summary', toolCalls: []};
      }
      return {draft: 'done', toolCalls: []};
    }};
    await withPatchedAgentRuntime(agent, async () => {
      const run = () => createAgentLoopRuntime(TEST_CWD)(session, {onCompacted() { commits += 1; throw new Error('journal failed'); }});
      if (['exception', 'abort', 'persistence'].includes(failure)) {
        await assert.rejects(run, failure === 'abort' ? /中断/ : failure === 'exception' ? /summary failed/ : /journal failed/);
      } else {
        assert.equal(await run(), 'done');
      }
    }, {...TEST_CONFIG, contextWindow: 20});
    assert.deepEqual(records, before);
    assert.equal(session.records, records);
    assert.equal(session.compaction, previous);
    assert.equal(session.baseRecordIndex, 800);
    assert.equal(commits, failure === 'persistence' ? 1 : 0);
  });
}

test('runtime keeps committed eviction when cancelled inside the successful compaction callback', async () => {
  const records = Array.from({length: 30}, (_, index) => ({role: index % 2 ? 'assistant' : 'user', text: `input-${index} `.repeat(20)}));
  const expected = records.slice(10);
  const controller = new AbortController();
  const session = Object.freeze({records, recordsOwnership: 'transfer', abortSignal: controller.signal});
  let committed;
  await withPatchedAgentRuntime({async runTurn() { return {draft: 'summary', toolCalls: []}; }}, async () => {
    await assert.rejects(() => createAgentLoopRuntime(TEST_CWD)(session, {onCompacted(next) {
      committed = next;
      assert.equal(records.length, 30);
      controller.abort();
    }}), /中断/);
  }, {...TEST_CONFIG, contextWindow: 20});
  assert.equal(committed.activeStartIndex, 10);
  assert.equal(Object.hasOwn(session, 'baseRecordIndex'), false);
  assert.equal(Object.hasOwn(session, 'compaction'), false);
  assert.deepEqual(records, [...expected, createCompactionNoticeRecord(committed)]);
});

test('headless runtime without persistence callback retains correct boundaries through repeated compactions', async () => {
  const hooks = createHookRecorder();
  const session = Object.freeze({records: Array.from({length: 30}, (_, index) => ({role: index % 2 ? 'assistant' : 'user', text: `input-${index} `.repeat(20)})), recordsOwnership: 'transfer', executionMode: {kind: 'headless', approvalPolicy: 'deny'}});
  let normalTurns = 0;
  let summaries = 0;
  await withPatchedAgentRuntime({async runTurn(input, _callbacks, options) {
    if (options.isCompaction) {
      summaries += 1;
      return {draft: `summary-${summaries}`, toolCalls: []};
    }
    normalTurns += 1;
    assert.deepEqual(input.slice(2), session.records);
    assert.match(input[1].text, new RegExp(`summary-${summaries}`));
    assert.equal(session.records.length, 21);
    if (normalTurns > 1) assert.equal(session.records[0].toolCallId, `batch-${normalTurns - 1}-15`);
    if (normalTurns < 3) return {draft: '', toolCalls: Array.from({length: 25}, (_, index) => ({callId: `batch-${normalTurns}-${index}`, toolName: 'missing_tool', argumentsText: '{}'}))};
    return {draft: 'done', toolCalls: []};
  }}, () => createAgentLoopRuntime(TEST_CWD, undefined, hooks.dispatcher)(session), {...TEST_CONFIG, contextWindow: 20});
  assert.equal(summaries, 3);
  const boundaries = hooks.events.filter((event) => event.event === 'compaction_end').map((event) => event.payload.activeStartIndex);
  assert.deepEqual(boundaries, [10, 61, 112]);
  assert.equal(boundaries.at(-1) + session.records.length, 30 + 100 + 3);
  assert.equal(Object.hasOwn(session, 'baseRecordIndex'), false);
  assert.equal(Object.hasOwn(session, 'compaction'), false);
  assert.equal(session.records.length, 21);
  assert.equal(session.sessionJournalPath, undefined);
});

test('createAgentLoopRuntime reuses the normal request prefix for compaction and records summary usage', async () => {
  const debug = createDebugRecorder();
  const summaryRequests = [];
  const normalRequests = [];
  const usageEvents = [];
  const agent = {
    async runTurn(records, _callbacks, options = {}) {
      if (options.isCompaction) {
        summaryRequests.push({options, records});
        return {
          draft: 'summary',
          toolCalls: [],
          usage: {cacheReadInputTokens: 7, inputTokens: 9, outputTokens: 3},
          usageInputTokens: 9
        };
      }

      normalRequests.push(records);
      return {draft: 'done', toolCalls: []};
    }
  };
  const records = Array.from({length: 30}, (_, index) => ({
    role: index % 2 === 0 ? 'user' : 'assistant',
    text: `message ${index} `.repeat(10)
  }));
  const usageStore = {
    appendEvent(event) {
      usageEvents.push(event);
      return event;
    },
    listDailyUsage: () => [],
    listModelUsage: () => []
  };

  const result = await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD, undefined, undefined, debug.context, usageStore);
    return runAgent({records, sessionId: 'session-run'});
  }, {...TEST_CONFIG, contextWindow: 20});

  assert.equal(result, 'done');
  assert.equal(summaryRequests.length, 1);
  assert.equal(normalRequests.length, 1);
  // 压缩请求透传运行时会话身份，并从 token 0 起复用普通请求前导。
  assert.equal(summaryRequests[0].options.sessionId, 'session-run');
  assert.equal(summaryRequests[0].options.includeToolDefinitions, true);
  assert.deepEqual(summaryRequests[0].records.slice(0, 1), normalRequests[0].slice(0, 1));
  assert.equal(summaryRequests[0].records[0].role, 'system');
  // 摘要指令是输入中的最后一条记录，且携带固定模板要求。
  const instruction = summaryRequests[0].records[summaryRequests[0].records.length - 1];
  assert.equal(instruction.role, 'user');
  assert.equal(instruction.text.includes('## Background and Goals'), true);
  // 摘要 provider turn 的 usage 同时进入观测与 usage 账本。
  assert.equal(debug.events.some((event) => event.event === 'provider_usage' && event.payload.usage?.inputTokens === 9), true);
  assert.equal(usageEvents.some((event) => event.inputTokens === 9 && event.cacheReadInputTokens === 7), true);
});

test('restored history without a compaction boundary omits old images only from provider requests', async () => {
  const dataBase64 = Buffer.alloc(6_000_000, 5).toString('base64');
  const old = {kind: 'image', mediaType: 'image/png', dataBase64, path: 'old.png', sizeBytes: 1};
  const recent = {kind: 'image', mediaType: 'image/png', dataBase64, path: 'recent.png', sizeBytes: 1};
  const records = [
    {role: 'user', text: 'old upload', attachments: [old]},
    {role: 'tool_call', text: '', toolName: 'read_files', toolCallId: 'old-read', argumentsText: '{}'},
    {role: 'tool_result', text: '--- image: recent.png\nimage_attached: true', toolName: 'read_files', toolCallId: 'old-read', ok: true, attachments: [recent]}
  ];
  const requests = [];
  const agent = {
    async runTurn(input) {
      requests.push(input);
      return {draft: 'done', toolCalls: [], usageInputTokens: 25};
    }
  };

  await withPatchedAgentRuntime(agent, async () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD);
    assert.equal(await runAgent({records, sessionId: 'restored'}), 'done');
    assert.equal(await runAgent({records: [...records, {role: 'user', text: 'next turn'}], sessionId: 'restored'}), 'done');
  });

  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(getConversationImageBytes(request), 6_000_000);
    assert.deepEqual(request[1].attachments, []);
    assert.match(request[1].text, /pixels are not visible/);
    assert.equal(request[2].toolCallId, 'old-read');
    assert.equal(request[3].toolCallId, 'old-read');
    assert.equal(request[3].attachments[0], recent);
  }
  assert.equal(records[0].text, 'old upload');
  assert.equal(records[0].attachments[0], old);
  assert.equal(records[2].attachments[0], recent);
});

test('automatic compaction removes older images before the ordinary request without losing the summary budget', async () => {
  const dataBase64 = Buffer.alloc(6_000_000, 3).toString('base64');
  const records = [
    {role: 'user', text: 'older photo', attachments: [{kind: 'image', mediaType: 'image/png', path: 'old.png', sizeBytes: 1, dataBase64}]},
    {role: 'user', text: 'second photo', attachments: [{kind: 'image', mediaType: 'image/png', path: 'second.png', sizeBytes: 1, dataBase64}]},
    ...Array.from({length: 30}, (_, index) => ({role: index % 2 === 0 ? 'user' : 'assistant', text: `message ${index}`}))
  ];
  const requests = [];
  const agent = {
    async runTurn(input, _callbacks, options = {}) {
      requests.push({input, options});
      return {draft: options.isCompaction ? 'summary' : 'done', toolCalls: []};
    }
  };

  const result = await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD);
    return runAgent({records, sessionId: 'stable'});
  }, {...TEST_CONFIG, contextWindow: 1_000_000});

  assert.equal(result, 'done');
  assert.equal(requests.length, 2);
  assert.equal(requests[0].options.isCompaction, true);
  assert.equal(getConversationImageBytes(requests[0].input), 6_000_000);
  assert.equal(requests[0].options.sessionId, 'stable');
  assert.equal(getConversationImageBytes(requests[1].input), 0);
  assert.equal(records[0].attachments.length, 1);
  assert.equal(records[1].attachments.length, 1);
});

test('multiple image reads during one turn stay bounded and the newest tool result can be reread', async () => {
  const dataBase64 = Buffer.alloc(6_000_000, 7).toString('base64');
  const image = (name) => ({kind: 'image', mediaType: 'image/png', path: name, sizeBytes: 1, dataBase64});
  const records = [{role: 'user', text: 'inspect both', attachments: [image('upload.png')]}];
  const requests = [];
  const emitted = [];
  let turn = 0;
  const agent = {
    async runTurn(input) {
      requests.push(input);
      turn += 1;
      return turn <= 2
        ? {draft: '', toolCalls: [{callId: `read-${turn}`, toolName: 'read_files', argumentsText: '{}'}], usageInputTokens: 25}
        : {draft: 'done', toolCalls: [], usageInputTokens: 25};
    }
  };
  const handler = {
    definition: {name: 'read_files', description: 'read image', parameters: {type: 'object'}},
    async execute(_args, call) {
      return {callId: call.callId, toolName: call.toolName, ok: true, details: {kind: 'read_files', truncated: false},
        text: `--- image: ${call.callId}.png\nimage_attached: true`, attachments: [image(`${call.callId}.png`)]};
    }
  };

  const result = await withPatchedAgentRegistry(agent, [handler], () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD);
    return runAgent({records}, {onToolResult(toolResult) { emitted.push(toolResult); }});
  });

  assert.equal(result, 'done');
  assert.equal(requests.length, 3);
  assert.equal(emitted.length, 2);
  assert.equal(getConversationImageBytes(requests[1]), 6_000_000);
  assert.equal(getConversationImageBytes(requests[2]), 6_000_000);
  const latest = requests[2].find((record) => record.role === 'tool_result' && record.toolCallId === 'read-2');
  assert.equal(latest.attachments[0].path, 'read-2.png');
  const previous = requests[2].find((record) => record.role === 'tool_result' && record.toolCallId === 'read-1');
  assert.match(previous.text, /read-1\.png.*use read_files/);
  assert.deepEqual(previous.attachments, []);
  assert.equal(emitted[0].attachments.length, 1);
  assert.equal(emitted[1].attachments.length, 1);
});

test('createAgentLoopRuntime emits debug provider and tool summaries without changing provider records', async () => {
  const debug = createDebugRecorder();
  const providerRecordSnapshots = [];
  let turnCount = 0;
  const agent = {
    async runTurn(records) {
      providerRecordSnapshots.push(records);
      turnCount += 1;

      if (turnCount === 1) {
        return {
          draft: '',
          toolCalls: [
            {callId: 'call-1', toolName: 'missing_tool', argumentsText: '{"secret":"value"}'}
          ],
          usageInputTokens: 42
        };
      }

      return {draft: 'done', toolCalls: [], usageInputTokens: 43};
    }
  };

  const result = await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD, undefined, undefined, debug.context);
    return runAgent({records: [{role: 'user', text: 'use tool'}]});
  });

  assert.equal(result, 'done');
  assert.equal(providerRecordSnapshots.length, 2);
  assert.equal(providerRecordSnapshots[0].some((record) => record.text.includes('debug')), false);
  assert.deepEqual(debug.events.map((event) => event.event), [
    'compaction_decision',
    'provider_request_built',
    'provider_usage',
    'tool_call_start',
    'tool_call_end',
    'compaction_decision',
    'provider_request_built',
    'provider_usage'
  ]);

  assert.equal(debug.events[5].payload.baseline, 42);
  assert.ok(debug.events[5].payload.delta > 0);
  const requestEvent = debug.events.find((event) => event.event === 'provider_request_built');
  assert.deepEqual(requestEvent.payload.recordRoles, ['system', 'user']);
  assert.equal(requestEvent.payload.recordCount, 2);
  assert.equal(typeof requestEvent.payload.providerInputHash, 'string');
  assert.equal(typeof requestEvent.payload.toolSchemaHash, 'string');
  assert.equal(Array.isArray(requestEvent.payload.toolNames), true);

  const resultEvent = debug.events.find((event) => event.event === 'tool_call_end');
  assert.equal(resultEvent.payload.toolName, 'missing_tool');
  assert.equal(resultEvent.payload.ok, false);
  assert.equal(resultEvent.payload.resultText.length > 0, true);
});

test('createAgentLoopRuntime records provider usage events without changing context usage callback', async () => {
  const events = [];
  const contextUsages = [];
  let turnCount = 0;
  const agent = {
    async runTurn() {
      turnCount += 1;

      if (turnCount === 1) {
        return {
          draft: '',
          toolCalls: [
            {callId: 'call-1', toolName: 'missing_tool', argumentsText: '{}'}
          ],
          usage: {
            inputTokens: 42,
            cacheReadInputTokens: 10,
            outputTokens: 6
          },
          usageInputTokens: 42
        };
      }

      return {
        draft: 'done',
        toolCalls: [],
        usage: {
          inputTokens: 50,
          cacheCreationInputTokens: 12,
          outputTokens: 7
        },
        usageInputTokens: 50
      };
    }
  };
  const usageStore = {
    appendEvent(event) {
      events.push(event);
      return null;
    },
    listDailyUsage() {
      return [];
    }
  };

  const result = await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD, undefined, undefined, undefined, usageStore);
    return runAgent({records: [{role: 'user', text: 'use tool'}]}, {
      onContextUsage(usage) {
        contextUsages.push(usage);
      }
    });
  }, {...TEST_CONFIG, providerId: 'primary'});

  assert.equal(result, 'done');
  assert.equal(contextUsages.length, 2);
  assert.equal(contextUsages[0].usedTokens, 42);
  assert.equal(contextUsages[1].usedTokens, 50);
  assert.equal(events.length, 2);
  assert.equal(events[0].cwdHash.length, 40);
  assert.deepEqual(events.map((event) => ({
    providerType: event.providerType,
    providerId: event.providerId,
    model: event.model,
    interactionMode: event.interactionMode,
    inputTokens: event.inputTokens,
    cacheReadInputTokens: event.cacheReadInputTokens,
    cacheCreationInputTokens: event.cacheCreationInputTokens,
    outputTokens: event.outputTokens,
    contextWindow: event.contextWindow
  })), [
    {
      providerType: 'fake',
      providerId: 'primary',
      model: 'fake',
      interactionMode: 'normal',
      inputTokens: 42,
      cacheReadInputTokens: 10,
      cacheCreationInputTokens: undefined,
      outputTokens: 6,
      contextWindow: 128000
    },
    {
      providerType: 'fake',
      providerId: 'primary',
      model: 'fake',
      interactionMode: 'normal',
      inputTokens: 50,
      cacheReadInputTokens: undefined,
      cacheCreationInputTokens: 12,
      outputTokens: 7,
      contextWindow: 128000
    }
  ]);
});

test('createAgentLoopRuntime skips absent usage and isolates usage store failures', async () => {
  const debug = createDebugRecorder();
  const agent = {
    async runTurn() {
      return {draft: 'done', toolCalls: [], usage: {outputTokens: 5}};
    }
  };
  const usageStore = {
    appendEvent() {
      throw new Error('disk full');
    },
    listDailyUsage() {
      return [];
    }
  };

  const result = await withPatchedAgentRuntime(agent, () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD, undefined, undefined, debug.context, usageStore);
    return runAgent({records: [{role: 'user', text: 'hello'}]});
  });

  assert.equal(result, 'done');
  assert.ok(debug.events.some((event) => event.event === 'provider_usage_store_error'));

  const skippedEvents = [];
  const noUsageAgent = {
    async runTurn() {
      return {draft: 'done', toolCalls: []};
    }
  };

  await withPatchedAgentRuntime(noUsageAgent, async () => {
    const runAgent = createAgentLoopRuntime(TEST_CWD, undefined, undefined, undefined, {
      appendEvent(event) {
        skippedEvents.push(event);
      },
      listDailyUsage() {
        return [];
      }
    });
    await runAgent({records: [{role: 'user', text: 'hello'}]});
  });

  assert.deepEqual(skippedEvents, []);
});

test('createAgentLoopRuntime forwards the run session identity to setup and provider turns', async () => {
  const turnOptions = [];
  const agent = {
    async runTurn(_records, _callbacks, options) {
      turnOptions.push(options);
      return {draft: 'done', toolCalls: []};
    }
  };

  await withPatchedAgentRuntime(agent, async (preparations) => {
    const runAgent = createAgentLoopRuntime(TEST_CWD);

    await runAgent({records: [{role: 'user', text: 'hello'}], sessionId: 'session-123'});

    assert.equal(preparations[0].sessionId, 'session-123');
  });

  assert.equal(turnOptions[0].sessionId, 'session-123');
});

test('createAgentLoopRuntime forwards provider stream deltas to the caller', async () => {
  const agent = {
    async runTurn(_records, providerCallbacks) {
      // 模拟 adapter 在正文与工具参数分片上的上报；runtime 必须原样透传而不是重新挑选。
      providerCallbacks.onStreamDelta?.('body');
      providerCallbacks.onStreamDelta?.('{"pattern"');
      providerCallbacks.onToken?.('body', 'body');
      return {draft: 'body', toolCalls: []};
    }
  };
  const deltas = [];

  await withPatchedAgentRuntime(agent, () => createAgentLoopRuntime(TEST_CWD)(
    {records: [{role: 'user', text: 'measure'}]},
    {onStreamDelta(text) { deltas.push(text); }}
  ));

  assert.deepEqual(deltas, ['body', '{"pattern"']);
});

test('new turns reuse measured input at a nonzero history offset without charging old ciphertext again', async () => {
  const debug = createDebugRecorder();
  const records = Array.from({length: 24}, () => ({role: 'user', text: 'x'}));
  records.push({role: 'extension', text: '', extension: {kind: 'openai_reasoning', item: {type: 'reasoning', encrypted_content: 'x'.repeat(976000)}}});
  records.push({role: 'user', text: 'start'});
  const session = {records, baseRecordIndex: 800, compaction: {activeStartIndex: 800, summaryText: 'prior', createdAt: 'then'}, sessionId: 'test', compactionThresholdRatio: 0.9};
  const displayed = [];
  const reply = 'a'.repeat(4000);
  let calls = 0;
  await withPatchedAgentRuntime({async runTurn(input, callbacks, options) {
    assert.ok(!options.isCompaction, 'short follow-up should not trigger summary');
    return {draft: reply, toolCalls: [], ...(calls++ === 0 ? {usageInputTokens: 163716} : {})};
  }}, async () => {
    const run = createAgentLoopRuntime(TEST_CWD, undefined, undefined, debug.context);
    const callbacks = {
      onUsageAnchor(anchor) { session.usageAnchor = anchor; },
      onContextUsage(usage) { displayed.push(usage.usedTokens); }
    };
    await run({...session, records: records.slice()}, callbacks);
    records.push({role: 'assistant', text: reply}, {role: 'user', text: 'u'.repeat(140)});
    await run({...session, records: records.slice()}, callbacks);
    assert.equal(session.usageAnchor.measuredEndExclusive, 826);
    assert.deepEqual(displayed, [163716]);
    const decision = debug.events.filter(e => e.event === 'compaction_decision').at(-1).payload;
    assert.equal(decision.mode, 'incremental');
    assert.equal(decision.estimated, 164751);
  }, {...TEST_CONFIG, contextWindow: 272000});
});

test('resume uses the saved input boundary only for the original session and compatible model', async (t) => {
  const {TranscriptContext} = require('../../src/app/state/transcript-context');
  const {createTranscriptStore} = require('../../src/persistence/transcript-store');
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-projection-'));
  t.after(() => fs.rmSync(rootDir, {recursive: true, force: true}));
  const store = createTranscriptStore({rootDir});
  const original = new TranscriptContext(store, () => TEST_CWD);
  original.appendRecords([{role: 'user', text: 'first'}, {role: 'assistant', text: 'reply'}, {role: 'user', text: 'again'}]);
  original.applyCompaction({activeStartIndex: 2, summaryText: 'summary', createdAt: 'now'});
  const snapshot = context => ({records: context.getResidentRecords().slice(), compaction: context.compaction,
    baseRecordIndex: context.baseRecordIndex, sessionId: context.getCurrentSessionId(), usageAnchor: context.usageAnchor,
    sessionJournalPath: context.getCurrentSessionJournalPath(), compactionThresholdRatio: 0.9});
  const debug = createDebugRecorder();
  const config = {...TEST_CONFIG, contextWindow: 272000};
  let measured = false;
  await withPatchedAgentRuntime({async runTurn() {
    if (measured) return {draft: 'done', toolCalls: []};
    measured = true;
    return {draft: 'done', toolCalls: [], usageInputTokens: 163716};
  }}, async () => {
    const run = createAgentLoopRuntime(TEST_CWD, undefined, undefined, debug.context);
    await run(snapshot(original), {
      onUsageAnchor: anchor => original.setUsageAnchor(anchor),
      onComplete: text => original.appendRecord({role: 'assistant', text})
    });
    const restored = new TranscriptContext(store, () => TEST_CWD);
    assert.equal(restored.loadSession(original.getCurrentSessionId()), true);
    restored.appendRecord({role: 'user', text: 'next'});
    const input = snapshot(restored);
    await run(input);
    await run({...input, sessionId: 'other'});
    config.model = 'different';
    await run(input, {onUsageAnchor: anchor => restored.setUsageAnchor(anchor)});
    assert.equal(restored.usageAnchor, null);
  }, config);
  const decisions = debug.events.filter(e => e.event === 'compaction_decision').map(e => e.payload);
  assert.equal(decisions[1].estimated, 163718);
  assert.deepEqual(decisions.map(d => d.fallback), ['missing', undefined, 'incompatible', 'incompatible']);
});
