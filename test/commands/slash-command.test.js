const test = require('node:test');
const assert = require('node:assert/strict');

const { AgentWorkflowCommandHandler } = require('../../src/commands/agent-workflows/agent-workflow-command-handler');
const {AgentsCommandHandler} = require('../../src/commands/agents-command-handler');
const {BtwCommandHandler} = require('../../src/commands/btw-command-handler');
const { ClearCommandHandler } = require('../../src/commands/clear-command-handler');
const { CompactCommandHandler } = require('../../src/commands/compact-command-handler');
const { ConfigCommandHandler } = require('../../src/commands/config/handler');
const {getGeneralConfigRowIds, getStatusLineConfigRowIds} = require('../../src/commands/config/state');
const {DEFAULT_APP_SETTINGS, validateAppSettingsDraft} = require('../../src/config/app-settings-config');
const {UserConfigContext} = require('../../src/config/user-config-context');
const { ContextCommandHandler } = require('../../src/commands/context-command-handler');
const { CdCommandHandler } = require('../../src/commands/cd-command-handler');
const { CopyCommandHandler } = require('../../src/commands/copy-command-handler');
const { DiffCommandHandler } = require('../../src/commands/diff-command-handler');
const { EffortCommandHandler } = require('../../src/commands/effort-command-handler');
const { ForkCommandHandler } = require('../../src/commands/fork-command-handler');
const { HelpCommandHandler } = require('../../src/commands/help-command-handler');
const { HooksCommandHandler } = require('../../src/commands/hooks-command-handler');
const { McpCommandHandler } = require('../../src/commands/mcp-command-handler');
const { MemoryCommandHandler } = require('../../src/commands/memory-command-handler');
const { MODEL_CONFIG_PATH_HINT, ModelCommandHandler } = require('../../src/commands/model-command-handler');
const { ModeCommandHandler } = require('../../src/commands/mode-command-handler');
const { ResumeCommandHandler } = require('../../src/commands/resume-command-handler');
const { ReferenceCommandHandler } = require('../../src/commands/reference-command-handler');
const { SkillsCommandHandler } = require('../../src/commands/skills-command-handler');
const { SkillInvocationCommandHandler } = require('../../src/commands/skill-invocation-command-handler');
const {PromptInvocationCommandHandler} = require('../../src/commands/prompt-invocation-command-handler');
const {PromptsCommandHandler} = require('../../src/commands/prompts-command-handler');
const { StatusCommandHandler } = require('../../src/commands/status-command-handler');
const { UndoCommandHandler } = require('../../src/commands/undo-command-handler');
const { TasksCommandHandler } = require('../../src/commands/tasks-command-handler');
const { UsageCommandHandler } = require('../../src/commands/usage-command-handler');
const {
  createDefaultSlashCommandHandlers,
  createSlashCommandDescriptors,
  resolveSlashCommand
} = require('../../src/commands/resolve-slash-command');
const { INPUT_EVENTS } = require('../../src/input/event-types');
const {DEFAULT_TUI_THEME} = require('../../src/config/theme-config');
const {SurfaceViewStore} = require('../../src/app/command/surface-view-store');
const {createViewCommandPort} = require('../../src/app/command/view-command-port');
const {renderCommandSurface} = require('../../src/render/footer/command-surfaces');
const {stripAnsi} = require('../../src/render/layout');

/**
 * 把 command surface 渲染成纯文本，用于断言用户实际看到的底部提示与面板文案。
 * 断言只针对关键词是否出现，不固定宽度、列数与具体排版。
 */
function renderSurfaceText(surface, width = 100) {
  return stripAnsi(renderCommandSurface(surface, width, {maxLines: 24, theme: DEFAULT_TUI_THEME}).lines.join('\n'));
}

/**
 * 用真实视图端口装配测试 host，只替换终端尺寸来源。
 * 这样滚动上界、焦点切换与重置语义都走生产实现，测试不复制一份逻辑。
 */
function createFixtureViewPort(options = {}) {
  const viewport = options.viewport || {columns: 100, rows: 18};
  const store = new SurfaceViewStore();
  const port = createViewCommandPort({
    appContext: {
      renderContext: {
        terminal: {getSize: () => ({...viewport})},
        theme: DEFAULT_TUI_THEME
      }
    },
    store
  });

  return {port, store};
}

function createSessionSummarys(count) {
  return Array.from({ length: count }, (_value, index) => ({
    sessionId: `session-${index + 1}`,
    createdAt: `2026-05-${String(index + 10).padStart(2, '0')}T09:00:00.000Z`,
    updatedAt: `2026-05-${String(index + 10).padStart(2, '0')}T10:0${index % 6}:00.000Z`,
    cwd: '/tmp/example',
    messageCount: index + 1,
    fingerprint: {size: index + 1, mtimeMs: index + 10},
    title: `conversation ${index + 1}`
  })).reverse();
}

function createFakeHost(options = {}) {
  // 测试历史上按 domain 传 {width, maxLines}；视图端口统一后换算回终端尺寸。
  const domainViewport = options.viewport
    || options.usageViewport
    || options.statusViewport
    || options.diffViewport;
  const viewFixture = createFixtureViewPort({
    viewport: options.viewport || (domainViewport
      ? {columns: domainViewport.width, rows: domainViewport.maxLines + 3}
      : {columns: options.columns || 100, rows: options.rows || 18})
  });
  const calls = {
    btwOpens: [],
    btwEvents: [],
    btwCloses: 0,
    clears: 0,
    assistantCalls: [],
    effortSelections: [],
    forkCalls: 0,
    loadedSessionIds: [],
    modelSelections: [],
    modeSelections: [],
    listedConfigProviders: [],
    renders: 0,
    savedConfigDrafts: [],
    savedSettingsDrafts: [],
    savedToolsDrafts: [],
    savedSandboxDrafts: [],
    savedHookDrafts: [],
    hookTests: [],
    savedMcpDrafts: [],
    savedSkills: [],
    sessionCloses: 0,
    sessionOpens: [],
    sessionUpdates: [],
    deepseekBalanceQueries: 0,
    statusQueries: 0,
    opencodeUsageQueries: 0,
    clipboardWrites: [],
    notices: [],
    transcriptAppends: [],
    themeSelections: [],
    undoExecutes: 0,
    resizeRecoveries: 0,
    referencePreparations: [],
    referencePreviewLoads: [],
    resumePreviewLoads: [],
    resumeSessionSummaryLists: 0,
    deletedSessionIds: []
  };
  const resumeSessions = (options.sessions || []).map((session) => ({...session, fingerprint: {...session.fingerprint}}));
  let activeSession = null;
  const host = {
    btw: {
      open(initialQuestion) {
        calls.btwOpens.push(initialQuestion);
      },
      handleEvent(event) {
        calls.btwEvents.push(event);
      },
      close() {
        calls.btwCloses += 1;
      }
    },
    background: {
      list() {
        return [];
      },
      hasSessionTasks() {
        return false;
      },
      stop() {
        return Promise.resolve(false);
      },
      readLog() {
        return null;
      },
      readReferenceLog() {
        return null;
      }
    },
    transcript: {
      clear() {
        calls.clears += 1;
      },
      stopSessionTasks() {
        return Promise.resolve();
      },
      forkSession() {
        calls.forkCalls += 1;
        return options.forkResult || {ok: false, reason: 'empty'};
      },
      getCurrentSessionId() {
        return options.currentSessionId || null;
      },
      loadSession(sessionId) {
        calls.loadedSessionIds.push(sessionId);
        return 'loaded';
      },
      deleteSession(sessionId) {
        calls.deletedSessionIds.push(sessionId);
        if (options.deleteSession) {
          return options.deleteSession(sessionId, resumeSessions);
        }
        const index = resumeSessions.findIndex((session) => session.sessionId === sessionId);
        if (index < 0) {
          return {ok: false, reason: 'missing'};
        }
        resumeSessions.splice(index, 1);
        return {ok: true, sessionId};
      },
      append(record) {
        calls.transcriptAppends.push(record);
      },
      listCopyableRecords() {
        if (options.copyableRecords === null) return null;
        return (options.copyableRecords || []).map((record) => ({...record}));
      },
      listSessionSummaries() {
        calls.resumeSessionSummaryLists += 1;
        return resumeSessions.map((session) => ({...session, fingerprint: {...session.fingerprint}}));
      },
      loadSessionPreview(candidate) {
        calls.resumePreviewLoads.push(candidate.sessionId);
        if (options.loadSessionPreview) {
          return options.loadSessionPreview(candidate);
        }
        const session = resumeSessions.find((item) => item.sessionId === candidate.sessionId);
        return Promise.resolve(session ? {
          sessionId: candidate.sessionId,
          previewRecords: [{role: 'assistant', text: `message ${session.messageCount}`}]
        } : null);
      }
    },
    reference: {
      cancelPreparation() {
        calls.referenceCancelled = (calls.referenceCancelled || 0) + 1;
        return true;
      },
      listSessionSummaries() {
        return (options.referenceSessions || options.sessions || []).map((session) => ({...session}));
      },
      loadSessionPreview(candidate) {
        calls.referencePreviewLoads.push(candidate.sessionId);
        if (options.loadReferenceSessionPreview) {
          return options.loadReferenceSessionPreview(candidate);
        }
        const session = (options.referenceSessions || options.sessions || []).find((item) => item.sessionId === candidate.sessionId);
        return Promise.resolve(session ? {
          sessionId: candidate.sessionId,
          previewRecords: [{role: 'assistant', text: `message ${session.messageCount}`}]
        } : null);
      },
      prepareForSubmission() {
        return Promise.resolve(options.referenceFinalizeResult || {ok: false, reason: 'failed'});
      },
      prepare(candidate) {
        calls.referencePreparations.push(candidate);
        return Promise.resolve(options.referencePrepareResult || {ok: true});
      }
    },
    clipboard: {
      writeText(text) {
        calls.clipboardWrites.push(text);
        return Promise.resolve(options.clipboardResult || {ok: true});
      }
    },
    notice: {
      notify(notice) {
        calls.notices.push(notice);
      }
    },
    model: {
      createModelCommandInfo() {
        return { ...(options.modelCommandInfo || { error: 'LLM 配置缺少 models' }) };
      },
      selectModel(modelId) {
        calls.modelSelections.push(modelId);
        return options.selectModel ? options.selectModel(modelId) : { ok: true };
      },
      createEffortCommandInfo() {
        return { ...(options.effortCommandInfo || { error: 'LLM 配置缺少 models' }) };
      },
      selectEffort(effort) {
        calls.effortSelections.push(effort);
        return options.selectEffort ? options.selectEffort(effort) : { ok: true };
      }
    },
    config: {
      listApprovalModelProfiles() {
        return options.approvalModelProfiles || [{id: 'chat-gpt', model: 'gpt-chat', provider: 'chat'}];
      },
      readSettings() {
        if (options.settingsReadError) {
          throw new Error(options.settingsReadError);
        }
        return structuredClone(options.appSettings || DEFAULT_APP_SETTINGS);
      },
      readDraft() {
        if (options.configReadError) {
          throw new Error(options.configReadError);
        }

        return options.configDraft || {
          providers: [{
            id: 'chat',
            label: 'Chat',
            preset: 'openai-chat-compatible-api',
            apiKey: 'chat-api-key',
            models: [{id: 'chat-gpt', model: 'gpt-chat'}]
          }],
          selectedModelId: 'chat-gpt',
          rootConfig: {}
        };
      },
      listModels(provider) {
        calls.listedConfigProviders.push({ ...provider, models: provider.models.map((model) => ({ ...model })) });
        return options.listConfigModels ? options.listConfigModels(provider) : Promise.resolve({ok: true, models: []});
      },
      saveDraft(draft) {
        calls.savedConfigDrafts.push(draft);
        return options.saveConfig ? options.saveConfig(draft) : {ok: true};
      },
      saveConfigDomains(changes) {
        calls.savedSettingsDrafts.push(structuredClone(changes.settings));
        return options.saveSettings ? options.saveSettings(changes.settings) : {ok: true};
      },
      readToolsDraft() {
        if (options.toolsReadError) throw new Error(options.toolsReadError);
        return structuredClone(options.toolsDraft || {disabledTools: []});
      },
      listToolCatalog() {
        return options.toolCatalog || [];
      },
      saveToolsDraft(draft) {
        calls.savedToolsDrafts.push(structuredClone(draft));
        return options.saveTools ? options.saveTools(draft) : {ok: true};
      },
      readSandboxDraft() {
        if (options.sandboxReadError) {
          throw new Error(options.sandboxReadError);
        }

        return structuredClone(options.sandboxDraft || {mode: 'workspace-write', network: true, extraWritablePaths: []});
      },
      saveSandboxDraft(draft) {
        calls.savedSandboxDrafts.push(structuredClone(draft));
        return options.saveSandbox ? options.saveSandbox(draft) : {ok: true};
      },
      // 系统提示词端口在 command runtime 装配中必须存在；此处只提供空快照。
      readSystemPrompt: () => ({
        ok: true,
        snapshot: {
          baseContent: 'builtin prompt',
          global: {exists: false, filePath: '/home/user/.echo/SYSTEM.md', lines: 0},
          project: {exists: false, filePath: '/work/repo/SYSTEM.md', lines: 0},
          sourceKind: 'builtin'
        },
        dynamicSections: []
      }),
      saveSystemPrompt: () => ({ok: true, filePath: '/work/repo/SYSTEM.md', overwritten: false, unchanged: true}),
      deleteSystemPrompt: () => ({ok: true, filePath: '/work/repo/SYSTEM.md'})
    },
    skills: {
      createSkillInvocation(skillName, argumentsText) {
        return options.createSkillInvocation
          ? options.createSkillInvocation(skillName, argumentsText)
          : { ok: false, reason: 'missing', message: 'missing' };
      },
      listSkills() {
        return (options.skills || []).map((skill) => ({ ...skill }));
      },
      listEnabledSkillDescriptors() {
        return [];
      },
      saveSkillStates(skills) {
        calls.savedSkills.push(skills.map((skill) => ({ ...skill })));
      }
    },
    mcp: {
      listServers() {
        return (options.mcpServers || []).map((server) => ({ ...server }));
      },
      readConfigDraft() {
        return structuredClone(options.mcpDraft || {enabled: true, servers: []});
      },
      readServerFacts() {
        return options.mcpFacts || {
          initialized: true,
          capabilities: {tools: true, resources: false, prompts: false},
          toolCount: 0,
          readOnlyToolCount: 0,
          resourceCount: 0,
          resourceTemplateCount: 0,
          promptCount: 0,
          diagnostics: []
        };
      },
      listInventory() {
        return [];
      },
      saveConfigDraft(draft) {
        calls.savedMcpDrafts.push(structuredClone(draft));
        return Promise.resolve(options.saveMcpResult || {ok: true, diagnostics: []});
      }
    },
    hooks: {
      readDraft() {
        return structuredClone(options.hooksDraft || {
          configPath: '/tmp/echo/config.json',
          diagnostics: [],
          events: [
            {event: 'assistant_turn_start', entries: []},
            {event: 'assistant_turn_end', entries: [
              {command: 'echo done', enabled: true, timeoutMs: 1000},
              {command: 'echo disabled', enabled: false, timeoutMs: 2000}
            ]},
            {event: 'assistant_turn_error', entries: []},
            {event: 'assistant_turn_cancelled', entries: []},
            {event: 'tool_call_start', entries: []},
            {event: 'tool_call_end', entries: []},
            {event: 'tool_approval_request', entries: []},
            {event: 'tool_approval_response', entries: []},
            {event: 'user_question_request', entries: []},
            {event: 'user_question_response', entries: []},
            {event: 'compaction_end', entries: []}
          ]
        });
      },
      saveDraft(draft) {
        calls.savedHookDrafts.push(structuredClone(draft));
        return options.saveHooks ? options.saveHooks(draft) : {ok: true};
      },
      testEntry(event, entry) {
        calls.hookTests.push({event, entry: {...entry}});
        return Promise.resolve(options.hookTestResult || {
          ok: true,
          exitCode: 0,
          durationMs: 12,
          stdout: 'out',
          stdoutTruncated: false,
          stderr: '',
          stderrTruncated: false
        });
      }
    },
    mode: {
      getInteractionMode() {
        return calls.modeSelections.at(-1) || options.interactionMode || 'normal';
      },
      setInteractionMode(mode) {
        calls.modeSelections.push(mode);
      }
    },
    theme: {
      listThemes() {
        return (options.themes || []).map((theme) => ({...theme}));
      },
      selectTheme(themeId) {
        calls.themeSelections.push(themeId);
        return options.selectTheme ? options.selectTheme(themeId) : {ok: true};
      }
    },
    context: {
      getUsage() {
        return options.contextUsage ? structuredClone(options.contextUsage) : null;
      }
    },
    status: {
      createSnapshot() {
        return structuredClone(options.statusSnapshot || {
          agentInstructionFileName: 'AGENTS.md',
          cwd: '/tmp/echo_tui',
          sessionId: null,
          model: {agentType: 'fake', model: 'echo-fake-agent', provider: 'fake'},
          agentInstructions: [],
          userMemoryCount: 0,
          agentMemoryCatalogs: [],
          compaction: null,
          todoState: {items: [], updatedAt: ''},
          diagnostics: []
        });
      },
      getViewport() {
        return options.statusViewport || {width: 80, maxLines: 16};
      },
      queryDeepseekBalance() {
        calls.deepseekBalanceQueries += 1;
        return options.queryDeepseekBalance
          ? options.queryDeepseekBalance()
          : Promise.resolve({status: 'not_applicable'});
      },
      queryCodexUsage() {
        calls.statusQueries += 1;
        return options.queryStatusUsage
          ? options.queryStatusUsage()
          : Promise.resolve({status: 'unavailable', error: 'Codex 用量不可用'});
      },
      queryOpencodeUsage() {
        calls.opencodeUsageQueries += 1;
        return options.queryOpencodeUsage
          ? options.queryOpencodeUsage()
          : Promise.resolve({status: 'not_applicable'});
      }
    },
    usage: {
      listDailyUsage(query) {
        calls.usageQueries = calls.usageQueries || [];
        calls.usageQueries.push(query || {});
        const dailyUsage = options.listDailyUsage ? options.listDailyUsage(query) : options.dailyUsage || [];
        return dailyUsage.map((day) => ({ ...day }));
      },
      listModelUsage(query) {
        calls.modelUsageQueries = calls.modelUsageQueries || [];
        calls.modelUsageQueries.push(query || {});
        const modelUsage = options.listModelUsage ? options.listModelUsage(query) : options.modelUsage || [];
        return modelUsage.map((model) => ({ ...model }));
      },
      getViewport() {
        return options.usageViewport || {width: 100, maxLines: 22};
      }
    },
    diff: {
      getSource() {
        return options.diffSource || {status: 'empty', source: {kind: 'history', label: 'controlled file edit history'}, files: [], notices: []};
      },
      getViewport() {
        return options.diffViewport || {width: 100, maxLines: 10};
      }
    },
    undo: {
      getSummary() {
        return options.undoSummary || {status: 'none'};
      },
      execute() {
        calls.undoExecutes += 1;
        return options.undoExecuteResult || {ok: true, checkpoint: {id: 'undo-1'}};
      }
    },
    assistant: {
      beginManualCompaction() {
        calls.assistantCalls.push('beginManualCompaction');
        return options.beginManual === undefined ? true : options.beginManual;
      },
      compactContext() {
        calls.assistantCalls.push('compactContext');
        if (options.runForceRejects) {
          return Promise.reject(new Error('compact failed'));
        }
        return Promise.resolve(options.compactionResult || { didCompact: false, reason: 'no_boundary' });
      },
      finishManualCompaction(result) {
        calls.assistantCalls.push(`finishManualCompaction:${result.reason}`);
      },
      fail(error) {
        calls.assistantCalls.push(`fail:${error.message}`);
      }
    },
    session: {
      open(session) {
        activeSession = session;
        calls.sessionOpens.push(session);
      },
      update(patch) {
        activeSession = {
          ...activeSession,
          ...patch
        };
        calls.sessionUpdates.push(patch);
      },
      close() {
        activeSession = null;
        calls.sessionCloses += 1;
      },
      getActive() {
        return activeSession;
      }
    },
    ui: {
      render() {
        calls.renders += 1;
      },
      renderResizeRecovery() {
        calls.resizeRecoveries += 1;
      },
      exit() {}
    },
    view: viewFixture.port
  };

  return { calls, host, view: viewFixture.store };
}

function createDefaultHandlersForTest() {
  return createDefaultSlashCommandHandlers();
}

function startCommand(handler, text, host) {
  handler.start(text, host);
  return host.session.getActive();
}

async function openConfigModelsTab(handler, session, host) {
  await handler.handleEvent(session, {type: INPUT_EVENTS.TAB}, host);
  return host.session.getActive();
}

/** 从常规 Tab 打开沙箱子面板；沙箱不再占用独立 Tab。 */
function openSandboxPanel(handler, host) {
  let session = host.session.getActive();
  const target = getGeneralConfigRowIds(session.surface.state).indexOf('sandbox');

  for (let index = 0; index < target; index += 1) {
    handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host);
    session = host.session.getActive();
  }

  handler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, host);
  return host.session.getActive();
}

test('resolveSlashCommand asks handlers in order and returns the first match', () => {
  const hits = [];
  const handlers = [
    {
      name: 'first',
      match(text) {
        hits.push(`first:${text}`);
        return false;
      }
    },
    {
      name: 'second',
      match(text) {
        hits.push(`second:${text}`);
        return true;
      }
    },
    {
      name: 'third',
      match() {
        hits.push('third');
        return true;
      }
    }
  ];

  const result = resolveSlashCommand('/local', handlers);

  assert.deepEqual(hits, ['first:/local', 'second:/local']);
  assert.equal(result.name, 'second');
});

test('createDefaultSlashCommandHandlers wires handlers in order', () => {
  const handlers = createDefaultHandlersForTest();

  assert.equal(handlers.length, 28);
  assert.equal(handlers.some((handler) => handler.name === 'skill'), false);
  assert.equal(handlers[0].name, 'help');
  assert.equal(handlers[1].name, 'btw');
  assert.equal(handlers[2].name, 'config');
  assert.equal(handlers[3].name, 'model');
  assert.equal(handlers[4].name, 'effort');
  assert.equal(handlers[5].name, 'mode');
  assert.equal(handlers[6].name, 'status');
  assert.equal(handlers[7].name, 'context');
  assert.equal(handlers[8].name, 'usage');
  assert.equal(handlers[10].name, 'copy');
  assert.equal(handlers[11].name, 'clear');
  assert.equal(handlers[12].name, 'compact');
  assert.equal(handlers[13].name, 'diff');
  assert.equal(handlers[14].name, 'undo');
  assert.equal(handlers[15].name, 'fork');
  assert.equal(handlers[16].name, 'cd');
  assert.equal(handlers[17].name, 'resume');
  assert.equal(handlers[18].name, 'reference');
  assert.equal(handlers[19].name, 'mcp');
  assert.equal(handlers[20].name, 'memory');
  assert.equal(handlers[21].name, 'agents');
  assert.equal(handlers[22].name, 'hooks');
  assert.equal(handlers[23].name, 'skills');
  assert.equal(handlers[24].name, 'prompts');
  assert.equal(handlers[25].name, 'init');
  assert.equal(handlers[26].name, 'review');
  assert.equal(handlers[27].name, undefined);
  assert.equal(handlers[0] instanceof HelpCommandHandler, true);
  assert.equal(handlers[1] instanceof BtwCommandHandler, true);
  assert.equal(handlers[2] instanceof ConfigCommandHandler, true);
  assert.equal(handlers[3] instanceof ModelCommandHandler, true);
  assert.equal(handlers[4] instanceof EffortCommandHandler, true);
  assert.equal(handlers[5] instanceof ModeCommandHandler, true);
  assert.equal(handlers[6] instanceof StatusCommandHandler, true);
  assert.equal(handlers[7] instanceof ContextCommandHandler, true);
  assert.equal(handlers[8] instanceof UsageCommandHandler, true);
  assert.equal(handlers[10] instanceof CopyCommandHandler, true);
  assert.equal(handlers[11] instanceof ClearCommandHandler, true);
  assert.equal(handlers[12] instanceof CompactCommandHandler, true);
  assert.equal(handlers[13] instanceof DiffCommandHandler, true);
  assert.equal(handlers[14] instanceof UndoCommandHandler, true);
  assert.equal(handlers[15] instanceof ForkCommandHandler, true);
  assert.equal(handlers[16] instanceof CdCommandHandler, true);
  assert.equal(handlers[17] instanceof ResumeCommandHandler, true);
  assert.equal(handlers[18] instanceof ReferenceCommandHandler, true);
  assert.equal(handlers[19] instanceof McpCommandHandler, true);
  assert.equal(handlers[20] instanceof MemoryCommandHandler, true);
  assert.equal(handlers[21] instanceof AgentsCommandHandler, true);
  assert.equal(handlers[22] instanceof HooksCommandHandler, true);
  assert.equal(handlers[23] instanceof SkillsCommandHandler, true);
  assert.equal(handlers[24] instanceof PromptsCommandHandler, true);
  assert.equal(handlers[25] instanceof AgentWorkflowCommandHandler, true);
  assert.equal(handlers[26] instanceof AgentWorkflowCommandHandler, true);
  assert.equal(handlers[27] instanceof SkillInvocationCommandHandler, true);
});

test('预设调用排在内置命令之后、skill fallback 之前', () => {
  const prompts = ['pr-notes'];
  const handlers = createDefaultSlashCommandHandlers(undefined, undefined, () => prompts);
  const promptHandlerIndex = handlers.findIndex((handler) => handler instanceof PromptInvocationCommandHandler);
  const skillHandlerIndex = handlers.findIndex((handler) => handler instanceof SkillInvocationCommandHandler);

  assert.ok(promptHandlerIndex > 0);
  assert.ok(promptHandlerIndex < skillHandlerIndex);
  // 命中预设时由调用 handler 认领；名字不存在时仍落到 skill fallback，不吞掉其它路由。
  assert.equal(resolveSlashCommand('/pr-notes 补充说明', handlers), handlers[promptHandlerIndex]);
  assert.equal(resolveSlashCommand('/unknown', handlers), handlers[skillHandlerIndex]);
  // 内置命令永远优先于同名预设。
  assert.equal(resolveSlashCommand('/review', handlers)?.name, 'review');
  // 预设调用 handler 不产生 descriptor，补全项由端口另行提供。
  assert.equal(handlers[promptHandlerIndex].name, undefined);
});

