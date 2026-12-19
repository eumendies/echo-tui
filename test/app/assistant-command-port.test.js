const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {createAssistantCommandPort} = require('../../src/app/command/assistant-command-port');
const {disabledObservation} = require('../../src/observation/observation');
const agentSetupModule = require('../../src/agent/agent-setup');
const {UserConfigContext} = require('../../src/config/user-config-context');
const {getConversationImageBytes} = require('../../src/agent/context/conversation-image-budget');
const {createDefaultToolRegistry} = require('../../src/tools/tool-registry');
const fakeAgentModule = require('../../src/agent/fake/agent');

const TEST_CWD = '/tmp/echo_manual_compaction';
const TEST_JOURNAL_PATH = '/tmp/echo_manual_compaction/session.jsonl';
const TEST_CONFIG = {
  agentType: 'fake',
  apiKey: '',
  model: 'echo-fake',
  contextWindow: 128000,
  providerId: 'fake-provider',
  tools: {
    bash: {timeoutMs: 1000, maxOutputBytes: 1024},
    sandbox: {mode: 'off', network: false, extraWritablePaths: []}
  }
};

function createConfigSnapshot() {
  return {
    revision: 1,
    getMainAgentToolsConfig() {
      return {disabledTools: ['edit_file']};
    },
    getAppSettings() {
      return {
        agentInstructionFileName: 'AGENTS.md',
        compactionThresholdRatio: 0.8,
        skillCatalogContextRatio: 0.02,
        toolApprovalMode: 'manual'
      };
    }
  };
}

function createSession(interactionMode) {
  return {
    compaction: {summaryText: 'EXISTING SUMMARY', activeStartIndex: 0, createdAt: '2026-08-01T00:00:00.000Z'},
    interactionMode,
    modelProfileId: 'fake-profile',
    records: Array.from({length: 30}, (_, index) => ({
      role: index % 2 === 0 ? 'user' : 'assistant',
      text: `message ${index} `.repeat(10)
    })),
    sessionId: 'session-1',
    sessionJournalPath: TEST_JOURNAL_PATH,
    userConfigSnapshot: createConfigSnapshot()
  };
}

/** 手动压缩端口只消费 app 领域状态；这里给出最小 AppContext 投影。 */
function createAppContext(session, interactionMode) {
  return {
    getAgentSession() {
      return session;
    },
    getCurrentCwd() {
      return TEST_CWD;
    },
    getInteractionMode() {
      return interactionMode;
    },
    transcriptContext: {baseRecordIndex: 0},
    turnContext: {}
  };
}

/** 用与 runtime 同源的口径替换装配边界，让断言聚焦端口自身构造的请求。 */
async function withPatchedPrepareAgent(agent, callback) {
  const originalPrepareAgent = agentSetupModule.prepareAgent;
  const preparations = [];
  const registry = createDefaultToolRegistry(TEST_CONFIG, TEST_CWD, undefined, {
    skillRegistry: {
      listCatalog() {
        return [{name: 'review', description: 'Review the current diff', sourceKind: 'builtin', sourcePath: '/tmp/skills/review'}];
      }
    }
  });

  agentSetupModule.prepareAgent = (options = {}) => {
    preparations.push(options);
    return {agent, config: TEST_CONFIG, registry};
  };

  try {
    return await callback(preparations);
  } finally {
    agentSetupModule.prepareAgent = originalPrepareAgent;
  }
}

async function withTemporaryHome(callback) {
  const originalHomedir = os.homedir;
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-manual-compact-'));
  os.homedir = () => homeDir;

  try {
    return await callback();
  } finally {
    os.homedir = originalHomedir;
    fs.rmSync(homeDir, {recursive: true, force: true});
  }
}