test('statusCommandHandler navigates session details and refreshes only the local snapshot', () => {
  const handler = new StatusCommandHandler();
  const snapshot = {
    agentInstructionFileName: 'AGENTS.md',
    cwd: '/tmp/project',
    sessionId: 'session-1',
    model: {agentType: 'fake', model: 'echo-fake-agent', provider: 'fake'},
    sandbox: {mode: 'off', network: false, provider: null, available: false},
    agentInstructions: [],
    userMemoryCount: 0,
    agentMemoryCatalogs: [],
    compaction: {
      summaryText: '# 当前进展\n\n- 第一条摘要\n- 第二条摘要\n- 第三条摘要\n- 第四条摘要',
      activeStartIndex: 12,
      createdAt: '2030-01-02T03:04:00.000Z'
    },
    todoState: {
      updatedAt: '2030-01-02T03:05:00.000Z',
      items: [
        {id: 'todo-1', text: '完成第一项待办', status: 'completed'},
        {id: 'todo-2', text: '完成第二项待办并保留足够长的文本以验证滚动位置', status: 'open'},
        {id: 'todo-3', text: '完成第三项待办', status: 'open'}
      ]
    },
    diagnostics: []
  };
  const harness = createFakeHost({statusSnapshot: snapshot, statusViewport: {width: 36, maxLines: 12}});
  let session = startCommand(handler, '/status', harness.host);

  assert.equal(session.surface.page, 'overview');
  assert.equal(harness.calls.statusQueries, 1);
  assert.equal(harness.calls.deepseekBalanceQueries, 1);
  assert.equal(harness.calls.opencodeUsageQueries, 1);

  handler.handleEvent(session, {type: INPUT_EVENTS.TAB}, harness.host);
  session = harness.host.session.getActive();
  assert.equal(session.surface.page, 'compaction');

  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_END}, harness.host);
  session = harness.host.session.getActive();
  assert.ok(harness.view.scrollOf('compaction') > 0);
  const compactionScroll = harness.view.scrollOf('compaction');

  handler.handleEvent(session, {type: INPUT_EVENTS.TAB}, harness.host);
  session = harness.host.session.getActive();
  assert.equal(session.surface.page, 'todos');
  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, harness.host);
  session = harness.host.session.getActive();
  assert.ok(harness.view.scrollOf('todos') > 0);

  snapshot.todoState.items.push({id: 'todo-4', text: '刷新后出现的待办', status: 'open'});
  handler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'r'}, harness.host);
  session = harness.host.session.getActive();
  assert.equal(session.surface.page, 'todos');
  assert.equal(session.surface.snapshot.todoState.items.length, 4);
  assert.equal(harness.calls.statusQueries, 1);
  assert.equal(harness.calls.deepseekBalanceQueries, 1);
  assert.equal(harness.calls.opencodeUsageQueries, 1);
  assert.deepEqual(harness.calls.transcriptAppends, []);

  handler.handleEvent(session, {type: INPUT_EVENTS.SHIFT_TAB}, harness.host);
  session = harness.host.session.getActive();
  assert.equal(session.surface.page, 'compaction');
  assert.equal(harness.view.scrollOf('compaction'), compactionScroll);

  const pageBeforeArrow = session.surface.page;
  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_LEFT}, harness.host);
  assert.equal(harness.host.session.getActive().surface.page, pageBeforeArrow);
  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_RIGHT}, harness.host);
  assert.equal(harness.host.session.getActive().surface.page, pageBeforeArrow);
});

test('statusCommandHandler switches pages from status tabs and scrolls the active page with wheel', () => {
  const handler = new StatusCommandHandler();
  const snapshot = {
    agentInstructionFileName: 'AGENTS.md',
    cwd: '/tmp/project',
    sessionId: 'session-wheel',
    model: null,
    sandbox: {mode: 'off', network: false, provider: null, available: false},
    agentInstructions: [],
    userMemoryCount: 0,
    agentMemoryCatalogs: [],
    compaction: {
      summaryText: Array.from({length: 30}, (_value, index) => `摘要行 ${index + 1}`).join('\n'),
      activeStartIndex: 4,
      createdAt: '2030-01-02T03:04:00.000Z'
    },
    todoState: {items: [], updatedAt: ''},
    diagnostics: []
  };
  const harness = createFakeHost({statusSnapshot: snapshot, statusViewport: {width: 80, maxLines: 18}});
  let session = startCommand(handler, '/status', harness.host);

  handler.handlePointer(session, {kind: 'command_status_page', page: 'compaction'}, true, harness.host);
  session = harness.host.session.getActive();
  assert.equal(session.surface.page, 'compaction');

  handler.handlePointer(session, {kind: 'command_status_page', page: 'todos'}, false, harness.host);
  assert.equal(harness.host.session.getActive().surface.page, 'compaction');

  const before = harness.view.scrollOf('compaction');
  handler.handleWheel(session, 'secondary', 'down', harness.host);
  assert.ok(harness.view.scrollOf('compaction') > before);
  assert.equal(harness.host.session.getActive().surface.page, 'compaction');
});

test('statusCommandHandler loads Codex usage and isolates late results', async () => {
  const handler = new StatusCommandHandler();
  let resolveUsage;
  const usagePromise = new Promise((resolve) => {
    resolveUsage = resolve;
  });
  const snapshot = {
    agentInstructionFileName: 'CLAUDE.md',
    cwd: '/tmp/project',
    sessionId: 'session-1',
    model: {agentType: 'codex', model: 'gpt-codex', provider: 'codex'},
    agentInstructions: [],
    userMemoryCount: 0,
    agentMemoryCatalogs: [],
    diagnostics: []
  };
  const harness = createFakeHost({statusSnapshot: snapshot, queryStatusUsage: () => usagePromise});

  assert.equal(handler.match('/status'), true);
  assert.equal(handler.match('/status now'), false);
  assert.equal(resolveSlashCommand('/status', createDefaultHandlersForTest()).name, 'status');

  let session = startCommand(handler, '/status', harness.host);
  assert.equal(session.surface.kind, 'status');
  assert.equal(session.surface.usage.status, 'loading');
  assert.equal(session.surface.deepseekBalance.status, 'loading');
  assert.equal(session.surface.opencodeUsage.status, 'loading');
  assert.equal(harness.calls.statusQueries, 1);
  assert.equal(harness.calls.deepseekBalanceQueries, 1);
  assert.equal(harness.calls.opencodeUsageQueries, 1);
  assert.deepEqual(harness.calls.transcriptAppends, []);

  resolveUsage({
    status: 'available',
    primary: {usedPercent: 25, resetAt: 1_800_000_000_000},
    secondary: {usedPercent: 50, resetAt: 1_900_000_000_000}
  });
  await new Promise((resolve) => setImmediate(resolve));
  session = harness.host.session.getActive();
  assert.equal(session.surface.usage.status, 'available');
  assert.equal(session.surface.usage.primary.usedPercent, 25);
  assert.equal(session.surface.deepseekBalance.status, 'not_applicable');
  assert.equal(session.surface.opencodeUsage.status, 'not_applicable');
  assert.equal(harness.calls.sessionUpdates.length, 3);
  assert.equal(harness.calls.renders, 3);

  handler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'q'}, harness.host);
  assert.equal(harness.calls.sessionCloses, 1);

  let resolveLate;
  const lateHarness = createFakeHost({
    statusSnapshot: snapshot,
    queryStatusUsage: () => new Promise((resolve) => {
      resolveLate = resolve;
    })
  });
  session = startCommand(handler, '/status', lateHarness.host);
  handler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, lateHarness.host);
  resolveLate({status: 'unavailable', error: 'late'});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(lateHarness.calls.sessionUpdates.length, 0);
  assert.equal(lateHarness.calls.renders, 0);
});

test('statusCommandHandler keeps detail page and refreshed snapshot when an account result arrives late', async () => {
  const handler = new StatusCommandHandler();
  let resolveUsage;
  const usagePromise = new Promise((resolve) => {
    resolveUsage = resolve;
  });
  const snapshot = {
    agentInstructionFileName: 'AGENTS.md',
    cwd: '/tmp/project',
    sessionId: 'session-1',
    model: {agentType: 'codex', model: 'gpt-codex', provider: 'codex'},
    sandbox: {mode: 'off', network: false, provider: null, available: false},
    agentInstructions: [],
    userMemoryCount: 0,
    agentMemoryCatalogs: [],
    compaction: {summaryText: '摘要', activeStartIndex: 1, createdAt: '2030-01-02T03:04:00.000Z'},
    todoState: {items: [], updatedAt: ''},
    diagnostics: []
  };
  const harness = createFakeHost({
    statusSnapshot: snapshot,
    queryStatusUsage: () => usagePromise,
    queryDeepseekBalance: () => Promise.resolve({status: 'not_applicable'}),
    queryOpencodeUsage: () => Promise.resolve({status: 'not_applicable'})
  });
  let session = startCommand(handler, '/status', harness.host);

  handler.handleEvent(session, {type: INPUT_EVENTS.TAB}, harness.host);
  session = harness.host.session.getActive();
  handler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'r'}, harness.host);
  assert.equal(harness.calls.statusQueries, 1);

  resolveUsage({status: 'available', primary: {usedPercent: 25, resetAt: 1_800_000_000_000}});
  await new Promise((resolve) => setImmediate(resolve));
  session = harness.host.session.getActive();
  assert.equal(session.surface.page, 'compaction');
  assert.equal(session.surface.snapshot.compaction.summaryText, '摘要');
  assert.equal(session.surface.usage.status, 'available');
  assert.equal(session.surface.usage.primary.usedPercent, 25);
});

test('statusCommandHandler resolves non-Codex usage and maps query rejection', async () => {
  const handler = new StatusCommandHandler();
  const local = createFakeHost({
    queryStatusUsage: () => Promise.resolve({status: 'not_applicable'})
  });
  let session = startCommand(handler, '/status', local.host);

  assert.equal(session.surface.usage.status, 'loading');
  assert.equal(local.calls.statusQueries, 1);
  await new Promise((resolve) => setImmediate(resolve));
  session = local.host.session.getActive();
  assert.equal(session.surface.usage.status, 'not_applicable');
  assert.equal(session.surface.deepseekBalance.status, 'not_applicable');
  handler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, local.host);
  assert.equal(local.calls.sessionCloses, 1);

  const failed = createFakeHost({
    statusSnapshot: {
      agentInstructionFileName: 'AGENTS.md',
      cwd: '/tmp/project',
      sessionId: null,
      model: {agentType: 'codex', model: 'gpt-codex', provider: 'codex'},
      agentInstructions: [],
      userMemoryCount: 0,
      agentMemoryCatalogs: [],
      diagnostics: []
    },
    queryStatusUsage: () => Promise.reject(new Error('usage failed'))
  });
  startCommand(handler, '/status', failed.host);
  await new Promise((resolve) => setImmediate(resolve));
  session = failed.host.session.getActive();
  assert.equal(session.surface.usage.status, 'unavailable');
  assert.match(session.surface.usage.error, /usage failed/);

  const missingModel = createFakeHost({
    statusSnapshot: {
      agentInstructionFileName: 'AGENTS.md',
      cwd: '/tmp/project',
      sessionId: null,
      model: null,
      agentInstructions: [],
      userMemoryCount: 0,
      agentMemoryCatalogs: [],
      diagnostics: ['无法读取当前模型配置']
    },
    queryStatusUsage: () => Promise.resolve({status: 'unavailable', error: '无法读取当前模型配置'})
  });
  startCommand(handler, '/status', missingModel.host);
  assert.equal(missingModel.calls.statusQueries, 1);
  await new Promise((resolve) => setImmediate(resolve));
  session = missingModel.host.session.getActive();
  assert.equal(session.surface.usage.status, 'unavailable');
  assert.match(session.surface.usage.error, /无法读取当前模型配置/);
});

test('statusCommandHandler loads DeepSeek balance and maps query rejection', async () => {
  const handler = new StatusCommandHandler();
  let resolveBalance;
  const balancePromise = new Promise((resolve) => {
    resolveBalance = resolve;
  });
  const harness = createFakeHost({queryDeepseekBalance: () => balancePromise});
  let session = startCommand(handler, '/status', harness.host);

  assert.equal(session.surface.deepseekBalance.status, 'loading');
  assert.equal(harness.calls.deepseekBalanceQueries, 1);

  resolveBalance({
    status: 'available',
    isAvailable: true,
    balanceInfos: [
      {currency: 'CNY', totalBalance: '110.00', grantedBalance: '10.00', toppedUpBalance: '100.00'}
    ]
  });
  await new Promise((resolve) => setImmediate(resolve));
  session = harness.host.session.getActive();
  assert.equal(session.surface.deepseekBalance.status, 'available');
  assert.equal(session.surface.deepseekBalance.balanceInfos[0].currency, 'CNY');
  assert.equal(session.surface.deepseekBalance.balanceInfos[0].totalBalance, '110.00');

  const rejected = createFakeHost({
    queryDeepseekBalance: () => Promise.reject(new Error('balance failed'))
  });
  startCommand(handler, '/status', rejected.host);
  await new Promise((resolve) => setImmediate(resolve));
  session = rejected.host.session.getActive();
  assert.equal(session.surface.deepseekBalance.status, 'unavailable');
  assert.match(session.surface.deepseekBalance.error, /balance failed/);
});

test('copyCommandHandler opens copy surface, toggles selection, and copies formatted text', async () => {
  const copyCommandHandler = new CopyCommandHandler();
  const host = createFakeHost({
    copyableRecords: [
      {id: 'message-0', role: 'user', text: 'question'},
      {id: 'message-1', role: 'assistant', text: 'answer'},
      {id: 'message-2', role: 'user', text: 'follow up'}
    ]
  });

  assert.equal(copyCommandHandler.match('/copy'), true);
  assert.equal(copyCommandHandler.match('/copy now'), false);
  assert.equal(resolveSlashCommand('/copy', createDefaultHandlersForTest()).name, 'copy');

  let session = startCommand(copyCommandHandler, '/copy', host.host);
  assert.equal(session.surface.kind, 'copy');
  assert.equal(session.surface.selectedId, 'message-1');
  assert.deepEqual(session.surface.selectedIds, ['message-1']);

  copyCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host.host);
  session = host.host.session.getActive();
  assert.equal(session.surface.selectedId, 'message-2');

  copyCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: ' '}, host.host);
  session = host.host.session.getActive();
  assert.deepEqual(session.surface.selectedIds, ['message-1', 'message-2']);

  await copyCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, host.host);
  assert.deepEqual(host.calls.clipboardWrites, ['Assistant:\nanswer\n\nUser:\nfollow up']);
  assert.equal(host.calls.sessionCloses, 1);
  // 复制结果是瞬时反馈：只发通知，不写 transcript。
  assert.deepEqual(host.calls.notices, [{level: 'success', text: '已复制 2 条消息'}]);
  assert.deepEqual(host.calls.transcriptAppends, []);
});

test('copyCommandHandler handles empty, no selection, and clipboard failure states', async () => {
  const copyCommandHandler = new CopyCommandHandler();
  const empty = createFakeHost({copyableRecords: []});
  let session = startCommand(copyCommandHandler, '/copy', empty.host);
  assert.equal(session.surface.kind, 'info');
  assert.match(session.surface.lines.join('\n'), /没有可复制/);

  const noSelection = createFakeHost({copyableRecords: [{id: 'message-1', role: 'assistant', text: 'answer'}]});
  session = startCommand(copyCommandHandler, '/copy', noSelection.host);
  copyCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: ' '}, noSelection.host);
  session = noSelection.host.session.getActive();
  await copyCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, noSelection.host);
  assert.equal(noSelection.host.session.getActive().surface.kind, 'copy');
  assert.match(noSelection.host.session.getActive().surface.notice, /请先选择/);
  assert.deepEqual(noSelection.calls.clipboardWrites, []);

  const failure = createFakeHost({
    copyableRecords: [{id: 'message-1', role: 'assistant', text: 'answer'}],
    clipboardResult: {ok: false, error: 'missing clipboard'}
  });
  session = startCommand(copyCommandHandler, '/copy', failure.host);
  await copyCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, failure.host);
  assert.equal(failure.calls.sessionCloses, 0);
  assert.deepEqual(failure.host.session.getActive().surface.selectedIds, ['message-1']);
  assert.match(failure.host.session.getActive().surface.notice, /missing clipboard/);
});

test('copyCommandHandler reports unreadable complete history instead of an empty list', () => {
  const copyCommandHandler = new CopyCommandHandler();
  const unavailable = createFakeHost({copyableRecords: null});
  const session = startCommand(copyCommandHandler, '/copy', unavailable.host);

  assert.equal(session.surface.kind, 'info');
  assert.match(session.surface.lines.join('\n'), /无法读取当前会话的完整历史/);
  assert.deepEqual(unavailable.calls.clipboardWrites, []);
});

test('copyCommandHandler ignores clipboard results after copy session closes', async () => {
  const copyCommandHandler = new CopyCommandHandler();
  let resolveClipboard;
  const clipboardResult = new Promise((resolve) => {
    resolveClipboard = resolve;
  });
  const host = createFakeHost({
    copyableRecords: [{id: 'message-1', role: 'assistant', text: 'answer'}],
    clipboardResult
  });

  const session = startCommand(copyCommandHandler, '/copy', host.host);
  const copyPromise = copyCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, host.host);

  copyCommandHandler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, host.host);
  assert.equal(host.host.session.getActive(), null);

  resolveClipboard({ok: false, error: 'late failure'});
  await copyPromise;

  assert.equal(host.host.session.getActive(), null);
  assert.equal(host.calls.sessionUpdates.length, 0);
  assert.deepEqual(host.calls.transcriptAppends, []);
});


test('copyCommandHandler switches focus and scrolls preview pane', () => {
  const copyCommandHandler = new CopyCommandHandler();
  const host = createFakeHost({
    copyableRecords: [
      {id: 'message-0', role: 'user', text: 'question'},
      {id: 'message-1', role: 'assistant', text: Array.from({length: 24}, (_value, index) => `line ${index + 1}`).join('\n')},
      {id: 'message-2', role: 'user', text: 'next question'}
    ]
  });

  let session = startCommand(copyCommandHandler, '/copy', host.host);
  assert.equal(host.view.focusedPane(), 'list');
  assert.equal(host.view.scrollOf('content'), 0);

  copyCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_RIGHT}, host.host);
  session = host.host.session.getActive();
  assert.equal(host.view.focusedPane(), 'content');

  copyCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host.host);
  session = host.host.session.getActive();
  assert.equal(session.surface.selectedId, 'message-1');
  assert.equal(host.view.scrollOf('content'), 1);

  copyCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_UP}, host.host);
  session = host.host.session.getActive();
  assert.equal(host.view.scrollOf('content'), 0);

  copyCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_LEFT}, host.host);
  session = host.host.session.getActive();
  assert.equal(host.view.focusedPane(), 'list');

  copyCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host.host);
  session = host.host.session.getActive();
  assert.equal(session.surface.selectedId, 'message-2');
  assert.equal(host.view.scrollOf('content'), 0);
});

test('copyCommandHandler pages and jumps in both panes through the view port', () => {
  const longText = Array.from({length: 80}, (_value, index) => `line ${index + 1}`).join('\n');
  const copy = createFakeHost({
    copyableRecords: [
      ...Array.from({length: 20}, (_value, index) => ({
        id: `message-${index}`,
        role: index % 2 === 0 ? 'user' : 'assistant',
        text: `message ${index}`
      })),
      {id: 'message-long', role: 'assistant', text: longText}
    ]
  });
  const handler = new CopyCommandHandler();
  let session = startCommand(handler, '/copy', copy.host);

  assert.equal(session.data.selectedId, 'message-long');
  assert.equal(copy.view.focusedPane(), 'list');

  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_HOME}, copy.host);
  session = copy.host.session.getActive();
  assert.equal(session.data.selectedId, 'message-0');

  // 已在首条：边界不写 session。
  const atTop = copy.calls.sessionUpdates.length;
  handler.handleEvent(copy.host.session.getActive(), {type: INPUT_EVENTS.MOVE_HOME}, copy.host);
  assert.equal(copy.calls.sessionUpdates.length, atTop);

  handler.handleEvent(copy.host.session.getActive(), {type: INPUT_EVENTS.PAGE_DOWN}, copy.host);
  session = copy.host.session.getActive();
  assert.equal(session.data.selectedId, 'message-10');
  handler.handleEvent(session, {type: INPUT_EVENTS.PAGE_UP}, copy.host);
  session = copy.host.session.getActive();
  assert.equal(session.data.selectedId, 'message-0');
  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_END}, copy.host);
  session = copy.host.session.getActive();
  assert.equal(session.data.selectedId, 'message-long');

  // 预览焦点：分页与首尾只移动原文偏移，不改变当前消息与勾选。
  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_RIGHT}, copy.host);
  session = copy.host.session.getActive();
  assert.equal(copy.view.focusedPane(), 'content');
  handler.handleEvent(session, {type: INPUT_EVENTS.PAGE_DOWN}, copy.host);
  session = copy.host.session.getActive();
  assert.ok(copy.view.scrollOf('content') > 0);
  const pageStep = copy.view.scrollOf('content');
  assert.equal(session.data.selectedId, 'message-long');

  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_HOME}, copy.host);
  session = copy.host.session.getActive();
  assert.equal(copy.view.scrollOf('content'), 0);
  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_END}, copy.host);
  session = copy.host.session.getActive();
  const maxScroll = copy.view.scrollOf('content');
  assert.ok(maxScroll > pageStep);

  const renders = copy.calls.renders;
  handler.handleEvent(session, {type: INPUT_EVENTS.PAGE_DOWN}, copy.host);
  assert.equal(copy.view.scrollOf('content'), maxScroll, '到边界后偏移不再累积');
  assert.equal(copy.calls.renders, renders, '边界不产生多余重绘');

  // 键盘移动当前项与指针选择同口径：预览偏移归零。
  handler.handleEvent(copy.host.session.getActive(), {type: INPUT_EVENTS.MOVE_LEFT}, copy.host);
  handler.handleEvent(copy.host.session.getActive(), {type: INPUT_EVENTS.MOVE_UP}, copy.host);
  session = copy.host.session.getActive();
  assert.notEqual(session.data.selectedId, 'message-long');
  assert.equal(copy.view.scrollOf('content'), 0);
  assert.deepEqual(copy.calls.clipboardWrites, []);
});

test('usageCommandHandler opens empty state without submitting transcript', () => {
  const usageCommandHandler = new UsageCommandHandler();
  const empty = createFakeHost({dailyUsage: []});

  assert.equal(usageCommandHandler.match('/usage'), true);
  assert.equal(usageCommandHandler.match('/usage today'), false);
  assert.equal(usageCommandHandler.match('/usage '), true);
  assert.equal(resolveSlashCommand('/usage', createDefaultHandlersForTest()).name, 'usage');
  assert.equal(resolveSlashCommand('/usage today', [usageCommandHandler]), null);

  const session = startCommand(usageCommandHandler, '/usage', empty.host);
  assert.equal(session.surface.kind, 'info');
  assert.match(session.surface.lines.join('\n'), /暂无 token usage/);
  assert.deepEqual(empty.calls.transcriptAppends, []);

  usageCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, empty.host);
  assert.equal(empty.calls.sessionCloses, 1);
});

test('usageCommandHandler selects dates, keeps the selection visible, and closes without transcript changes', () => {
  const usageCommandHandler = new UsageCommandHandler();
  const dailyUsage = Array.from({length: 20}, (_value, index) => ({
    localDay: `2026-06-${String(index + 1).padStart(2, '0')}`,
    inputTokens: 100 + index,
    cacheReadInputTokens: 20,
    cacheCreationInputTokens: 5,
    uncachedInputTokens: 80 + index,
    outputTokens: 40 + index,
    totalTokens: 140 + index * 2,
    hitRate: 20 / (100 + index),
    eventCount: 1
  }));
  const selectable = createFakeHost({dailyUsage, usageViewport: {width: 100, maxLines: 26}});

  let session = startCommand(usageCommandHandler, '/usage', selectable.host);

  assert.equal(session.surface.kind, 'usage');
  assert.equal(session.surface.view, 'daily');
  assert.equal(session.surface.offset, 6);
  assert.equal(session.surface.selectedIndex, 19);
  assert.equal(session.data.dailyUsage.length, 20);
  assert.deepEqual(selectable.calls.transcriptAppends, []);

  usageCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_UP}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.surface.selectedIndex, 18);
  assert.equal(session.surface.offset, 6);

  usageCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.surface.selectedIndex, 19);
  assert.equal(session.surface.offset, 6);

  usageCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_HOME}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.surface.selectedIndex, 0);
  assert.equal(session.surface.offset, 0);

  usageCommandHandler.handleEvent(session, {type: INPUT_EVENTS.PAGE_DOWN}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.surface.selectedIndex, 14);
  assert.equal(session.surface.offset, 1);

  usageCommandHandler.handleEvent(session, {type: INPUT_EVENTS.PAGE_UP}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.surface.selectedIndex, 0);
  assert.equal(session.surface.offset, 0);

  usageCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_END}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.surface.selectedIndex, 19);
  assert.equal(session.surface.offset, 6);

  usageCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'q'}, selectable.host);
  assert.equal(selectable.calls.sessionCloses, 1);
  assert.deepEqual(selectable.calls.transcriptAppends, []);
});

test('usageCommandHandler opens selected-day models and returns to the same date without transcript changes', () => {
  const usageCommandHandler = new UsageCommandHandler();
  const dailyUsage = [{
    localDay: '2026-06-01',
    inputTokens: 200,
    cacheReadInputTokens: 80,
    cacheCreationInputTokens: 0,
    uncachedInputTokens: 120,
    outputTokens: 50,
    totalTokens: 250,
    hitRate: 0.4,
    eventCount: 2
  }];
  const modelUsage = Array.from({length: 20}, (_value, index) => ({
    providerType: index % 2 === 0 ? 'openai' : 'anthropic',
    providerId: index % 2 === 0 ? 'primary-openai' : 'backup-anthropic',
    model: `model-${String(index + 1).padStart(2, '0')}`,
    inputTokens: 100 - index,
    cacheReadInputTokens: 20,
    cacheCreationInputTokens: 0,
    uncachedInputTokens: 80 - index,
    outputTokens: 20,
    totalTokens: 120 - index,
    hitRate: 0.2,
    eventCount: 1,
    share: 0.05
  }));
  const selectable = createFakeHost({
    dailyUsage,
    modelUsage,
    usageViewport: {width: 100, maxLines: 26}
  });

  let session = startCommand(usageCommandHandler, '/usage', selectable.host);
  assert.equal(session.surface.view, 'daily');
  assert.equal(session.surface.title, 'Token 用量 · 按日期');
  assert.equal(session.surface.selectedIndex, 0);

  usageCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.surface.view, 'dayModels');
  assert.match(session.surface.title, /2026-06-01 · 各模型/);
  assert.equal(session.surface.offset, 0);
  assert.deepEqual(selectable.calls.modelUsageQueries, [{fromDay: '2026-06-01', toDay: '2026-06-01'}]);

  usageCommandHandler.handleEvent(session, {type: INPUT_EVENTS.PAGE_DOWN}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.surface.offset, 6);

  usageCommandHandler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.surface.view, 'daily');
  assert.equal(session.surface.selectedIndex, 0);

  usageCommandHandler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, selectable.host);
  assert.equal(selectable.calls.sessionCloses, 1);
  assert.deepEqual(selectable.calls.transcriptAppends, []);
});

test('usageCommandHandler starts at the latest day when the viewport shows fewer than fourteen days', () => {
  const usageCommandHandler = new UsageCommandHandler();
  const dailyUsage = Array.from({length: 12}, (_value, index) => ({
    localDay: index === 0 ? '2026-06-30' : `2026-07-${String(index).padStart(2, '0')}`,
    inputTokens: 100,
    cacheReadInputTokens: 20,
    cacheCreationInputTokens: 5,
    uncachedInputTokens: 80,
    outputTokens: 40,
    totalTokens: 140,
    hitRate: 0.2,
    eventCount: 1
  }));
  const selectable = createFakeHost({dailyUsage, usageViewport: {width: 90, maxLines: 18}});
  let session = startCommand(usageCommandHandler, '/usage', selectable.host);

  assert.equal(session.surface.offset, 2);
  assert.equal(session.surface.selectedIndex, 11);

  usageCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_UP}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.surface.selectedIndex, 10);
  assert.equal(session.surface.offset, 2);

  usageCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.surface.selectedIndex, 11);
  assert.equal(session.surface.offset, 2);
});

test('built-in /init workflow wins before direct skill invocation fallback', () => {
  const handlers = createDefaultHandlersForTest();
  const handler = resolveSlashCommand('/init', handlers);
  const plan = createFakeHost({interactionMode: 'plan'});
  const result = handler.start('/init', plan.host);

  assert.equal(handler instanceof AgentWorkflowCommandHandler, true);
  assert.deepEqual(plan.calls.modeSelections, ['normal']);
  assert.deepEqual(plan.calls.transcriptAppends, [{role: 'local_notice', text: '已从 plan mode 切换到 normal mode 以运行 /init 流程。'}]);
  assert.equal(result.kind, 'submit_user_message');
  assert.equal(result.displayText, '/init');
  assert.deepEqual(result.metadata, {
    agentWorkflow: {
      source: 'builtin',
      name: 'init'
    }
  });
  assert.equal('skillInvocation' in result.metadata, false);
  const argumentHandler = resolveSlashCommand('/init extra', handlers);
  const argumentResult = argumentHandler.start('/init extra', createFakeHost().host);
  assert.equal(argumentHandler instanceof AgentWorkflowCommandHandler, true);
  assert.deepEqual(argumentResult.metadata, {
    agentWorkflow: {
      source: 'builtin',
      name: 'init',
      argumentsText: 'extra'
    }
  });
  assert.equal('skillInvocation' in argumentResult.metadata, false);
});

test('built-in /review workflow wins before direct skill invocation fallback', () => {
  const handlers = createDefaultHandlersForTest();
  const handler = resolveSlashCommand('/review', handlers);
  const plan = createFakeHost({interactionMode: 'plan'});
  const result = handler.start('/review', plan.host);

  assert.equal(handler instanceof AgentWorkflowCommandHandler, true);
  assert.deepEqual(plan.calls.modeSelections, ['normal']);
  assert.deepEqual(plan.calls.transcriptAppends, [
    {role: 'local_notice', text: '已从 plan mode 切换到 normal mode 以运行 /review 流程。'},
    {role: 'local_notice', text: '已为本次 /review 运行启用只读边界：写操作会被阻止。'}
  ]);
  assert.equal(result.kind, 'submit_user_message');
  assert.equal(result.displayText, '/review');
  assert.equal(result.toolPolicy, 'readonly');
  assert.equal(result.sandboxModeOverride, 'read-only');
  assert.deepEqual(result.metadata, {
    agentWorkflow: {
      source: 'builtin',
      name: 'review'
    }
  });
  assert.equal('skillInvocation' in result.metadata, false);
  const argumentHandler = resolveSlashCommand('/review extra', handlers);
  const argumentResult = argumentHandler.start('/review extra', createFakeHost().host);
  assert.equal(argumentHandler instanceof AgentWorkflowCommandHandler, true);
  assert.deepEqual(argumentResult.metadata, {
    agentWorkflow: {
      source: 'builtin',
      name: 'review',
      argumentsText: 'extra'
    }
  });
  assert.equal('skillInvocation' in argumentResult.metadata, false);
  assert.equal(argumentResult.toolPolicy, 'readonly');
  assert.equal(argumentResult.sandboxModeOverride, 'read-only');

  const normal = createFakeHost({interactionMode: 'normal'});
  handler.start('/review', normal.host);
  assert.deepEqual(normal.calls.modeSelections, []);
  assert.deepEqual(normal.calls.transcriptAppends, [{role: 'local_notice', text: '已为本次 /review 运行启用只读边界：写操作会被阻止。'}]);
});

test('direct skill invocation returns typed per-turn model and effort overrides', () => {
  const handler = new SkillInvocationCommandHandler();
  const {host} = createFakeHost({
    createSkillInvocation(skillName, argumentsText) {
      return {
        ok: true,
        text: '[Skill Invocation]\nskill: review',
        metadata: {skillInvocation: {source: 'slash', skillName, argumentsText}},
        modelProfileId: 'review-profile',
        reasoningEffortOverride: 'high'
      };
    }
  });
  const result = handler.start('/review src/foo.ts', host);

  assert.equal(result.kind, 'submit_user_message');
  assert.equal(result.modelProfileId, 'review-profile');
  assert.equal(result.reasoningEffortOverride, 'high');
  assert.deepEqual(result.metadata, {
    skillInvocation: {source: 'slash', skillName: 'review', argumentsText: 'src/foo.ts'}
  });
});

test('undoCommandHandler reports unavailable, invalid, cancel, success, and failure states', async () => {
  const unavailable = createFakeHost();
  const undoCommandHandler = new UndoCommandHandler();

  assert.equal(undoCommandHandler.match('/undo more'), false);
  assert.equal(undoCommandHandler.match('/undo'), true);
  assert.equal(resolveSlashCommand('/undo', createDefaultHandlersForTest()).name, 'undo');

  let session = startCommand(undoCommandHandler, '/undo', unavailable.host);
  assert.equal(session.surface.kind, 'info');
  assert.match(session.surface.lines.join('\n'), /暂无可回退/);
  await undoCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, unavailable.host);
  assert.equal(unavailable.calls.sessionCloses, 1);

  const invalid = createFakeHost({undoSummary: {status: 'invalid', reason: '写入型 bash 不可追踪'}});
  session = startCommand(undoCommandHandler, '/undo', invalid.host);
  assert.equal(session.surface.kind, 'info');
  assert.deepEqual(session.surface.lines, ['写入型 bash 不可追踪']);

  const cancel = createFakeHost({
    undoSummary: {
      status: 'ready',
      checkpointId: 'undo-1',
      fileCount: 2,
      restoreFileCount: 1,
      deleteFileCount: 1
    }
  });
  session = startCommand(undoCommandHandler, '/undo', cancel.host);
  assert.equal(session.surface.kind, 'confirm');
  assert.deepEqual(session.surface.bodyLines, ['撤回本轮对话，恢复 1 个文件，删除 1 个新增文件。']);
  await undoCommandHandler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, cancel.host);
  assert.equal(cancel.calls.undoExecutes, 0);
  assert.equal(cancel.calls.sessionCloses, 1);

  const success = createFakeHost({
    undoSummary: {
      status: 'ready',
      checkpointId: 'undo-1',
      fileCount: 0,
      restoreFileCount: 0,
      deleteFileCount: 0
    }
  });
  session = startCommand(undoCommandHandler, '/undo', success.host);
  await undoCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, success.host);
  assert.equal(success.calls.undoExecutes, 1);
  assert.equal(success.calls.sessionCloses, 1);
  assert.equal(success.calls.resizeRecoveries, 1);

  const failure = createFakeHost({
    undoSummary: {
      status: 'ready',
      checkpointId: 'undo-1',
      fileCount: 1,
      restoreFileCount: 1,
      deleteFileCount: 0
    },
    undoExecuteResult: {
      ok: false,
      reason: 'restore_failed',
      message: '文件恢复失败'
    }
  });
  session = startCommand(undoCommandHandler, '/undo', failure.host);
  await undoCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, failure.host);
  assert.equal(failure.calls.sessionCloses, 0);
  assert.equal(failure.host.session.getActive().surface.kind, 'info');
  assert.match(failure.host.session.getActive().surface.lines.join('\n'), /文件恢复失败/);
});

for (const ok of [true, false]) {
  test(`undo consumes duplicate confirmation and cancellation until execution completes (${ok ? 'success' : 'failure'})`, async () => {
    const {host, calls} = createFakeHost({undoSummary: {
      status: 'ready', checkpointId: 'partial', fileCount: 1, restoreFileCount: 1, deleteFileCount: 0
    }});
    let finish;
    host.undo.execute = () => {
      calls.undoExecutes += 1;
      return new Promise((resolve) => { finish = resolve; });
    };
    const handler = new UndoCommandHandler();
    const session = startCommand(handler, '/undo', host);
    const pending = handler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, host);
    await handler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, host);
    await handler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, host);
    assert.equal(calls.undoExecutes, 1);
    assert.equal(calls.sessionCloses, 0);
    assert.equal(host.session.getActive().data.mode, 'executing');
    assert.equal(host.session.getActive().surface.title, '/undo 正在回退');
    assert.deepEqual(host.session.getActive().surface.lines, []);
    const pendingText = renderSurfaceText(host.session.getActive().surface);
    assert.match(pendingText, /请稍候/u);
    assert.doesNotMatch(pendingText, /Esc/u, '不可取消的执行中面板不得提示退出键');
    finish(ok ? {ok: true, checkpoint: {id: 'partial'}} : {ok: false, reason: 'conflict', message: 'file changed'});
    await pending;
    assert.equal(calls.undoExecutes, 1);
    if (ok) {
      assert.equal(calls.sessionCloses, 1);
      assert.equal(calls.resizeRecoveries, 1);
    } else {
      assert.equal(host.session.getActive().data.mode, 'info');
      assert.match(host.session.getActive().surface.lines.join('\n'), /file changed/);
    }
  });
}

test('undo confirmation keeps shell and overwrite risks without internal explanations', () => {
  const {host} = createFakeHost({undoSummary: {
    status: 'ready', checkpointId: 'partial', fileCount: 2, restoreFileCount: 1, deleteFileCount: 1,
    untrackedReason: '本轮执行过不可追踪的 bash 命令', uncheckedFileCount: 1
  }});
  const session = startCommand(new UndoCommandHandler(), '/undo', host);
  assert.equal(session.surface.title, '/undo 回退上一轮');
  assert.deepEqual(session.surface.bodyLines, [
    '撤回本轮对话，恢复 1 个文件，删除 1 个新增文件。',
    'Shell 操作不会完整撤销。',
    '1 个文件无法检查后续修改，回退将覆盖当前内容。'
  ]);
});

test('shell-only undo shows no zero counts and carried shell effects use one short notice', () => {
  const onlyShell = createFakeHost({undoSummary: {
    status: 'ready', checkpointId: 'shell', fileCount: 0, restoreFileCount: 0, deleteFileCount: 0, untrackedReason: '本轮 shell'
  }});
  const shellSession = startCommand(new UndoCommandHandler(), '/undo', onlyShell.host);
  assert.deepEqual(shellSession.surface.bodyLines, ['撤回本轮对话。', 'Shell 操作不会完整撤销。']);
  const carried = createFakeHost({undoSummary: {
    status: 'ready', checkpointId: 'earlier', fileCount: 1, restoreFileCount: 1, deleteFileCount: 0, undoneUntrackedNotice: '此前 Shell 操作的影响仍可能保留。'
  }});
  const earlierSession = startCommand(new UndoCommandHandler(), '/undo', carried.host);
  assert.equal(earlierSession.surface.title, '/undo 回退上一轮');
  assert.deepEqual(earlierSession.surface.bodyLines, ['撤回本轮对话，恢复 1 个文件。', '此前 Shell 操作的影响仍可能保留。']);
});

test('undo confirmation merges current and carried shell warnings', () => {
  const {host} = createFakeHost({undoSummary: {
    status: 'ready', checkpointId: 'both', fileCount: 1, restoreFileCount: 0, deleteFileCount: 1,
    untrackedReason: '内部未追踪原因', undoneUntrackedNotice: '此前 Shell 操作的影响仍可能保留。'
  }});
  const session = startCommand(new UndoCommandHandler(), '/undo', host);
  assert.deepEqual(session.surface.bodyLines, ['撤回本轮对话，删除 1 个新增文件。', 'Shell 操作不会完整撤销。']);
});

test('undo with no file changes only confirms the conversation', () => {
  const {host} = createFakeHost({undoSummary: {
    status: 'ready', checkpointId: 'conversation', fileCount: 0, restoreFileCount: 0, deleteFileCount: 0
  }});
  const session = startCommand(new UndoCommandHandler(), '/undo', host);
  assert.deepEqual(session.surface.bodyLines, ['撤回本轮对话。']);
});

test('undo legacy overwrite warning stays visible without shell effects', () => {
  const {host} = createFakeHost({undoSummary: {
    status: 'ready', checkpointId: 'legacy', fileCount: 2, restoreFileCount: 2, deleteFileCount: 0, uncheckedFileCount: 2
  }});
  const session = startCommand(new UndoCommandHandler(), '/undo', host);
  assert.deepEqual(session.surface.bodyLines, [
    '撤回本轮对话，恢复 2 个文件。',
    '2 个文件无法检查后续修改，回退将覆盖当前内容。'
  ]);
});

test('diffCommandHandler opens diff surface, handles focus and scroll, and closes', () => {
  const diffCommandHandler = new DiffCommandHandler();
  const diffSource = {
    status: 'ready',
    source: {kind: 'history', label: 'controlled file edit history'},
    notices: ['非 Git 工作区：当前 diff 基于受控文件编辑历史拼接，可能不包含手动编辑或 shell 写入。'],
    files: [
      {
        path: 'a.txt',
        kind: 'modified',
        added: 1,
        removed: 1,
        hunks: [{
          oldStart: 1,
          newStart: 1,
          lines: [
            {kind: 'removed', text: 'before', oldLine: 1, newLine: null},
            {kind: 'added', text: 'after', oldLine: null, newLine: 1}
          ]
        }]
      },
      {
        path: 'b.txt',
        kind: 'added',
        added: 8,
        removed: 0,
        hunks: [{
          oldStart: 0,
          newStart: 1,
          lines: Array.from({length: 8}, (_value, index) => ({kind: 'added', text: `created ${index + 1}`, oldLine: null, newLine: index + 1}))
        }]
      }
    ]
  };
  const selectable = createFakeHost({diffSource});

  assert.equal(diffCommandHandler.match('/diff more'), false);
  assert.equal(diffCommandHandler.match('/diff'), true);
  assert.equal(resolveSlashCommand('/diff', createDefaultHandlersForTest()).name, 'diff');

  let session = startCommand(diffCommandHandler, '/diff', selectable.host);
  assert.equal(session.surface.kind, 'diff');
  assert.equal(session.surface.source.kind, 'history');
  assert.equal(session.data.selectedId, 'a.txt');

  diffCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.data.selectedId, 'b.txt');
  assert.equal(selectable.view.scrollOf('content'), 0);

  diffCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_RIGHT}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(selectable.view.focusedPane(), 'content');

  diffCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.data.selectedId, 'b.txt');
  assert.equal(selectable.view.scrollOf('content'), 1);

  for (let index = 0; index < 5; index += 1) {
    diffCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, selectable.host);
    session = selectable.host.session.getActive();
  }
  // 偏移在 detail window 上界被钳制；连续滚动只累加到边界。
  const atEdge = selectable.view.scrollOf('content');
  assert.ok(atEdge > 1);

  for (let index = 0; index < 5; index += 1) {
    diffCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, selectable.host);
    session = selectable.host.session.getActive();
  }
  assert.equal(selectable.view.scrollOf('content'), atEdge);

  diffCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_UP}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(selectable.view.scrollOf('content'), atEdge - 1);

  diffCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_LEFT}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(selectable.view.focusedPane(), 'list');

  diffCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, selectable.host);
  assert.equal(selectable.calls.sessionCloses, 1);
});

test('diffCommandHandler opens empty info surface', () => {
  const diffCommandHandler = new DiffCommandHandler();
  const empty = createFakeHost({
    diffSource: {
      status: 'empty',
      source: {kind: 'history', label: 'controlled file edit history'},
      files: [],
      notices: ['非 Git 工作区']
    }
  });

  const session = startCommand(diffCommandHandler, '/diff', empty.host);

  assert.equal(session.surface.kind, 'info');
  assert.match(session.surface.lines.join('\n'), /当前没有可展示差异/);
  diffCommandHandler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, empty.host);
  assert.equal(empty.calls.sessionCloses, 1);
});

test('diffCommandHandler toggles the detail layout only when the viewport allows it', () => {
  const diffSource = {
    status: 'ready',
    source: {kind: 'git', label: 'Git workspace'},
    notices: [],
    files: [{
      path: 'src/file.ts',
      kind: 'modified',
      added: 1,
      removed: 1,
      hunks: [{
        oldStart: 1,
        newStart: 1,
        lines: [
          {kind: 'removed', text: 'old', oldLine: 1, newLine: null},
          {kind: 'added', text: 'new', oldLine: null, newLine: 1}
        ]
      }]
    }]
  };
  const handler = new DiffCommandHandler();
  const host = createFakeHost({columns: 140, diffSource});
  const session = startCommand(handler, '/diff', host.host);

  assert.equal(host.view.diffView(), 'auto');
  const updates = host.calls.sessionUpdates.length;
  const renders = host.calls.renders;

  handler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'v'}, host.host);
  assert.equal(host.view.diffView(), 'split');
  assert.equal(host.view.focusedPane(), 'content');
  assert.ok(host.calls.renders > renders);
  assert.equal(host.calls.sessionUpdates.length, updates, '视图偏好不写 session');
  assert.equal(host.host.session.getActive().data.selectedId, 'src/file.ts');

  handler.handleEvent(host.host.session.getActive(), {type: INPUT_EVENTS.TEXT, value: 'v'}, host.host);
  assert.equal(host.view.diffView(), 'unified');

  // 窄屏无并排空间：按键不生效、不产生多余重绘。
  const narrow = createFakeHost({columns: 80, diffSource});
  const narrowSession = startCommand(handler, '/diff', narrow.host);
  const narrowRenders = narrow.calls.renders;
  handler.handleEvent(narrowSession, {type: INPUT_EVENTS.TEXT, value: 'v'}, narrow.host);
  assert.equal(narrow.view.diffView(), 'auto');
  assert.equal(narrow.calls.renders, narrowRenders);
});

test('the view port clamps the diff scroll bound with the current layout preference', () => {
  const longLines = Array.from({length: 12}, (_value, index) => ({
    kind: 'added',
    text: `line ${index + 1} ${'x'.repeat(400)}`,
    oldLine: null,
    newLine: index + 1
  }));
  const surface = {
    kind: 'diff',
    title: '/diff',
    source: {kind: 'git', label: 'Git workspace'},
    notices: [],
    selectedId: 'src/long.ts',
    files: [{
      path: 'src/long.ts',
      kind: 'modified',
      added: 12,
      removed: 0,
      hunks: [{oldStart: 0, newStart: 1, lines: longLines}]
    }]
  };
  const {port, store} = createFixtureViewPort({viewport: {columns: 140, rows: 26}});

  store.setDiffView('split');
  port.scrollContentToEdge(surface, 'end');
  const splitMax = store.scrollOf('content');
  store.reset();
  store.setDiffView('unified');
  port.scrollContentToEdge(surface, 'end');
  const unifiedMax = store.scrollOf('content');

  assert.equal(splitMax, 0, '并排截断后一屏放得下');
  assert.ok(unifiedMax > splitMax, 'unified 折行后需要更多滚动');
});

test('configCommandHandler opens general tab, saves independently, and lazily opens models', () => {
  const configCommandHandler = new ConfigCommandHandler();
  const {calls, host} = createFakeHost();

  assert.equal(configCommandHandler.match('/config more'), false);
  assert.equal(configCommandHandler.match('config'), false);
  assert.equal(configCommandHandler.match('/config'), true);
  assert.equal(resolveSlashCommand('/config', createDefaultHandlersForTest()).name, 'config');

  const session = startCommand(configCommandHandler, '/config', host);
  assert.equal(session.commandName, 'config');
  assert.equal(session.surface.kind, 'config');
  assert.equal(session.surface.view, 'general');
  assert.equal(session.surface.activeTab, 'general');
  assert.equal(session.data.models, undefined);

  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  assert.equal(host.session.getActive().surface.state.draft.skillCatalogContextRatio, 0.03);
  assert.equal(calls.savedSettingsDrafts.length, 0);
  while (getGeneralConfigRowIds(host.session.getActive().surface.state)[host.session.getActive().surface.state.selectedIndex] !== 'mouseInteraction') {
    configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  }
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  assert.equal(host.session.getActive().surface.state.draft.mouseInteractionEnabled, true);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  assert.equal(host.session.getActive().surface.state.draft.mouseInteractionEnabled, false);
  // 渲染模式与其它枚举行共享 ←/→ 切换语义，且只有重启后生效。
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  assert.equal(getGeneralConfigRowIds(host.session.getActive().surface.state)[host.session.getActive().surface.state.selectedIndex], 'renderMode');
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  assert.equal(host.session.getActive().surface.state.draft.renderMode, 'fullscreen');
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_LEFT}, host);
  assert.equal(host.session.getActive().surface.state.draft.renderMode, 'inline');
  while (getGeneralConfigRowIds(host.session.getActive().surface.state)[host.session.getActive().surface.state.selectedIndex] !== 'defaultInteractionMode') {
    configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  }
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  assert.equal(host.session.getActive().surface.state.draft.defaultInteractionMode, 'plan');
  assert.equal(calls.savedSettingsDrafts.length, 0);
  while (getGeneralConfigRowIds(host.session.getActive().surface.state)[host.session.getActive().surface.state.selectedIndex] !== 'autoCompressImages') {
    configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  }
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  assert.equal(host.session.getActive().surface.state.draft.autoCompressImages, false);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_LEFT}, host);
  assert.equal(host.session.getActive().surface.state.draft.autoCompressImages, true);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  assert.equal(host.session.getActive().surface.state.draft.autoCompressImages, false);
  // 新增的启动更新检查行与其它布尔行共享 ←/→ 与 Enter 切换语义。
  while (getGeneralConfigRowIds(host.session.getActive().surface.state)[host.session.getActive().surface.state.selectedIndex] !== 'checkUpdatesOnStartup') {
    configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  }
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  assert.equal(host.session.getActive().surface.state.draft.checkUpdatesOnStartup, false);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_LEFT}, host);
  assert.equal(host.session.getActive().surface.state.draft.checkUpdatesOnStartup, true);
  while (getGeneralConfigRowIds(host.session.getActive().surface.state)[host.session.getActive().surface.state.selectedIndex] !== 'instructionFile') {
    configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  }
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  assert.equal(host.session.getActive().surface.state.draft.agentInstructionFileName, 'CLAUDE.md');
  // 常规行集合会随功能增长，用行 id 定位保存行而不是依赖固定步数。
  while (getGeneralConfigRowIds(host.session.getActive().surface.state)[host.session.getActive().surface.state.selectedIndex] !== 'save') {
    configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  }
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  assert.equal(calls.savedSettingsDrafts.length, 1);
  assert.equal(calls.savedSettingsDrafts[0].compactionThresholdRatio, 0.85);
  assert.equal(calls.savedSettingsDrafts[0].skillCatalogContextRatio, 0.03);
  assert.equal(calls.savedSettingsDrafts[0].defaultInteractionMode, 'plan');
  assert.equal(calls.savedSettingsDrafts[0].autoCompressImages, false);
  assert.equal(calls.savedSettingsDrafts[0].checkUpdatesOnStartup, true);
  assert.equal(calls.savedSettingsDrafts[0].mouseInteractionEnabled, false);
  assert.equal(Object.hasOwn(calls.savedSettingsDrafts[0], 'fileEditMode'), false);
  assert.equal(calls.savedSettingsDrafts[0].agentInstructionFileName, 'CLAUDE.md');
  assert.match(host.session.getActive().surface.state.feedback, /已保存/);

  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.TAB}, host);
  assert.equal(host.session.getActive().surface.view, 'models');
  assert.equal(host.session.getActive().surface.state.draft.providers[0].id, 'chat');
});