test('manual compaction sends the shared prefix and records summary usage', async () => {
  await withTemporaryHome(async () => {
    const requests = [];
    const usageEvents = [];
    const agent = {
      async runTurn(records, callbacks, options = {}) {
        requests.push({options, records});
        return {
          draft: '## Background and Goals\n- 压缩完成。',
          toolCalls: [],
          usage: {cacheReadInputTokens: 512, inputTokens: 1024, outputTokens: 64},
          usageInputTokens: 1024
        };
      }
    };
    const session = createSession('normal');

    const result = await withPatchedPrepareAgent(agent, async (preparations) => {
      const port = createAssistantCommandPort({
        observation: disabledObservation,
        appContext: createAppContext(session, 'normal'),
        mcpManager: {listReadonlyToolNames: () => new Set()},
        render() {},
        renderRecords() {},
        submitUserMessage: async () => true,
        usageStore: {
          appendEvent(event) {
            usageEvents.push(event);
            return event;
          },
          listDailyUsage: () => [],
          listModelUsage: () => []
        },
        userConfigContext: new UserConfigContext()
      });

      const compaction = await port.compactContext({force: true});

      // registry 与沙箱口径：手动压缩按与 runAgentLoop 相同的默认派生装配，并共享 MCP 目录。
      assert.equal(preparations.length, 1);
      assert.deepEqual(preparations[0].executionMode, {kind: 'interactive'});
      assert.equal(preparations[0].cwd, TEST_CWD);
      assert.equal(preparations[0].sessionId, 'session-1');
      assert.deepEqual(preparations[0].mainAgentTools, {disabledTools: ['edit_file']});
      assert.equal(typeof preparations[0].mcpManager, 'object');
      assert.equal('sandboxModeOverride' in preparations[0], false);
      // 委派目录：schema-only 端口使压缩请求与主会话一致携带 run_subagent 定义。
      assert.deepEqual(preparations[0].subagentPort.listDefinitions().map(({name}) => name), ['explorer', 'worker']);

      return compaction;
    });

    assert.equal(result.didCompact, true);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].options.isCompaction, true);
    assert.equal(requests[0].options.sessionId, 'session-1');
    assert.equal(requests[0].options.includeToolDefinitions, true);

    const input = requests[0].records;
    const boundary = result.compaction.activeStartIndex;

    // 前导：内置 system prompt（含 registry 口径的 skill 目录） + 原位的既有摘要消息。
    assert.equal(input[0].role, 'system');
    assert.match(input[0].text, /Available Skills:/);
    assert.match(input[0].text, /review: Review the current diff/);
    assert.match(input[0].text, new RegExp(`Current working directory: ${TEST_CWD}`));
    assert.equal(input[1].role, 'user');
    assert.match(input[1].text, /EXISTING SUMMARY/);
    assert.match(input[1].text, /source_file: \/tmp\/echo_manual_compaction\/session\.jsonl/);
    // 被压缩记录保持原生投影，摘要指令是最后一条 user 消息。
    assert.deepEqual(input.slice(2, 2 + boundary), session.records.slice(0, boundary));
    assert.equal(input[input.length - 1].role, 'user');
    assert.equal(input[input.length - 1].text.includes('## Background and Goals'), true);
    // 摘要请求 usage 记入本地账本。
    assert.equal(usageEvents.length, 1);
    assert.equal(usageEvents[0].inputTokens, 1024);
    assert.equal(usageEvents[0].cacheReadInputTokens, 512);
    assert.equal(usageEvents[0].outputTokens, 64);
    assert.equal(usageEvents[0].model, 'echo-fake');
  });
});

test('manual compaction derives the plan-mode sandbox tightening', async () => {
  await withTemporaryHome(async () => {
    const agent = {
      async runTurn() {
        return {draft: 'summary', toolCalls: []};
      }
    };
    const session = createSession('plan');

    await withPatchedPrepareAgent(agent, async (preparations) => {
      const port = createAssistantCommandPort({
        observation: disabledObservation,
        appContext: createAppContext(session, 'plan'),
        mcpManager: {listReadonlyToolNames: () => new Set()},
        render() {},
        renderRecords() {},
        submitUserMessage: async () => true,
        usageStore: {appendEvent: () => null, listDailyUsage: () => [], listModelUsage: () => []},
        userConfigContext: new UserConfigContext()
      });

      await port.compactContext({force: true});

      // plan 模式默认派生运行级 read-only 收紧，与 runAgentLoop 的默认工具策略组合一致。
      assert.equal(preparations[0].sandboxModeOverride, 'read-only');
    });
  });
});