test('configCommandHandler message policy edits draft with Enter/Left/Right and saves explicitly', async () => {
  let contents = JSON.stringify({ui: {kept: 'initial'}, unknown: {kept: true}});
  let temporaryContents;
  let writes = 0;
  const context = new UserConfigContext({
    configPath: '/tmp/echo-message-policy/config.json',
    readFile() { return contents; },
    mkdir() {},
    writeFile(_path, value) { temporaryContents = value; writes += 1; },
    rename() { contents = temporaryContents; }
  });
  try {
    const handler = new ConfigCommandHandler();
    const {calls, host} = createFakeHost({
      appSettings: context.capture().getAppSettingsDraft(),
      saveSettings(draft) {
        context.saveConfigDomains({settings: draft});
        return {ok: true};
      }
    });
    startCommand(handler, '/config', host);
    const moveTo = async (rowId) => {
      while (host.session.getActive().data.general.state.selectedIndex
        < getGeneralConfigRowIds(host.session.getActive().data.general.state).indexOf(rowId)) {
        await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
      }
    };
    await moveTo('activeTurnMessagePolicy');
    const initialFingerprint = host.session.getActive().data.general.state.initialDraftFingerprint;
    for (const type of [INPUT_EVENTS.SUBMIT, INPUT_EVENTS.MOVE_LEFT, INPUT_EVENTS.MOVE_RIGHT]) {
      await handler.handleEvent(host.session.getActive(), {type}, host);
      let session = host.session.getActive();
      assert.equal(session.data.general.state.draft.activeTurnMessagePolicy, 'steer');
      assert.equal(session.surface.tabs.find((tab) => tab.id === 'general').status, 'dirty');
      assert.equal(session.data.general.state.initialDraftFingerprint, initialFingerprint);
      assert.equal(writes, 0);
      assert.equal(context.capture().getAppSettings().activeTurnMessagePolicy, 'pending');
      await handler.handleEvent(session, {type}, host);
      session = host.session.getActive();
      assert.equal(session.data.general.state.draft.activeTurnMessagePolicy, 'pending');
      assert.equal(session.surface.tabs.find((tab) => tab.id === 'general').status, undefined);
    }
    await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
    // 保存读取最新根对象，而不是覆盖打开面板后由外部加入的未知字段。
    contents = JSON.stringify({ui: {kept: 'external', sibling: 42}, unknown: {kept: true}});
    await moveTo('save');
    await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
    const session = host.session.getActive();
    assert.equal(writes, 1);
    assert.equal(calls.savedSettingsDrafts.length, 1);
    assert.equal(calls.sessionCloses, 0);
    assert.equal(session.surface.view, 'general');
    assert.match(session.surface.state.feedback, /常规设置已保存/);
    assert.equal(
      session.data.general.state.initialDraftFingerprint,
      JSON.stringify({draft: session.data.general.state.draft, sandbox: session.data.general.state.sandbox})
    );
    assert.equal(session.surface.tabs.find((tab) => tab.id === 'general').status, undefined);
    assert.equal(context.capture().getAppSettings().activeTurnMessagePolicy, 'steer');
    const saved = JSON.parse(contents);
    assert.equal(saved.ui.activeTurnMessagePolicy, 'steer');
    assert.equal(saved.ui.kept, 'external');
    assert.equal(saved.ui.sibling, 42);
    assert.deepEqual(saved.unknown, {kept: true});
  } finally {
    context.close();
  }
});

test('configCommandHandler toggles render mode with Enter and hints restart after saving', async () => {
  const handler = new ConfigCommandHandler();
  const {calls, host} = createFakeHost({appSettings: DEFAULT_APP_SETTINGS});
  startCommand(handler, '/config', host);

  const general = () => host.session.getActive().data.general.state;
  const moveTo = async (rowId) => {
    const target = getGeneralConfigRowIds(general()).indexOf(rowId);
    while (general().selectedIndex !== target) {
      const type = general().selectedIndex < target ? INPUT_EVENTS.MOVE_DOWN : INPUT_EVENTS.MOVE_UP;
      await handler.handleEvent(host.session.getActive(), {type}, host);
    }
  };

  await moveTo('renderMode');
  assert.equal(general().draft.renderMode, 'inline');

  // Enter 是双向切换：到边界后继续按 Enter 必须回到另一个模式。
  await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  assert.equal(general().draft.renderMode, 'fullscreen');
  await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  assert.equal(general().draft.renderMode, 'inline');

  // 左右键与 Enter 同义：两个取值之间切换，不受方向限制。
  await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_LEFT}, host);
  assert.equal(general().draft.renderMode, 'fullscreen');
  await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  assert.equal(general().draft.renderMode, 'inline');

  await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  await moveTo('save');
  await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  assert.equal(calls.savedSettingsDrafts.length, 1);
  assert.equal(calls.savedSettingsDrafts[0].renderMode, 'fullscreen');
  assert.match(host.session.getActive().surface.state.feedback, /渲染模式需重启/);

  // 渲染模式未变化时保存不提示重启。
  await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  const feedback = host.session.getActive().surface.state.feedback;
  assert.match(feedback, /常规设置已保存/);
  assert.doesNotMatch(feedback, /重启/);
});

test('configCommandHandler shares restart hint with the status line subpanel save', async () => {
  const handler = new ConfigCommandHandler();
  const {calls, host} = createFakeHost({appSettings: DEFAULT_APP_SETTINGS});
  startCommand(handler, '/config', host);

  const general = () => host.session.getActive().data.general.state;
  const moveTo = async (rowId) => {
    const target = getGeneralConfigRowIds(general()).indexOf(rowId);
    while (general().selectedIndex !== target) {
      const type = general().selectedIndex < target ? INPUT_EVENTS.MOVE_DOWN : INPUT_EVENTS.MOVE_UP;
      await handler.handleEvent(host.session.getActive(), {type}, host);
    }
  };

  // 在常规页改渲染模式但不保存，再从状态栏子面板保存整份常规草稿。
  await moveTo('renderMode');
  await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  assert.equal(general().draft.renderMode, 'fullscreen');

  await moveTo('statusLine');
  await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  const statusLineRowIds = getStatusLineConfigRowIds();
  while (host.session.getActive().data.statusLine.selectedIndex < statusLineRowIds.indexOf('save')) {
    await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  }
  await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);

  assert.equal(calls.savedSettingsDrafts.length, 1);
  assert.equal(calls.savedSettingsDrafts[0].renderMode, 'fullscreen');
  // 子面板保存同样要提示重启：两个入口共用同一套反馈。
  assert.match(host.session.getActive().data.statusLine.feedback, /渲染模式需重启/);
});

test('configCommandHandler discards message policy draft without saving', async () => {
  const handler = new ConfigCommandHandler();
  const {calls, host} = createFakeHost({appSettings: DEFAULT_APP_SETTINGS});
  startCommand(handler, '/config', host);
  while (host.session.getActive().data.general.state.selectedIndex
    < getGeneralConfigRowIds(host.session.getActive().data.general.state).indexOf('activeTurnMessagePolicy')) {
    await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  }
  await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.ESCAPE}, host);
  assert.equal(host.session.getActive().surface.view, 'discardConfirm');
  assert.deepEqual(host.session.getActive().surface.dirtyTabs, ['常规']);
  await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  assert.equal(calls.sessionCloses, 1);
  assert.equal(calls.savedSettingsDrafts.length, 0);
  assert.equal(host.config.readSettings().activeTurnMessagePolicy, 'pending');
  const reopened = startCommand(handler, '/config', host);
  assert.equal(reopened.data.general.state.draft.activeTurnMessagePolicy, 'pending');
});

test('configCommandHandler keeps invalid message policy save errors inline and dirty', async () => {
  const handler = new ConfigCommandHandler();
  const {host} = createFakeHost({saveSettings: validateAppSettingsDraft});
  const session = startCommand(handler, '/config', host);
  session.data.general.state.draft.activeTurnMessagePolicy = 'invalid';
  while (host.session.getActive().data.general.state.selectedIndex
    < getGeneralConfigRowIds(host.session.getActive().data.general.state).indexOf('save')) {
    await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  }
  await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  const surface = host.session.getActive().surface;
  assert.match(surface.state.error, /响应期间发送消息/);
  assert.equal(surface.state.feedback, undefined);
  assert.equal(surface.tabs.find((tab) => tab.id === 'general').status, 'dirty');
});

test('configCommandHandler reports invalid history budget drafts without clearing dirty state', async () => {
  const handler = new ConfigCommandHandler();
  const {calls, host} = createFakeHost({saveSettings: validateAppSettingsDraft});
  const session = startCommand(handler, '/config', host);
  const baseline = session.data.general.state.initialDraftFingerprint;
  session.data.general.state.draft.historyRenderLineLimit = 750;
  const saveIndex = getGeneralConfigRowIds(session.data.general.state).indexOf('save');
  for (let index = 0; index < saveIndex; index += 1) {
    await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  }
  await handler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  const surface = host.session.getActive().surface;
  assert.match(surface.state.error, /历史重绘预算.*0（不限）/);
  assert.equal(surface.state.feedback, undefined);
  assert.equal(surface.state.draft.historyRenderLineLimit, 750);
  assert.equal(surface.state.initialDraftFingerprint, baseline);
  assert.equal(surface.state.selectedIndex, saveIndex);
  assert.equal(surface.tabs.find((tab) => tab.id === 'general').status, 'dirty');
  assert.equal(calls.sessionCloses, 0);
});

test('configCommandHandler dynamically shows auto approval model and cycles saved profiles', () => {
  const configCommandHandler = new ConfigCommandHandler();
  const profiles = [
    {id: 'review-fast', model: 'gpt-fast', provider: 'openai'},
    {id: 'review-deep', model: 'gpt-deep', provider: 'anthropic'}
  ];
  const {calls, host} = createFakeHost({approvalModelProfiles: profiles});
  let session = startCommand(configCommandHandler, '/config', host);
  let rows = getGeneralConfigRowIds(session.data.general.state);

  assert.equal(rows.includes('toolApprovalModel'), false);
  while (session.data.general.state.selectedIndex < rows.indexOf('toolApprovalMode')) {
    configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host);
    session = host.session.getActive();
  }
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  session = host.session.getActive();
  rows = getGeneralConfigRowIds(session.data.general.state);
  assert.equal(session.data.general.state.draft.toolApprovalMode, 'auto');
  assert.equal(session.data.general.state.draft.toolApprovalModelProfileId, 'review-fast');
  assert.equal(rows[rows.indexOf('toolApprovalMode') + 1], 'toolApprovalModel');

  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  session = host.session.getActive();
  assert.equal(session.data.general.state.draft.toolApprovalModelProfileId, 'review-deep');
  assert.notEqual(
    session.data.general.state.initialDraftFingerprint,
    JSON.stringify({draft: session.data.general.state.draft, sandbox: session.data.general.state.sandbox})
  );

  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_UP}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_LEFT}, host);
  session = host.session.getActive();
  assert.equal(session.data.general.state.draft.toolApprovalMode, 'manual');
  assert.equal(session.data.general.state.draft.toolApprovalModelProfileId, 'review-deep');
  assert.equal(getGeneralConfigRowIds(session.data.general.state).includes('toolApprovalModel'), false);
  assert.ok(session.data.general.state.selectedIndex < getGeneralConfigRowIds(session.data.general.state).length);

  while (session.data.general.state.selectedIndex < getGeneralConfigRowIds(session.data.general.state).indexOf('save')) {
    configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host);
    session = host.session.getActive();
  }
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, host);
  assert.equal(calls.savedSettingsDrafts.at(-1).toolApprovalMode, 'manual');
  assert.equal(calls.savedSettingsDrafts.at(-1).toolApprovalModelProfileId, 'review-deep');
});

test('configCommandHandler shows auto model as unavailable when no saved profile exists', () => {
  const configCommandHandler = new ConfigCommandHandler();
  const {host} = createFakeHost({approvalModelProfiles: []});
  let session = startCommand(configCommandHandler, '/config', host);
  const modeIndex = getGeneralConfigRowIds(session.data.general.state).indexOf('toolApprovalMode');

  for (let index = 0; index < modeIndex; index += 1) {
    configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host);
    session = host.session.getActive();
  }
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  session = host.session.getActive();
  assert.equal(session.data.general.state.draft.toolApprovalMode, 'auto');
  assert.equal(session.data.general.state.draft.toolApprovalModelProfileId, undefined);
  assert.equal(getGeneralConfigRowIds(session.data.general.state).includes('toolApprovalModel'), true);
});

test('configCommandHandler isolates tab read errors and keeps save errors inline', () => {
  const configCommandHandler = new ConfigCommandHandler();
  const readError = createFakeHost({settingsReadError: 'cannot read settings'});

  const errorSession = startCommand(configCommandHandler, '/config', readError.host);
  assert.equal(errorSession.surface.kind, 'config');
  assert.equal(errorSession.surface.view, 'error');
  assert.match(errorSession.surface.error, /cannot read settings/);

  configCommandHandler.handleEvent(errorSession, {type: INPUT_EVENTS.TAB}, readError.host);
  assert.equal(readError.host.session.getActive().surface.view, 'models');

  configCommandHandler.handleEvent(errorSession, {type: INPUT_EVENTS.ESCAPE}, readError.host);
  assert.equal(readError.calls.sessionCloses, 1);

  const saveError = createFakeHost({
    saveSettings() {
      return {ok: false, error: 'cannot write settings'};
    }
  });
  const session = startCommand(configCommandHandler, '/config', saveError.host);
  while (saveError.host.session.getActive().data.general.state.selectedIndex
    < getGeneralConfigRowIds(saveError.host.session.getActive().data.general.state).indexOf('save')) {
    configCommandHandler.handleEvent(saveError.host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, saveError.host);
  }
  configCommandHandler.handleEvent(saveError.host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, saveError.host);

  assert.equal(saveError.calls.savedSettingsDrafts.length, 1);
  assert.equal(saveError.host.session.getActive().surface.kind, 'config');
  assert.equal(saveError.host.session.getActive().surface.state.error, 'cannot write settings');
  assert.equal(saveError.calls.sessionCloses, 0);
});

test('configCommandHandler cancels without saving', () => {
  const configCommandHandler = new ConfigCommandHandler();
  const {calls, host} = createFakeHost();
  const session = startCommand(configCommandHandler, '/config', host);

  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, host);

  assert.equal(calls.sessionCloses, 1);
  assert.equal(calls.savedConfigDrafts.length, 0);
});

test('configCommandHandler edits sandbox draft, saves, and reaches discard confirm', () => {
  const configCommandHandler = new ConfigCommandHandler();
  const {calls, host} = createFakeHost();
  let session = startCommand(configCommandHandler, '/config', host);

  // 沙箱折叠进常规 Tab：定位入口行并进入子面板。
  session = openSandboxPanel(configCommandHandler, host);
  assert.equal(session.surface.view, 'sandbox');
  assert.deepEqual(session.surface.state.draft, {mode: 'workspace-write', network: true, extraWritablePaths: []});

  // 档位三档循环。
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  session = host.session.getActive();
  assert.equal(session.surface.state.draft.mode, 'off');
  assert.notEqual(
    session.surface.state.initialDraftFingerprint,
    JSON.stringify({draft: session.surface.state.draft, sandbox: session.surface.state.sandbox})
  );
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  session = host.session.getActive();
  assert.equal(session.surface.state.draft.mode, 'read-only');
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_LEFT}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  session = host.session.getActive();
  assert.equal(session.surface.state.draft.mode, 'workspace-write');

  // 网络开关:SUBMIT 与左右方向键都能切换。
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host);
  session = host.session.getActive();
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, host);
  session = host.session.getActive();
  assert.equal(session.surface.state.draft.network, false);
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  session = host.session.getActive();
  assert.equal(session.surface.state.draft.network, true);

  // 添加目录:相对路径被拒,输入缓冲保留供修正。
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  session = host.session.getActive();
  assert.equal(session.surface.state.pathInput, '');
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: './build'}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  session = host.session.getActive();
  assert.equal(session.surface.state.error, '路径必须是绝对路径');
  assert.equal(session.surface.state.pathInput, './build');
  assert.deepEqual(session.surface.state.draft.extraWritablePaths, []);

  // Esc 取消输入,重新输入绝对路径后加入并选中该行。
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, host);
  session = host.session.getActive();
  assert.equal(session.surface.state.pathInput, undefined);
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, host);
  session = host.session.getActive();
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: '/Users/me/code'}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  session = host.session.getActive();
  assert.deepEqual(session.surface.state.draft.extraWritablePaths, ['/Users/me/code']);
  assert.equal(session.surface.state.selectedIndex, 3);

  // Enter 移除选中目录,焦点留在路径区(添加行),不漂到保存行。
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, host);
  session = host.session.getActive();
  assert.deepEqual(session.surface.state.draft.extraWritablePaths, []);
  assert.equal(session.surface.state.selectedIndex, 2);

  // 重新添加并保存。
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, host);
  session = host.session.getActive();
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: '/Users/me/code'}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  session = host.session.getActive();
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  session = host.session.getActive();
  assert.equal(calls.savedSandboxDrafts.length, 1);
  assert.deepEqual(calls.savedSandboxDrafts[0], {mode: 'workspace-write', network: true, extraWritablePaths: ['/Users/me/code']});
  assert.match(session.surface.state.feedback, /已保存/);

  // 未保存修改 → 第一次 Esc 退出子面板，第二次 Esc 触发统一放弃确认。
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_UP}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_UP}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_UP}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  session = host.session.getActive();
  assert.equal(session.surface.state.selectedIndex, 1);
  assert.equal(session.surface.state.draft.network, false);
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, host);
  session = host.session.getActive();
  assert.equal(session.surface.view, 'general');
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, host);
  session = host.session.getActive();
  assert.equal(session.surface.view, 'discardConfirm');
  assert.deepEqual(session.surface.dirtyTabs, ['沙箱']);

  // Esc 返回继续编辑,再次 Esc 后选择放弃并关闭。
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, host);
  session = host.session.getActive();
  assert.equal(session.surface.view, 'general');
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, host);
  session = host.session.getActive();
  assert.equal(session.surface.view, 'discardConfirm');
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  assert.equal(calls.sessionCloses, 1);
  assert.equal(calls.savedSandboxDrafts.length, 1);
});

test('configCommandHandler rejects sandbox path input beyond the limit without dropping characters', () => {
  const configCommandHandler = new ConfigCommandHandler();
  const {host} = createFakeHost();
  let session = startCommand(configCommandHandler, '/config', host);

  // 从常规 Tab 进入沙箱面板,再两次下移进入添加目录输入模式(空列表时无标题行)。
  session = openSandboxPanel(configCommandHandler, host);
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  session = host.session.getActive();
  assert.equal(session.surface.state.pathInput, '');

  // 上限(4096 个字符)内正常接受。
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: '/x' + 'a'.repeat(4094)}, host);
  session = host.session.getActive();
  assert.equal(session.surface.state.pathInput, '/x' + 'a'.repeat(4094));

  // 超过上限:缓冲保持不变并明确报错,不静默丢弃任何已输入字符。
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'tail'}, host);
  session = host.session.getActive();
  assert.equal(session.surface.state.pathInput, '/x' + 'a'.repeat(4094));
  assert.equal(session.surface.state.error, '路径太长：最多 4096 个字符');

  // 退格腾出空间后可以继续输入,错误提示随之清除。
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.BACKSPACE}, host);
  session = host.session.getActive();
  assert.equal(session.surface.state.pathInput, '/x' + 'a'.repeat(4093));
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'l'}, host);
  session = host.session.getActive();
  assert.equal(session.surface.state.pathInput, '/x' + 'a'.repeat(4093) + 'l');
  assert.equal(session.surface.state.error, undefined);

  // Esc 取消后回到面板,输入不进入草稿。
  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, host);
  session = host.session.getActive();
  assert.equal(session.surface.state.pathInput, undefined);
  assert.deepEqual(session.surface.state.draft.extraWritablePaths, []);
});

test('configCommandHandler lists provider models and adds a selected model without saving', async () => {
  let resolveListModels;
  const configCommandHandler = new ConfigCommandHandler();
  const {calls, host} = createFakeHost({
    configDraft: {
      providers: [{
        id: 'chat',
        label: 'Chat',
        preset: 'openai-chat-compatible-api',
        apiKey: 'chat-api-key',
        headers: {'x-source': 'hidden-header'},
        models: [{id: 'chat-gpt', model: 'gpt-chat'}]
      }],
      selectedModelId: 'chat-gpt',
      rootConfig: {}
    },
    listConfigModels() {
      return new Promise((resolve) => {
        resolveListModels = resolve;
      });
    }
  });
  let session = startCommand(configCommandHandler, '/config', host);
  session = await openConfigModelsTab(configCommandHandler, session, host);

  await configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, host);
  while (host.session.getActive().surface.rows[host.session.getActive().surface.state.formIndex].kind !== 'listModels') {
    await configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  }

  const pending = configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);

  assert.equal(host.session.getActive().surface.state.mode, 'modelList');
  assert.equal(host.session.getActive().surface.state.modelList.status, 'loading');
  assert.equal(calls.listedConfigProviders.length, 1);
  assert.deepEqual(calls.listedConfigProviders[0].headers, {'x-source': 'hidden-header'});
  assert.equal(calls.savedConfigDrafts.length, 0);

  resolveListModels({ok: true, models: [{id: 'gpt-new'}, {id: 'gpt-chat'}]});
  await pending;

  assert.equal(host.session.getActive().surface.state.modelList.status, 'ready');
  assert.deepEqual(host.session.getActive().surface.state.modelList.models.map((model) => model.id), ['gpt-new', 'gpt-chat']);

  await configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);

  assert.equal(host.session.getActive().surface.state.mode, 'form');
  assert.deepEqual(host.session.getActive().surface.state.draft.providers[0].models.map((model) => model.model), ['gpt-chat', 'gpt-new']);
  assert.equal(calls.savedConfigDrafts.length, 0);
});

test('configCommandHandler keeps hidden reasoning when saving', async () => {
  const configCommandHandler = new ConfigCommandHandler();
  const {calls, host} = createFakeHost({
    configDraft: {
      providers: [{
        id: 'chat',
        label: 'Chat',
        preset: 'openai-chat-compatible-api',
        apiKey: 'chat-api-key',
        models: [{
          id: 'chat-gpt',
          model: 'gpt-chat',
          reasoning: {effort: 'none', summary: 'auto'}
        }]
      }],
      selectedModelId: 'chat-gpt',
      rootConfig: {}
    }
  });
  let session = startCommand(configCommandHandler, '/config', host);
  session = await openConfigModelsTab(configCommandHandler, session, host);

  configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, host);
  while (host.session.getActive().surface.rows[host.session.getActive().surface.state.formIndex].kind !== 'save') {
    configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  }
  configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);

  assert.deepEqual(calls.savedConfigDrafts[0].providers[0].models[0].reasoning, {effort: 'none', summary: 'auto'});
});

test('configCommandHandler isolates late list models callbacks after user leaves model list', async () => {
  let resolveListModels;
  const configCommandHandler = new ConfigCommandHandler();
  const {host} = createFakeHost({
    listConfigModels() {
      return new Promise((resolve) => {
        resolveListModels = resolve;
      });
    }
  });
  let session = startCommand(configCommandHandler, '/config', host);
  session = await openConfigModelsTab(configCommandHandler, session, host);

  await configCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, host);
  while (host.session.getActive().surface.rows[host.session.getActive().surface.state.formIndex].kind !== 'listModels') {
    await configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  }

  const pending = configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  await configCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.ESCAPE}, host);

  assert.equal(host.session.getActive().surface.state.mode, 'form');

  resolveListModels({ok: true, models: [{id: 'late-model'}]});
  await pending;

  assert.equal(host.session.getActive().surface.state.mode, 'form');
  assert.equal(host.session.getActive().surface.state.draft.providers[0].models.some((model) => model.model === 'late-model'), false);
});

test('configCommandHandler shows unsupported and redacted list models errors', async () => {
  const configCommandHandler = new ConfigCommandHandler();
  const unsupported = createFakeHost({
    listConfigModels() {
      return Promise.resolve({ok: false, reason: 'unsupported', error: 'unsupported provider'});
    }
  });
  let unsupportedSession = startCommand(configCommandHandler, '/config', unsupported.host);
  unsupportedSession = await openConfigModelsTab(configCommandHandler, unsupportedSession, unsupported.host);

  await configCommandHandler.handleEvent(unsupportedSession, {type: INPUT_EVENTS.SUBMIT}, unsupported.host);
  while (unsupported.host.session.getActive().surface.rows[unsupported.host.session.getActive().surface.state.formIndex].kind !== 'listModels') {
    await configCommandHandler.handleEvent(unsupported.host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, unsupported.host);
  }
  await configCommandHandler.handleEvent(unsupported.host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, unsupported.host);
  assert.equal(unsupported.host.session.getActive().surface.state.modelList.status, 'unsupported');

  const failing = createFakeHost({
    listConfigModels() {
      return Promise.resolve({ok: false, reason: 'error', error: '无法列出模型：Authorization: <redacted>'});
    }
  });
  let failingSession = startCommand(configCommandHandler, '/config', failing.host);
  failingSession = await openConfigModelsTab(configCommandHandler, failingSession, failing.host);

  await configCommandHandler.handleEvent(failingSession, {type: INPUT_EVENTS.SUBMIT}, failing.host);
  while (failing.host.session.getActive().surface.rows[failing.host.session.getActive().surface.state.formIndex].kind !== 'listModels') {
    await configCommandHandler.handleEvent(failing.host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, failing.host);
  }
  await configCommandHandler.handleEvent(failing.host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, failing.host);
  assert.equal(failing.host.session.getActive().surface.state.modelList.status, 'error');
  assert.doesNotMatch(failing.host.session.getActive().surface.state.modelList.error, /chat-api-key/);
});

test('createSlashCommandDescriptors derives display metadata from handlers', () => {
  // descriptor 可能携带参数候选函数；这里只验证展示元数据，函数由命令自己的测试覆盖。
  const descriptors = createSlashCommandDescriptors(createDefaultHandlersForTest())
    .map(({suggestArguments: _suggestArguments, ...descriptor}) => descriptor);

  assert.equal(descriptors.some((descriptor) => descriptor.name === 'skill'), false);
  assert.deepEqual(descriptors, [
    { name: 'help', description: '查看帮助', allowDuringAssistantTurn: true },
    { name: 'btw', description: '打开临时只读旁路会话', allowDuringAssistantTurn: true },
    { name: 'config', description: '配置常规设置、指令文件、模型、主 Agent 工具、沙箱和主题' },
    { name: 'model', description: '切换模型' },
    { name: 'effort', description: '调整推理等级' },
    { name: 'mode', description: '切换交互模式' },
    { name: 'status', description: '查看运行状态、账户用量与会话计划', allowDuringAssistantTurn: true },
    { name: 'context', description: '查看 context 占用详情', allowDuringAssistantTurn: true },
    { name: 'usage', description: '查看每日 token 用量与当日模型明细', allowDuringAssistantTurn: true },
    { name: 'tasks', description: '查看后台任务' },
    { name: 'copy', description: '复制会话消息', allowDuringAssistantTurn: true },
    { name: 'clear', description: '清空当前会话' },
    { name: 'compact', description: '手动压缩当前会话上下文' },
    { name: 'diff', description: '查看当前文件差异' },
    { name: 'undo', description: '回退上一轮文件修改和会话记录' },
    { name: 'fork', description: '分叉当前会话' },
    { name: 'cd', description: '切换目录并迁移当前会话' },
    { name: 'resume', description: '恢复历史会话' },
    { name: 'reference', description: '引用历史对话' },
    { name: 'mcp', description: '查看和管理 MCP servers' },
    { name: 'memory', description: '查看和管理持久 memory' },
    { name: 'agents', description: '查看和管理自定义与内置 Agents' },
    { name: 'hooks', description: '查看、管理和测试 lifecycle hooks' },
    { name: 'skills', description: '查看和管理 skills' },
    { name: 'prompts', description: '查看和管理预设提示词' },
    { name: 'init', description: '分析项目并生成或评审当前指令文件' },
    { name: 'review', description: '审查当前代码变更' }
  ]);
});

test('default slash command handlers expose only the audited assistant-turn commands', () => {
  const handlers = createDefaultHandlersForTest();
  const allowed = createSlashCommandDescriptors(handlers)
    .filter((descriptor) => descriptor.allowDuringAssistantTurn)
    .map((descriptor) => descriptor.name);

  assert.deepEqual(allowed, ['help', 'btw', 'status', 'context', 'usage', 'copy']);
  assert.equal(handlers.at(-1) instanceof SkillInvocationCommandHandler, true);
  assert.equal(handlers.at(-1).allowDuringAssistantTurn, undefined);
});

test('default slash command handlers accept tab-completed trailing whitespace', () => {
  const handlers = createDefaultHandlersForTest();
  const descriptors = createSlashCommandDescriptors(handlers);

  for (const descriptor of descriptors) {
    assert.equal(resolveSlashCommand(`/${descriptor.name} `, handlers)?.name, descriptor.name);
  }

  // 带参数输入由命令自身接管，不再落到 skill fallback。
  assert.equal(resolveSlashCommand('/model more', handlers)?.name, 'model');
  assert.equal(resolveSlashCommand('/effort high', handlers)?.name, 'effort');
});

test('/themes is no longer a local command', () => {
  const handlers = createDefaultHandlersForTest();
  const descriptors = createSlashCommandDescriptors(handlers);
  const handler = resolveSlashCommand('/themes', handlers);

  assert.equal(handlers.some((candidate) => candidate.name === 'themes'), false);
  assert.equal(descriptors.some((descriptor) => descriptor.name === 'themes'), false);
  assert.equal(handler instanceof SkillInvocationCommandHandler, true);
});

test('helpCommandHandler opens and closes help session through host', () => {
  const helpCommandHandler = new HelpCommandHandler();
  const { calls, host } = createFakeHost();

  assert.equal(helpCommandHandler.match('/help more'), false);
  assert.equal(helpCommandHandler.match('help'), false);
  assert.equal(helpCommandHandler.match('/help'), true);

  const session = startCommand(helpCommandHandler, '/help', host);
  assert.equal(session.commandName, 'help');
  assert.equal(session.surface.kind, 'info');
  assert.equal(session.surface.title, '/help');
  assert.ok(session.surface.lines.some((line) => line.includes('Enter')));
  assert.ok(session.surface.lines.some((line) => line.includes('Shift+Tab 工具授权')));
  assert.ok(session.surface.lines.some((line) => line.includes('/init')));
  assert.ok(session.surface.lines.some((line) => line.includes('/review')));
  assert.match(renderSurfaceText(session.surface), /Esc 关闭/u);

  helpCommandHandler.handleEvent(session, { type: INPUT_EVENTS.ESCAPE }, host);
  assert.equal(calls.sessionCloses, 1);
});

test('btwCommandHandler opens a response-time side session and delegates all side input', () => {
  const handler = new BtwCommandHandler();
  const {calls, host} = createFakeHost();

  assert.equal(handler.allowDuringAssistantTurn, true);
  assert.equal(handler.match('/btw'), true);
  assert.equal(handler.match('/btw why'), true);
  assert.equal(handler.match('/btw2'), false);
  const session = startCommand(handler, '/btw why', host);
  assert.equal(session.commandName, 'btw');
  assert.equal(session.surface.kind, 'btw');
  assert.deepEqual(calls.btwOpens, ['why']);

  const slashEvent = {type: INPUT_EVENTS.TEXT, value: '/status'};
  handler.handleEvent(session, slashEvent, host);
  assert.deepEqual(calls.btwEvents, [slashEvent]);

  handler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, host);
  assert.equal(calls.btwCloses, 1);
  assert.equal(calls.sessionCloses, 1);
  assert.equal(calls.resizeRecoveries, 1);

  const empty = createFakeHost();
  startCommand(handler, '/btw', empty.host);
  assert.deepEqual(empty.calls.btwOpens, [undefined]);
});

test('modelCommandHandler applies a model name argument without opening a surface', () => {
  const modelCommandHandler = new ModelCommandHandler();
  const { calls, host } = createFakeHost({
    modelCommandInfo: {
      selectedIndex: 0,
      models: [
        { id: 'fast', model: 'gpt-fast', provider: 'openai' },
        { id: 'deep', model: 'gpt-deep', provider: 'openai' }
      ]
    }
  });

  modelCommandHandler.start('/model gpt-deep', host);

  assert.deepEqual(calls.modelSelections, ['deep']);
  assert.equal(host.session.getActive(), null);

  // 大小写不敏感，且参数不进入 profile id 命名空间。
  modelCommandHandler.start('/model GPT-FAST', host);
  assert.deepEqual(calls.modelSelections, ['deep', 'fast']);

  modelCommandHandler.start('/model fast', host);
  assert.deepEqual(calls.modelSelections, ['deep', 'fast']);
});

test('modelCommandHandler lists candidates when a model name does not match exactly one profile', () => {
  const modelCommandHandler = new ModelCommandHandler();
  const { calls, host } = createFakeHost({
    modelCommandInfo: {
      selectedIndex: 1,
      models: [
        { id: 'fast', model: 'gpt-fast', provider: 'openai' },
        { id: 'deep', model: 'gpt-deep', provider: 'openai' }
      ]
    }
  });

  modelCommandHandler.start('/model gpt', host);
  const unmatched = host.session.getActive();

  assert.equal(unmatched.surface.kind, 'info');
  assert.equal(unmatched.surface.title, '/model');
  assert.ok(unmatched.surface.lines.some((line) => line.includes('无法匹配模型：gpt')));
  assert.ok(unmatched.surface.lines.some((line) => line.includes('gpt-fast')));
  // 当前生效项以 `*` 标记，便于用户发现现状。
  assert.ok(unmatched.surface.lines.some((line) => line.startsWith('* gpt-deep')));
  assert.deepEqual(calls.modelSelections, []);

  const ambiguousHost = createFakeHost({
    modelCommandInfo: {
      selectedIndex: 0,
      models: [
        { id: 'a', model: 'shared', provider: 'openai' },
        { id: 'b', model: 'shared', provider: 'azure' }
      ]
    }
  });
  modelCommandHandler.start('/model shared', ambiguousHost.host);

  const ambiguous = ambiguousHost.host.session.getActive();
  assert.ok(ambiguous.surface.lines.some((line) => line.includes('匹配到 2 个模型：shared')));
  assert.deepEqual(ambiguousHost.calls.modelSelections, []);
});

test('modelCommandHandler keeps config error and save failure surfaces for arguments', () => {
  const modelCommandHandler = new ModelCommandHandler();
  const configError = createFakeHost({ modelCommandInfo: { error: 'LLM 配置缺少 models' } });

  modelCommandHandler.start('/model gpt-fast', configError.host);
  const errorSession = configError.host.session.getActive();

  assert.ok(errorSession.surface.lines.some((line) => line.includes('当前未读取到模型配置。')));
  assert.deepEqual(configError.calls.modelSelections, []);

  const failing = createFakeHost({
    modelCommandInfo: {
      selectedIndex: 0,
      models: [{ id: 'fast', model: 'gpt-fast', provider: 'openai' }]
    },
    selectModel() {
      return { ok: false, error: 'cannot write <redacted>' };
    }
  });

  modelCommandHandler.start('/model gpt-fast', failing.host);
  const failureSession = failing.host.session.getActive();

  assert.ok(failureSession.surface.lines.some((line) => line.includes('无法保存当前模型选择。')));
  assert.ok(failureSession.surface.lines.some((line) => line.includes('cannot write')));
});

test('modelCommandHandler opens info session for config errors', () => {
  const modelCommandHandler = new ModelCommandHandler();
  const { host } = createFakeHost({ modelCommandInfo: { error: 'LLM 配置缺少 models' } });

  assert.equal(modelCommandHandler.match('/model more'), true);
  assert.equal(modelCommandHandler.match('model'), false);
  assert.equal(modelCommandHandler.match('/model'), true);
  assert.equal(modelCommandHandler.match('/modelx'), false);
  assert.equal(resolveSlashCommand('/model', createDefaultHandlersForTest()).name, 'model');

  const session = startCommand(modelCommandHandler, '/model', host);

  assert.equal(session.commandName, 'model');
  assert.equal(session.surface.kind, 'info');
  assert.equal(session.surface.title, '/model');
  assert.ok(session.surface.lines.some((line) => line.includes('当前未读取到模型配置。')));
  assert.ok(session.surface.lines.some((line) => line.includes('LLM 配置缺少 models')));
  assert.match(renderSurfaceText(session.surface), /Esc 关闭/u);
  assert.equal(session.data, null);
});

test('modelCommandHandler shows selectable models, confirms, cancels, and reports save failure', () => {
  const modelCommandHandler = new ModelCommandHandler();
  const { calls, host } = createFakeHost({
    modelCommandInfo: {
      selectedIndex: 1,
      models: [
        { id: 'fast', model: 'gpt-fast', provider: 'openai' },
        { id: 'deep', model: 'gpt-deep', provider: 'openai' }
      ]
    }
  });
  const session = startCommand(modelCommandHandler, '/model', host);

  assert.equal(session.surface.kind, 'select');
  assert.equal(session.surface.title, '/model 选择模型 (2)');
  // /model 的候选在一次 session 内稳定且无分组，继续用下标表达选中项。
  assert.equal(session.surface.selectedIndex, 1);
  assert.deepEqual(session.surface.options, [
    { label: 'gpt-fast', description: 'openai' },
    { label: 'gpt-deep', description: 'openai' }
  ]);

  modelCommandHandler.handleEvent(session, { type: INPUT_EVENTS.MOVE_UP }, host);
  assert.equal(calls.sessionUpdates[0].surface.selectedIndex, 0);
  assert.equal(calls.sessionUpdates[0].data.selectedIndex, 0);

  modelCommandHandler.handleEvent(host.session.getActive(), { type: INPUT_EVENTS.MOVE_DOWN }, host);
  assert.equal(calls.sessionUpdates[1].surface.selectedIndex, 1);

  modelCommandHandler.handleEvent(host.session.getActive(), { type: INPUT_EVENTS.MOVE_DOWN }, host);
  assert.equal(calls.sessionUpdates[2].surface.selectedIndex, 0);

  modelCommandHandler.handleEvent(host.session.getActive(), { type: INPUT_EVENTS.MOVE_UP }, host);
  assert.equal(calls.sessionUpdates[3].surface.selectedIndex, 1);

  modelCommandHandler.handleEvent(host.session.getActive(), { type: INPUT_EVENTS.MOVE_DOWN }, host);
  assert.equal(calls.sessionUpdates[4].surface.selectedIndex, 0);

  modelCommandHandler.handleEvent(host.session.getActive(), { type: INPUT_EVENTS.SUBMIT }, host);
  assert.deepEqual(calls.modelSelections, ['fast']);
  assert.equal(calls.sessionCloses, 1);

  const failing = createFakeHost({
    modelCommandInfo: {
      selectedIndex: 0,
      models: [{ id: 'fast', model: 'gpt-fast', provider: 'openai' }]
    },
    selectModel() {
      return { ok: false, error: 'cannot write <redacted>' };
    }
  });
  const failingSession = startCommand(modelCommandHandler, '/model', failing.host);
  modelCommandHandler.handleEvent(failingSession, { type: INPUT_EVENTS.SUBMIT }, failing.host);
  assert.equal(failing.calls.sessionUpdates[0].surface.kind, 'info');
  assert.ok(failing.calls.sessionUpdates[0].surface.lines.some((line) => line.includes('cannot write')));

  const cancel = createFakeHost({
    modelCommandInfo: {
      selectedIndex: 0,
      models: [{ id: 'fast', model: 'gpt-fast', provider: 'openai' }]
    }
  });
  const cancelSession = startCommand(modelCommandHandler, '/model', cancel.host);
  modelCommandHandler.handleEvent(cancelSession, { type: INPUT_EVENTS.ESCAPE }, cancel.host);
  assert.equal(cancel.calls.sessionCloses, 1);
});

test('modelCommandHandler config error submit is a no-op and escape closes', () => {
  const modelCommandHandler = new ModelCommandHandler();
  const { calls, host } = createFakeHost({
    modelCommandInfo: { error: 'LLM 配置文件不存在：/tmp/echo-config.json' }
  });
  const session = startCommand(modelCommandHandler, '/model', host);

  modelCommandHandler.handleEvent(session, { type: INPUT_EVENTS.SUBMIT }, host);
  assert.equal(calls.sessionCloses, 0);
  assert.equal(calls.sessionUpdates.length, 0);

  modelCommandHandler.handleEvent(session, { type: INPUT_EVENTS.ESCAPE }, host);
  assert.equal(calls.sessionCloses, 1);
});

test('effortCommandHandler applies an effort argument without opening a surface', () => {
  const effortCommandHandler = new EffortCommandHandler();
  const { calls, host } = createFakeHost({
    effortCommandInfo: {
      currentModelLabel: 'gpt-deep',
      efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      selectedIndex: 2
    }
  });

  effortCommandHandler.start('/effort high', host);

  assert.deepEqual(calls.effortSelections, ['high']);
  assert.equal(host.session.getActive(), null);

  // 大小写不敏感，`none` 按既有语义作为显式禁用保存。
  effortCommandHandler.start('/effort HIGH', host);
  effortCommandHandler.start('/effort None', host);
  assert.deepEqual(calls.effortSelections, ['high', 'high', 'none']);
});

test('effortCommandHandler lists valid levels for an invalid argument', () => {
  const effortCommandHandler = new EffortCommandHandler();
  const { calls, host } = createFakeHost({
    effortCommandInfo: {
      currentModelLabel: 'gpt-deep',
      efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      selectedIndex: 2
    }
  });

  effortCommandHandler.start('/effort med', host);
  const session = host.session.getActive();

  assert.equal(session.surface.kind, 'info');
  assert.equal(session.surface.title, '/effort');
  assert.ok(session.surface.lines.some((line) => line.includes('无法匹配推理等级：med')));
  assert.ok(session.surface.lines.some((line) => line.includes('可用级别：none · low · medium · high · xhigh · max')));
  assert.ok(session.surface.lines.some((line) => line.includes('当前：gpt-deep · medium')));
  assert.deepEqual(calls.effortSelections, []);
});

test('effortCommandHandler keeps config error and save failure surfaces for arguments', () => {
  const effortCommandHandler = new EffortCommandHandler();
  const configError = createFakeHost({ effortCommandInfo: { error: 'LLM 配置缺少 models' } });

  effortCommandHandler.start('/effort high', configError.host);
  const errorSession = configError.host.session.getActive();

  assert.ok(errorSession.surface.lines.some((line) => line.includes('当前未读取到推理等级配置。')));
  assert.deepEqual(configError.calls.effortSelections, []);

  const failing = createFakeHost({
    effortCommandInfo: {
      currentModelLabel: 'gpt-deep',
      efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      selectedIndex: 2
    },
    selectEffort() {
      return { ok: false, error: 'cannot write <redacted>' };
    }
  });

  effortCommandHandler.start('/effort high', failing.host);
  const failureSession = failing.host.session.getActive();

  assert.ok(failureSession.surface.lines.some((line) => line.includes('无法保存当前推理等级。')));
  assert.ok(failureSession.surface.lines.some((line) => line.includes('cannot write')));
});

test('effortCommandHandler opens info session for config errors', () => {
  const effortCommandHandler = new EffortCommandHandler();
  const { host } = createFakeHost({ effortCommandInfo: { error: 'LLM 配置缺少 models' } });

  assert.equal(effortCommandHandler.match('/effort more'), true);
  assert.equal(effortCommandHandler.match('effort'), false);
  assert.equal(effortCommandHandler.match('/effort'), true);
  assert.equal(effortCommandHandler.match('/effortx'), false);
  assert.equal(resolveSlashCommand('/effort', createDefaultHandlersForTest()).name, 'effort');

  const session = startCommand(effortCommandHandler, '/effort', host);

  assert.equal(session.commandName, 'effort');
  assert.equal(session.surface.kind, 'info');
  assert.equal(session.surface.title, '/effort');
  assert.ok(session.surface.lines.some((line) => line.includes('当前未读取到推理等级配置。')));
  assert.ok(session.surface.lines.some((line) => line.includes('LLM 配置缺少 models')));
  assert.match(renderSurfaceText(session.surface), /Esc 关闭/u);
  assert.equal(session.data, null);
});

test('effortCommandHandler shows selectable efforts, confirms, cancels, and reports save failure', () => {
  const effortCommandHandler = new EffortCommandHandler();
  const { calls, host } = createFakeHost({
    effortCommandInfo: {
      currentModelLabel: 'gpt-deep',
      efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      selectedIndex: 2
    }
  });
  const session = startCommand(effortCommandHandler, '/effort', host);

  assert.equal(session.surface.kind, 'scale');
  assert.equal(session.surface.title, '/effort · gpt-deep');
  assert.equal(session.surface.leftLabel, 'fast');
  assert.equal(session.surface.rightLabel, 'deep');
  assert.equal(session.surface.selectedIndex, 2);
  assert.deepEqual(session.surface.options.map((option) => option.label), ['none', 'low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(session.surface.options.map((option) => option.description), ['NONE', 'LOW', 'MED', 'HIGH', 'XHIGH', 'MAX']);

  assert.match(renderSurfaceText(session.surface), /Enter 应用 · ←\/→ 调整/u);

  effortCommandHandler.handleEvent(session, { type: INPUT_EVENTS.MOVE_RIGHT }, host);
  assert.equal(calls.sessionUpdates[0].surface.selectedIndex, 3);
  assert.equal(calls.sessionUpdates[0].data.selectedIndex, 3);

  effortCommandHandler.handleEvent(host.session.getActive(), { type: INPUT_EVENTS.MOVE_LEFT }, host);
  assert.equal(calls.sessionUpdates[1].surface.selectedIndex, 2);
  assert.equal(calls.sessionUpdates[1].data.selectedIndex, 2);

  effortCommandHandler.handleEvent(host.session.getActive(), { type: INPUT_EVENTS.MOVE_RIGHT }, host);

  effortCommandHandler.handleEvent(host.session.getActive(), { type: INPUT_EVENTS.SUBMIT }, host);
  assert.deepEqual(calls.effortSelections, ['high']);
  assert.equal(calls.sessionCloses, 1);

  const failing = createFakeHost({
    effortCommandInfo: {
      currentModelLabel: 'gpt-fast',
      efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      selectedIndex: 3
    },
    selectEffort() {
      return { ok: false, error: 'cannot write <redacted>' };
    }
  });
  const failingSession = startCommand(effortCommandHandler, '/effort', failing.host);
  effortCommandHandler.handleEvent(failingSession, { type: INPUT_EVENTS.SUBMIT }, failing.host);
  assert.equal(failing.calls.sessionUpdates[0].surface.kind, 'info');
  assert.ok(failing.calls.sessionUpdates[0].surface.lines.some((line) => line.includes('cannot write')));

  const cancel = createFakeHost({
    effortCommandInfo: {
      currentModelLabel: 'gpt-fast',
      efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      selectedIndex: 3
    }
  });
  const cancelSession = startCommand(effortCommandHandler, '/effort', cancel.host);
  effortCommandHandler.handleEvent(cancelSession, { type: INPUT_EVENTS.ESCAPE }, cancel.host);
  assert.equal(cancel.calls.sessionCloses, 1);
});

test('modeCommandHandler switches modes directly, opens selector, and rejects /plan', () => {
  const modeCommandHandler = new ModeCommandHandler();
  const direct = createFakeHost();

  assert.equal(modeCommandHandler.match('/model'), false);
  assert.equal(modeCommandHandler.match('/mode'), true);
  assert.equal(modeCommandHandler.match('/mode shell-local'), true);
  assert.equal(resolveSlashCommand('/mode', createDefaultHandlersForTest()).name, 'mode');
  assert.notEqual(resolveSlashCommand('/plan', createDefaultHandlersForTest()).name, 'plan');

  modeCommandHandler.start('/mode plan', direct.host);
  modeCommandHandler.start('/mode shell', direct.host);
  modeCommandHandler.start('/mode shell-local', direct.host);
  modeCommandHandler.start('/mode normal', direct.host);
  assert.deepEqual(direct.calls.modeSelections, ['plan', 'shell', 'shell-local', 'normal']);
  assert.equal(direct.calls.sessionOpens.length, 0);

  const select = createFakeHost({ interactionMode: 'shell' });
  const selectSession = startCommand(modeCommandHandler, '/mode', select.host);
  assert.equal(selectSession.surface.kind, 'select');
  assert.equal(selectSession.surface.title, '/mode 选择模式');
  assert.equal(selectSession.surface.selectedIndex, 2);
  assert.equal(selectSession.surface.options.length, 4);
  assert.deepEqual(selectSession.surface.options.map((option) => option.label), ['normal', 'plan', 'shell', 'shell-local']);

  modeCommandHandler.handleEvent(selectSession, { type: INPUT_EVENTS.MOVE_DOWN }, select.host);
  assert.equal(select.calls.sessionUpdates[0].surface.selectedIndex, 3);
  modeCommandHandler.handleEvent(select.host.session.getActive(), { type: INPUT_EVENTS.SUBMIT }, select.host);
  assert.deepEqual(select.calls.modeSelections, ['shell-local']);
  assert.equal(select.calls.sessionCloses, 1);

  const invalid = createFakeHost();
  const invalidSession = startCommand(modeCommandHandler, '/mode maybe', invalid.host);
  assert.equal(invalidSession.surface.kind, 'info');
  assert.equal(invalidSession.surface.title, '/mode');
  assert.ok(invalidSession.surface.lines.some((line) => line.includes('/mode shell-local')));
  assert.deepEqual(invalid.calls.modeSelections, []);

  modeCommandHandler.handleEvent(invalidSession, { type: INPUT_EVENTS.ESCAPE }, invalid.host);
  assert.equal(invalid.calls.sessionCloses, 1);
});

test('contextCommandHandler opens context surface or unavailable info and closes on key', () => {
  const contextCommandHandler = new ContextCommandHandler();
  const usage = {
    usedTokens: 1200,
    contextWindow: 4096,
    source: 'provider',
    segments: [
      {category: 'system', tokens: 300},
      {category: 'messages', tokens: 900}
    ]
  };
  const withUsage = createFakeHost({contextUsage: usage});

  assert.equal(contextCommandHandler.match('/context'), true);
  assert.equal(contextCommandHandler.match('/context now'), false);
  assert.equal(resolveSlashCommand('/context', createDefaultHandlersForTest()).name, 'context');

  const session = startCommand(contextCommandHandler, '/context', withUsage.host);
  assert.equal(session.commandName, 'context');
  assert.equal(session.surface.kind, 'context');
  assert.equal(session.surface.usage.usedTokens, 1200);
  assert.match(renderSurfaceText(session.surface), /按任意键关闭/u);

  contextCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'x'}, withUsage.host);
  assert.equal(withUsage.calls.sessionCloses, 1);

  const withoutUsage = createFakeHost();
  const missingSession = startCommand(contextCommandHandler, '/context', withoutUsage.host);
  assert.equal(missingSession.surface.kind, 'info');
  assert.equal(missingSession.surface.title, '/context');
  assert.ok(missingSession.surface.lines.some((line) => line.includes('/context不使用本地实时估算')));
});