test('manual compaction uses the real main-tool selection for its registry and prompt', async () => {
  await withTemporaryHome(async () => {
    const cwd = path.join(os.homedir(), 'project');
    const skillDir = path.join(cwd, '.echo', 'skills', 'review');
    fs.mkdirSync(skillDir, {recursive: true});
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: review\ndescription: Review evidence\n---\nReview it.\n');
    const originalPrepare = agentSetupModule.prepareAgent;
    const originalFactory = fakeAgentModule.createFakeAgent;
    try {
      for (const disabledTools of [[], ['apply_patch', 'edit_file', 'create_todos', 'use_skill', 'run_subagent']]) {
        const context = new UserConfigContext({
          configPath: path.join(os.homedir(), 'config.json'),
          readFile: () => JSON.stringify({
            llm: {selectedModel: 'fake', providers: {fake: {preset: 'fake-agent'}}, models: [{id: 'fake', provider: 'fake', model: 'echo-fake'}]},
            tools: {mainAgent: {disabledTools}, sandbox: {mode: 'off'}}
          })
        });
        const session = {...createSession('normal'), modelProfileId: 'fake', userConfigSnapshot: context.capture()};
        let registry;
        let request;
        agentSetupModule.prepareAgent = (options) => {
          const result = originalPrepare(options);
          registry = result.registry;
          return result;
        };
        fakeAgentModule.createFakeAgent = () => ({async runTurn(records) {
          request = records;
          return {draft: 'summary', toolCalls: []};
        }});
        try {
          const appContext = {...createAppContext(session, 'normal'), getCurrentCwd: () => cwd};
          const port = createAssistantCommandPort({
            observation: disabledObservation,
            appContext,
            mcpManager: {listTools: () => [], listServerNames: () => []},
            render() {}, renderRecords() {}, submitUserMessage: async () => true,
            usageStore: {appendEvent: () => null, listDailyUsage: () => [], listModelUsage: () => []},
            userConfigContext: context
          });
          assert.equal((await port.compactContext({force: true})).didCompact, true);
          for (const name of ['apply_patch', 'edit_file', 'use_skill', 'run_subagent', 'create_todos', 'complete_todo']) {
            assert.equal(Boolean(registry.getHandler(name)), disabledTools.length === 0, name);
          }
          assert.ok(registry.getHandler('run_bash_command'));
          assert.equal(request[0].text.includes('Available Skills:'), disabledTools.length === 0);
        } finally {
          context.close();
        }
      }
    } finally {
      agentSetupModule.prepareAgent = originalPrepare;
      fakeAgentModule.createFakeAgent = originalFactory;
    }
  });
});

test('manual compaction bounds images in the summary request without changing persisted records', async () => {
  await withTemporaryHome(async () => {
    const dataBase64 = Buffer.alloc(6_000_000, 4).toString('base64');
    const session = createSession('normal');
    session.records[0].attachments = [{kind: 'image', mediaType: 'image/png', path: 'old.png', sizeBytes: 1, dataBase64}];
    session.records[2].attachments = [{kind: 'image', mediaType: 'image/png', path: 'new.png', sizeBytes: 1, dataBase64}];
    let summaryRecords;
    const agent = {
      async runTurn(records) {
        summaryRecords = records;
        return {draft: 'summary', toolCalls: []};
      }
    };

    await withPatchedPrepareAgent(agent, async () => {
      const port = createAssistantCommandPort({
        observation: disabledObservation,
        appContext: createAppContext(session, 'normal'),
        mcpManager: {listReadonlyToolNames: () => new Set()},
        render() {},
        renderRecords() {},
        submitUserMessage: async () => true,
        usageStore: {appendEvent: () => null, listDailyUsage: () => [], listModelUsage: () => []},
        userConfigContext: new UserConfigContext()
      });

      assert.equal((await port.compactContext({force: true})).didCompact, true);
    });

    assert.equal(getConversationImageBytes(summaryRecords), 6_000_000);
    assert.deepEqual(summaryRecords[2].attachments, []);
    assert.match(summaryRecords[2].text, /pixels are not visible/);
    assert.equal(summaryRecords[4].attachments[0].path, 'new.png');
    assert.equal(session.records[0].attachments.length, 1);
    assert.equal(session.records[2].attachments.length, 1);
  });
});