test('skillsCommandHandler opens skills surface, toggles drafts, saves, and cancels', () => {
  const skillsCommandHandler = new SkillsCommandHandler();
  const skills = [
    { name: 'code-review', description: 'Review code', sourceKind: 'project', sourcePath: '/skills/code-review/SKILL.md', enabled: true },
    { name: 'unit-test', description: 'Generate tests', sourceKind: 'user', sourcePath: '/skills/unit-test/SKILL.md', enabled: false, modelProfileId: 'current-profile', reasoningEffortOverride: 'high' }
  ];
  const modelCommandInfo = {
    models: [
      {id: 'fast-profile', model: 'fast-model', provider: 'fast-provider'},
      {id: 'current-profile', model: 'current-model', provider: 'current-provider'}
    ],
    selectedIndex: 1
  };
  const { calls, host } = createFakeHost({ skills, modelCommandInfo });

  assert.equal(skillsCommandHandler.match('/skills'), true);
  assert.equal(skillsCommandHandler.match('/skills list'), false);
  assert.equal(skillsCommandHandler.match('/skills manage'), false);
  assert.equal(resolveSlashCommand('/skills', createDefaultHandlersForTest()).name, 'skills');

  const session = startCommand(skillsCommandHandler, '/skills', host);
  assert.equal(session.commandName, 'skills');
  assert.equal(session.surface.kind, 'skills');
  assert.equal(session.surface.title, 'SKILLS');
  assert.equal(session.surface.selectedIndex, 0);
  assert.equal(session.surface.activeField, 'model');
  assert.deepEqual(session.surface.skills.map((skill) => [skill.name, skill.modelProfileId, skill.modelLabel, skill.reasoningEffortOverride]), [
    ['code-review', undefined, '当前模型', undefined],
    ['unit-test', 'current-profile', 'current-profile', 'high']
  ]);
  assert.match(renderSurfaceText(session.surface), /当前字段 模型 · Tab 切换 · ←\/→ 调整/u);

  skillsCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  assert.equal(host.session.getActive().data.skills[0].modelProfileId, 'fast-profile');
  skillsCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_LEFT}, host);
  assert.equal(host.session.getActive().data.skills[0].modelProfileId, undefined);

  skillsCommandHandler.handleEvent(host.session.getActive(), { type: INPUT_EVENTS.MOVE_DOWN }, host);
  assert.equal(host.session.getActive().data.selectedIndex, 1);

  skillsCommandHandler.handleEvent(host.session.getActive(), { type: INPUT_EVENTS.TEXT, value: ' ' }, host);
  assert.equal(host.session.getActive().data.skills[1].enabled, true);
  assert.equal(calls.savedSkills.length, 0);
  skillsCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  assert.equal(host.session.getActive().data.skills[1].modelProfileId, undefined);
  skillsCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.TAB}, host);
  assert.equal(host.session.getActive().data.activeField, 'effort');
  assert.match(renderSurfaceText(host.session.getActive().surface), /当前字段 effort/u);
  skillsCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  assert.equal(host.session.getActive().data.skills[1].reasoningEffortOverride, 'xhigh');
  assert.equal(host.session.getActive().data.skills[1].modelProfileId, undefined);
  skillsCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SHIFT_TAB}, host);
  assert.equal(host.session.getActive().data.activeField, 'model');

  skillsCommandHandler.handleEvent(host.session.getActive(), { type: INPUT_EVENTS.SUBMIT }, host);
  assert.equal(calls.sessionCloses, 1);
  assert.deepEqual(calls.savedSkills[0].map((skill) => [skill.name, skill.enabled]), [
    ['code-review', true],
    ['unit-test', true]
  ]);
  assert.deepEqual(calls.savedSkills[0].map((skill) => skill.modelProfileId), [undefined, undefined]);
  assert.deepEqual(calls.savedSkills[0].map((skill) => skill.reasoningEffortOverride), [undefined, 'xhigh']);
  assert.equal('modelLabel' in calls.savedSkills[0][0], false);

  const cancel = createFakeHost({ skills, modelCommandInfo });
  const cancelSession = startCommand(skillsCommandHandler, '/skills', cancel.host);
  skillsCommandHandler.handleEvent(cancelSession, { type: INPUT_EVENTS.TEXT, value: ' ' }, cancel.host);
  skillsCommandHandler.handleEvent(cancel.host.session.getActive(), {type: INPUT_EVENTS.TAB}, cancel.host);
  skillsCommandHandler.handleEvent(cancel.host.session.getActive(), {type: INPUT_EVENTS.MOVE_RIGHT}, cancel.host);
  skillsCommandHandler.handleEvent(cancel.host.session.getActive(), { type: INPUT_EVENTS.ESCAPE }, cancel.host);
  assert.equal(cancel.calls.sessionCloses, 1);
  assert.equal(cancel.calls.savedSkills.length, 0);
});

test('skillsCommandHandler falls back to dynamic model policy when model config is unavailable', () => {
  const skillsCommandHandler = new SkillsCommandHandler();
  const {calls, host} = createFakeHost({
    skills: [{
      name: 'review',
      description: 'Review code',
      sourceKind: 'project',
      sourcePath: '/skills/review/SKILL.md',
      enabled: false,
      modelProfileId: 'deleted-profile'
    }]
  });
  const session = startCommand(skillsCommandHandler, '/skills', host);

  assert.equal(session.surface.skills[0].modelProfileId, undefined);
  assert.equal(session.surface.skills[0].modelLabel, '当前模型');
  skillsCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  assert.equal(calls.sessionUpdates.length, 0);
  skillsCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TAB}, host);
  skillsCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  assert.equal(host.session.getActive().data.skills[0].reasoningEffortOverride, 'none');
  skillsCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.TEXT, value: ' '}, host);
  skillsCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  assert.deepEqual(calls.savedSkills[0].map(({enabled, modelProfileId, reasoningEffortOverride}) => ({enabled, modelProfileId, reasoningEffortOverride})), [
    {enabled: true, modelProfileId: undefined, reasoningEffortOverride: 'none'}
  ]);
});

test('skillsCommandHandler opens empty skills surface', () => {
  const skillsCommandHandler = new SkillsCommandHandler();
  const { host } = createFakeHost({ skills: [] });

  const session = startCommand(skillsCommandHandler, '/skills', host);

  assert.equal(session.surface.kind, 'skills');
  assert.deepEqual(session.surface.skills, []);
  assert.ok(session.surface.emptyLines.some((line) => line.includes('当前没有发现可用 skill')));
});

/** /mcp surface 的条目 id 序列；按内容协议取值，不直接读渲染层结构。 */
function mcpEntryIds(surface) {
  return surface.content.entries.map((focus) => focus.entry.id);
}

/** 条目的主文本：事实与开关用 label，条目与动作用 title。 */
function mcpEntryText(focus) {
  return focus.entry.title ?? focus.entry.label;
}

test('mcpCommandHandler opens the MCP panel, toggles drafts, edits fields, and saves through the port', async () => {
  const mcpCommandHandler = new McpCommandHandler();
  const mcpDraft = {
    enabled: true,
    servers: [{
      id: 'server-1',
      name: 'docs',
      originalName: 'docs',
      editable: true,
      enabled: true,
      transport: 'http',
      url: 'https://example.invalid/mcp',
      args: [],
      env: [],
      headers: [],
      timeoutMs: 30_000
    }]
  };
  const mcpServers = [
    {kind: 'global', name: 'MCP global', enabled: true, valid: true, summary: 'enabled'},
    {kind: 'server', name: 'docs', enabled: true, valid: true, transport: 'http', summary: 'https://example.invalid/mcp', toolCount: 2}
  ];
  const {calls, host} = createFakeHost({mcpServers, mcpDraft});

  assert.equal(mcpCommandHandler.match('/mcp'), true);
  assert.equal(mcpCommandHandler.match('/mcp list'), false);
  assert.equal(resolveSlashCommand('/mcp', createDefaultHandlersForTest()).name, 'mcp');

  const session = startCommand(mcpCommandHandler, '/mcp', host);

  assert.equal(session.surface.kind, 'mcp');
  assert.equal(session.surface.view, 'overview');
  // 条目 id 携带草稿内稳定身份（server:<id>），断言语义类别与文案而不是 id 字面量。
  assert.deepEqual(session.surface.content.entries.map((focus) => focus.kind), ['toggle', 'item', 'action', 'action']);
  assert.deepEqual(session.surface.content.entries.map(mcpEntryText), ['MCP', 'docs', '+ 新增 server', '保存并重载']);
  assert.match(mcpEntryIds(session.surface)[1], /^server:server-\d+$/u);
  assert.equal(session.surface.dirty, false);

  // 切 enabled 与进入 server 视图都只改草稿。
  mcpCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host);
  mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.TEXT, value: ' '}, host);
  assert.equal(host.session.getActive().data.draft.servers[0].enabled, false);
  assert.equal(host.session.getActive().surface.dirty, true);
  assert.equal(calls.savedMcpDrafts.length, 0);

  mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  assert.equal(host.session.getActive().surface.view, 'server');
  // server 视图的条目顺序是领域语义：启停开关位于名称之后、transport 之前，不能按类别重排。
  assert.deepEqual(mcpEntryIds(host.session.getActive().surface).slice(0, 3), ['name', 'enabled', 'transport']);

  // 编辑 url:首次输入替换原值,提交后写回草稿。
  const urlIndex = mcpEntryIds(host.session.getActive().surface).indexOf('url');
  for (let step = 0; step < urlIndex; step += 1) {
    mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  }
  mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  assert.equal(host.session.getActive().surface.editText, 'https://example.invalid/mcp');
  mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.TEXT, value: 'https://new.invalid/mcp'}, host);
  mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  assert.equal(host.session.getActive().data.draft.servers[0].url, 'https://new.invalid/mcp');

  // 从 server 视图走到保存行:保存后面板保持打开、脏标记清零并给出反馈。
  const saveIndex = mcpEntryIds(host.session.getActive().surface).indexOf('save');
  for (let step = 0; step < saveIndex; step += 1) {
    mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  }
  await mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);

  assert.equal(calls.savedMcpDrafts.length, 1);
  assert.equal(calls.savedMcpDrafts[0].servers[0].enabled, false);
  assert.equal(calls.savedMcpDrafts[0].servers[0].url, 'https://new.invalid/mcp');
  assert.match(host.session.getActive().surface.feedback, /已保存/);
  assert.equal(host.session.getActive().surface.dirty, false);

  // 草稿校验失败时不调用端口,并把问题投影到 error 视图。
  const invalid = createFakeHost({mcpDraft: {enabled: true, servers: [{...mcpDraft.servers[0], url: undefined}]}});
  const invalidSession = startCommand(mcpCommandHandler, '/mcp', invalid.host);
  const invalidSaveIndex = mcpEntryIds(invalidSession.surface).indexOf('save');
  for (let step = 0; step < invalidSaveIndex; step += 1) {
    mcpCommandHandler.handleEvent(invalid.host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, invalid.host);
  }
  await mcpCommandHandler.handleEvent(invalid.host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, invalid.host);

  assert.equal(invalid.calls.savedMcpDrafts.length, 0);
  assert.equal(invalid.host.session.getActive().surface.view, 'error');
  assert.ok(invalid.host.session.getActive().surface.content.entries.some((focus) => /缺少 url/.test(focus.entry.value || '')));

  // 有未保存改动时 Esc 先进入丢弃确认,取消后回到原视图。
  const dirty = createFakeHost({mcpServers, mcpDraft});
  const dirtySession = startCommand(mcpCommandHandler, '/mcp', dirty.host);
  mcpCommandHandler.handleEvent(dirtySession, {type: INPUT_EVENTS.TEXT, value: ' '}, dirty.host);
  mcpCommandHandler.handleEvent(dirty.host.session.getActive(), {type: INPUT_EVENTS.ESCAPE}, dirty.host);
  assert.equal(dirty.host.session.getActive().surface.view, 'discardConfirm');
  mcpCommandHandler.handleEvent(dirty.host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, dirty.host);
  mcpCommandHandler.handleEvent(dirty.host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, dirty.host);
  assert.equal(dirty.host.session.getActive().surface.view, 'overview');
  assert.equal(dirty.calls.savedMcpDrafts.length, 0);
  assert.equal(dirty.calls.sessionCloses, 0);
});

test('mcpCommandHandler returns from the server view to the overview even when the draft is dirty', () => {
  const mcpCommandHandler = new McpCommandHandler();
  const mcpDraft = {
    enabled: true,
    servers: [{
      id: 'server-1',
      name: 'docs',
      originalName: 'docs',
      editable: true,
      enabled: true,
      transport: 'http',
      url: 'https://example.invalid/mcp',
      args: [],
      env: [],
      headers: [],
      timeoutMs: 30_000
    }]
  };
  const mcpServers = [
    {kind: 'global', name: 'MCP global', enabled: true, valid: true, summary: 'enabled'},
    {kind: 'server', name: 'docs', enabled: true, valid: true, transport: 'http', summary: 'https://example.invalid/mcp'}
  ];
  const {calls, host} = createFakeHost({mcpDraft, mcpServers});

  const session = startCommand(mcpCommandHandler, '/mcp', host);
  mcpCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host);
  mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  assert.equal(host.session.getActive().surface.view, 'server');

  // 制造未保存改动后按 Esc:只回上一层,不弹丢弃确认。
  // 编辑页首行是名称字段,先移到启用行再切换。
  const enabledIndex = mcpEntryIds(host.session.getActive().surface).indexOf('enabled');
  for (let step = 0; step < enabledIndex; step += 1) {
    mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  }
  mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.TEXT, value: ' '}, host);
  assert.equal(host.session.getActive().surface.dirty, true);
  mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.ESCAPE}, host);

  assert.equal(host.session.getActive().surface.view, 'overview');
  assert.equal(calls.sessionCloses, 0);
});

test('mcpCommandHandler creates a new server and edits its name in the detail view', () => {
  const mcpCommandHandler = new McpCommandHandler();
  const {calls, host} = createFakeHost({
    mcpDraft: {enabled: true, servers: []},
    mcpServers: [{kind: 'global', name: 'MCP global', enabled: true, valid: true, summary: 'enabled'}]
  });

  // 选中「新增 server」并回车:直接进入二级编辑页,不再在总览里内联输入名称。
  const session = startCommand(mcpCommandHandler, '/mcp', host);
  mcpCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host);
  mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);

  const created = host.session.getActive();
  assert.equal(created.surface.view, 'server');
  assert.equal(created.data.draft.servers[0].name, 'new-server');
  assert.equal(mcpEntryIds(created.surface)[0], 'name');
  assert.equal(calls.savedMcpDrafts.length, 0);

  // 首行即名称字段:回车进入编辑,改名写回草稿。
  mcpCommandHandler.handleEvent(created, {type: INPUT_EVENTS.SUBMIT}, host);
  assert.equal(host.session.getActive().surface.editText, 'new-server');
  mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.TEXT, value: 'docs'}, host);
  mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  assert.equal(host.session.getActive().data.draft.servers[0].name, 'docs');

  // 清空名称提交被拒绝,草稿保留原名。
  mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  for (let step = 0; step < 4; step += 1) {
    mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.BACKSPACE}, host);
  }
  mcpCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);

  assert.match(host.session.getActive().surface.error, /不能为空/);
  assert.equal(host.session.getActive().data.draft.servers[0].name, 'docs');
});

test('mcpCommandHandler opens empty MCP panel with the add-server entry', () => {
  const mcpCommandHandler = new McpCommandHandler();
  const {host} = createFakeHost({mcpServers: [], mcpDraft: {enabled: true, servers: []}});

  const session = startCommand(mcpCommandHandler, '/mcp', host);

  assert.equal(session.surface.kind, 'mcp');
  assert.equal(session.surface.view, 'overview');
  assert.deepEqual(mcpEntryIds(session.surface), ['global', 'addServer', 'save']);
  assert.ok(session.surface.emptyLines.some((line) => line.includes('当前没有配置 MCP server')));
  assert.equal(session.surface.dirty, false);
});

test('hooksCommandHandler opens, edits, saves, and cancels draft state', () => {
  const hooksCommandHandler = new HooksCommandHandler();
  const {calls, host} = createFakeHost();

  assert.equal(hooksCommandHandler.match('/hooks'), true);
  assert.equal(hooksCommandHandler.match('/hooks list'), false);
  assert.equal(resolveSlashCommand('/hooks', createDefaultHandlersForTest()).name, 'hooks');

  let session = startCommand(hooksCommandHandler, '/hooks', host);
  assert.equal(session.commandName, 'hooks');
  assert.equal(session.surface.kind, 'hooks');
  assert.equal(session.surface.mode, 'events');
  assert.equal(session.surface.events.length, 11);

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host);
  session = host.session.getActive();
  assert.equal(session.surface.selectedEvent, 'assistant_turn_end');
  assert.equal(session.surface.eventIndex, 1);

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'a'}, host);
  session = host.session.getActive();
  assert.equal(session.surface.mode, 'events');
  assert.equal(session.surface.entries.length, 2);

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, host);
  session = host.session.getActive();
  assert.equal(session.surface.mode, 'entries');
  assert.equal(session.surface.entries.length, 2);

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'b'}, host);
  session = host.session.getActive();
  assert.equal(session.surface.mode, 'entries');

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: ' '}, host);
  session = host.session.getActive();
  assert.equal(session.data.draft.events[1].entries[0].enabled, false);
  assert.equal(calls.savedHookDrafts.length, 0);

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'a'}, host);
  session = host.session.getActive();
  assert.equal(session.surface.mode, 'entries');
  assert.equal(session.surface.entries.length, 2);
  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  session = host.session.getActive();
  assert.equal(session.surface.mode, 'entryDetail');
  assert.equal(session.surface.editTarget, 'command');
  assert.equal(session.surface.entryIndex, 2);

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'echo aded'}, host);
  session = host.session.getActive();
  assert.equal(session.surface.editCursor, 9);
  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_LEFT}, host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_LEFT}, host);
  session = host.session.getActive();
  assert.equal(session.surface.editCursor, 7);
  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'd'}, host);
  session = host.session.getActive();
  assert.equal(session.surface.editBuffer, 'echo added');
  assert.equal(session.surface.editCursor, 8);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  session = host.session.getActive();
  assert.equal(session.surface.mode, 'entryDetail');
  assert.equal(session.surface.editTarget, undefined);
  assert.equal(session.data.draft.events[1].entries[2].command, 'echo added');

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.DELETE_TO_LINE_START}, host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.TEXT, value: '1500'}, host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  session = host.session.getActive();
  assert.equal(session.data.draft.events[1].entries[2].timeoutMs, 1500);

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'b'}, host);
  session = host.session.getActive();
  assert.equal(session.surface.mode, 'entryDetail');

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'd'}, host);
  session = host.session.getActive();
  assert.equal(session.data.draft.events[1].entries.some((entry) => entry.command === 'echo added'), false);

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 's'}, host);
  assert.equal(calls.savedHookDrafts.length, 0);
  assert.equal(calls.sessionCloses, 0);
  assert.equal(host.session.getActive().surface.kind, 'hooks');

  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  assert.equal(calls.sessionCloses, 1);
  assert.equal(calls.savedHookDrafts.length, 1);
  assert.equal(calls.savedHookDrafts[0].events[1].entries[0].enabled, false);

  const detailSave = createFakeHost();
  let detailSession = startCommand(hooksCommandHandler, '/hooks', detailSave.host);
  hooksCommandHandler.handleEvent(detailSession, {type: INPUT_EVENTS.MOVE_DOWN}, detailSave.host);
  hooksCommandHandler.handleEvent(detailSave.host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, detailSave.host);
  hooksCommandHandler.handleEvent(detailSave.host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, detailSave.host);
  for (let step = 0; step < 5; step += 1) {
    hooksCommandHandler.handleEvent(detailSave.host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, detailSave.host);
  }
  detailSession = detailSave.host.session.getActive();
  assert.equal(detailSession.surface.detailIndex, 5);
  hooksCommandHandler.handleEvent(detailSession, {type: INPUT_EVENTS.SUBMIT}, detailSave.host);
  assert.equal(detailSave.calls.savedHookDrafts.length, 1);
  assert.equal(detailSave.calls.sessionCloses, 1);

  const cancel = createFakeHost();
  const cancelSession = startCommand(hooksCommandHandler, '/hooks', cancel.host);
  hooksCommandHandler.handleEvent(cancelSession, {type: INPUT_EVENTS.MOVE_DOWN}, cancel.host);
  hooksCommandHandler.handleEvent(cancel.host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, cancel.host);
  hooksCommandHandler.handleEvent(cancel.host.session.getActive(), {type: INPUT_EVENTS.TEXT, value: ' '}, cancel.host);
  // 条目列表是二级菜单：第一次 Esc 只退回事件总览，第二次才放弃草稿并关闭面板。
  hooksCommandHandler.handleEvent(cancel.host.session.getActive(), {type: INPUT_EVENTS.ESCAPE}, cancel.host);
  assert.equal(cancel.calls.sessionCloses, 0);
  assert.equal(cancel.host.session.getActive().surface.mode, 'events');
  hooksCommandHandler.handleEvent(cancel.host.session.getActive(), {type: INPUT_EVENTS.ESCAPE}, cancel.host);
  assert.equal(cancel.calls.sessionCloses, 1);
  assert.equal(cancel.calls.savedHookDrafts.length, 0);
});

test('hooksCommandHandler scrolls the folded command body with horizontal keys', () => {
  // 命令折行后没有横向窗口，左右键改为纵向滚动正文；Home/End 仍不参与，避免与焦点行冲突。
  const hooksCommandHandler = new HooksCommandHandler();
  const {calls, host, view} = createFakeHost();
  // 命令必须长到在当前视口里放不下，否则没有可滚动内容，这条断言会退化。
  const command = ['node', ...Array.from({length: 200}, (_, index) => `--flag-${index}`)].join(' ');
  host.hooks.readDraft = () => ({
    events: [{event: 'assistant_turn_start', entries: [{command, enabled: true, timeoutMs: 1000}]}],
    diagnostics: []
  });
  let session = startCommand(hooksCommandHandler, '/hooks', host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  session = host.session.getActive();

  assert.equal(session.surface.mode, 'entryDetail');
  assert.equal(session.surface.detailIndex, 0);
  assert.ok(view.scrollOf('content') === 0, '进入详情时正文偏移应归零');

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  assert.equal(view.scrollOf('content'), 1, '→ 应让正文下移一行');
  assert.equal(host.session.getActive().surface.detailIndex, 0, '滚动正文不得移动焦点行');
  const rendered = calls.renders;

  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_LEFT}, host);
  assert.equal(view.scrollOf('content'), 0, '← 应让正文回到开头');

  // 滚动只改视图态，必须显式请求重绘；否则画面停在旧偏移上（W1 的回归点）。
  assert.ok(calls.renders > rendered, '滚动后必须触发重绘');

  // Home/End 不参与正文滚动，焦点行也不动。
  const before = structuredClone(host.session.getActive().surface);
  for (const type of [INPUT_EVENTS.MOVE_HOME, INPUT_EVENTS.MOVE_END]) {
    hooksCommandHandler.handleEvent(host.session.getActive(), {type}, host);
  }

  assert.deepEqual(host.session.getActive().surface, before);
  assert.equal(view.scrollOf('content'), 0);
});

test('hooksCommandHandler edits command text at the movable cursor', () => {
  const hooksCommandHandler = new HooksCommandHandler();
  const {host} = createFakeHost();
  let session = startCommand(hooksCommandHandler, '/hooks', host);

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, host);
  session = host.session.getActive();
  assert.equal(session.surface.editBuffer, 'echo done');
  assert.equal(session.surface.editCursor, 9);

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_HOME}, host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_RIGHT}, host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.DELETE_FORWARD}, host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.TEXT, value: 'A'}, host);
  session = host.session.getActive();
  assert.equal(session.surface.editBuffer, 'eAho done');
  assert.equal(session.surface.editCursor, 2);

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.BACKSPACE}, host);
  hooksCommandHandler.handleEvent(host.session.getActive(), {type: INPUT_EVENTS.MOVE_END}, host);
  session = host.session.getActive();
  assert.equal(session.surface.editBuffer, 'eho done');
  assert.equal(session.surface.editCursor, 8);
});

test('hooksCommandHandler blocks invalid save, reports save failure, and runs synthetic tests through host', async () => {
  const hooksCommandHandler = new HooksCommandHandler();
  const saveFailure = createFakeHost({saveHooks: () => ({ok: false, error: 'disk full'})});
  let session = startCommand(hooksCommandHandler, '/hooks', saveFailure.host);

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, saveFailure.host);
  hooksCommandHandler.handleEvent(saveFailure.host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, saveFailure.host);
  hooksCommandHandler.handleEvent(saveFailure.host.session.getActive(), {type: INPUT_EVENTS.TEXT, value: 'a'}, saveFailure.host);
  assert.equal(saveFailure.host.session.getActive().surface.mode, 'entries');
  assert.equal(saveFailure.host.session.getActive().surface.entries.length, 2);
  hooksCommandHandler.handleEvent(saveFailure.host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, saveFailure.host);
  hooksCommandHandler.handleEvent(saveFailure.host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, saveFailure.host);
  hooksCommandHandler.handleEvent(saveFailure.host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, saveFailure.host);
  hooksCommandHandler.handleEvent(saveFailure.host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, saveFailure.host);
  session = saveFailure.host.session.getActive();
  assert.match(session.surface.error, /command 不能为空/);

  hooksCommandHandler.handleEvent(saveFailure.host.session.getActive(), {type: INPUT_EVENTS.TEXT, value: 'echo valid'}, saveFailure.host);
  hooksCommandHandler.handleEvent(saveFailure.host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, saveFailure.host);
  hooksCommandHandler.handleEvent(saveFailure.host.session.getActive(), {type: INPUT_EVENTS.TEXT, value: 's'}, saveFailure.host);
  assert.equal(saveFailure.calls.savedHookDrafts.length, 0);
  for (let step = 0; step < 5; step += 1) {
    hooksCommandHandler.handleEvent(saveFailure.host.session.getActive(), {type: INPUT_EVENTS.MOVE_DOWN}, saveFailure.host);
  }
  hooksCommandHandler.handleEvent(saveFailure.host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, saveFailure.host);
  session = saveFailure.host.session.getActive();
  assert.equal(session.surface.kind, 'hooks');
  assert.match(session.surface.error, /disk full/);
  assert.equal(saveFailure.calls.sessionCloses, 0);

  const testHost = createFakeHost({hookTestResult: {
    ok: false,
    exitCode: 2,
    durationMs: 44,
    stdout: 'debug output',
    stdoutTruncated: false,
    stderr: 'bad',
    stderrTruncated: false
  }});
  session = startCommand(hooksCommandHandler, '/hooks', testHost.host);
  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, testHost.host);
  hooksCommandHandler.handleEvent(testHost.host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, testHost.host);
  const testPromise = hooksCommandHandler.handleEvent(testHost.host.session.getActive(), {type: INPUT_EVENTS.TEXT, value: 't'}, testHost.host);
  assert.equal(testHost.host.session.getActive().surface.test.status, 'running');
  await testPromise;
  session = testHost.host.session.getActive();

  assert.deepEqual(testHost.calls.hookTests, [{
    event: 'assistant_turn_end',
    entry: {command: 'echo done', enabled: true, timeoutMs: 1000}
  }]);
  assert.equal(session.surface.test.status, 'completed');
  assert.equal(session.surface.test.result.exitCode, 2);
  assert.equal(testHost.calls.transcriptAppends.length, 0);
  assert.deepEqual(testHost.calls.assistantCalls, []);

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, testHost.host);
  session = testHost.host.session.getActive();
  assert.equal(session.surface.mode, 'entryDetail');
  assert.equal(session.surface.test, undefined);

  await hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 't'}, testHost.host);
  session = testHost.host.session.getActive();
  assert.equal(session.surface.mode, 'entryDetail');
  assert.equal(session.surface.test.status, 'completed');

  hooksCommandHandler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, testHost.host);
  session = testHost.host.session.getActive();
  assert.equal(session.surface.mode, 'entries');
  assert.equal(session.surface.test, undefined);
});

test('clearCommandHandler opens confirm session, confirms, and cancels through host', async () => {
  const clearCommandHandler = new ClearCommandHandler();
  const { calls, host } = createFakeHost();

  assert.equal(clearCommandHandler.match('/clear more'), false);
  assert.equal(clearCommandHandler.match('clear'), false);
  assert.equal(clearCommandHandler.match('/clear'), true);
  assert.equal(resolveSlashCommand('/clear', createDefaultHandlersForTest()).name, 'clear');

  const session = startCommand(clearCommandHandler, '/clear', host);
  assert.equal(session.commandName, 'clear');
  assert.equal(session.surface.kind, 'confirm');
  assert.equal(session.surface.title, '/clear 清空会话');
  assert.equal(session.surface.confirmLabel, '清空');

  // 确认清空会先停止离开会话的后台任务,因此必须等待异步 handler。
  await clearCommandHandler.handleEvent(session, { type: INPUT_EVENTS.SUBMIT }, host);
  assert.equal(calls.sessionCloses, 1);
  assert.equal(calls.clears, 1);

  const cancel = createFakeHost();
  const cancelSession = startCommand(clearCommandHandler, '/clear', cancel.host);
  clearCommandHandler.handleEvent(cancelSession, { type: INPUT_EVENTS.ESCAPE }, cancel.host);
  assert.equal(cancel.calls.sessionCloses, 1);
  assert.equal(cancel.calls.clears, 0);
});

test('forkCommandHandler matches no-argument commands and shows structured transient results', () => {
  const handler = new ForkCommandHandler();
  assert.equal(handler.match('/fork'), true);
  assert.equal(handler.match('/fork   '), true);
  assert.equal(handler.match('/fork branch'), false);
  assert.equal(resolveSlashCommand('/fork', createDefaultHandlersForTest()).name, 'fork');

  const success = createFakeHost({
    forkResult: {ok: true, sourceSessionId: 'session-source', sessionId: 'session-child'}
  });
  const successSession = startCommand(handler, '/fork', success.host);
  assert.equal(success.calls.forkCalls, 1);
  assert.equal(successSession.surface.kind, 'info');
  assert.equal(successSession.surface.title, '/fork 分叉成功');
  assert.deepEqual(successSession.surface.lines, [
    '新会话：session-child',
    '源会话 session-source 仍可通过 /resume 恢复。',
    '后续对话将写入新会话。'
  ]);
  assert.equal(success.calls.transcriptAppends.length, 0);
  handler.handleEvent(successSession, {type: INPUT_EVENTS.SUBMIT}, success.host);
  assert.equal(success.calls.sessionCloses, 1);

  const empty = createFakeHost({forkResult: {ok: false, reason: 'empty'}});
  const emptySession = startCommand(handler, '/fork', empty.host);
  assert.equal(emptySession.surface.title, '/fork 无法分叉');
  assert.match(emptySession.surface.lines[0], /当前会话为空/);

  const failed = createFakeHost({forkResult: {ok: false, reason: 'failed', error: '无法创建分叉会话'}});
  const failedSession = startCommand(handler, '/fork', failed.host);
  assert.equal(failedSession.surface.title, '/fork 失败');
  assert.deepEqual(failedSession.surface.lines, ['无法创建分叉会话']);
  handler.handleEvent(failedSession, {type: INPUT_EVENTS.ESCAPE}, failed.host);
  assert.equal(failed.calls.sessionCloses, 1);
});

test('resumeCommandHandler opens empty state, selectable sessions, moves, confirms, and cancels', async () => {
  const resumeCommandHandler = new ResumeCommandHandler();
  const empty = createFakeHost({ sessions: [] });

  assert.equal(resumeCommandHandler.match('/resume more'), false);
  assert.equal(resumeCommandHandler.match('resume'), false);
  assert.equal(resumeCommandHandler.match('/resume'), true);
  assert.equal(resolveSlashCommand('/resume', createDefaultHandlersForTest()).name, 'resume');

  const emptySession = startCommand(resumeCommandHandler, '/resume', empty.host);
  assert.equal(emptySession.surface.kind, 'info');
  assert.ok(emptySession.surface.lines.some((line) => line.includes('没有可恢复会话')));

  const sessions = createSessionSummarys(7);
  const selectable = createFakeHost({ sessions });
  const session = startCommand(resumeCommandHandler, '/resume', selectable.host);
  assert.equal(session.surface.kind, 'resume');
  assert.equal(session.surface.sessions.length, 7);
  assert.equal(selectable.view.focusedPane(), 'list');
  assert.equal(selectable.view.scrollOf('content'), 0);
  // 候选按更新时间倒序，初始选中第一条。
  assert.equal(session.data.selectedId, sessions[0].sessionId);
  assert.match(session.surface.title, /\(7\)$/);
  // 左栏只展示标题，把宽度让给会话辨识；时间与消息数移到右栏标题。
  assert.equal(session.surface.sessions[0].label, sessions[0].title);
  assert.match(session.surface.selectedMeta, /^2026-05-\d{2} \d{2}:\d{2} · \d+ 条$/);
  assert.equal(session.surface.previewStatus, 'loading');
  assert.deepEqual(session.surface.previewRecords, []);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(selectable.host.session.getActive().surface.previewRecords, [{ role: 'assistant', text: 'message 7' }]);

  let activeSession = selectable.host.session.getActive();
  for (let step = 0; step < 5; step += 1) {
    resumeCommandHandler.handleEvent(activeSession, { type: INPUT_EVENTS.MOVE_DOWN }, selectable.host);
    activeSession = selectable.host.session.getActive();
  }

  assert.equal(activeSession.data.selectedId, sessions[5].sessionId);
  assert.equal(selectable.view.scrollOf('content'), 0);
  assert.equal(activeSession.surface.selectedId, sessions[5].sessionId);
  assert.equal(activeSession.surface.previewStatus, 'loading');
  await new Promise((resolve) => setTimeout(resolve, 140));
  activeSession = selectable.host.session.getActive();
  assert.deepEqual(activeSession.surface.previewRecords, [{ role: 'assistant', text: 'message 2' }]);

  resumeCommandHandler.handleEvent(activeSession, { type: INPUT_EVENTS.SUBMIT }, selectable.host);
  assert.deepEqual(selectable.calls.loadedSessionIds, ['session-2']);
  assert.equal(selectable.calls.sessionCloses, 1);

  const cancel = createFakeHost({ sessions: createSessionSummarys(1) });
  const cancelSession = startCommand(resumeCommandHandler, '/resume', cancel.host);
  resumeCommandHandler.handleEvent(cancelSession, { type: INPUT_EVENTS.ESCAPE }, cancel.host);
  assert.equal(cancel.calls.sessionCloses, 1);
});

test('pointer-enabled command handlers preserve their command-specific selection semantics', () => {
  const modelHandler = new ModelCommandHandler();
  const model = createFakeHost({
    modelCommandInfo: {
      selectedIndex: 0,
      models: [
        {id: 'fast', model: 'gpt-fast', provider: 'openai'},
        {id: 'deep', model: 'gpt-deep', provider: 'openai'}
      ]
    }
  });
  let session = startCommand(modelHandler, '/model', model.host);
  modelHandler.handlePointer(session, {kind: 'command_select_option', index: 1}, false, model.host);
  assert.equal(model.host.session.getActive().data.selectedIndex, 1);
  assert.deepEqual(model.calls.modelSelections, []);
  modelHandler.handlePointer(model.host.session.getActive(), {kind: 'command_select_option', index: 1}, true, model.host);
  assert.deepEqual(model.calls.modelSelections, ['deep']);
  assert.equal(model.host.session.getActive(), null);

  const modelInfo = createFakeHost({modelCommandInfo: {error: 'missing'}});
  session = startCommand(modelHandler, '/model', modelInfo.host);
  modelHandler.handlePointer(session, {kind: 'command_select_option', index: 0}, true, modelInfo.host);
  assert.deepEqual(modelInfo.calls.modelSelections, []);

  const modeHandler = new ModeCommandHandler();
  const mode = createFakeHost({interactionMode: 'normal'});
  session = startCommand(modeHandler, '/mode', mode.host);
  modeHandler.handlePointer(session, {kind: 'command_select_option', index: 2}, false, mode.host);
  assert.equal(mode.host.session.getActive().data.selectedIndex, 2);
  modeHandler.handlePointer(mode.host.session.getActive(), {kind: 'command_select_option', index: 2}, true, mode.host);
  assert.deepEqual(mode.calls.modeSelections, ['shell']);

  const copyHandler = new CopyCommandHandler();
  const copy = createFakeHost({
    copyableRecords: [
      {id: 'message-0', role: 'user', text: 'question'},
      {id: 'message-1', role: 'assistant', text: 'answer'}
    ]
  });
  session = startCommand(copyHandler, '/copy', copy.host);
  copyHandler.handlePointer(session, {kind: 'command_copy_message', id: 'message-0'}, true, copy.host);
  assert.equal(copy.view.focusedPane(), 'list');
  assert.equal(copy.host.session.getActive().data.selectedId, 'message-0');
  assert.deepEqual(copy.host.session.getActive().data.selectedIds, ['message-1']);
  copyHandler.handlePointer(copy.host.session.getActive(), {kind: 'command_copy_message', id: 'message-0'}, true, copy.host);
  assert.deepEqual(copy.host.session.getActive().data.selectedIds, ['message-1', 'message-0']);
  assert.deepEqual(copy.calls.clipboardWrites, []);
  const copyUpdateCount = copy.calls.sessionUpdates.length;
  copyHandler.handlePointer(copy.host.session.getActive(), {kind: 'command_copy_message', id: 'message-9'}, true, copy.host);
  assert.equal(copy.calls.sessionUpdates.length, copyUpdateCount);

  const diffHandler = new DiffCommandHandler();
  const diff = createFakeHost({
    diffSource: {
      status: 'ready',
      source: {kind: 'history', label: 'history'},
      notices: [],
      files: [
        {path: 'a.ts', kind: 'modified', added: 1, removed: 1, hunks: []},
        {path: 'b.ts', kind: 'added', added: 2, removed: 0, hunks: []}
      ]
    }
  });
  session = startCommand(diffHandler, '/diff', diff.host);
  diffHandler.handleEvent(session, {type: INPUT_EVENTS.MOVE_RIGHT}, diff.host);
  diffHandler.handlePointer(diff.host.session.getActive(), {kind: 'command_diff_file', id: 'b.ts'}, true, diff.host);
  assert.equal(diff.view.focusedPane(), 'list');
  assert.equal(diff.host.session.getActive().data.selectedId, 'b.ts');
  assert.equal(diff.view.scrollOf('content'), 0);
  assert.equal(diff.calls.sessionCloses, 0);
  // 二级点击：同一文件已选中，焦点交给详情栏，且不关闭面板。
  diffHandler.handlePointer(diff.host.session.getActive(), {kind: 'command_diff_file', id: 'b.ts'}, true, diff.host);
  assert.equal(diff.view.focusedPane(), 'content');
  assert.equal(diff.calls.sessionCloses, 0);

  const resumeHandler = new ResumeCommandHandler();
  const resumeSessions = createSessionSummarys(2);
  const resume = createFakeHost({sessions: resumeSessions});
  session = startCommand(resumeHandler, '/resume', resume.host);
  resumeHandler.handlePointer(session, {kind: 'command_resume_session', id: resumeSessions[1].sessionId}, true, resume.host);
  assert.equal(resume.host.session.getActive().data.selectedId, resumeSessions[1].sessionId);
  assert.deepEqual(resume.calls.loadedSessionIds, []);
  resumeHandler.handlePointer(resume.host.session.getActive(), {kind: 'command_resume_session', id: resumeSessions[1].sessionId}, true, resume.host);
  assert.deepEqual(resume.calls.loadedSessionIds, [resumeSessions[1].sessionId]);
  assert.equal(resume.host.session.getActive(), null);
});

test('select command handlers keep hover but do not declare wheel navigation', () => {
  for (const handler of [new ModelCommandHandler(), new ModeCommandHandler(), new EffortCommandHandler()]) {
    assert.equal(handler.handleWheel, undefined);
  }
  // 只有可指针导航的面板声明 handlePointer；effort 面板必须保持纯键盘。
  assert.equal(new EffortCommandHandler().handlePointer, undefined);
});

test('copy wheel scrolls only wrapped right preview from list focus without toggling messages', () => {
  const copy = createFakeHost({
    statusViewport: {width: 80, maxLines: 9},
    copyableRecords: [
      {id: 'short', role: 'user', text: 'short'},
      {id: 'long', role: 'assistant', text: Array.from({length: 12}, (_v, i) => `row${i}`).join('\n')},
      {id: 'last', role: 'user', text: 'last'}
    ]
  });
  const handler = new CopyCommandHandler();
  let session = startCommand(handler, '/copy', copy.host);
  const selectedIds = session.data.selectedIds;
  const initialSelectedId = session.data.selectedId;
  assert.equal(copy.view.focusedPane(), 'list');
  assert.equal(copy.calls.sessionUpdates.length, 0);
  handler.handleWheel(session, 'secondary', 'down', copy.host);
  session = copy.host.session.getActive();
  assert.ok(copy.view.scrollOf('content') > 0, '滚轮必须滚动预览');
  assert.equal(copy.view.focusedPane(), 'content');
  for (let i = 0; i < 30; i += 1) handler.handleWheel(copy.host.session.getActive(), 'secondary', 'down', copy.host);
  session = copy.host.session.getActive();
  // 上界由视口高度决定，不作为契约；只断言「到边界后继续滚不再变化」。
  const copyAtEdge = copy.view.scrollOf('content');
  assert.ok(copyAtEdge > 1);
  const updates = copy.calls.sessionUpdates.length;
  handler.handleWheel(session, 'secondary', 'down', copy.host);
  session = copy.host.session.getActive();
  assert.equal(copy.calls.sessionUpdates.length, updates);
  assert.equal(copy.view.focusedPane(), 'content');
  assert.equal(session.data.selectedId, initialSelectedId);
  assert.equal(copy.view.scrollOf('content'), copyAtEdge, '到边界后偏移不再累积');
  assert.deepEqual(session.data.selectedIds, selectedIds);
  assert.deepEqual(copy.calls.clipboardWrites, []);
  handler.handleWheel(session, 'secondary', 'down', copy.host);
  assert.equal(copy.calls.sessionUpdates.length, updates);

  // 键盘历史路径可能留下超出视口的偏移；滚轮在可见边界仍须静默。
  copy.host.session.update({data: {...session.data, previewScroll: 99}, surface: {...session.surface, previewScroll: 99}});
  session = copy.host.session.getActive();
  const overscrollUpdates = copy.calls.sessionUpdates.length;
  handler.handleWheel(session, 'secondary', 'down', copy.host);
  assert.equal(copy.calls.sessionUpdates.length, overscrollUpdates);
});

test('copy wheel counts wrapped preview rows rather than source newline count', () => {
  const copy = createFakeHost({statusViewport: {width: 50, maxLines: 9}, copyableRecords: [
    {id: 'wrapped', role: 'assistant', text: 'w'.repeat(600)}
  ]});
  const handler = new CopyCommandHandler();
  let session = startCommand(handler, '/copy', copy.host);
  handler.handleWheel(session, 'secondary', 'down', copy.host);
  session = copy.host.session.getActive();
  assert.equal(copy.view.scrollOf('content'), 1);
  // 滚动不再写 command session；只由视图层持有，渲染由 host.ui.render 触发。
  assert.equal(copy.view.focusedPane(), 'content');
});

test('resume wheel scrolls preview from list focus, ignores left list and does not reload it', async () => {
  const sessions = createSessionSummarys(3);
  const resume = createFakeHost({sessions, statusViewport: {width: 80, maxLines: 10}, loadSessionPreview(candidate) {
    return Promise.resolve({sessionId: candidate.sessionId, previewRecords: Array.from({length: 9}, (_v, i) => ({role: 'assistant', text: `row ${i}`}))});
  }});
  const handler = new ResumeCommandHandler();
  let session = startCommand(handler, '/resume', resume.host);
  assert.equal(resume.calls.sessionUpdates.length, 0);
  handler.handleWheel(session, 'secondary', 'down', resume.host);
  assert.equal(resume.calls.sessionUpdates.length, 0);
  await new Promise((resolve) => setTimeout(resolve, 10));
  session = resume.host.session.getActive();
  for (let i = 0; i < 8; i += 1) handler.handleWheel(resume.host.session.getActive(), 'secondary', 'down', resume.host);
  session = resume.host.session.getActive();
  assert.equal(resume.view.focusedPane(), 'content');
  const resumeAtEdge = resume.view.scrollOf('content');
  assert.ok(resumeAtEdge > 0);
  const updates = resume.calls.sessionUpdates.length;
  handler.handleWheel(session, 'secondary', 'down', resume.host);
  assert.equal(resume.calls.sessionUpdates.length, updates);
  session = resume.host.session.getActive();
  assert.equal(resume.view.focusedPane(), 'content');
  assert.equal(session.data.selectedId, sessions[0].sessionId);
  assert.equal(resume.view.scrollOf('content'), resumeAtEdge, '到边界后偏移不再累积');
  assert.equal(session.surface.previewStatus, 'ready');
  assert.deepEqual(resume.calls.loadedSessionIds, []);
  assert.equal(resume.calls.sessionUpdates.length, updates);
  assert.deepEqual(resume.calls.resumePreviewLoads, [sessions[0].sessionId]);
  handler.handleEvent(resume.host.session.getActive(), {type: INPUT_EVENTS.ESCAPE}, resume.host);
});

test('list wheel at the boundary leaves the copy notice alone', () => {
  const copy = createFakeHost({copyableRecords: [{id: 'only', role: 'assistant', text: 'row'}]});
  const handler = new CopyCommandHandler();
  let session = startCommand(handler, '/copy', copy.host);

  // 空勾选后按 Enter 会留下提示；边界滚轮此前会顺手清掉提示并写一次 session。
  const notice = '请先选择至少一条消息。';
  copy.host.session.update({data: {...session.data, notice}, surface: {...session.surface, notice}});
  session = copy.host.session.getActive();
  const updates = copy.calls.sessionUpdates.length;

  handler.handleWheel(session, 'list', 'down', copy.host);

  assert.equal(copy.calls.sessionUpdates.length, updates);
  assert.equal(copy.host.session.getActive().surface.notice, notice);
});

test('resume list wheel returns from scrolled preview to list and click resumes the selected session', async () => {
  const sessions = createSessionSummarys(2);
  const resume = createFakeHost({sessions, statusViewport: {width: 80, maxLines: 10}, loadSessionPreview(candidate) {
    return Promise.resolve({sessionId: candidate.sessionId, previewRecords: Array.from({length: 9}, (_v, i) => ({role: 'assistant', text: `row ${i}`}))});
  }});
  const handler = new ResumeCommandHandler();
  startCommand(handler, '/resume', resume.host);
  await new Promise((resolve) => setTimeout(resolve, 10));

  handler.handleWheel(resume.host.session.getActive(), 'secondary', 'down', resume.host);
  let session = resume.host.session.getActive();
  assert.equal(resume.view.focusedPane(), 'content');
  assert.equal(resume.view.scrollOf('content'), 1);
  const previewLoads = resume.calls.resumePreviewLoads.length;

  // 列表滚轮：把焦点交回列表、换到相邻会话并重置预览偏移。
  handler.handleWheel(session, 'list', 'down', resume.host);
  session = resume.host.session.getActive();
  assert.equal(resume.view.focusedPane(), 'list');
  assert.equal(resume.view.scrollOf('content'), 0);
  assert.equal(session.data.selectedId, sessions[1].sessionId);
  // 预览仍走既有防抖：换项后先进入 loading，真正的加载在防抖窗口之后。
  assert.equal(session.data.previewState?.sessionId, sessions[1].sessionId);
  assert.deepEqual(resume.calls.loadedSessionIds, []);

  // 已选中的会话再次点击才恢复。
  handler.handlePointer(session, {kind: 'command_resume_session', id: sessions[1].sessionId}, true, resume.host);
  assert.deepEqual(resume.calls.loadedSessionIds, [sessions[1].sessionId]);
  assert.equal(resume.host.session.getActive(), null);
});

test('list wheels are inert at the list boundary', async () => {
  // /copy：单条消息，预览已滚动，边界滚轮不得切焦点或重置偏移。
  const copy = createFakeHost({copyableRecords: [{id: 'only', role: 'assistant', text: Array.from({length: 30}, (_v, i) => `row${i}`).join('\n')}]});
  const copyHandler = new CopyCommandHandler();
  let session = startCommand(copyHandler, '/copy', copy.host);
  copyHandler.handleWheel(session, 'secondary', 'down', copy.host);
  session = copy.host.session.getActive();
  const copyScroll = copy.view.scrollOf('content');
  assert.ok(copyScroll > 0);
  const copyUpdates = copy.calls.sessionUpdates.length;
  copyHandler.handleWheel(session, 'list', 'down', copy.host);
  assert.equal(copy.view.focusedPane(), 'content', '边界不切焦点');
  assert.equal(copy.view.scrollOf('content'), copyScroll, '边界不重置预览偏移');
  assert.equal(copy.calls.sessionUpdates.length, copyUpdates, '边界不写 session');

  // /resume：单条会话，同样在边界保持焦点与偏移。
  const resume = createFakeHost({sessions: createSessionSummarys(1), statusViewport: {width: 80, maxLines: 10}, loadSessionPreview(candidate) {
    return Promise.resolve({sessionId: candidate.sessionId, previewRecords: Array.from({length: 9}, (_v, i) => ({role: 'assistant', text: `row ${i}`}))});
  }});
  const resumeHandler = new ResumeCommandHandler();
  startCommand(resumeHandler, '/resume', resume.host);
  // 预览走既有防抖：等一次，让右栏真的有可滚动内容。
  await new Promise((resolve) => setTimeout(resolve, 10));
  resumeHandler.handleWheel(resume.host.session.getActive(), 'secondary', 'down', resume.host);
  session = resume.host.session.getActive();
  const resumeScroll = resume.view.scrollOf('content');
  const resumeUpdates = resume.calls.sessionUpdates.length;
  resumeHandler.handleWheel(session, 'list', 'down', resume.host);
  assert.equal(resume.view.focusedPane(), 'content', '边界不切焦点');
  assert.equal(resume.view.scrollOf('content'), resumeScroll, '边界不重置预览偏移');
  assert.equal(resume.calls.sessionUpdates.length, resumeUpdates, '边界不写 session');

  // /diff：单个文件，详情焦点下边界滚轮不重置详情偏移。
  const diff = createFakeHost({diffViewport: {width: 100, maxLines: 9}, diffSource: {
    status: 'ready', source: {kind: 'history', label: 'history'}, notices: [], files: [
      {path: 'long.ts', kind: 'modified', added: 25, removed: 0, hunks: [{oldStart: 0, newStart: 1, lines: Array.from({length: 25}, (_v, i) => ({kind: 'added', text: `line ${i}`, oldLine: null, newLine: i + 1}))}]}
    ]
  }});
  const diffHandler = new DiffCommandHandler();
  session = startCommand(diffHandler, '/diff', diff.host);
  diffHandler.handleWheel(session, 'secondary', 'down', diff.host);
  session = diff.host.session.getActive();
  const diffScroll = diff.view.scrollOf('content');
  assert.ok(diffScroll > 0);
  const diffUpdates = diff.calls.sessionUpdates.length;
  diffHandler.handleWheel(session, 'list', 'up', diff.host);
  assert.equal(diff.view.focusedPane(), 'content', '边界不切焦点');
  assert.equal(diff.view.scrollOf('content'), diffScroll, '边界不重置详情偏移');
  assert.equal(diff.calls.sessionUpdates.length, diffUpdates, '边界不写 session');
});

test('clicking the current message toggles it without resetting the preview', () => {
  const copy = createFakeHost({copyableRecords: [{id: 'only', role: 'assistant', text: Array.from({length: 30}, (_v, i) => `row${i}`).join('\n')}]});
  const handler = new CopyCommandHandler();
  let session = startCommand(handler, '/copy', copy.host);
  handler.handleWheel(session, 'secondary', 'down', copy.host);
  session = copy.host.session.getActive();
  const scroll = copy.view.scrollOf('content');
  const checked = session.data.selectedIds.slice();
  assert.ok(scroll > 0);

  handler.handlePointer(session, {kind: 'command_copy_message', id: session.data.selectedId}, true, copy.host);
  session = copy.host.session.getActive();

  assert.notDeepEqual(session.data.selectedIds, checked, '点击当前消息执行勾选切换');
  assert.equal(copy.view.scrollOf('content'), scroll, '勾选不重置预览阅读位置');
  assert.deepEqual(copy.calls.clipboardWrites, []);
});