test('manual compaction uses transcript offsets and leaves adoption to the persistence callback across repeated compaction', async () => {
  await withTemporaryHome(async () => {
    const session = createSession('normal');
    // 故意不在 session 上提供起点：手动端口必须使用主 transcript 的驻留坐标。
    session.compaction.activeStartIndex = 800;
    const appContext = createAppContext(session, 'normal');
    appContext.transcriptContext.baseRecordIndex = 800;
    const requests = [];
    const notices = [];
    const finished = [];
    appContext.turnContext.stopSpinner = () => {};
    appContext.turnContext.finishAssistantTurn = (text) => finished.push(text);
    appContext.transcriptContext.applyCompaction = (next) => {
      const localBoundary = next.activeStartIndex - appContext.transcriptContext.baseRecordIndex;
      assert.ok(localBoundary > 0);
      session.records = session.records.slice(localBoundary);
      session.compaction = next;
      appContext.transcriptContext.baseRecordIndex = next.activeStartIndex;
      const notice = {role: 'compaction_notice', text: 'saved notice'};
      session.records.push(notice);
      return notice;
    };
    await withPatchedPrepareAgent({async runTurn(records) {
      requests.push(records);
      return {draft: `summary-${requests.length}`, toolCalls: []};
    }}, async () => {
      const port = createAssistantCommandPort({
        observation: disabledObservation,
        appContext,
        mcpManager: {listReadonlyToolNames: () => new Set()},
        render() {},
        renderRecords(records) { notices.push(...records); },
        submitUserMessage: async () => true,
        usageStore: {appendEvent: () => null, listDailyUsage: () => [], listModelUsage: () => []},
        userConfigContext: new UserConfigContext()
      });
      for (let round = 0; round < 2; round += 1) {
        const before = {records: structuredClone(session.records), compaction: structuredClone(session.compaction)};
        const base = appContext.transcriptContext.baseRecordIndex;
        const result = await port.compactContext({force: true});
        assert.equal(result.didCompact, true);
        assert.equal(result.compaction.activeStartIndex, round === 0 ? 810 : 841);
        assert.deepEqual({records: session.records, compaction: session.compaction}, before);
        const expectedSummaryRecords = session.records.slice(0, result.compaction.activeStartIndex - base).filter((record) => record.role !== 'compaction_notice');
        assert.deepEqual(requests.at(-1).slice(2, -1), expectedSummaryRecords);
        port.finishManualCompaction(result);
        assert.equal(session.records.length, 21);
        if (round === 0) session.records.push(...createSession('normal').records);
      }
    });
    assert.equal(notices.length, 2);
    assert.deepEqual(finished, ['', '']);
  });
});


test('manual compaction reports forced scope with no boundary, but no decision on provider failure', async () => {
  await withTemporaryHome(async () => {
    const events = [];
    const session = createSession('plan');
    const error = new Error('provider unavailable');
    await withPatchedPrepareAgent({async runTurn() { throw error; }}, async () => {
      const port = createAssistantCommandPort({
        appContext: createAppContext(session, 'plan'),
        observation: {compactionDecided(event) { events.push(event); }},
        mcpManager: {listReadonlyToolNames: () => new Set()},
        userConfigContext: new UserConfigContext()
      });
      await assert.rejects(port.compactContext({force: true}), error);
      assert.deepEqual(events, []);
      session.records = [];
      const result = await port.compactContext({force: true});
      assert.equal(result.reason, 'no_boundary');
      assert.deepEqual(events, [{
        scope: {conversationKind: 'primary', cwd: TEST_CWD, interactionMode: 'plan'},
        decision: {mode: 'forced'}, result: 'no_boundary'
      }]);
    });
  });
});