test('page list wheels move the current item like the arrow keys', () => {
  const resumeHandler = new ResumeCommandHandler();
  const resumeSessions = createSessionSummarys(3);
  const resume = createFakeHost({sessions: resumeSessions});
  let session = startCommand(resumeHandler, '/resume', resume.host);
  const resumeStart = session.data.selectedId;

  resumeHandler.handleWheel(session, 'list', 'down', resume.host);
  session = resume.host.session.getActive();
  assert.notEqual(session.data.selectedId, resumeStart, '列表滚轮必须移动当前会话');
  assert.equal(resume.view.focusedPane(), 'list');
  assert.equal(resume.view.scrollOf('content'), 0, '换会话后预览回到首行');
  assert.deepEqual(resume.calls.loadedSessionIds, [], '预览仍按既有防抖规则延迟加载');

  const copyHandler = new CopyCommandHandler();
  const copy = createFakeHost({
    copyableRecords: [
      {id: 'message-0', role: 'user', text: 'question'},
      {id: 'message-1', role: 'assistant', text: 'answer'}
    ]
  });
  session = startCommand(copyHandler, '/copy', copy.host);
  const copyChecked = session.data.selectedIds.slice();
  const copyStart = session.data.selectedId;

  // /copy 打开时停在最后一条消息，向上滚才可能换项。
  copyHandler.handleWheel(session, 'list', 'up', copy.host);
  session = copy.host.session.getActive();
  assert.notEqual(session.data.selectedId, copyStart, '列表滚轮必须移动当前消息');
  assert.deepEqual(session.data.selectedIds, copyChecked, '滚轮不得改变勾选');
  assert.equal(copy.view.focusedPane(), 'list');
  assert.deepEqual(copy.calls.clipboardWrites, []);

  const diffHandler = new DiffCommandHandler();
  const diff = createFakeHost({
    diffSource: {
      status: 'ready',
      source: {kind: 'history', label: 'history'},
      notices: [],
      files: [
        {path: 'a.ts', kind: 'modified', added: 1, removed: 1, hunks: []},
        {path: 'b.ts', kind: 'added', added: 2, removed: 0, hunks: []}
      ]
    }
  });
  session = startCommand(diffHandler, '/diff', diff.host);
  const diffStart = session.data.selectedId;

  diffHandler.handleWheel(session, 'list', 'down', diff.host);
  session = diff.host.session.getActive();
  assert.notEqual(session.data.selectedId, diffStart, '列表滚轮必须移动当前文件');
  assert.equal(diff.view.focusedPane(), 'list');
  assert.equal(diff.calls.sessionCloses, 0);
});

test('diff wheel uses current file detail scroll limit and leaves boundary focus unchanged', () => {
  const diff = createFakeHost({diffViewport: {width: 100, maxLines: 9}, diffSource: {
    status: 'ready', source: {kind: 'history', label: 'history'}, notices: [], files: [
      {path: 'short.ts', kind: 'modified', added: 1, removed: 0, hunks: []},
      {path: 'long.ts', kind: 'modified', added: 25, removed: 0, hunks: [{oldStart: 0, newStart: 1, lines: Array.from({length: 25}, (_v, i) => ({kind: 'added', text: `line ${i}`, oldLine: null, newLine: i + 1}))}]}
    ]
  }});
  const handler = new DiffCommandHandler();
  let session = startCommand(handler, '/diff', diff.host);
  handler.handleWheel(session, 'secondary', 'down', diff.host);
  assert.equal(diff.calls.sessionUpdates.length, 0);
  session = diff.host.session.getActive();
  assert.equal(session.data.selectedId, 'short.ts');
  const updates = diff.calls.sessionUpdates.length;
  handler.handlePointer(session, {kind: 'command_diff_file', id: 'long.ts'}, true, diff.host);
  session = diff.host.session.getActive();
  assert.equal(session.data.selectedId, 'long.ts');
  const afterSelect = diff.calls.sessionUpdates.length;
  assert.equal(afterSelect, updates + 1, '点击选中写一次 session');
  handler.handleWheel(session, 'secondary', 'down', diff.host);
  session = diff.host.session.getActive();
  assert.equal(diff.view.focusedPane(), 'content');
  assert.equal(diff.view.scrollOf('content'), 1);
  assert.equal(session.data.selectedId, 'long.ts');
  assert.equal(diff.calls.sessionUpdates.length, afterSelect, '右栏滚轮不写 session');
  assert.equal(diff.calls.sessionCloses, 0);
});

test('diff wheel uses visible scroll after viewport shrink and never redraws at a visible boundary', () => {
  const diff = createFakeHost({diffViewport: {width: 80, maxLines: 12}, diffSource: {
    status: 'ready', source: {kind: 'history', label: 'history'}, notices: [], files: [
      {path: 'long.ts', kind: 'modified', added: 25, removed: 0, hunks: [{oldStart: 0, newStart: 1, lines: Array.from({length: 25}, (_v, i) => ({kind: 'added', text: `line ${i}`, oldLine: null, newLine: i + 1}))}]}
    ]
  }});
  const handler = new DiffCommandHandler();
  let session = startCommand(handler, '/diff', diff.host);
  // 直接注入过期偏移，模拟缩屏前的历史状态；偏移由视图层持有。
  diff.view.setScroll('content', 999);
  session = diff.host.session.getActive();
  const updates = diff.calls.sessionUpdates.length;
  const renders = diff.calls.renders;
  handler.handleWheel(session, 'secondary', 'down', diff.host);
  assert.equal(diff.calls.sessionUpdates.length, updates);
  assert.equal(diff.calls.renders, renders);
  assert.equal(diff.view.focusedPane(), 'list');
  handler.handleWheel(session, 'secondary', 'up', diff.host);
  session = diff.host.session.getActive();
  // 滚动只经视图层与重绘生效，不再写 command session。
  assert.equal(diff.calls.sessionUpdates.length, updates);
  assert.equal(diff.calls.renders, renders + 1);
  assert.equal(diff.view.focusedPane(), 'content');
  assert.ok(diff.view.scrollOf('content') < 999);
});

test('resumeCommandHandler deletes a selected historical session only after confirmation and refreshes storage candidates', async () => {
  const handler = new ResumeCommandHandler();
  const selectable = createFakeHost({sessions: createSessionSummarys(2)});
  let session = startCommand(handler, '/resume', selectable.host);

  handler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'd'}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.surface.kind, 'confirm');
  assert.match(session.surface.bodyLines.join('\n'), /conversation 2/);
  assert.match(session.surface.bodyLines.join('\n'), /不可恢复/);
  assert.deepEqual(selectable.calls.deletedSessionIds, []);

  handler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.surface.kind, 'resume');
  assert.deepEqual(selectable.calls.deletedSessionIds, []);

  handler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'd'}, selectable.host);
  session = selectable.host.session.getActive();
  handler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, selectable.host);
  session = selectable.host.session.getActive();

  assert.deepEqual(selectable.calls.deletedSessionIds, ['session-2']);
  assert.equal(selectable.calls.resumeSessionSummaryLists, 3);
  assert.equal(session.surface.kind, 'resume');
  assert.equal(session.surface.sessions.length, 1);
  assert.equal(selectable.view.focusedPane(), 'list');
  assert.equal(session.data.selectedId, 'session-1');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(session.data.sessions.map((item) => item.sessionId), ['session-1']);
});

test('resumeCommandHandler restores preview focus and scroll after cancelling deletion', async () => {
  const handler = new ResumeCommandHandler();
  const selectable = createFakeHost({
    sessions: createSessionSummarys(1),
    loadSessionPreview(candidate) {
      return Promise.resolve({
        sessionId: candidate.sessionId,
        previewRecords: Array.from({length: 12}, (_value, index) => ({role: 'assistant', text: `preview ${index}`}))
      });
    }
  });
  let session = startCommand(handler, '/resume', selectable.host);
  await new Promise((resolve) => setTimeout(resolve, 10));

  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_RIGHT}, selectable.host);
  session = selectable.host.session.getActive();
  for (let step = 0; step < 3; step += 1) {
    handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, selectable.host);
    session = selectable.host.session.getActive();
  }
  handler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'd'}, selectable.host);
  handler.handleEvent(selectable.host.session.getActive(), {type: INPUT_EVENTS.ESCAPE}, selectable.host);

  session = selectable.host.session.getActive();
  assert.equal(session.surface.kind, 'resume');
  assert.equal(selectable.view.focusedPane(), 'content');
  // 取消删除必须保留阅读位置；具体行数由按键次数与视口决定，不作为契约。
  const restoredScroll = selectable.view.scrollOf('content');
  assert.ok(restoredScroll > 0, '取消删除后必须保留预览阅读位置');
  assert.equal(session.surface.previewStatus, 'loading');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(selectable.host.session.getActive().surface.previewStatus, 'ready');
  assert.equal(selectable.view.scrollOf('content'), restoredScroll, '预览重新加载后仍保留阅读位置');
});

test('resumeCommandHandler protects the current session and handles empty or failed deletion states', () => {
  const sessions = createSessionSummarys(1);
  const protectedHost = createFakeHost({sessions, currentSessionId: sessions[0].sessionId});
  const handler = new ResumeCommandHandler();
  let session = startCommand(handler, '/resume', protectedHost.host);

  handler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'd'}, protectedHost.host);
  session = protectedHost.host.session.getActive();
  assert.equal(session.surface.kind, 'resume');
  assert.match(session.surface.notice, /不能删除/);
  assert.deepEqual(protectedHost.calls.deletedSessionIds, []);

  const emptyHost = createFakeHost({sessions: createSessionSummarys(1)});
  const emptyHandler = new ResumeCommandHandler();
  session = startCommand(emptyHandler, '/resume', emptyHost.host);
  emptyHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'd'}, emptyHost.host);
  emptyHandler.handleEvent(emptyHost.host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, emptyHost.host);
  session = emptyHost.host.session.getActive();
  assert.equal(session.surface.kind, 'info');
  assert.match(session.surface.lines[0], /没有可恢复会话/);
  assert.deepEqual(emptyHost.calls.resumePreviewLoads, []);

  const failedHost = createFakeHost({
    sessions: createSessionSummarys(1),
    deleteSession() {
      return {ok: false, reason: 'failed', error: '删除存储失败'};
    }
  });
  const failedHandler = new ResumeCommandHandler();
  session = startCommand(failedHandler, '/resume', failedHost.host);
  failedHandler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'd'}, failedHost.host);
  failedHandler.handleEvent(failedHost.host.session.getActive(), {type: INPUT_EVENTS.SUBMIT}, failedHost.host);
  session = failedHost.host.session.getActive();
  assert.equal(session.surface.kind, 'confirm');
  assert.match(session.surface.bodyLines.join('\n'), /删除存储失败/);
});

test('resumeCommandHandler ignores a late preview after entering deletion confirmation', async () => {
  let resolvePreview;
  const selectable = createFakeHost({
    sessions: createSessionSummarys(1),
    loadSessionPreview() {
      return new Promise((resolve) => {
        resolvePreview = resolve;
      });
    }
  });
  const handler = new ResumeCommandHandler();
  let session = startCommand(handler, '/resume', selectable.host);
  await new Promise((resolve) => setTimeout(resolve, 10));
  handler.handleEvent(session, {type: INPUT_EVENTS.TEXT, value: 'd'}, selectable.host);

  resolvePreview({sessionId: 'session-1', previewRecords: [{role: 'assistant', text: 'late'}]});
  await new Promise((resolve) => setTimeout(resolve, 0));

  session = selectable.host.session.getActive();
  assert.equal(session.surface.kind, 'confirm');
  assert.equal(selectable.calls.sessionUpdates.some((patch) => patch.surface?.kind === 'resume' && patch.surface.previewRecords?.[0]?.text === 'late'), false);
});

test('resumeCommandHandler switches focus and scrolls preview without moving session', async () => {
  const resumeCommandHandler = new ResumeCommandHandler();
  const sessions = createSessionSummarys(3);
  const selectable = createFakeHost({
    sessions,
    loadSessionPreview(candidate) {
      return Promise.resolve({
        sessionId: candidate.sessionId,
        previewRecords: Array.from({length: 12}, (_value, index) => ({role: 'assistant', text: `preview ${index}`}))
      });
    }
  });
  let session = startCommand(resumeCommandHandler, '/resume', selectable.host);
  await new Promise((resolve) => setTimeout(resolve, 10));
  session = selectable.host.session.getActive();

  resumeCommandHandler.handleEvent(session, { type: INPUT_EVENTS.MOVE_RIGHT }, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(selectable.view.focusedPane(), 'content');
  const readingSelection = session.data.selectedId;

  resumeCommandHandler.handleEvent(session, { type: INPUT_EVENTS.MOVE_DOWN }, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(selectable.view.scrollOf('content'), 1);
  assert.equal(session.data.selectedId, readingSelection, '内容焦点下方向键只滚动，不移动选中项');

  resumeCommandHandler.handleEvent(session, { type: INPUT_EVENTS.MOVE_UP }, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(selectable.view.scrollOf('content'), 0);
  assert.equal(session.data.selectedId, readingSelection);

  resumeCommandHandler.handleEvent(session, { type: INPUT_EVENTS.TAB }, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(selectable.view.focusedPane(), 'content');
  for (let step = 0; step < 20; step += 1) {
    resumeCommandHandler.handleEvent(session, { type: INPUT_EVENTS.MOVE_DOWN }, selectable.host);
    session = selectable.host.session.getActive();
  }
  // 连续滚动被内容上界钳制，额外滚动不再产生偏移。
  const atEdge = selectable.view.scrollOf('content');
  assert.ok(atEdge > 0);
  resumeCommandHandler.handleEvent(session, { type: INPUT_EVENTS.MOVE_DOWN }, selectable.host);
  assert.equal(selectable.view.scrollOf('content'), atEdge);

  resumeCommandHandler.handleEvent(session, { type: INPUT_EVENTS.MOVE_UP }, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(selectable.view.scrollOf('content'), atEdge - 1);

  resumeCommandHandler.handleEvent(session, { type: INPUT_EVENTS.MOVE_LEFT }, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(selectable.view.focusedPane(), 'list');

  resumeCommandHandler.handleEvent(session, { type: INPUT_EVENTS.MOVE_DOWN }, selectable.host);
  session = selectable.host.session.getActive();
  assert.notEqual(session.data.selectedId, readingSelection, '回到列表焦点后方向键移动选中项');
  assert.equal(selectable.view.scrollOf('content'), 0);
  resumeCommandHandler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, selectable.host);
});

test('resumeCommandHandler pages and jumps in both panes through the view port', async () => {
  const sessions = createSessionSummarys(30);
  const selectable = createFakeHost({
    sessions,
    statusViewport: {width: 100, maxLines: 8},
    loadSessionPreview(candidate) {
      return Promise.resolve({
        sessionId: candidate.sessionId,
        previewRecords: Array.from({length: 40}, (_value, index) => ({role: 'assistant', text: `preview ${index}`}))
      });
    }
  });
  const handler = new ResumeCommandHandler();
  let session = startCommand(handler, '/resume', selectable.host);
  await new Promise((resolve) => setTimeout(resolve, 10));
  session = selectable.host.session.getActive();
  const initialId = session.data.selectedId;

  // 列表焦点：翻页按固定步长移动选中项，首尾键直达两端。
  handler.handleEvent(session, {type: INPUT_EVENTS.PAGE_DOWN}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.data.selectedId, sessions[10].sessionId);
  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_END}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.data.selectedId, sessions[29].sessionId);
  handler.handleEvent(session, {type: INPUT_EVENTS.PAGE_UP}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.data.selectedId, sessions[19].sessionId);
  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_HOME}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(session.data.selectedId, initialId);
  // 翻页不改变列表焦点：选中项变化只重置预览偏移。
  assert.equal(selectable.view.focusedPane(), 'list');

  await new Promise((resolve) => setTimeout(resolve, 140));
  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_RIGHT}, selectable.host);
  session = selectable.host.session.getActive();
  assert.equal(selectable.view.focusedPane(), 'content');
  assert.equal(selectable.view.scrollOf('content'), 0);

  // 预览焦点：翻页按一屏滚动，首尾键落在 0 与上界，且不移动选中项。
  handler.handleEvent(session, {type: INPUT_EVENTS.PAGE_DOWN}, selectable.host);
  const afterPage = selectable.view.scrollOf('content');
  assert.ok(afterPage > 0);
  assert.equal(session.data.selectedId, initialId);
  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_END}, selectable.host);
  const atEdge = selectable.view.scrollOf('content');
  assert.ok(atEdge > afterPage);
  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_HOME}, selectable.host);
  assert.equal(selectable.view.scrollOf('content'), 0);
  handler.handleEvent(selectable.host.session.getActive(), {type: INPUT_EVENTS.PAGE_UP}, selectable.host);
  assert.equal(selectable.view.scrollOf('content'), 0);
  handler.handleEvent(selectable.host.session.getActive(), {type: INPUT_EVENTS.ESCAPE}, selectable.host);
});

test('resumeCommandHandler debounces rapid selection and isolates out-of-order previews', async () => {
  const sessions = createSessionSummarys(3);
  const resolvers = new Map();
  const selectable = createFakeHost({
    sessions,
    loadSessionPreview(candidate) {
      return new Promise((resolve) => resolvers.set(candidate.sessionId, resolve));
    }
  });
  const handler = new ResumeCommandHandler();
  let session = startCommand(handler, '/resume', selectable.host);

  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, selectable.host);
  session = selectable.host.session.getActive();
  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, selectable.host);
  await new Promise((resolve) => setTimeout(resolve, 140));

  assert.deepEqual(selectable.calls.resumePreviewLoads, ['session-1']);
  resolvers.get('session-1')({sessionId: 'session-1', previewRecords: [{role: 'assistant', text: 'final'}]});
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(selectable.host.session.getActive().surface.previewRecords, [{role: 'assistant', text: 'final'}]);

  session = selectable.host.session.getActive();
  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_UP}, selectable.host);
  await new Promise((resolve) => setTimeout(resolve, 140));
  session = selectable.host.session.getActive();
  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_UP}, selectable.host);
  await new Promise((resolve) => setTimeout(resolve, 140));
  assert.deepEqual(selectable.calls.resumePreviewLoads, ['session-1', 'session-2', 'session-3']);

  resolvers.get('session-3')({sessionId: 'session-3', previewRecords: [{role: 'assistant', text: 'new'}]});
  await new Promise((resolve) => setTimeout(resolve, 0));
  resolvers.get('session-2')({sessionId: 'session-2', previewRecords: [{role: 'assistant', text: 'late'}]});
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(selectable.host.session.getActive().surface.previewRecords, [{role: 'assistant', text: 'new'}]);
  handler.handleEvent(selectable.host.session.getActive(), {type: INPUT_EVENTS.ESCAPE}, selectable.host);
});

test('resumeCommandHandler shows preview failure and ignores completion after close', async () => {
  let resolvePreview;
  const sessions = createSessionSummarys(1);
  const failing = createFakeHost({sessions, loadSessionPreview() { return Promise.resolve(null); }});
  const failureHandler = new ResumeCommandHandler();
  startCommand(failureHandler, '/resume', failing.host);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(failing.host.session.getActive().surface.previewStatus, 'error');
  assert.match(failing.host.session.getActive().surface.previewError, /无法读取/);
  failureHandler.handleEvent(failing.host.session.getActive(), {type: INPUT_EVENTS.ESCAPE}, failing.host);

  const late = createFakeHost({
    sessions,
    loadSessionPreview() {
      return new Promise((resolve) => { resolvePreview = resolve; });
    }
  });
  const lateHandler = new ResumeCommandHandler();
  const lateSession = startCommand(lateHandler, '/resume', late.host);
  await new Promise((resolve) => setTimeout(resolve, 10));
  lateHandler.handleEvent(lateSession, {type: INPUT_EVENTS.ESCAPE}, late.host);
  resolvePreview({sessionId: 'session-1', previewRecords: [{role: 'assistant', text: 'late'}]});
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(late.host.session.getActive(), null);
  assert.equal(late.calls.sessionUpdates.length, 0);
});

test('referenceCommandHandler selects one whole session without loading the current transcript', async () => {
  const handler = new ReferenceCommandHandler();
  const empty = createFakeHost({referenceSessions: []});

  assert.equal(handler.match('/reference'), true);
  assert.equal(handler.match('/reference more'), false);
  assert.equal(resolveSlashCommand('/reference', createDefaultHandlersForTest()).name, 'reference');

  let session = startCommand(handler, '/reference', empty.host);
  assert.equal(session.surface.kind, 'info');
  assert.match(session.surface.lines[0], /没有可引用/);
  handler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, empty.host);
  assert.equal(empty.calls.sessionCloses, 1);

  const sessions = createSessionSummarys(7);
  const selectable = createFakeHost({referenceSessions: sessions});
  session = startCommand(handler, '/reference', selectable.host);
  assert.equal(session.surface.kind, 'resume');
  assert.equal(session.surface.sessions.length, 7);
  assert.match(session.surface.sessions[0].label, /conversation 7/);
  assert.equal(session.surface.previewStatus, 'loading');
  assert.deepEqual(session.surface.previewRecords, []);
  await new Promise((resolve) => setTimeout(resolve, 10));
  session = selectable.host.session.getActive();
  assert.deepEqual(session.surface.previewRecords, [{role: 'assistant', text: 'message 7'}]);
  assert.deepEqual(selectable.calls.referencePreviewLoads, ['session-7']);

  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, selectable.host);
  session = selectable.host.session.getActive();
  await handler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, selectable.host);

  assert.equal(selectable.calls.referencePreparations.length, 1);
  assert.equal(selectable.calls.referencePreparations[0].sessionId, 'session-6');
  assert.equal('sourcePath' in selectable.calls.referencePreparations[0], false);
  assert.deepEqual(selectable.calls.loadedSessionIds, []);
  assert.equal(selectable.calls.sessionCloses, 1);
});

test('referenceCommandHandler debounces selection and isolates failed or late previews', async () => {
  const sessions = createSessionSummarys(3);
  const resolvers = new Map();
  const selectable = createFakeHost({
    referenceSessions: sessions,
    loadReferenceSessionPreview(candidate) {
      return new Promise((resolve) => resolvers.set(candidate.sessionId, resolve));
    }
  });
  const handler = new ReferenceCommandHandler();
  let session = startCommand(handler, '/reference', selectable.host);

  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, selectable.host);
  session = selectable.host.session.getActive();
  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_DOWN}, selectable.host);
  await new Promise((resolve) => setTimeout(resolve, 140));

  assert.deepEqual(selectable.calls.referencePreviewLoads, ['session-1']);
  resolvers.get('session-1')({sessionId: 'session-1', previewRecords: [{role: 'assistant', text: 'final'}]});
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(selectable.host.session.getActive().surface.previewRecords, [{role: 'assistant', text: 'final'}]);

  session = selectable.host.session.getActive();
  handler.handleEvent(session, {type: INPUT_EVENTS.MOVE_UP}, selectable.host);
  await new Promise((resolve) => setTimeout(resolve, 140));
  handler.handleEvent(selectable.host.session.getActive(), {type: INPUT_EVENTS.ESCAPE}, selectable.host);
  resolvers.get('session-2')(null);
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(selectable.host.session.getActive(), null);
});

test('referenceCommandHandler displays preview failures without removing list candidates', async () => {
  const failing = createFakeHost({
    referenceSessions: createSessionSummarys(2),
    loadReferenceSessionPreview() {
      return Promise.reject(new Error('unavailable'));
    }
  });
  const handler = new ReferenceCommandHandler();
  startCommand(handler, '/reference', failing.host);
  await new Promise((resolve) => setTimeout(resolve, 10));

  const session = failing.host.session.getActive();
  assert.equal(session.surface.sessions.length, 2);
  assert.equal(session.surface.previewStatus, 'error');
  assert.match(session.surface.previewError, /无法读取/);
  handler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, failing.host);
});

test('referenceCommandHandler exposes preparation failures without creating transcript records', async () => {
  const handler = new ReferenceCommandHandler();
  const failing = createFakeHost({
    referenceSessions: createSessionSummarys(1),
    referencePrepareResult: {ok: false, reason: 'failed', error: 'summary failed'}
  });
  const session = startCommand(handler, '/reference', failing.host);

  await handler.handleEvent(session, {type: INPUT_EVENTS.SUBMIT}, failing.host);

  assert.equal(failing.host.session.getActive().surface.kind, 'info');
  assert.match(failing.host.session.getActive().surface.lines[0], /summary failed/);
  assert.deepEqual(failing.calls.transcriptAppends, []);
});

test('compactCommandHandler opens confirm session, runs manual compaction through host, and cancels', async () => {
  const compactCommandHandler = new CompactCommandHandler();
  const { calls, host } = createFakeHost({
    compactionResult: {
      didCompact: true,
      reason: 'compacted',
      compaction: {
        summaryText: '摘要',
        activeStartIndex: 2,
        createdAt: '2026-06-06T00:00:00.000Z'
      }
    }
  });

  assert.equal(compactCommandHandler.match('/compact more'), false);
  assert.equal(compactCommandHandler.match('compact'), false);
  assert.equal(compactCommandHandler.match('/compact'), true);
  assert.equal(resolveSlashCommand('/compact', createDefaultHandlersForTest()).name, 'compact');

  const session = startCommand(compactCommandHandler, '/compact', host);
  assert.equal(session.commandName, 'compact');
  assert.equal(session.surface.kind, 'confirm');
  assert.equal(session.surface.title, '/compact 压缩上下文');

  compactCommandHandler.handleEvent(session, { type: INPUT_EVENTS.SUBMIT }, host);
  await Promise.resolve();
  assert.equal(calls.sessionCloses, 1);
  assert.deepEqual(calls.assistantCalls, [
    'beginManualCompaction',
    'compactContext',
    'finishManualCompaction:compacted'
  ]);

  const cancel = createFakeHost();
  const cancelSession = startCommand(compactCommandHandler, '/compact', cancel.host);
  compactCommandHandler.handleEvent(cancelSession, { type: INPUT_EVENTS.ESCAPE }, cancel.host);
  assert.equal(cancel.calls.sessionCloses, 1);
  assert.deepEqual(cancel.calls.assistantCalls, []);
});

test('model config path hint remains stable', () => {
  assert.equal(MODEL_CONFIG_PATH_HINT, '~/.echo/config.json');
});
