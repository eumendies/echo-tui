const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const composerOps = require('../../src/input/composer');
const { AppContext } = require('../../src/app/state/app-context');
const { ComposerContext } = require('../../src/app/state/composer-context');
const { ToolApprovalPrompt } = require('../../src/app/modal/tool-approval-prompt');
const { UserQuestionPrompt } = require('../../src/app/modal/user-question-prompt');
const { ModelContext } = require('../../src/app/state/model-context');
const { RenderContext } = require('../../src/app/state/render-context');
const { SlashSuggestionContext } = require('../../src/app/state/slash-suggestion-context');
const { TranscriptContext } = require('../../src/app/state/transcript-context');
const { TurnContext } = require('../../src/app/state/turn-context');
const { INPUT_EVENTS } = require('../../src/input/event-types');
const { DEFAULT_TUI_THEME, createTuiTheme } = require('../../src/config/theme-config');
const {UserConfigContext} = require('../../src/config/user-config-context');
const {SESSION_PREVIEW_TEXT_LIMIT, createTranscriptStore} = require('../../src/persistence/transcript-store');
const {createSessionModelSettingsStore} = require('../../src/persistence/session-model-settings-store');
const {createEditFileToolHandler} = require('../../src/tools/edit-file-tool-handler');

function createContext(overrides = {}) {
  const terminal = overrides.terminal || {
      getSize() {
        return { columns: 80, rows: 24 };
      }
    };

  const userConfigContext = overrides.userConfigContext || new UserConfigContext({
    readFile: overrides.appSettings
      ? () => JSON.stringify(createConfigRootFromAppSettings(overrides.appSettings))
      : undefined
  });
  return new AppContext(
    terminal,
    overrides.transcriptStore || createFakeTranscriptStore(),
    overrides.cwd || '/tmp/echo_tui',
    overrides.nodeVersion || 'v20.0.0',
    overrides.theme,
    overrides.sessionModelSettingsStore || createFakeSessionModelSettingsStore(),
    userConfigContext
  );
}

function createConfigRootFromAppSettings(settings) {
  return {
    compaction: {thresholdRatio: settings.compactionThresholdRatio},
    instructions: {fileName: settings.agentInstructionFileName},
    skills: {catalogContextRatio: settings.skillCatalogContextRatio},
    tools: {
      approval: {mode: settings.toolApprovalMode, ...(settings.toolApprovalModelProfileId ? {modelProfileId: settings.toolApprovalModelProfileId} : {})},
      readFiles: {autoCompressImages: settings.autoCompressImages}
    },
    ui: {
      defaultInteractionMode: settings.defaultInteractionMode,
      mouseInteractionEnabled: settings.mouseInteractionEnabled,
      historyRenderLineLimit: settings.historyRenderLineLimit,
      showReasoningSummary: settings.showReasoningSummary,
      slashSuggestionMaxVisible: settings.slashSuggestionMaxVisible
    }
  };
}

test('main tool selection changes do not reset app settings or context usage', () => {
  let root = {tools: {fileEdit: {mode: 'apply_patch'}}};
  const userConfigContext = new UserConfigContext({readFile() { return JSON.stringify(root); }});
  const context = createContext({userConfigContext});
  assert.deepEqual(context.captureUserConfigSnapshot().getMainAgentToolsConfig(), {disabledTools: []});
  const usage = {usedTokens: 100, contextWindow: 1000, source: 'provider'};
  context.setContextUsage(usage);
  root = {tools: {fileEdit: {mode: 'edit_file'}, mainAgent: {disabledTools: ['apply_patch']}}};
  const refresh = userConfigContext.refresh();
  assert.equal(refresh.domains.tools, true);
  assert.equal(refresh.domains.appSettings, false);
  const result = context.applyAppSettingsSnapshot(refresh.snapshot);
  assert.equal(Object.hasOwn(result, 'fileEditModeChanged'), false);
  assert.equal(context.getContextUsage().usedTokens, usage.usedTokens);
  assert.deepEqual(context.captureUserConfigSnapshot().getMainAgentToolsConfig(), {disabledTools: ['apply_patch']});
  userConfigContext.close();
});

function createModelContext(options = {}) {
  const userConfigContext = new UserConfigContext();
  return new ModelContext({
    ...options,
    config: options.config || {
      getModelInfo() {
        return userConfigContext.refresh().snapshot.getLlmModelConfigInfo();
      },
      resolveLlmConfig(resolveOptions) {
        return userConfigContext.capture().resolveLlmConfig(resolveOptions);
      }
    }
  });
}

function createFakeSessionModelSettingsStore(initialSettings = []) {
  const settings = new Map(initialSettings.map((entry) => [entry.sessionId, structuredClone(entry)]));

  return {
    getFilePath(_cwd, sessionId) {
      return `/tmp/${sessionId}.settings.json`;
    },
    read(_cwd, sessionId) {
      const value = settings.get(sessionId);
      return value ? {kind: 'found', settings: structuredClone(value)} : {kind: 'missing'};
    },
    write(_cwd, input, updatedAt = '2026-05-19T00:00:00.000Z') {
      const value = {
        schemaVersion: 1,
        sessionId: input.sessionId,
        modelProfileId: input.modelProfileId,
        ...(input.reasoningEffortOverride !== undefined ? {reasoningEffortOverride: input.reasoningEffortOverride} : {}),
        updatedAt
      };
      settings.set(input.sessionId, value);
      return structuredClone(value);
    },
    remove(_cwd, sessionId) {
      settings.delete(sessionId);
    },
    settings
  };
}

function createFailingSessionModelSettingsStore(message) {
  return {
    getFilePath(_cwd, sessionId) {
      return `/tmp/${sessionId}.settings.json`;
    },
    read() {
      return {kind: 'missing'};
    },
    write() {
      throw new Error(message);
    },
    remove() {
      throw new Error(message);
    }
  };
}

function createFakeTranscriptStore(initialSessions = []) {
  const sessionsByCwd = new Map();
  const saveCalls = [];
  const operations = [];
  let listCallCount = 0;
  let nextSessionIndex = 1;

  for (const session of initialSessions) {
    const cwd = session.cwd || '/tmp/echo_tui';
    const sessions = sessionsByCwd.get(cwd) || [];
    sessions.push({
      session: cloneSession({...session, cwd}),
      reference: {
        sessionId: session.sessionId,
        cwd,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        sequence: 0
      }
    });
    sessionsByCwd.set(cwd, sessions);
    nextSessionIndex = Math.max(nextSessionIndex, extractSessionIndex(session.sessionId) + 1);
  }

  function getSessions(cwd) {
    if (!sessionsByCwd.has(cwd)) {
      sessionsByCwd.set(cwd, []);
    }

    return sessionsByCwd.get(cwd);
  }

  function createSession(cwd, operation) {
    const timestamp = `2026-05-19T00:00:0${nextSessionIndex}.000Z`;
    const session = {
      schemaVersion: 1,
      sessionId: `session-${nextSessionIndex}`,
      cwd,
      createdAt: timestamp,
      updatedAt: timestamp,
      records: []
    };
    const reference = {
      sessionId: session.sessionId,
      cwd,
      createdAt: timestamp,
      updatedAt: timestamp,
      sequence: 1
    };

    nextSessionIndex += 1;
    applyOperation(session, operation);
    getSessions(cwd).push({session, reference});
    operations.push(structuredClone(operation));
    saveCalls.push(cloneSession(session));
    return {...reference};
  }

  function appendSession(cwd, reference, operation) {
    const entry = getSessions(cwd).find((candidate) => candidate.reference.sessionId === reference.sessionId);

    if (!entry) {
      throw new Error('missing session');
    }

    applyOperation(entry.session, operation);
    operations.push(structuredClone(operation));
    entry.reference = {
      ...entry.reference,
      updatedAt: new Date().toISOString(),
      sequence: entry.reference.sequence + 1
    };
    entry.session.updatedAt = entry.reference.updatedAt;
    saveCalls.push(cloneSession(entry.session));
    return {...entry.reference};
  }

  function listSessionSummaries(cwd) {
    listCallCount += 1;
    return getSessions(cwd)
      .map(({session}) => ({
        sessionId: session.sessionId,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        cwd: session.cwd,
        messageCount: session.records.length,
        title: session.records.find((record) => record.role === 'user')?.displayText
          || session.records.find((record) => record.role === 'user')?.text
          || '未命名对话',
        fingerprint: {size: session.records.length, mtimeMs: 1}
      }))
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  async function loadSessionPreview(cwd, sessionId) {
    const loaded = loadSession(cwd, sessionId);
    return loaded ? {sessionId, previewRecords: createPreviewRecords(loaded.session.records)} : null;
  }

  function loadSession(cwd, sessionId) {
    const entry = getSessions(cwd).find((candidate) => candidate.reference.sessionId === sessionId);
    return entry ? {session: cloneSession(entry.session), reference: {...entry.reference}} : null;
  }

  function loadSessionReadOnly(cwd, sessionId) {
    return loadSession(cwd, sessionId);
  }

  function deleteSession(cwd, sessionId) {
    const sessions = getSessions(cwd);
    const index = sessions.findIndex((candidate) => candidate.reference.sessionId === sessionId);
    if (index < 0) {
      return {ok: false, reason: 'missing'};
    }

    sessions.splice(index, 1);
    return {ok: true, sessionId};
  }

  function relocateSession(fromCwd, toCwd, sessionId) {
    const source = getSessions(fromCwd);
    const index = source.findIndex((candidate) => candidate.reference.sessionId === sessionId);
    if (index < 0) {
      return {ok: false, reason: 'missing'};
    }

    const [entry] = source.splice(index, 1);
    entry.session = {...entry.session, cwd: toCwd};
    entry.reference = {...entry.reference, cwd: toCwd};
    getSessions(toCwd).push(entry);
    return {ok: true, sessionId, fromCwd, toCwd};
  }

  function getSessionFilePath(cwd, sessionId) {
    return `/tmp/${sessionId}.jsonl`;
  }

  return {
    createSession,
    appendSession,
    getSessionFilePath,
    listSessionSummaries,
    deleteSession,
    relocateSession,
    loadSession,
    loadSessionReadOnly,
    loadSessionPreview,
    updateSessionIndex() {},
    get listCallCount() {
      return listCallCount;
    },
    operations,
    saveCalls
  };
}

function cloneSession(session) {
  return {
    ...session,
    ...(session.changeHistory ? {changeHistory: structuredClone(session.changeHistory)} : {}),
    ...(session.compaction ? {compaction: {...session.compaction}} : {}),
    ...(session.todoState ? {todoState: structuredClone(session.todoState)} : {}),
    records: (session.records || []).map((record) => ({ ...record }))
  };
}

function applyOperation(session, operation) {
  if (operation.op === 'batch') {
    for (const item of operation.operations) {
      applyOperation(session, item);
    }
    return;
  }

  if (operation.op === 'append_records') {
    session.records.push(...operation.records.map((record) => ({...record})));
  } else if (operation.op === 'truncate_records') {
    session.records.length = operation.recordCount;
  } else if (operation.op === 'set_change_history') {
    session.changeHistory = structuredClone(operation.changeHistory);
  } else if (operation.op === 'push_change_checkpoint') {
    session.changeHistory = [...(session.changeHistory || []), structuredClone(operation.checkpoint)];
  } else if (operation.op === 'pop_change_checkpoint') {
    (session.changeHistory || []).pop();
  } else if (operation.op === 'set_compaction') {
    if (operation.compaction) {
      session.compaction = {...operation.compaction};
    } else {
      delete session.compaction;
    }
  } else if (operation.op === 'set_todo_state') {
    session.todoState = structuredClone(operation.todoState);
  }
}

// 与真实 transcript store 同口径：按条保留全部记录，只把单条文本截到 SESSION_PREVIEW_TEXT_LIMIT，
// 用户消息优先取 displayText。不要在这里做条数裁剪，否则预览层的行为在 fake 下不可达。
function createPreviewRecords(records) {
  return (records || [])
    .map((record) => ({
      role: record.role,
      text: String((record.role === 'user' && record.displayText) || record.text || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, SESSION_PREVIEW_TEXT_LIMIT)
    }))
    .filter((record) => record.text.length > 0);
}

function withTemporaryModelConfig(config, callback) {
  const originalHomedir = os.homedir;
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-model-context-'));
  const configPath = path.join(homeDir, '.echo', 'config.json');

  fs.mkdirSync(path.dirname(configPath), {recursive: true});
  fs.writeFileSync(configPath, JSON.stringify(config), 'utf8');
  os.homedir = () => homeDir;

  try {
    return callback({
      configPath,
      readConfig() {
        return JSON.parse(fs.readFileSync(configPath, 'utf8'));
      }
    });
  } finally {
    os.homedir = originalHomedir;
    fs.rmSync(homeDir, {recursive: true, force: true});
  }
}

function extractSessionIndex(sessionId) {
  const matched = String(sessionId || '').match(/session-(\d+)$/);
  return matched ? Number(matched[1]) : 0;
}

test('AppContext creates isolated runtime state per app instance', () => {
  const firstContext = createContext();
  const secondContext = createContext();

  assert.equal(firstContext.composerContext instanceof ComposerContext, true);
  assert.equal(firstContext.transcriptContext instanceof TranscriptContext, true);
  assert.equal(firstContext.modelContext instanceof ModelContext, true);
  assert.equal(firstContext.turnContext instanceof TurnContext, true);
  assert.equal(firstContext.renderContext instanceof RenderContext, true);
  assert.equal(firstContext.slashSuggestionContext instanceof SlashSuggestionContext, true);
  assert.equal(Object.hasOwn(firstContext, 'composer'), false);
  assert.equal(Object.hasOwn(firstContext, 'transcriptRecords'), false);
  assert.equal(Object.hasOwn(firstContext, 'currentSessionId'), false);
  assert.equal(Object.hasOwn(firstContext, 'previousColumns'), false);
  assert.equal(Object.hasOwn(firstContext, 'responding'), false);
  assert.equal(Object.hasOwn(firstContext, 'pending'), false);
  assert.equal(Object.hasOwn(firstContext, 'inputHistory'), false);
  assert.equal(Object.hasOwn(firstContext, 'historyIndex'), false);

  firstContext.beginUserTurn('hello');
  firstContext.turnContext.enterSpinnerState('thinking');

  assert.deepEqual(firstContext.transcriptContext.getResidentRecords(), [{ role: 'user', text: 'hello', metadata: {} }]);
  assert.deepEqual(firstContext.composerContext.inputHistory, []);
  assert.equal(firstContext.turnContext.responding, true);
  const firstPending = firstContext.turnContext.getPending();
  assert.equal(firstPending.kind, 'thinking');
  assert.equal(typeof firstPending.elapsedMs, 'number');

  assert.deepEqual(secondContext.transcriptContext.getResidentRecords(), []);
  assert.deepEqual(secondContext.composerContext.inputHistory, []);
  assert.equal(secondContext.turnContext.responding, false);
  assert.equal(secondContext.turnContext.getPending(), null);
  assert.equal(composerOps.getText(secondContext.composerContext.composer), '');
});

test('AppContext undo restores transcript records and compaction state', async () => {
  const transcriptStore = createFakeTranscriptStore();
  const context = createContext({transcriptStore});
  const compaction = {summaryText: 'old summary', activeStartIndex: 1, createdAt: '2026-05-19T00:00:00.000Z'};

  context.transcriptContext.appendRecord({role: 'user', text: 'before'});
  const notice = context.transcriptContext.applyCompaction(compaction);
  context.beginChangeCheckpoint();
  context.transcriptContext.appendRecord({role: 'user', text: 'change'});
  context.transcriptContext.appendRecord({role: 'reasoning_summary', text: 'thinking'});
  context.transcriptContext.appendRecord({role: 'tool_call', text: '', toolCallId: 'call-1', toolName: 'apply_patch', argumentsText: '{}'});
  context.transcriptContext.appendRecord({role: 'tool_result', text: 'ok', toolCallId: 'call-1', toolName: 'apply_patch', ok: true});
  context.transcriptContext.appendRecord({role: 'assistant', text: 'done'});
  context.finalizeChangeCheckpoint();

  const result = (await context.executeUndo());

  assert.equal(result.ok, true);
  assert.deepEqual(context.transcriptContext.getResidentRecords(), [notice]);
  assert.equal(context.transcriptContext.baseRecordIndex, 1);
  assert.deepEqual(context.transcriptContext.getCompleteRecords(), [{role: 'user', text: 'before'}, notice]);
  assert.deepEqual(context.transcriptContext.compaction, compaction);
  assert.equal(transcriptStore.saveCalls.at(-1).records.length, 2);
  assert.deepEqual(transcriptStore.saveCalls.at(-1).compaction, compaction);
  assert.deepEqual(transcriptStore.operations.at(-1).operations.map((operation) => operation.op), [
    'truncate_records',
    'set_compaction',
    'pop_change_checkpoint'
  ]);
});

test('AppContext appends compaction notice and state in one journal batch', () => {
  const transcriptStore = createFakeTranscriptStore();
  const context = createContext({transcriptStore});
  const compaction = {summaryText: 'summary', activeStartIndex: 1, createdAt: '2026-05-19T00:00:00.000Z'};

  context.transcriptContext.appendRecord({role: 'user', text: 'before'});
  context.transcriptContext.applyCompaction(compaction);

  const operation = transcriptStore.operations.at(-1);
  assert.equal(operation.op, 'batch');
  assert.deepEqual(operation.operations.map((item) => item.op), ['append_records', 'set_compaction']);
  assert.deepEqual(operation.operations[0].records, [{
    role: 'compaction_notice',
    text: '已将较早的 1 条历史压缩为摘要'
  }]);
  assert.deepEqual(operation.operations[1].compaction, compaction);
});

test('AppContext does not retain records whose journal append fails', () => {
  const transcriptStore = createFakeTranscriptStore();
  const context = createContext({transcriptStore});
  const appendSession = transcriptStore.appendSession;

  context.transcriptContext.appendRecord({role: 'user', text: 'saved'});
  transcriptStore.appendSession = () => {
    throw new Error('append failed');
  };

  assert.throws(() => context.transcriptContext.appendRecord({role: 'assistant', text: 'not saved'}), /append failed/);
  assert.deepEqual(context.transcriptContext.getResidentRecords(), [{role: 'user', text: 'saved'}]);

  transcriptStore.appendSession = appendSession;
  context.transcriptContext.appendRecord({role: 'assistant', text: 'continued'});
  assert.deepEqual(transcriptStore.saveCalls.at(-1).records, [
    {role: 'user', text: 'saved'},
    {role: 'assistant', text: 'continued'}
  ]);
});

test('AppContext keeps the undo checkpoint when journal truncation fails', async () => {
  const transcriptStore = createFakeTranscriptStore();
  const context = createContext({transcriptStore});
  const appendSession = transcriptStore.appendSession;

  context.transcriptContext.appendRecord({role: 'user', text: 'before'});
  context.beginChangeCheckpoint();
  context.transcriptContext.appendRecord({role: 'user', text: 'change'});
  context.finalizeChangeCheckpoint();
  transcriptStore.appendSession = (_cwd, _reference, operation) => {
    if (operation.op === 'batch' && operation.operations.some((item) => item.op === 'truncate_records')) {
      throw new Error('truncate failed');
    }

    return appendSession(_cwd, _reference, operation);
  };

  const result = (await context.executeUndo());

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'restore_failed');
  assert.equal(context.changeHistoryContext.getSummary().status, 'ready');
  assert.deepEqual(context.transcriptContext.getResidentRecords(), [
    {role: 'user', text: 'before'},
    {role: 'user', text: 'change'}
  ]);
});

test('AppContext undo can remove interrupted turn records without appending a success notice', async () => {
  const context = createContext();

  context.beginChangeCheckpoint();
  context.transcriptContext.appendRecord({role: 'user', text: 'change'});
  context.transcriptContext.appendRecord({role: 'assistant', text: 'partial'});
  context.transcriptContext.appendRecord({role: 'local_notice', text: '已中断模型回答'});
  context.finalizeChangeCheckpoint();

  const result = (await context.executeUndo());

  assert.equal(result.ok, true);
  assert.deepEqual(context.transcriptContext.getResidentRecords(), []);
});

test('AppContext undo can step through multiple ready checkpoints', async () => {
  const context = createContext();

  context.beginChangeCheckpoint();
  context.transcriptContext.appendRecord({role: 'user', text: 'first'});
  context.transcriptContext.appendRecord({role: 'assistant', text: 'first done'});
  context.finalizeChangeCheckpoint();

  context.beginChangeCheckpoint();
  context.transcriptContext.appendRecord({role: 'user', text: 'second'});
  context.transcriptContext.appendRecord({role: 'assistant', text: 'second done'});
  context.finalizeChangeCheckpoint();

  let result = (await context.executeUndo());

  assert.equal(result.ok, true);
  assert.deepEqual(context.transcriptContext.getResidentRecords(), [
    {role: 'user', text: 'first'},
    {role: 'assistant', text: 'first done'}
  ]);

  result = (await context.executeUndo());

  assert.equal(result.ok, true);
  assert.deepEqual(context.transcriptContext.getResidentRecords(), []);
  assert.deepEqual(context.changeHistoryContext.getSummary(), {status: 'none'});
});

test('AppContext invalid change checkpoint blocks older history', async () => {
  const context = createContext();

  context.beginChangeCheckpoint();
  context.transcriptContext.appendRecord({role: 'user', text: 'first'});
  context.transcriptContext.appendRecord({role: 'assistant', text: 'first done'});
  context.finalizeChangeCheckpoint();

  context.beginChangeCheckpoint();
  context.transcriptContext.appendRecord({role: 'user', text: 'second'});
  context.changeHistoryContext.invalidate('写入型 bash 不可追踪');
  context.finalizeChangeCheckpoint();

  const result = (await context.executeUndo());

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'invalid');
  assert.deepEqual(context.changeHistoryContext.getSummary(), {status: 'invalid', reason: '写入型 bash 不可追踪'});
  assert.deepEqual(context.transcriptContext.getResidentRecords(), [
    {role: 'user', text: 'first'},
    {role: 'assistant', text: 'first done'},
    {role: 'user', text: 'second'}
  ]);
});

test('AppContext owns slash suggestion state and exposes it through render state', () => {
  let activeCommandSession = false;
  const context = createContext();

  context.configureSlashSuggestions({
    commands: [
    { name: 'help', description: '查看帮助' },
    { name: 'model', description: '切换模型' }
  ],
    hasActiveCommandSession: () => activeCommandSession
  });

  composerOps.setText(context.composerContext.composer, '/');
  assert.deepEqual(context.createRenderState().slashSuggestions, {
    selectedIndex: 0,
    options: [
      { label: '/help', description: '查看帮助' },
      { label: '/model', description: '切换模型' }
    ]
  });

  assert.equal(context.slashSuggestionContext.handleEvent({ type: INPUT_EVENTS.MOVE_UP }), true);
  assert.equal(context.createRenderState().slashSuggestions.selectedIndex, 1);

  assert.equal(context.slashSuggestionContext.handleEvent({ type: INPUT_EVENTS.ESCAPE }), false);
  assert.equal(context.createRenderState().slashSuggestions.selectedIndex, 1);
  composerOps.setText(context.composerContext.composer, '');
  assert.equal(context.createRenderState().slashSuggestions, null);
  composerOps.setText(context.composerContext.composer, '/');
  assert.deepEqual(context.createRenderState().slashSuggestions, {
    selectedIndex: 0,
    options: [
      { label: '/help', description: '查看帮助' },
      { label: '/model', description: '切换模型' }
    ]
  });

  assert.equal(context.slashSuggestionContext.handleEvent({ type: INPUT_EVENTS.MOVE_UP }), true);

  assert.equal(context.slashSuggestionContext.handleEvent({ type: INPUT_EVENTS.TAB }), true);
  assert.equal(composerOps.getText(context.composerContext.composer), '/model ');

  activeCommandSession = true;
  assert.equal(context.createRenderState().slashSuggestions, null);
});

test('AppContext completes selected slash suggestion before submit', () => {
  const context = createContext();

  context.configureSlashSuggestions({
    commands: [
    { name: 'help', description: '查看帮助' },
    { name: 'model', description: '切换模型' }
  ],
    hasActiveCommandSession: () => false
  });

  composerOps.setText(context.composerContext.composer, '/');
  assert.equal(context.slashSuggestionContext.handleEvent({ type: INPUT_EVENTS.MOVE_UP }), true);

  assert.equal(context.slashSuggestionContext.handleEvent({ type: INPUT_EVENTS.SUBMIT }), false);
  assert.equal(composerOps.getText(context.composerContext.composer), '/model');
});

test('AppContext filters slash suggestions by active assistant turn instead of broad response lock', () => {
  let activeCommandSession = false;
  const context = createContext();
  context.configureSlashSuggestions({
    commands: [
    {name: 'help', description: '查看帮助', allowDuringAssistantTurn: true},
    {name: 'status', description: '查看状态', allowDuringAssistantTurn: true},
    {name: 'model', description: '切换模型'},
    {name: 'review', description: '审查变更'}
  ],
    hasActiveCommandSession: () => activeCommandSession
  });
  context.beginUserTurn('question');
  context.beginAssistantTurn();

  composerOps.setText(context.composerContext.composer, '/');
  assert.deepEqual(context.createRenderState().slashSuggestions.options, [
    {label: '/help', description: '查看帮助'},
    {label: '/status', description: '查看状态'}
  ]);
  assert.equal(context.slashSuggestionContext.handleEvent({type: INPUT_EVENTS.MOVE_DOWN}), true);
  assert.equal(context.slashSuggestionContext.handleEvent({type: INPUT_EVENTS.TAB}), true);
  assert.equal(composerOps.getText(context.composerContext.composer), '/status ');

  composerOps.setText(context.composerContext.composer, '/he');
  assert.equal(context.slashSuggestionContext.handleEvent({type: INPUT_EVENTS.SUBMIT}), false);
  assert.equal(composerOps.getText(context.composerContext.composer), '/help');

  activeCommandSession = true;
  assert.equal(context.createRenderState().slashSuggestions, null);

  const nonAssistantBusy = createContext();
  nonAssistantBusy.configureSlashSuggestions({
    commands: [
    {name: 'help', description: '查看帮助', allowDuringAssistantTurn: true},
    {name: 'model', description: '切换模型'}
  ],
    hasActiveCommandSession: () => false
  });
  nonAssistantBusy.turnContext.beginManualCompaction();
  composerOps.setText(nonAssistantBusy.composerContext.composer, '/');
  assert.deepEqual(nonAssistantBusy.createRenderState().slashSuggestions.options.map((option) => option.label), ['/help', '/model']);
});

test('AppContext status line includes explicit reasoning effort', () => {
  const context = createContext();
  context.modelContext = {
    getStatusLineModelState() {
      return {modelLabel: 'gpt-deep', reasoningEffort: 'high'};
    }
  };

  assert.equal(context.createRenderState().statusLine.model.label, 'gpt-deep');
  assert.equal(context.createRenderState().statusLine.model.effort, 'high');
});

test('AppContext status line omits effort when profile has no explicit effort', () => {
  const context = createContext();
  context.modelContext = {
    getStatusLineModelState() {
      return {modelLabel: 'gpt-fast'};
    }
  };

  assert.equal(context.createRenderState().statusLine.model.label, 'gpt-fast');
  assert.equal(context.createRenderState().statusLine.model.effort, undefined);
});

test('AppContext uses a fixed skill model only for the active assistant turn', () => {
  const config = {
    llm: {
      selectedModel: 'fast',
      providers: {
        openai: {preset: 'openai-responses-api', apiKey: 'sk-test-key'}
      },
      models: [
        {id: 'fast', provider: 'openai', model: 'gpt-fast'},
        {id: 'skill-deep', provider: 'openai', model: 'claude-sonnet-4-6', reasoning: {effort: 'high'}}
      ]
    }
  };

  withTemporaryModelConfig(config, () => {
    const context = createContext();
    const turn = context.beginAssistantTurn('skill-deep');
    const activeStatus = context.createRenderState().statusLine;

    assert.equal(activeStatus.model.label, 'claude-sonnet-4-6');
    assert.equal(activeStatus.model.effort, 'high');
    assert.equal(activeStatus.model.skillOverride, true);

    context.turnContext.clearAssistantTurnIfCurrent(turn);

    const restoredStatus = context.createRenderState().statusLine;
    assert.equal(restoredStatus.model.label, 'gpt-fast');
    assert.equal(restoredStatus.model.effort, undefined);
    assert.equal(restoredStatus.model.skillOverride, undefined);
  });
});

test('AppContext falls back to the global status model for a missing skill profile', () => {
  const config = {
    llm: {
      selectedModel: 'fast',
      providers: {
        openai: {preset: 'openai-responses-api', apiKey: 'sk-test-key'}
      },
      models: [
        {id: 'fast', provider: 'openai', model: 'gpt-fast'}
      ]
    }
  };

  withTemporaryModelConfig(config, () => {
    const context = createContext();
    const turn = context.beginAssistantTurn('deleted-profile');
    const status = context.createRenderState().statusLine;

    assert.equal(status.model.label, 'gpt-fast');
    assert.equal(status.model.skillOverride, undefined);

    context.turnContext.clearAssistantTurnIfCurrent(turn);
  });
});

test('AppContext applies skill effort independently from a fixed or stale model override', () => {
  const config = {
    llm: {
      selectedModel: 'fast',
      providers: {
        openai: {preset: 'openai-responses-api', apiKey: 'sk-test-key'}
      },
      models: [
        {id: 'fast', provider: 'openai', model: 'gpt-fast', reasoning: {effort: 'low'}},
        {id: 'deep', provider: 'openai', model: 'gpt-deep', reasoning: {effort: 'high'}}
      ]
    }
  };

  withTemporaryModelConfig(config, () => {
    const context = createContext();
    const fixedTurn = context.beginAssistantTurn('deep', 'max');
    const fixedStatus = context.createRenderState().statusLine;

    assert.equal(fixedStatus.model.label, 'gpt-deep');
    assert.equal(fixedStatus.model.effort, 'max');
    assert.equal(fixedStatus.model.skillOverride, true);
    context.turnContext.clearAssistantTurnIfCurrent(fixedTurn);

    const staleTurn = context.beginAssistantTurn('deleted-profile', 'none');
    const staleStatus = context.createRenderState().statusLine;

    assert.equal(staleStatus.model.label, 'gpt-fast');
    assert.equal(staleStatus.model.effort, 'none');
    assert.equal(staleStatus.model.skillOverride, true);
    context.turnContext.clearAssistantTurnIfCurrent(staleTurn);

    assert.equal(context.createRenderState().statusLine.model.effort, 'low');
    assert.equal(context.createRenderState().statusLine.model.skillOverride, undefined);
  });
});

test('AppContext status line reads cached model state without rereading user config', () => {
  const config = {
    llm: {
      selectedModel: 'fast',
      providers: {
        openai: {preset: 'openai-responses-api', apiKey: 'sk-test-key'}
      },
      models: [
        {id: 'fast', provider: 'openai', model: 'gpt-fast'},
        {id: 'deep', provider: 'openai', model: 'gpt-deep'}
      ]
    }
  };

  withTemporaryModelConfig(config, ({configPath}) => {
    const context = createContext();

    assert.equal(context.createRenderState().statusLine.model.label, 'gpt-fast');

    fs.writeFileSync(configPath, JSON.stringify({
      llm: {
        ...config.llm,
        selectedModel: 'deep'
      }
    }), 'utf8');

    assert.equal(context.createRenderState().statusLine.model.label, 'gpt-fast');
    assert.equal(context.createRenderState().statusLine.model.label, 'gpt-fast');

    context.modelContext.createModelCommandInfo();

    assert.equal(context.createRenderState().statusLine.model.label, 'gpt-fast');
  });
});

test('AppContext skips status-line model cache reads while command surface is open', () => {
  const context = createContext();
  let readCount = 0;
  context.modelContext = {
    getStatusLineModelState() {
      readCount += 1;
      return {modelLabel: 'cached-model'};
    }
  };

  assert.equal(context.createRenderState({commandSurface: {kind: 'info'}}).statusLine, undefined);
  assert.equal(readCount, 0);
  assert.equal(context.createRenderState().statusLine.model.label, 'cached-model');
  assert.equal(readCount, 1);
});

test('AppContext projects tool approval allow-all state into status line', () => {
  const context = createContext();
  const toolApproval = new ToolApprovalPrompt(() => {});

  assert.equal(context.createRenderState({ toolApproval }).statusLine.allowAllTools, undefined);
  assert.equal(toolApproval.toggleAllowAllForSession(), true);
  assert.equal(context.createRenderState({ toolApproval }).statusLine.allowAllTools, true);
  assert.equal(toolApproval.toggleAllowAllForSession(), false);
  assert.equal(context.createRenderState({ toolApproval }).statusLine.allowAllTools, undefined);
});

test('AppContext snapshots app settings into render state and agent sessions', () => {
  const context = createContext({
    appSettings: {
      agentInstructionFileName: 'AGENTS.md',
      autoCompressImages: false,
      compactionThresholdRatio: 0.65,
      defaultInteractionMode: 'plan',
      historyRenderLineLimit: 500,
      mouseInteractionEnabled: true,
      skillCatalogContextRatio: 0.04,
      showReasoningSummary: false,
      slashSuggestionMaxVisible: 3,
      toolApprovalMode: 'auto',
      toolApprovalModelProfileId: 'reviewer'
    }
  });

  assert.deepEqual(context.createRenderState().renderPreferences, {
    historyRenderLineLimit: 500,
    showReasoningSummary: false,
    slashSuggestionMaxVisible: 3,
    statusLineSegments: {approval: true, contextUsage: true, dir: true, effort: true, model: true, rate: true, title: true}
  });
  assert.equal(context.getAgentSession().compactionThresholdRatio, 0.65);
  assert.equal(context.getAgentSession().skillCatalogContextRatio, 0.04);
  assert.equal(context.getInteractionMode(), 'plan');
  assert.equal(context.getAutoCompressImages(), false);
  assert.equal(context.isMouseInteractionEnabled(), true);
  assert.deepEqual(context.getToolApprovalSettings(), {mode: 'auto', modelProfileId: 'reviewer'});
});

test('AppContext refreshes external app settings and classifies redraw impact', () => {
  const originalHomedir = os.homedir;
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-app-settings-'));
  os.homedir = () => homeDir;

  try {
    fs.mkdirSync(path.join(homeDir, '.echo'), {recursive: true});
    const configPath = path.join(homeDir, '.echo', 'config.json');
    fs.writeFileSync(configPath, '{}');
    const userConfigContext = new UserConfigContext();
    const context = createContext({userConfigContext});
    context.setContextUsage({usedTokens: 100, contextWindow: 1000, source: 'provider'});
    fs.writeFileSync(configPath, JSON.stringify({
      compaction: {thresholdRatio: 0.65},
      instructions: {fileName: 'CLAUDE.md'},
      skills: {catalogContextRatio: 0.07},
      tools: {readFiles: {autoCompressImages: false}},
      ui: {defaultInteractionMode: 'plan', mouseInteractionEnabled: true, showReasoningSummary: false, slashSuggestionMaxVisible: 4}
    }));
    const result = context.applyAppSettingsSnapshot(userConfigContext.refresh().snapshot);

    assert.deepEqual(result, {
      agentInstructionFileChanged: true,
      historyRenderLineLimitChanged: false,
      reasoningVisibilityChanged: true,
      skillCatalogContextRatioChanged: true,
      slashSuggestionLimitChanged: true,
      mouseInteractionChanged: true,
      statusLineSegmentsChanged: false,
      toolApprovalChanged: false
    });
    assert.equal(context.getAgentSession().compactionThresholdRatio, 0.65);
    assert.equal(context.getAgentSession().skillCatalogContextRatio, 0.07);
    assert.equal(context.getInteractionMode(), 'normal');
    assert.equal(context.getAutoCompressImages(), false);
    assert.equal(context.isMouseInteractionEnabled(), true);
    assert.equal(context.getContextUsage(), null);
    assert.deepEqual(context.createRenderState().renderPreferences, {
      historyRenderLineLimit: 1000,
      showReasoningSummary: false,
      slashSuggestionMaxVisible: 4,
      statusLineSegments: {approval: true, contextUsage: true, dir: true, effort: true, model: true, rate: true, title: true}
    });
  } finally {
    os.homedir = originalHomedir;
    fs.rmSync(homeDir, {recursive: true, force: true});
  }
});

test('AppContext refreshes image compression without clearing context usage or requesting redraw', () => {
  const originalHomedir = os.homedir;
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-image-settings-'));
  os.homedir = () => homeDir;

  try {
    fs.mkdirSync(path.join(homeDir, '.echo'), {recursive: true});
    const configPath = path.join(homeDir, '.echo', 'config.json');
    fs.writeFileSync(configPath, '{}');
    const userConfigContext = new UserConfigContext();
    const context = createContext({userConfigContext});
    const usage = {usedTokens: 100, contextWindow: 1000, source: 'provider'};
    context.setContextUsage(usage);
    fs.writeFileSync(configPath, JSON.stringify({
      tools: {readFiles: {autoCompressImages: false}}
    }));

    assert.deepEqual(context.applyAppSettingsSnapshot(userConfigContext.refresh().snapshot), {
      agentInstructionFileChanged: false,
      historyRenderLineLimitChanged: false,
      reasoningVisibilityChanged: false,
      skillCatalogContextRatioChanged: false,
      slashSuggestionLimitChanged: false,
      mouseInteractionChanged: false,
      statusLineSegmentsChanged: false,
      toolApprovalChanged: false
    });
    assert.equal(context.getAutoCompressImages(), false);
    assert.equal(context.getContextUsage().usedTokens, usage.usedTokens);
    assert.equal(context.getContextUsage().contextWindow, usage.contextWindow);
    assert.equal(context.getContextUsage().source, usage.source);
  } finally {
    os.homedir = originalHomedir;
    fs.rmSync(homeDir, {recursive: true, force: true});
  }
});

test('AppContext budget snapshots change display only and preserve active session boundaries without hot-path reads', async () => {
  let root = {ui: {historyRenderLineLimit: 1000}};
  let configReads = 0;
  const userConfigContext = new UserConfigContext({readFile() {
    configReads += 1;
    return JSON.stringify(root);
  }});
  const transcriptStore = createFakeTranscriptStore();
  const context = createContext({userConfigContext, transcriptStore});
  context.transcriptContext.appendRecord({role: 'user', text: 'archived request'});
  context.transcriptContext.applyCompaction({summaryText: 'archived summary', activeStartIndex: 1, createdAt: '2026-05-19T00:00:00.000Z'});
  context.beginChangeCheckpoint();
  context.beginUserTurn('active request');
  context.composerContext.recordInput(composerOps.captureSnapshot(composerOps.createComposer('active request')));
  context.composerContext.setText('unsent draft');
  context.transcriptContext.updateTodoState({items: [{id: 'todo_1', text: 'keep task', status: 'open'}], updatedAt: '2026-05-19T00:00:01.000Z'});
  const turn = context.beginAssistantTurn();
  context.turnContext.setStreamingPending('in-flight answer');
  context.setContextUsage({usedTokens: 1200, contextWindow: 128000, source: 'provider'});

  const {userConfigSnapshot: _snapshot, ...sessionBefore} = context.getAgentSession();
  const recordsBefore = context.transcriptContext.getResidentRecords();
  const recordsCopy = structuredClone(recordsBefore);
  const usageBefore = context.getContextUsage();
  const journalBefore = structuredClone(transcriptStore.operations);
  const checkpointBefore = context.changeHistoryContext.getSummary();
  const countBefore = context.transcriptContext.getRecordCount();
  const sessionId = context.transcriptContext.getCurrentSessionId();
  const loadReadOnly = transcriptStore.loadSessionReadOnly;
  transcriptStore.loadSessionReadOnly = () => { throw new Error('display must not reload archived history'); };

  try {
    for (const limit of [500, 0, 2000, 1000]) {
      root = {ui: {historyRenderLineLimit: limit}};
      const refresh = userConfigContext.refresh();
      const readsAfterRefresh = configReads;
      assert.deepEqual(context.applyAppSettingsSnapshot(refresh.snapshot), {
        agentInstructionFileChanged: false,
        historyRenderLineLimitChanged: true,
        reasoningVisibilityChanged: false,
        skillCatalogContextRatioChanged: false,
        slashSuggestionLimitChanged: false,
        mouseInteractionChanged: false,
        statusLineSegmentsChanged: false,
        toolApprovalChanged: false
      });
      for (let tick = 0; tick < 3; tick += 1) {
        const state = context.createRenderState();
        assert.equal(state.renderPreferences.historyRenderLineLimit, limit);
        assert.deepEqual(state.pending, {kind: 'streaming', text: 'in-flight answer'});
        const {userConfigSnapshot, ...session} = context.getAgentSession();
        assert.equal(userConfigSnapshot.revision, refresh.snapshot.revision);
        assert.deepEqual(session, sessionBefore);
      }
      assert.equal(configReads, readsAfterRefresh);
      assert.strictEqual(context.transcriptContext.getResidentRecords(), recordsBefore);
      assert.deepEqual(recordsBefore, recordsCopy);
      assert.equal(context.transcriptContext.baseRecordIndex, 1);
      assert.equal(context.transcriptContext.getRecordCount(), countBefore);
      assert.equal(context.transcriptContext.getCurrentSessionId(), sessionId);
      assert.deepEqual(context.getContextUsage(), usageBefore);
      assert.deepEqual(context.composerContext.getInputHistory(), ['active request']);
      assert.equal(context.composerContext.getText(), 'unsent draft');
      assert.equal(turn.abortSignal.aborted, false);
      assert.deepEqual(context.changeHistoryContext.getSummary(), checkpointBefore);
      assert.deepEqual(transcriptStore.operations, journalBefore);
    }
  } finally {
    transcriptStore.loadSessionReadOnly = loadReadOnly;
    userConfigContext.close();
  }

  assert.equal(context.transcriptContext.getCompleteRecords()[0].text, 'archived request');
  context.turnContext.finishAssistantTurn('finished answer');
  context.finalizeChangeCheckpoint();
  const completeBeforeFork = context.transcriptContext.getCompleteRecords();
  const fork = context.forkTranscriptSession();
  assert.equal(fork.ok, true);
  assert.deepEqual(transcriptStore.loadSession('/tmp/echo_tui', fork.sessionId).session.records, completeBeforeFork);
  assert.equal((await context.executeUndo()).ok, true);
  assert.deepEqual(context.transcriptContext.getCompleteRecords().map((record) => record.role), ['user', 'compaction_notice']);
  assert.equal(context.transcriptContext.getRecordCount(), 2);
});

test('AppContext compares normalized budgets and does not classify invalid same-value snapshots as display changes', () => {
  let root = {ui: {historyRenderLineLimit: 1000, slashSuggestionMaxVisible: 4}};
  const userConfigContext = new UserConfigContext({readFile: () => JSON.stringify(root)});
  const context = createContext({userConfigContext});
  try {
    for (const invalid of ['1000', 750, -1, 1.5, null, undefined]) {
      root = {ui: {historyRenderLineLimit: invalid, slashSuggestionMaxVisible: 4}};
      const refresh = userConfigContext.refresh();
      assert.equal(refresh.domains.appSettings, false);
      const result = context.applyAppSettingsSnapshot(refresh.snapshot);
      assert.equal(result.historyRenderLineLimitChanged, false);
      assert.equal(Object.values(result).some(Boolean), false);
      assert.deepEqual(context.createRenderState().renderPreferences, {
        historyRenderLineLimit: 1000, showReasoningSummary: true, slashSuggestionMaxVisible: 4,
        statusLineSegments: {approval: true, contextUsage: true, dir: true, effort: true, model: true, rate: true, title: true}
      });
    }
    root = {ui: {historyRenderLineLimit: 0, slashSuggestionMaxVisible: 4}};
    assert.equal(context.applyAppSettingsSnapshot(userConfigContext.refresh().snapshot).historyRenderLineLimitChanged, true);
    assert.equal(context.createRenderState().renderPreferences.historyRenderLineLimit, 0);
    assert.equal(context.applyAppSettingsSnapshot(userConfigContext.capture()).historyRenderLineLimitChanged, false);
    root.ui.historyRenderLineLimit = '0';
    assert.equal(context.applyAppSettingsSnapshot(userConfigContext.refresh().snapshot).historyRenderLineLimitChanged, true);
    assert.equal(context.createRenderState().renderPreferences.historyRenderLineLimit, 1000);
  } finally {
    userConfigContext.close();
  }
});

test('AppContext status line shows plan mode without exit hint', () => {
  const context = createContext();

  assert.equal(context.getInteractionMode(), 'normal');
  context.setInteractionMode('plan');

  const renderState = context.createRenderState();

  assert.equal(renderState.statusLine.mode, 'plan');
  assert.equal(renderState.statusLine.keyHint, undefined);
  assert.equal(context.getAgentSession().interactionMode, 'plan');
});

test('AppContext keeps plan status line mode while reasoning streams', () => {
  const context = createContext();

  context.setInteractionMode('plan');
  context.turnContext.setReasoningStreamingPending('thinking');

  const renderState = context.createRenderState();

  assert.equal(renderState.statusLine.mode, 'plan');
  assert.deepEqual(renderState.pending, {kind: 'reasoning_streaming', text: 'thinking'});
});

test('TurnContext finalizes reasoning without clearing assistant streaming draft', () => {
  const context = createContext();

  context.turnContext.setReasoningStreamingPending('thinking');
  assert.deepEqual(context.turnContext.getPending(), {kind: 'reasoning_streaming', text: 'thinking'});
  const completedRecord = context.turnContext.finalizeReasoning('thinking');
  assert.equal(completedRecord.role, 'reasoning_summary');
  assert.equal(context.turnContext.getPending(), null);

  context.turnContext.setStreamingPending('draft');
  context.turnContext.setReasoningStreamingPending('fallback reasoning');
  const fallbackRecord = context.turnContext.finalizeReasoning('fallback reasoning');
  assert.equal(fallbackRecord.role, 'reasoning_summary');
  assert.deepEqual(context.turnContext.getPending(), {kind: 'streaming', text: 'draft'});
});

test('TurnContext keeps only the latest assistant and reasoning drafts', () => {
  const context = createContext();

  context.turnContext.setReasoningStreamingPending('thinking');
  assert.deepEqual(context.turnContext.getPending(), {kind: 'reasoning_streaming', text: 'thinking'});

  context.turnContext.setStreamingPending('alpha\n\nbeta');
  assert.deepEqual(context.turnContext.getPending(), {
    kind: 'streaming',
    text: 'alpha\n\nbeta',
    reasoningText: 'thinking'
  });
});

test('TurnContext accumulates shell output for the app activity clock', () => {
  const context = createContext();

  context.turnContext.beginShellCommand('printf ab', true);
  assert.deepEqual(context.turnContext.getPending(), {kind: 'shell_output', commandLine: '$ printf ab', output: ''});
  context.turnContext.startSpinner('working');
  context.turnContext.appendShellOutputPending({stream: 'stdout', chunk: 'a'});
  context.turnContext.appendShellOutputPending({stream: 'stdout', chunk: 'b'});

  assert.equal(context.turnContext.hasTimedActivity(), true);
  assert.deepEqual(context.createRenderState().pending, {kind: 'shell_output', commandLine: '$ printf ab', output: 'ab'});
  context.turnContext.stopSpinner();
  assert.equal(context.turnContext.hasTimedActivity(), false);
});

test('TurnContext marks shell-local commands as local-only in pending state', () => {
  const context = createContext();

  context.setInteractionMode('shell-local');
  context.turnContext.beginShellCommand('env', false);

  assert.deepEqual(context.turnContext.getPending(), {kind: 'shell_output', commandLine: '$ env [local]', output: ''});

  // pending 携带的 commandLine 就是运行期 echo 文本；必须与最终 record 首行逐字节一致。
  const pending = context.turnContext.getPending();
  assert.equal(pending.commandLine, '$ env [local]');

  const record = context.turnContext.finishShellCommand({
    command: 'env',
    durationMs: 1,
    exitCode: 0,
    output: '',
    stderr: '',
    stdout: '',
    timedOut: false,
    truncated: false
  }, false);
  assert.equal(record.text.split('\n')[0], pending.commandLine);
});

test('AppContext keeps plan status line mode while waiting for first assistant token', () => {
  const context = createContext();

  context.setInteractionMode('plan');
  context.beginUserTurn('plan');
  context.beginAssistantTurn();
  context.turnContext.enterSpinnerState('thinking');

  const renderState = context.createRenderState();

  assert.equal(renderState.statusLine.mode, 'plan');
  assert.equal(renderState.statusLine.keyHint, 'Esc 中断');
  assert.equal(renderState.statusLine.activity.kind, 'thinking');
  assert.equal(renderState.pending.kind, 'thinking');
});

test('AppContext status line shows Esc interrupt throughout an active assistant turn', () => {
  const context = createContext();

  context.beginUserTurn('work');
  context.beginAssistantTurn();

  assert.equal(context.createRenderState().statusLine.keyHint, 'Esc 中断');

  context.turnContext.enterSpinnerState('thinking');
  assert.equal(context.createRenderState().statusLine.keyHint, 'Esc 中断');

  context.turnContext.setStreamingPending('draft');
  assert.equal(context.createRenderState().statusLine.keyHint, 'Esc 中断');

  context.turnContext.setToolCallPending({callId: 'call-1', toolName: 'run_bash_command', argumentsText: '{"command":"pwd"}'});
  assert.equal(context.createRenderState().statusLine.keyHint, 'Esc 中断');

  context.turnContext.finishAssistantTurn('done');
  assert.equal(context.createRenderState().statusLine.keyHint, undefined);
});

test('TurnContext keeps multiple pending tool calls ordered and matches results by call id', () => {
  const context = createContext();
  const first = {callId: 'call-1', toolName: 'grep', argumentsText: '{"pattern":"one"}'};
  const second = {callId: 'call-2', toolName: 'glob', argumentsText: '{"pattern":"two"}'};

  context.beginUserTurn('inspect');
  context.beginAssistantTurn();
  context.turnContext.setToolCallPending(first);
  assert.deepEqual(context.turnContext.getPending(), {
    kind: 'tool_call',
    toolName: first.toolName,
    argumentsText: first.argumentsText
  });

  context.turnContext.setToolCallPending(second);
  assert.deepEqual(context.turnContext.getPending(), {
    kind: 'tool_calls',
    calls: [first, second]
  });
  const secondRecords = context.turnContext.appendPendingToolResult({
    callId: 'call-2', toolName: 'glob', ok: true, text: 'two', details: {kind: 'generic'}
  });
  assert.deepEqual(secondRecords.map((record) => [record.role, record.toolCallId]), [
    ['tool_call', 'call-2'], ['tool_result', 'call-2']
  ]);
  assert.deepEqual(context.turnContext.getPending(), {
    kind: 'tool_call',
    toolName: first.toolName,
    argumentsText: first.argumentsText
  });

  const firstRecords = context.turnContext.appendPendingToolResult({
    callId: 'call-1', toolName: 'grep', ok: false, text: 'failed', details: {kind: 'generic'}
  });
  assert.deepEqual(firstRecords.map((record) => [record.role, record.toolCallId]), [
    ['tool_call', 'call-1'], ['tool_result', 'call-1']
  ]);
  assert.equal(context.turnContext.getPending(), null);
});

test('AppContext does not advertise Esc interrupt for manual compaction without an active assistant turn', () => {
  const context = createContext();

  context.turnContext.beginManualCompaction();
  context.turnContext.enterSpinnerState('working');

  assert.equal(context.createRenderState().statusLine.keyHint, undefined);
});

test('AppContext status line shows Esc interrupt while a shell command is running', () => {
  const context = createContext();

  context.setInteractionMode('shell');
  context.turnContext.beginShellCommand('npm test', true);

  assert.equal(context.createRenderState().statusLine.keyHint, 'Esc 中断');
});

test('AppContext cycles through four interaction modes', () => {
  const context = createContext();

  assert.equal(context.cycleInteractionMode(), 'plan');
  assert.equal(context.createRenderState().statusLine.mode, 'plan');
  assert.equal(context.cycleInteractionMode(), 'shell');
  assert.equal(context.createRenderState().statusLine.mode, 'shell');
  assert.equal(context.getAgentSession().interactionMode, 'shell');
  assert.equal(context.cycleInteractionMode(), 'shell-local');
  assert.equal(context.createRenderState().statusLine.mode, 'shell-local');
  assert.equal(context.getAgentSession().interactionMode, 'shell-local');
  assert.equal(context.cycleInteractionMode(), 'normal');
  assert.equal(context.createRenderState().statusLine.mode, 'idle');
});

test('AppContext injects only effective model-visible mode transitions and ignores shell commands', () => {
  const context = createContext();

  context.setInteractionMode('plan');
  context.setInteractionMode('shell');
  context.setInteractionMode('normal');
  const unchanged = context.beginUserTurn('normal request');
  context.turnContext.finishAssistantTurn('done');

  assert.equal(unchanged.text, 'normal request');
  assert.equal(unchanged.metadata?.modeTransition, undefined);

  context.setInteractionMode('plan');
  const enteringPlan = context.beginUserTurn('inspect only');
  context.turnContext.finishAssistantTurn('planned');

  assert.deepEqual(enteringPlan.metadata?.modeTransition, {from: 'normal', to: 'plan'});

  context.setInteractionMode('shell');
  context.turnContext.beginShellCommand('pwd', true);
  context.turnContext.finishShellCommand({
    command: 'pwd',
    durationMs: 1,
    exitCode: 0,
    output: '/tmp/echo_tui\n',
    stderr: '',
    stdout: '/tmp/echo_tui\n',
    timedOut: false,
    truncated: false
  }, true);
  context.setInteractionMode('normal');
  const leavingPlan = context.beginUserTurn('implement now');

  assert.deepEqual(leavingPlan.metadata?.modeTransition, {from: 'plan', to: 'normal'});
  assert.match(leavingPlan.text, /Previous Plan Mode restrictions no longer apply/);
});

test('TurnContext persists shell offloading marker before the bounded terminal tail', () => {
  const context = createContext();
  const offloadFilePath = '/tmp/echo-tool-results/full.txt';

  context.turnContext.beginShellCommand('printf output', true);
  const record = context.turnContext.finishShellCommand({
    command: 'printf output',
    durationMs: 2,
    exitCode: 0,
    offloadFilePath,
    output: 'tail output',
    stderr: '',
    stdout: 'tail output',
    timedOut: false,
    truncated: true
  }, true);

  assert.equal(record.output, `[tool result truncated: ${offloadFilePath}]\n\ntail output`);
  assert.match(record.text, /^\$ printf output\n\n\[tool result truncated: \/tmp\/echo-tool-results\/full\.txt\]\n\ntail output$/);
  assert.doesNotMatch(record.text, /\[output truncated\]/);
});

test('AppContext preserves display text without owning composer history for mode transition messages', () => {
  const context = createContext();
  context.setInteractionMode('plan');

  const record = context.beginUserTurn('expanded image request', {
    displayText: '@image.png'
  });

  assert.match(record.text, /\[User Request\]\nexpanded image request$/);
  assert.equal(record.displayText, '@image.png');
  assert.deepEqual(context.composerContext.getInputHistory(), []);
});

test('AppContext rebuilds model-visible mode after resume and clear', () => {
  const transcriptStore = createFakeTranscriptStore([{
    sessionId: 'plan-session',
    cwd: '/tmp/echo_tui',
    createdAt: '2026-05-19T00:00:00.000Z',
    updatedAt: '2026-05-19T00:00:00.000Z',
    records: [
      {role: 'user', text: 'plan request', metadata: {interactionMode: 'plan'}},
      {role: 'assistant', text: 'plan response'}
    ]
  }]);
  const context = createContext({transcriptStore});

  assert.ok(context.loadTranscriptSession('plan-session'));
  context.setInteractionMode('normal');
  const afterResume = context.beginUserTurn('implement after resume');
  context.turnContext.finishAssistantTurn('done');

  assert.deepEqual(afterResume.metadata?.modeTransition, {from: 'plan', to: 'normal'});

  context.setInteractionMode('plan');
  context.clearTranscriptRecords();
  const afterClear = context.beginUserTurn('new plan context');

  assert.deepEqual(afterClear.metadata?.modeTransition, {from: 'normal', to: 'plan'});
});

test('AppContext rebuilds model-visible mode after undo truncates a transition', async () => {
  const transcriptStore = createFakeTranscriptStore([{
    sessionId: 'undo-mode-session',
    cwd: '/tmp/echo_tui',
    createdAt: '2026-05-19T00:00:00.000Z',
    updatedAt: '2026-05-19T00:00:00.000Z',
    records: [
      {role: 'user', text: 'normal request', metadata: {interactionMode: 'normal'}},
      {role: 'assistant', text: 'normal response'},
      {role: 'user', text: 'plan request', metadata: {interactionMode: 'plan', modeTransition: {from: 'normal', to: 'plan'}}},
      {role: 'assistant', text: 'plan response'}
    ],
    changeHistory: [{
      id: 'mode-checkpoint',
      createdAt: '2026-05-19T00:00:01.000Z',
      cwd: '/tmp/echo_tui',
      transcriptStartIndex: 2,
      status: 'ready',
      files: []
    }]
  }]);
  const context = createContext({transcriptStore});

  assert.ok(context.loadTranscriptSession('undo-mode-session'));
  context.setInteractionMode('plan');
  assert.equal((await context.executeUndo()).ok, true);
  const afterUndo = context.beginUserTurn('plan again');

  assert.deepEqual(afterUndo.metadata?.modeTransition, {from: 'normal', to: 'plan'});
});

test('AppContext stores transient context usage in render state without persistence', () => {
  const transcriptStore = createFakeTranscriptStore();
  const context = createContext({ transcriptStore });

  assert.equal(context.createRenderState().statusLine.contextUsage, undefined);

  context.setContextUsage({ usedTokens: 1200, contextWindow: 128000, source: 'provider' });

  assert.deepEqual(context.createRenderState().statusLine.contextUsage, {
    usedTokens: 1200,
    contextWindow: 128000,
    source: 'provider'
  });

  context.transcriptContext.appendRecord({ role: 'user', text: 'hello' });
  assert.equal(transcriptStore.saveCalls[0].contextUsage, undefined);
  assert.equal(transcriptStore.saveCalls[0].records[0].contextUsage, undefined);

  context.clearContextUsage();
  assert.equal(context.createRenderState().statusLine.contextUsage, undefined);
});

test('AppContext clears context usage when transcript is cleared or resumed', () => {
  const transcriptStore = createFakeTranscriptStore([
    {
      sessionId: 'session-1',
      cwd: '/tmp/echo_tui',
      createdAt: '2026-05-19T00:00:00.000Z',
      updatedAt: '2026-05-19T00:00:00.000Z',
      records: [{ role: 'user', text: 'resume me' }]
    }
  ]);
  const context = createContext({ transcriptStore });

  context.setContextUsage({ usedTokens: 1200, contextWindow: 128000, source: 'provider' });
  context.clearTranscriptRecords();
  context.clearContextUsage();
  assert.equal(context.createRenderState().statusLine.contextUsage, undefined);

  context.setContextUsage({ usedTokens: 2400, contextWindow: 128000, source: 'provider' });
  assert.ok(context.loadTranscriptSession('session-1'));
  context.clearContextUsage();
  assert.equal(context.createRenderState().statusLine.contextUsage, undefined);
});

test('AppContext persists, resumes, clears, and snapshots todo state', () => {
  const transcriptStore = createFakeTranscriptStore([
    {
      sessionId: 'session-1',
      cwd: '/tmp/echo_tui',
      createdAt: '2026-05-19T00:00:00.000Z',
      updatedAt: '2026-05-19T00:00:00.000Z',
      records: [{ role: 'user', text: 'resume me' }],
      todoState: {
        updatedAt: '2026-05-19T00:00:01.000Z',
        items: [{id: 'todo_1', text: 'resume todo', status: 'open'}]
      }
    }
  ]);
  const context = createContext({ transcriptStore });

  assert.ok(context.loadTranscriptSession('session-1'));
  assert.deepEqual(context.getAgentSession().todoState, {
    updatedAt: '2026-05-19T00:00:01.000Z',
    items: [{id: 'todo_1', text: 'resume todo', status: 'open'}]
  });

  context.transcriptContext.updateTodoState({
    updatedAt: '2026-05-19T00:00:02.000Z',
    items: [{id: 'todo_2', text: 'new todo', status: 'open'}]
  });

  assert.deepEqual(transcriptStore.saveCalls.at(-1).todoState, {
    updatedAt: '2026-05-19T00:00:02.000Z',
    items: [{id: 'todo_2', text: 'new todo', status: 'open'}]
  });

  const snapshot = context.getAgentSession().todoState;
  snapshot.items[0].text = 'mutated outside';
  assert.equal(context.getAgentSession().todoState.items[0].text, 'new todo');

  context.clearTranscriptRecords();

  assert.deepEqual(context.getAgentSession().todoState, {items: [], updatedAt: ''});
});

test('AppContext includes TUI theme in render state', () => {
  const customTheme = createTuiTheme({
    footer: {
      colors: {
        accentStrong: [1, 2, 3]
      }
    }
  });
  const defaultContext = createContext();
  const customContext = createContext({theme: customTheme});

  assert.deepEqual(defaultContext.createRenderState().theme, DEFAULT_TUI_THEME);
  assert.deepEqual(customContext.createRenderState().theme, customTheme);
});

test('AppContext updates runtime TUI theme for future render state', () => {
  const context = createContext();
  const nextTheme = createTuiTheme({
    footer: {
      colors: {
        accentStrong: [9, 8, 7]
      }
    }
  });

  context.setTheme(nextTheme);

  assert.deepEqual(context.theme, nextTheme);
  assert.deepEqual(context.renderContext.theme, nextTheme);
  assert.deepEqual(context.createRenderState().theme, nextTheme);
});

test('ModelContext reads model info from the default config path', () => {
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'default',
      providers: {
        default: { preset: 'openai-responses-api', apiKey: 'sk-test-key' }
      },
      models: [
        { id: 'default', provider: 'default', model: 'gpt-from-model-context' }
      ]
    }
  }, () => {
    const context = createModelContext();

    assert.deepEqual(context.createModelCommandInfo(), {
      models: [
        { id: 'default', model: 'gpt-from-model-context', provider: 'default' }
      ],
      selectedIndex: 0
    });
  });
});

test('ModelContext reads selectable model profiles and current selection', () => {
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'deep',
      providers: {
        default: { preset: 'openai-responses-api', apiKey: 'sk-test-key' }
      },
      models: [
        { id: 'fast', provider: 'default', model: 'gpt-fast' },
        { id: 'deep', provider: 'default', model: 'gpt-deep' }
      ]
    }
  }, () => {
    const context = createModelContext();

    assert.deepEqual(context.createModelCommandInfo(), {
      models: [
        { id: 'fast', model: 'gpt-fast', provider: 'default' },
        { id: 'deep', model: 'gpt-deep', provider: 'default' }
      ],
      selectedIndex: 1
    });
  });
});

test('ModelContext reads provider-backed model profiles and current selection', () => {
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'deep',
      providers: {
        example: { preset: 'openai-responses-api', apiKey: 'example-api-key', baseURL: 'https://provider.example/v1' },
        openai: { preset: 'openai-responses-api', apiKey: 'openai-api-key' }
      },
      models: [
        { id: 'fast', provider: 'example', model: 'example-fast' },
        { id: 'deep', provider: 'openai', model: 'gpt-4.1', reasoning: { effort: 'high' } }
      ]
    }
  }, () => {
    const context = createModelContext();

    assert.deepEqual(context.createModelCommandInfo(), {
      models: [
        { id: 'fast', model: 'example-fast', provider: 'example' },
        { id: 'deep', model: 'gpt-4.1', provider: 'openai', reasoningEffort: 'high' }
      ],
      selectedIndex: 1
    });

    assert.deepEqual(context.createEffortCommandInfo(), {
      currentModelLabel: 'gpt-4.1',
      efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      selectedIndex: 3
    });
  });
});

test('ModelContext exposes only models backed by known presets and falls back from stale session selection', () => {
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'legacy-model',
      providers: {
        legacy: {preset: 'future-provider-preset', apiKey: 'legacy-api-key'},
        openai: {preset: 'openai-responses-api', apiKey: 'openai-api-key'}
      },
      models: [
        {id: 'legacy-model', provider: 'legacy', model: 'future-model'},
        {id: 'current-model', provider: 'openai', model: 'gpt-4.1'}
      ]
    }
  }, () => {
    const settingsStore = createFakeSessionModelSettingsStore([{
      schemaVersion: 1,
      sessionId: 'session-stale',
      modelProfileId: 'legacy-model',
      updatedAt: '2026-05-19T00:00:00.000Z'
    }]);
    const context = createModelContext({settingsStore});

    context.restoreSession('session-stale');

    assert.deepEqual(context.createModelCommandInfo(), {
      models: [
        {id: 'current-model', model: 'gpt-4.1', provider: 'openai'}
      ],
      selectedIndex: 0
    });
    assert.equal(context.getStatusLineModelState().modelLabel, 'gpt-4.1');
    assert.deepEqual(context.createStatusInfo(), {
      agentType: 'openai',
      model: 'gpt-4.1',
      provider: 'openai'
    });
  });
});

test('ModelContext defaults /effort selection to medium when profile has no effort', () => {
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'fast',
      providers: {
        default: { preset: 'openai-responses-api', apiKey: 'sk-test-key' }
      },
      models: [
        { id: 'fast', provider: 'default', model: 'gpt-fast' }
      ]
    }
  }, () => {
    const context = createModelContext();

    assert.deepEqual(context.createEffortCommandInfo(), {
      currentModelLabel: 'gpt-fast',
      efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      selectedIndex: 2
    });
  });
});

test('ModelContext changes the session model without rewriting global config', () => {
  const config = {
    unrelated: true,
    llm: {
      selectedModel: 'fast',
      custom: { keep: true },
      providers: {
        default: { preset: 'openai-responses-api', apiKey: 'sk-test-key' }
      },
      models: [
        { id: 'fast', provider: 'default', model: 'gpt-fast' },
        { id: 'deep', provider: 'default', model: 'gpt-deep' }
      ]
    }
  };

  withTemporaryModelConfig(config, ({readConfig}) => {
    const context = createModelContext();

    assert.deepEqual(context.selectModel('deep'), {ok: true});
    assert.deepEqual(readConfig(), config);
    assert.deepEqual(context.getAgentSelection(), {modelProfileId: 'deep'});
  });
});

test('ModelContext merges skill fields over session settings and ignores stale skill profiles', () => {
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'fast',
      providers: {
        default: {preset: 'openai-responses-api', apiKey: 'sk-test-key'}
      },
      models: [
        {id: 'fast', provider: 'default', model: 'gpt-fast'},
        {id: 'deep', provider: 'default', model: 'gpt-deep'}
      ]
    }
  }, () => {
    const context = createModelContext();
    assert.deepEqual(context.selectModelAndEffort('deep', 'high'), {ok: true, modelChanged: true});

    assert.deepEqual(context.resolveAgentSelection(), {
      modelProfileId: 'deep',
      reasoningEffortOverride: 'high'
    });
    assert.deepEqual(context.resolveAgentSelection({modelProfileIdOverride: 'fast'}), {
      modelProfileId: 'fast',
      reasoningEffortOverride: 'high'
    });
    assert.deepEqual(context.resolveAgentSelection({reasoningEffortOverride: 'none'}), {
      modelProfileId: 'deep',
      reasoningEffortOverride: 'none'
    });
    assert.deepEqual(context.resolveAgentSelection({modelProfileIdOverride: 'deleted'}), {
      modelProfileId: 'deep',
      reasoningEffortOverride: 'high'
    });
  });
});

test('ModelContext refreshes cached status-line label after model selection succeeds', () => {
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'fast',
      providers: {
        default: { preset: 'openai-responses-api', apiKey: 'sk-test-key' }
      },
      models: [
        { id: 'fast', provider: 'default', model: 'gpt-fast' },
        { id: 'deep', provider: 'default', model: 'gpt-deep', reasoning: {effort: 'high'} }
      ]
    }
  }, () => {
    const appContext = createContext();

    assert.equal(appContext.createRenderState().statusLine.model.label, 'gpt-fast');
    assert.equal(appContext.createRenderState().statusLine.model.effort, undefined);

    assert.deepEqual(appContext.modelContext.selectModel('deep'), {ok: true});

    assert.equal(appContext.createRenderState().statusLine.model.label, 'gpt-deep');
    assert.equal(appContext.createRenderState().statusLine.model.effort, 'high');
  });
});

test('AppContext keeps the current session model when the global default changes', () => {
  const config = {
    llm: {
      selectedModel: 'fast',
      providers: {
        default: {preset: 'openai-responses-api', apiKey: 'sk-test-key'}
      },
      models: [
        {id: 'fast', provider: 'default', model: 'gpt-fast'},
        {id: 'deep', provider: 'default', model: 'gpt-deep', reasoning: {effort: 'high'}}
      ]
    }
  };

  withTemporaryModelConfig(config, ({configPath}) => {
    const userConfigContext = new UserConfigContext();
    const context = createContext({userConfigContext});
    context.setContextUsage({usedTokens: 120, contextWindow: 1000, source: 'provider'});
    config.llm.selectedModel = 'deep';
    fs.writeFileSync(configPath, JSON.stringify(config), 'utf8');

    assert.equal(context.applyModelConfigSnapshot(userConfigContext.refresh().snapshot), false);
    assert.equal(context.createRenderState().statusLine.model.label, 'gpt-fast');
    assert.equal(context.getContextUsage().usedTokens, 120);
    assert.equal(context.applyModelConfigSnapshot(userConfigContext.capture()), false);
  });
});

test('AppContext falls back and retries persistence when config removes the current session profile', () => {
  const config = {
    llm: {
      selectedModel: 'fast',
      providers: {
        default: {preset: 'openai-responses-api', apiKey: 'sk-test-key'}
      },
      models: [
        {id: 'fast', provider: 'default', model: 'gpt-fast'},
        {id: 'deep', provider: 'default', model: 'gpt-deep'}
      ]
    }
  };

  withTemporaryModelConfig(config, ({configPath}) => {
    const userConfigContext = new UserConfigContext();
    const settingsStore = createFakeSessionModelSettingsStore();
    const context = createContext({sessionModelSettingsStore: settingsStore, userConfigContext});
    assert.deepEqual(context.modelContext.selectModelAndEffort('deep', 'high'), {ok: true, modelChanged: true});
    context.beginUserTurn('bind session');
    context.turnContext.finishAssistantTurn('bound');
    const sessionId = context.transcriptContext.getCurrentSessionId();
    context.setContextUsage({usedTokens: 120, contextWindow: 1000, source: 'provider'});

    config.llm.models = [config.llm.models[0]];
    fs.writeFileSync(configPath, JSON.stringify(config), 'utf8');

    assert.equal(context.applyModelConfigSnapshot(userConfigContext.refresh().snapshot), true);
    assert.deepEqual(context.modelContext.getAgentSelection(), {modelProfileId: 'fast'});
    assert.equal(context.createRenderState().statusLine.model.label, 'gpt-fast');
    assert.equal(context.getContextUsage(), null);
    assert.equal(settingsStore.settings.get(sessionId).modelProfileId, 'deep');
    context.turnContext.finishAssistantTurn('fallback reply');
    context.beginUserTurn('persist fallback');
    assert.equal(settingsStore.settings.get(sessionId).modelProfileId, 'fast');
    assert.equal(settingsStore.settings.get(sessionId).reasoningEffortOverride, undefined);
  });
});

test('AppContext tunes model and effort without changing composer draft or history', () => {
  const config = {
    llm: {
      selectedModel: 'fast',
      providers: {
        openai: {preset: 'openai-responses-api', apiKey: 'openai-api-key'}
      },
      models: [
        {id: 'fast', provider: 'openai', model: 'gpt-fast'},
        {id: 'deep', provider: 'openai', model: 'gpt-deep', reasoning: {effort: 'high'}}
      ]
    }
  };

  withTemporaryModelConfig(config, ({readConfig}) => {
    const context = createContext();
    context.configureSlashSuggestions({
    commands: [{name: 'model', description: '切换模型'}],
    hasActiveCommandSession: () => false
  });
    context.composerContext.setText('/mo');
    context.composerContext.recordInput(composerOps.captureSnapshot(composerOps.createComposer('older prompt')));
    context.setContextUsage({usedTokens: 10, contextWindow: 100, source: 'provider'});
    const originalComposer = structuredClone(context.composerContext.composer);

    assert.equal(context.openModelTuning(), true);
    assert.equal(context.createRenderState().slashSuggestions, null);
    assert.deepEqual(context.composerContext.composer, originalComposer);

    assert.equal(context.handleModelTuningEvent({type: INPUT_EVENTS.MOVE_RIGHT}), true);
    assert.deepEqual(context.createRenderState().statusLine.model, {
      kind: 'tuning',
      label: 'gpt-deep',
      activeField: 'model',
      effort: 'high'
    });
    context.handleModelTuningEvent({type: INPUT_EVENTS.TAB});
    context.handleModelTuningEvent({type: INPUT_EVENTS.MOVE_RIGHT});
    context.handleModelTuningEvent({type: INPUT_EVENTS.TEXT, value: 'ignored'});
    assert.deepEqual(context.composerContext.composer, originalComposer);

    context.handleModelTuningEvent({type: INPUT_EVENTS.SUBMIT});

    assert.equal(context.modelTuningContext.isActive(), false);
    assert.equal(readConfig().llm.selectedModel, 'fast');
    assert.equal(readConfig().llm.models[1].reasoning.effort, 'high');
    assert.deepEqual(context.modelContext.getAgentSelection(), {modelProfileId: 'deep', reasoningEffortOverride: 'xhigh'});
    assert.deepEqual(context.composerContext.inputHistory, [composerOps.captureSnapshot(composerOps.createComposer('older prompt'))]);
    assert.deepEqual(context.composerContext.composer, originalComposer);
    assert.equal(context.getContextUsage(), null);
    assert.equal(context.createRenderState().statusLine.model.label, 'gpt-deep');
    assert.equal(context.createRenderState().statusLine.model.effort, 'xhigh');
    assert.ok(context.createRenderState().slashSuggestions);
  });
});

test('AppContext cancels model tuning with Esc or Ctrl+T without persisting changes', () => {
  const config = {
    llm: {
      selectedModel: 'fast',
      providers: {
        openai: {preset: 'openai-responses-api', apiKey: 'openai-api-key'}
      },
      models: [
        {id: 'fast', provider: 'openai', model: 'gpt-fast'},
        {id: 'deep', provider: 'openai', model: 'gpt-deep'}
      ]
    }
  };

  withTemporaryModelConfig(config, ({readConfig}) => {
    const context = createContext();
    context.composerContext.setText('keep me');
    context.openModelTuning();
    context.handleModelTuningEvent({type: INPUT_EVENTS.MOVE_RIGHT});
    context.handleModelTuningEvent({type: INPUT_EVENTS.ESCAPE});
    assert.equal(context.modelTuningContext.isActive(), false);
    assert.deepEqual(readConfig(), config);
    assert.equal(context.composerContext.getText(), 'keep me');

    context.openModelTuning();
    context.handleModelTuningEvent({type: INPUT_EVENTS.TOGGLE_MODEL_TUNING});
    assert.equal(context.modelTuningContext.isActive(), false);
    assert.deepEqual(readConfig(), config);
  });
});

test('AppContext blocks model tuning during bootstrap, response, and shell modes', () => {
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'fast',
      providers: {
        openai: {preset: 'openai-responses-api', apiKey: 'openai-api-key'}
      },
      models: [{id: 'fast', provider: 'openai', model: 'gpt-fast'}]
    }
  }, () => {
    const context = createContext();
    context.setMcpBootstrapStatus('initializing');
    assert.equal(context.openModelTuning(), false);

    context.setMcpBootstrapStatus('ready');
    context.setInteractionMode('shell');
    assert.equal(context.openModelTuning(), false);
    context.setInteractionMode('shell-local');
    assert.equal(context.openModelTuning(), false);

    context.setInteractionMode('plan');
    assert.equal(context.openModelTuning(), true);
    context.modelTuningContext.cancel();

    context.setInteractionMode('normal');
    context.beginUserTurn('responding');
    assert.equal(context.openModelTuning(), false);
  });
});

test('AppContext applies model tuning when sidecar persistence fails', () => {
  const fakeApiKey = 'sk-tuning-secret';
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'fast',
      providers: {
        openai: {preset: 'openai-responses-api', apiKey: fakeApiKey}
      },
      models: [
        {id: 'fast', provider: 'openai', model: 'gpt-fast'},
        {id: 'deep', provider: 'openai', model: 'gpt-deep'}
      ]
    }
  }, () => {
    const context = createContext({sessionModelSettingsStore: createFailingSessionModelSettingsStore(`cannot write ${fakeApiKey}`)});
    context.transcriptContext.appendRecord({role: 'user', text: 'existing'});
    context.composerContext.setText('draft');
    context.openModelTuning();
    context.handleModelTuningEvent({type: INPUT_EVENTS.MOVE_RIGHT});
    context.handleModelTuningEvent({type: INPUT_EVENTS.SUBMIT});
    const renderState = context.createRenderState();

    assert.equal(context.modelTuningContext.isActive(), false);
    assert.equal(renderState.statusLine.model.error, undefined);
    assert.equal(context.composerContext.getText(), 'draft');
    assert.equal(context.modelContext.getStatusLineModelState().modelLabel, 'gpt-deep');
  });
});

test('AppContext pins the active turn model while the global selection changes', () => {
  const config = {
    llm: {
      selectedModel: 'fast',
      providers: {
        default: {preset: 'openai-responses-api', apiKey: 'sk-test-key'}
      },
      models: [
        {id: 'fast', provider: 'default', model: 'gpt-fast'},
        {id: 'deep', provider: 'default', model: 'gpt-deep'}
      ]
    }
  };

  withTemporaryModelConfig(config, ({configPath}) => {
    const userConfigContext = new UserConfigContext();
    const context = createContext({userConfigContext});
    const turn = context.beginAssistantTurn();
    config.llm.selectedModel = 'deep';
    fs.writeFileSync(configPath, JSON.stringify(config), 'utf8');

    assert.equal(context.applyModelConfigSnapshot(userConfigContext.refresh().snapshot), false);
    assert.equal(context.createRenderState().statusLine.model.label, 'gpt-fast');

    assert.equal(context.turnContext.setActiveStatusLineModelState(turn, {modelLabel: 'runtime-model'}), true);
    assert.equal(context.createRenderState().statusLine.model.label, 'runtime-model');

    context.turnContext.clearAssistantTurnIfCurrent(turn);
    assert.equal(context.createRenderState().statusLine.model.label, 'gpt-fast');
  });
});

test('ModelContext session selection preserves provider-backed global config', () => {
  const config = {
    llm: {
      selectedModel: 'fast',
      providers: {
        example: { preset: 'openai-responses-api', apiKey: 'example-api-key', baseURL: 'https://provider.example/v1' },
        openai: { preset: 'openai-responses-api', apiKey: 'openai-api-key' }
      },
      models: [
        { id: 'fast', provider: 'example', model: 'example-fast' },
        { id: 'deep', provider: 'openai', model: 'gpt-4.1' }
      ]
    }
  };

  withTemporaryModelConfig(config, ({readConfig}) => {
    const context = createModelContext();

    assert.deepEqual(context.selectModel('deep'), {ok: true});
    assert.deepEqual(readConfig(), config);
    assert.deepEqual(context.getAgentSelection(), {modelProfileId: 'deep'});
  });
});

test('ModelContext session effort preserves profile reasoning fields', () => {
  const config = {
    llm: {
      selectedModel: 'deep',
      providers: {
        openai: { preset: 'openai-responses-api', apiKey: 'openai-api-key' }
      },
      models: [
        { id: 'fast', provider: 'openai', model: 'gpt-fast' },
        { id: 'deep', provider: 'openai', model: 'gpt-deep', reasoning: { summary: 'auto', effort: 'low' } }
      ]
    }
  };

  withTemporaryModelConfig(config, ({readConfig}) => {
    const context = createModelContext();

    assert.deepEqual(context.selectEffort('high'), {ok: true});
    assert.deepEqual(readConfig(), config);
    assert.deepEqual(context.getAgentSelection(), {modelProfileId: 'deep', reasoningEffortOverride: 'high'});
  });
});

test('ModelContext refreshes cached status-line effort after effort selection succeeds', () => {
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'deep',
      providers: {
        openai: { preset: 'openai-responses-api', apiKey: 'openai-api-key' }
      },
      models: [
        { id: 'deep', provider: 'openai', model: 'gpt-deep', reasoning: {effort: 'low'} }
      ]
    }
  }, () => {
    const appContext = createContext();

    assert.equal(appContext.createRenderState().statusLine.model.effort, 'low');

    assert.deepEqual(appContext.modelContext.selectEffort('max'), {ok: true});

    assert.equal(appContext.createRenderState().statusLine.model.label, 'gpt-deep');
    assert.equal(appContext.createRenderState().statusLine.model.effort, 'max');
  });
});

test('ModelContext does not create profile reasoning when selecting session effort', () => {
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'fast',
      providers: {
        openai: { preset: 'openai-responses-api', apiKey: 'openai-api-key' }
      },
      models: [
        { id: 'fast', provider: 'openai', model: 'gpt-fast' }
      ]
    }
  }, ({readConfig}) => {
    const context = createModelContext();

    assert.deepEqual(context.selectEffort('max'), {ok: true});
    assert.equal(readConfig().llm.models[0].reasoning, undefined);
    assert.deepEqual(context.getAgentSelection(), {modelProfileId: 'fast', reasoningEffortOverride: 'max'});
  });
});

test('ModelContext atomically selects a session model and effort while preserving global config', () => {
  withTemporaryModelConfig({
    unrelated: {keep: true},
    llm: {
      selectedModel: 'fast',
      providers: {
        openai: {preset: 'openai-responses-api', apiKey: 'openai-api-key'}
      },
      models: [
        {id: 'fast', provider: 'openai', model: 'gpt-fast'},
        {id: 'deep', provider: 'openai', model: 'gpt-deep', reasoning: {summary: 'auto', effort: 'low'}}
      ]
    }
  }, ({readConfig}) => {
    const context = createModelContext();

    assert.deepEqual(context.selectModelAndEffort('deep', 'xhigh'), {ok: true, modelChanged: true});
    assert.equal(readConfig().llm.selectedModel, 'fast');
    assert.deepEqual(readConfig().llm.models[1].reasoning, {summary: 'auto', effort: 'low'});
    assert.deepEqual(context.getStatusLineModelState(), {modelLabel: 'gpt-deep', reasoningEffort: 'xhigh'});
  });
});

test('ModelContext keeps explicit session effort outside previously unconfigured profiles', () => {
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'deep',
      providers: {
        openai: {preset: 'openai-responses-api', apiKey: 'openai-api-key'}
      },
      models: [
        {id: 'deep', provider: 'openai', model: 'gpt-deep', reasoning: {summary: 'auto'}},
        {id: 'plain', provider: 'openai', model: 'gpt-plain'}
      ]
    }
  }, ({readConfig}) => {
    const context = createModelContext();

    assert.deepEqual(context.selectModelAndEffort('deep', 'medium'), {ok: true, modelChanged: false});
    assert.deepEqual(readConfig().llm.models[0].reasoning, {summary: 'auto'});
    assert.deepEqual(context.selectModelAndEffort('plain', 'none'), {ok: true, modelChanged: true});
    assert.equal(readConfig().llm.models[1].reasoning, undefined);
    assert.deepEqual(context.getAgentSelection(), {modelProfileId: 'plain', reasoningEffortOverride: 'none'});
  });
});

test('ModelContext rejects invalid combined selection without changing config or cache', () => {
  const config = {
    llm: {
      selectedModel: 'fast',
      providers: {
        openai: {preset: 'openai-responses-api', apiKey: 'openai-api-key'}
      },
      models: [{id: 'fast', provider: 'openai', model: 'gpt-fast'}]
    }
  };

  withTemporaryModelConfig(config, ({readConfig}) => {
    const context = createModelContext();
    const result = context.selectModelAndEffort('missing', 'high');

    assert.equal(result.ok, false);
    assert.match(result.error, /不存在的模型/);
    assert.deepEqual(readConfig(), config);
    assert.deepEqual(context.getStatusLineModelState(), {modelLabel: 'gpt-fast'});
  });
});

test('ModelContext keeps combined selection in memory when sidecar writes fail', () => {
  const fakeApiKey = 'sk-combined-secret';
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'fast',
      providers: {
        openai: {preset: 'openai-responses-api', apiKey: fakeApiKey}
      },
      models: [
        {id: 'fast', provider: 'openai', model: 'gpt-fast'},
        {id: 'deep', provider: 'openai', model: 'gpt-deep'}
      ]
    }
  }, () => {
    const context = createModelContext({
      getCurrentSessionId: () => 'session-1',
      settingsStore: createFailingSessionModelSettingsStore(`cannot write ${fakeApiKey}`)
    });
    const result = context.selectModelAndEffort('deep', 'high');

    assert.deepEqual(result, {ok: true, modelChanged: true});
    assert.deepEqual(context.getStatusLineModelState(), {modelLabel: 'gpt-deep', reasoningEffort: 'high'});
  });
});

test('ModelContext keeps openai-chat usable with a session effort override', () => {
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'chat',
      providers: {
        chat: { preset: 'openai-chat-compatible-api', apiKey: 'chat-api-key' }
      },
      models: [
        { id: 'chat', provider: 'chat', model: 'gpt-chat' }
      ]
    }
  }, ({readConfig}) => {
    const context = createModelContext();

    assert.deepEqual(context.selectEffort('high'), {ok: true});
    assert.equal(readConfig().llm.models[0].reasoning, undefined);
    assert.deepEqual(context.createModelCommandInfo(), {
      models: [
        { id: 'chat', model: 'gpt-chat', provider: 'chat', reasoningEffort: 'high' }
      ],
      selectedIndex: 0
    });
    assert.deepEqual(context.createEffortCommandInfo(), {
      currentModelLabel: 'gpt-chat',
      efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      selectedIndex: 3
    });
  });
});

test('ModelContext rejects config without model profiles when selecting a model', () => {
  withTemporaryModelConfig({
    llm: {
      providers: {
        default: { preset: 'openai-responses-api', apiKey: 'sk-test-key' }
      }
    }
  }, ({readConfig}) => {
    const context = createModelContext();

    const result = context.selectModel('deep');

    assert.equal(result.ok, false);
    assert.match(result.error, /缺少 models/);
    assert.deepEqual(readConfig(), {
      llm: {
        providers: {
          default: { preset: 'openai-responses-api', apiKey: 'sk-test-key' }
        }
      }
    });
  });
});

test('ModelContext updates status-line state when model selection sidecar write fails', () => {
  const fakeApiKey = 'sk-test-secret';
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'fast',
      providers: {
        default: { preset: 'openai-responses-api', apiKey: fakeApiKey }
      },
      models: [
        { id: 'fast', provider: 'default', model: 'gpt-fast' },
        { id: 'deep', provider: 'default', model: 'gpt-deep' }
      ]
    }
  }, () => {
    const appContext = createContext({sessionModelSettingsStore: createFailingSessionModelSettingsStore(`cannot write ${fakeApiKey}`)});
    appContext.transcriptContext.appendRecord({role: 'user', text: 'existing'});

    assert.equal(appContext.createRenderState().statusLine.model.label, 'gpt-fast');
    const result = appContext.modelContext.selectModel('deep');

    assert.deepEqual(result, {ok: true});
    assert.equal(appContext.createRenderState().statusLine.model.label, 'gpt-deep');
  });
});

test('ModelContext keeps model selection usable when it cannot save a sidecar', () => {
  const fakeApiKey = 'sk-test-secret';
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'fast',
      providers: {
        default: { preset: 'openai-responses-api', apiKey: fakeApiKey }
      },
      models: [
        { id: 'fast', provider: 'default', model: 'gpt-fast' },
        { id: 'deep', provider: 'default', model: 'gpt-deep' }
      ]
    }
  }, () => {
    const context = createModelContext({
      getCurrentSessionId: () => 'session-1',
      settingsStore: createFailingSessionModelSettingsStore(`cannot write ${fakeApiKey}`)
    });
    const result = context.selectModel('deep');

    assert.deepEqual(result, {ok: true});
    assert.equal(context.getStatusLineModelState().modelLabel, 'gpt-deep');
  });
});

test('ModelContext exposes safe config errors through its cached model info path', () => {
  const fakeApiKey = 'sk-test-secret';
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'fast',
      providers: {
        default: { preset: 'openai-responses-api', apiKey: fakeApiKey }
      },
      models: [
        { id: 'fast', provider: 'missing-provider', model: 'gpt-fast' }
      ]
    }
  }, () => {
    const context = createModelContext();
    const result = context.createModelCommandInfo();

    assert.match(result.error, /不存在的 provider/);
    assert.ok(!result.error.includes(fakeApiKey));
  });
});

test('AppContext persists, clears, and reloads transcript sessions through one instance boundary', () => {
  const transcriptStore = createFakeTranscriptStore();
  const context = createContext({ transcriptStore });

  context.beginUserTurn('persist me');
  context.turnContext.finishAssistantTurn('persisted reply');

  assert.equal(transcriptStore.saveCalls.length, 2);
  const sessionId = transcriptStore.saveCalls.at(-1).sessionId;
  assert.equal(context.transcriptContext.currentSessionId, sessionId);
  assert.deepEqual(context.transcriptContext.getResidentRecords(), [
    { role: 'user', text: 'persist me', metadata: {} },
    { role: 'assistant', text: 'persisted reply' }
  ]);

  context.clearTranscriptRecords();
  assert.equal(context.transcriptContext.currentSessionId, null);
  assert.deepEqual(context.transcriptContext.getResidentRecords(), []);

  const loadedSession = context.loadTranscriptSession(sessionId);
  assert.equal(loadedSession, true);
  assert.equal(context.transcriptContext.currentSessionId, sessionId);
  assert.deepEqual(context.transcriptContext.getResidentRecords(), [
    { role: 'user', text: 'persist me', metadata: {} },
    { role: 'assistant', text: 'persisted reply' }
  ]);
});

test('AppContext forks the complete session state and keeps later records isolated', () => {
  const sourceSession = {
    sessionId: 'session-1',
    cwd: '/tmp/echo_tui',
    createdAt: '2026-05-19T00:00:00.000Z',
    updatedAt: '2026-05-19T00:00:01.000Z',
    records: [{role: 'user', text: 'branch me'}, {role: 'assistant', text: 'baseline'}],
    compaction: {summaryText: 'earlier context', activeStartIndex: 1, createdAt: '2026-05-19T00:00:01.000Z'},
    todoState: {updatedAt: '2026-05-19T00:00:01.000Z', items: [{id: 'todo_1', text: 'continue branch', status: 'open'}]},
    changeHistory: [{
      id: 'checkpoint-1',
      createdAt: '2026-05-19T00:00:01.000Z',
      cwd: '/tmp/echo_tui',
      transcriptStartIndex: 0,
      status: 'ready',
      files: []
    }]
  };
  const transcriptStore = createFakeTranscriptStore([sourceSession]);
  const context = createContext({transcriptStore});

  assert.ok(context.loadTranscriptSession('session-1'));
  context.setContextUsage({usedTokens: 800, contextWindow: 1000, source: 'provider'});
  const result = context.forkTranscriptSession();

  assert.deepEqual(result, {ok: true, sourceSessionId: 'session-1', sessionId: 'session-2'});
  assert.equal(context.transcriptContext.getCurrentSessionId(), 'session-2');
  assert.equal(context.getContextUsage(), null);
  assert.deepEqual(transcriptStore.loadSession('/tmp/echo_tui', 'session-2').session, {
    ...sourceSession,
    schemaVersion: 1,
    sessionId: 'session-2',
    createdAt: '2026-05-19T00:00:02.000Z',
    updatedAt: '2026-05-19T00:00:02.000Z'
  });

  context.transcriptContext.appendRecord({role: 'user', text: 'child only'});
  assert.deepEqual(transcriptStore.loadSession('/tmp/echo_tui', 'session-1').session.records, sourceSession.records);
  assert.deepEqual(transcriptStore.loadSession('/tmp/echo_tui', 'session-2').session.records.map((record) => record.text), [
    'branch me',
    'baseline',
    'child only'
  ]);
});

test('AppContext rejects empty forks and preserves the source session when journal creation fails', () => {
  const emptyStore = createFakeTranscriptStore();
  const empty = createContext({transcriptStore: emptyStore});

  assert.deepEqual(empty.forkTranscriptSession(), {ok: false, reason: 'empty'});
  assert.equal(emptyStore.saveCalls.length, 0);

  const transcriptStore = createFakeTranscriptStore();
  const context = createContext({transcriptStore});
  context.beginUserTurn('keep source');
  context.turnContext.finishAssistantTurn('source reply');
  const sourceSessionId = context.transcriptContext.getCurrentSessionId();
  const recordsBefore = structuredClone(context.transcriptContext.getResidentRecords());
  transcriptStore.createSession = () => {
    throw new Error('disk contains sk-secret-value');
  };

  assert.deepEqual(context.forkTranscriptSession(), {ok: false, reason: 'failed', error: '无法创建分叉会话'});
  assert.equal(context.transcriptContext.getCurrentSessionId(), sourceSessionId);
  assert.deepEqual(context.transcriptContext.getResidentRecords(), recordsBefore);
  assert.deepEqual(transcriptStore.loadSession('/tmp/echo_tui', sourceSessionId).session.records, recordsBefore);
});

test('AppContext forks current model settings without rewriting source settings', () => {
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'fast',
      providers: {default: {preset: 'openai-responses-api', apiKey: 'sk-test-key'}},
      models: [
        {id: 'fast', provider: 'default', model: 'gpt-fast'},
        {id: 'deep', provider: 'default', model: 'gpt-deep'}
      ]
    }
  }, () => {
    const transcriptStore = createFakeTranscriptStore([{
      sessionId: 'session-1',
      createdAt: '2026-05-19T00:00:00.000Z',
      updatedAt: '2026-05-19T00:00:00.000Z',
      records: [{role: 'user', text: 'configured'}]
    }]);
    const settingsStore = createFakeSessionModelSettingsStore([{
      schemaVersion: 1,
      sessionId: 'session-1',
      modelProfileId: 'deep',
      reasoningEffortOverride: 'high',
      updatedAt: '2026-05-19T00:00:00.000Z'
    }]);
    const context = createContext({transcriptStore, sessionModelSettingsStore: settingsStore});

    assert.ok(context.loadTranscriptSession('session-1'));
    assert.equal(context.forkTranscriptSession().sessionId, 'session-2');
    assert.deepEqual(context.modelContext.getAgentSelection(), {modelProfileId: 'deep', reasoningEffortOverride: 'high'});
    assert.equal(settingsStore.settings.get('session-1').updatedAt, '2026-05-19T00:00:00.000Z');
    assert.equal(settingsStore.settings.get('session-2').modelProfileId, 'deep');
    assert.equal(settingsStore.settings.get('session-2').reasoningEffortOverride, 'high');
  });
});

test('AppContext keeps a fork usable and retries settings after sidecar writes fail', () => {
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'fast',
      providers: {default: {preset: 'openai-responses-api', apiKey: 'sk-test-key'}},
      models: [{id: 'fast', provider: 'default', model: 'gpt-fast'}]
    }
  }, () => {
    let writeCount = 0;
    const settingsStore = {
      getFilePath(_cwd, sessionId) {
        return `/tmp/${sessionId}.settings.json`;
      },
      read() {
        return {kind: 'missing'};
      },
      write() {
        writeCount += 1;
        throw new Error('sidecar unavailable');
      }
    };
    const context = createContext({sessionModelSettingsStore: settingsStore});
    context.beginUserTurn('source');
    context.turnContext.finishAssistantTurn('reply');
    const writesBeforeFork = writeCount;

    const result = context.forkTranscriptSession();
    assert.equal(result.ok, true);
    assert.equal(writeCount, writesBeforeFork + 1);
    assert.deepEqual(context.modelContext.getAgentSelection(), {modelProfileId: 'fast'});

    context.beginUserTurn('retry in child');
    assert.equal(writeCount, writesBeforeFork + 2);
  });
});

test('AppContext forks into a self-contained real journal', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-fork-store-'));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-fork-workspace-'));
  const transcriptStore = createTranscriptStore({rootDir});
  const context = createContext({cwd, transcriptStore});

  context.beginUserTurn('real source');
  context.turnContext.finishAssistantTurn('real reply');
  context.transcriptContext.updateTodoState({
    updatedAt: '2026-05-19T00:00:01.000Z',
    items: [{id: 'todo_1', text: 'persisted in child', status: 'open'}]
  });
  const sourceSessionId = context.transcriptContext.getCurrentSessionId();
  const result = context.forkTranscriptSession();
  assert.equal(result.ok, true);

  context.transcriptContext.appendRecord({role: 'user', text: 'child continuation'});
  const childBeforeSourceRemoval = transcriptStore.loadSession(cwd, result.sessionId).session;
  assert.deepEqual(childBeforeSourceRemoval.records.map((record) => record.text), ['real source', 'real reply', 'child continuation']);
  assert.deepEqual(childBeforeSourceRemoval.todoState.items, [{id: 'todo_1', text: 'persisted in child', status: 'open'}]);

  fs.unlinkSync(transcriptStore.getSessionFilePath(cwd, sourceSessionId));
  assert.deepEqual(transcriptStore.loadSession(cwd, result.sessionId).session.records, childBeforeSourceRemoval.records);
});

test('resume and fork preserve disabled subagent history while a new catalog applies current enablement', (t) => {
  const {loadSubagentCatalog} = require('../../src/agent/subagent/catalog');
  const {renderTranscriptLines} = require('../../src/render/transcript-renderer');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-disabled-agent-history-'));
  const cwd = path.join(root, 'project');
  const homedir = path.join(root, 'home');
  fs.mkdirSync(path.join(cwd, '.git'), {recursive: true});
  fs.mkdirSync(path.join(cwd, '.echo'));
  fs.mkdirSync(path.join(homedir, '.echo'), {recursive: true});
  const userConfigContext = new UserConfigContext({readFile: () => '{}'});
  t.after(() => {
    userConfigContext.close();
    fs.rmSync(root, {recursive: true, force: true});
  });
  const transcriptStore = createTranscriptStore({rootDir: path.join(root, 'sessions')});
  const context = createContext({cwd, transcriptStore, userConfigContext});
  const base = {role: 'subagent', agentName: 'worker', runId: 'worker-history', parentToolCallId: 'delegate-history'};
  context.beginUserTurn('delegate historical task');
  for (const record of [
    {...base, text: 'historical task', event: {kind: 'start', task: 'historical task'}},
    {...base, text: 'preserved worker report', event: {kind: 'assistant'}},
    {...base, text: '', event: {kind: 'completed', durationMs: 42}}
  ]) context.transcriptContext.appendRecord(record);
  context.turnContext.finishAssistantTurn('historical parent answer');
  const sourceId = context.transcriptContext.getCurrentSessionId();
  const before = transcriptStore.loadSession(cwd, sourceId).session.records;
  const sourcePath = transcriptStore.getSessionFilePath(cwd, sourceId);
  const journalBefore = fs.readFileSync(sourcePath, 'utf8');

  fs.writeFileSync(path.join(homedir, '.echo', 'agents.settings.json'), JSON.stringify({
    schemaVersion: 3, enabled: {worker: false}, overrides: {}
  }));
  assert.equal(context.loadTranscriptSession(sourceId), true);
  const fork = context.forkTranscriptSession();
  assert.equal(fork.ok, true);
  for (const sessionId of [sourceId, fork.sessionId]) {
    assert.equal(context.loadTranscriptSession(sessionId), true);
    const records = transcriptStore.loadSession(cwd, sessionId).session.records;
    assert.deepEqual(records, before);
    assert.match(renderTranscriptLines(records, 100).join('\n'), /preserved worker report/u);
    const catalog = loadSubagentCatalog({cwd, homedir, configSnapshot: userConfigContext.capture()});
    assert.equal(catalog.get('worker'), undefined);
    assert.equal(catalog.get('explorer').name, 'explorer');
  }
  assert.equal(fs.readFileSync(sourcePath, 'utf8'), journalBefore);
});

test('AppContext deletes a historical session and its settings sidecar without changing the current session', () => {
  const historicalSession = {
    sessionId: 'history-session',
    createdAt: '2026-05-18T00:00:00.000Z',
    updatedAt: '2026-05-18T00:00:00.000Z',
    records: [{role: 'user', text: 'historical'}]
  };
  const transcriptStore = createFakeTranscriptStore([historicalSession]);
  const settingsStore = createFakeSessionModelSettingsStore([{
    schemaVersion: 1,
    sessionId: historicalSession.sessionId,
    modelProfileId: 'fast',
    updatedAt: '2026-05-18T00:00:00.000Z'
  }]);
  const context = createContext({sessionModelSettingsStore: settingsStore, transcriptStore});
  context.beginUserTurn('current');
  context.turnContext.finishAssistantTurn('reply');
  const currentSessionId = context.transcriptContext.getCurrentSessionId();
  const recordsBeforeDelete = context.transcriptContext.getResidentRecords().map((record) => record.text);

  assert.deepEqual(context.deleteTranscriptSession(historicalSession.sessionId), {ok: true, sessionId: historicalSession.sessionId});
  assert.equal(settingsStore.settings.has(historicalSession.sessionId), false);
  assert.equal(context.transcriptContext.getCurrentSessionId(), currentSessionId);
  assert.deepEqual(context.transcriptContext.getResidentRecords().map((record) => record.text), recordsBeforeDelete);
  assert.equal(context.transcriptContext.listSessionSummaries().some((session) => session.sessionId === historicalSession.sessionId), false);
});

test('AppContext keeps a session deleted when its settings sidecar cleanup fails', () => {
  const historicalSession = {
    sessionId: 'history-session',
    createdAt: '2026-05-18T00:00:00.000Z',
    updatedAt: '2026-05-18T00:00:00.000Z',
    records: [{role: 'user', text: 'historical'}]
  };
  const transcriptStore = createFakeTranscriptStore([historicalSession]);
  const settingsStore = createFakeSessionModelSettingsStore([{
    schemaVersion: 1,
    sessionId: historicalSession.sessionId,
    modelProfileId: 'fast',
    updatedAt: '2026-05-18T00:00:00.000Z'
  }]);
  settingsStore.remove = () => {
    throw new Error('sidecar unavailable');
  };
  const context = createContext({sessionModelSettingsStore: settingsStore, transcriptStore});
  context.beginUserTurn('current');
  const currentSessionId = context.transcriptContext.getCurrentSessionId();

  assert.deepEqual(context.deleteTranscriptSession(historicalSession.sessionId), {ok: true, sessionId: historicalSession.sessionId});
  assert.equal(settingsStore.settings.has(historicalSession.sessionId), true);
  assert.equal(context.transcriptContext.getCurrentSessionId(), currentSessionId);
  assert.equal(context.transcriptContext.listSessionSummaries().some((session) => session.sessionId === historicalSession.sessionId), false);
});

test('AppContext isolates session settings across clear and resume', () => {
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'fast',
      providers: {
        default: {preset: 'openai-responses-api', apiKey: 'sk-test-key'}
      },
      models: [
        {id: 'fast', provider: 'default', model: 'gpt-fast'},
        {id: 'deep', provider: 'default', model: 'gpt-deep'}
      ]
    }
  }, () => {
    const transcriptStore = createFakeTranscriptStore();
    const settingsStore = createFakeSessionModelSettingsStore();
    const context = createContext({transcriptStore, sessionModelSettingsStore: settingsStore});

    assert.deepEqual(context.modelContext.selectModelAndEffort('deep', 'high'), {ok: true, modelChanged: true});
    context.beginUserTurn('first session');
    context.turnContext.finishAssistantTurn('first reply');
    const firstSessionId = context.transcriptContext.getCurrentSessionId();

    context.clearTranscriptRecords();
    const {userConfigSnapshot, ...session} = context.getAgentSession();
    assert.equal(userConfigSnapshot.revision, 1);
    assert.deepEqual(session, {
      // 运行快照带上该实例的工作目录：多标签下每个标签的 agent 运行按自己的目录解析。
      cwd: '/tmp/echo_tui',
      records: [],
      baseRecordIndex: 0,
      recordsOwnership: 'transfer',
      compaction: undefined,
      todoState: {items: [], updatedAt: ''},
      interactionMode: 'normal',
      compactionThresholdRatio: 0.8,
      skillCatalogContextRatio: 0.02,
      modelProfileId: 'fast'
    });
    context.beginUserTurn('second session');
    context.turnContext.finishAssistantTurn('second reply');
    const secondSessionId = context.transcriptContext.getCurrentSessionId();

    assert.notEqual(secondSessionId, firstSessionId);
    assert.equal(settingsStore.settings.get(firstSessionId).modelProfileId, 'deep');
    assert.equal(settingsStore.settings.get(firstSessionId).reasoningEffortOverride, 'high');
    assert.equal(settingsStore.settings.get(secondSessionId).modelProfileId, 'fast');
    assert.equal(settingsStore.settings.get(secondSessionId).reasoningEffortOverride, undefined);

    assert.ok(context.loadTranscriptSession(firstSessionId));
    assert.deepEqual(context.modelContext.getAgentSelection(), {
      modelProfileId: 'deep',
      reasoningEffortOverride: 'high'
    });
    assert.equal(settingsStore.settings.get(secondSessionId).modelProfileId, 'fast');
  });
});

test('AppContext falls back for a legacy session and backfills its settings after the next user turn', () => {
  withTemporaryModelConfig({
    llm: {
      selectedModel: 'fast',
      providers: {
        default: {preset: 'openai-responses-api', apiKey: 'sk-test-key'}
      },
      models: [{id: 'fast', provider: 'default', model: 'gpt-fast'}]
    }
  }, () => {
    const transcriptStore = createFakeTranscriptStore([{
      sessionId: 'legacy-session',
      createdAt: '2026-05-19T00:00:00.000Z',
      updatedAt: '2026-05-19T00:00:00.000Z',
      records: [{role: 'user', text: 'legacy'}]
    }]);
    const settingsStore = createFakeSessionModelSettingsStore();
    const context = createContext({transcriptStore, sessionModelSettingsStore: settingsStore});

    assert.ok(context.loadTranscriptSession('legacy-session'));
    assert.deepEqual(context.modelContext.getAgentSelection(), {modelProfileId: 'fast'});
    assert.equal(settingsStore.settings.has('legacy-session'), false);
    context.beginUserTurn('continue legacy');
    assert.equal(settingsStore.settings.get('legacy-session').modelProfileId, 'fast');
  });
});

test('AppContext restores persisted change history for diff and undo', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-diff-context-'));
  const target = path.join(cwd, 'file.txt');
  fs.writeFileSync(target, 'after\n', 'utf8');
  const transcriptStore = createFakeTranscriptStore([{
    sessionId: 'session-with-history',
    cwd,
    createdAt: '2026-05-19T00:00:00.000Z',
    updatedAt: '2026-05-19T00:00:00.000Z',
    records: [{role: 'user', text: 'resume'}],
    changeHistory: [{
        id: 'checkpoint-1',
        createdAt: '2026-05-19T00:00:01.000Z',
        cwd,
        transcriptStartIndex: 0,
        status: 'ready',
        files: [{
          path: target,
          snapshot: {exists: true, content: 'before\n'},
          state: 'updated'
        }]
      }]
  }]);
  const context = createContext({cwd, transcriptStore});

  assert.ok(context.loadTranscriptSession('session-with-history'));
  assert.equal(context.changeHistoryContext.getSummary().status, 'ready');

  const diff = context.createDiffSourceResult();
  assert.equal(diff.status, 'ready');
  assert.equal(diff.source.kind, 'history');
  assert.equal(diff.files[0].path, 'file.txt');

  const undo = (await context.executeUndo());
  assert.equal(undo.ok, true);
  assert.equal(fs.readFileSync(target, 'utf8'), 'before\n');

  fs.rmSync(cwd, {recursive: true, force: true});
});

test('AppContext resumes persisted edit_file history through a new store instance', async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-edit-resume-store-'));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-edit-resume-workspace-'));
  const target = path.join(cwd, 'file.txt');
  fs.writeFileSync(target, 'before\n');
  const first = createContext({cwd, transcriptStore: createTranscriptStore({rootDir})});
  first.beginUserTurn('edit file');
  first.beginChangeCheckpoint();
  const args = {path: 'file.txt', old_string: 'before', new_string: 'after'};
  const result = createEditFileToolHandler({cwd}).execute(
    args,
    {callId: 'persisted-edit', toolName: 'edit_file', argumentsText: JSON.stringify(args)},
    {changeRecorder: first.changeHistoryContext.createRecorder()}
  );
  first.finalizeChangeCheckpoint();
  const sessionId = first.transcriptContext.currentSessionId;

  const resumed = createContext({cwd, transcriptStore: createTranscriptStore({rootDir})});
  assert.equal(result.ok, true);
  assert.ok(resumed.loadTranscriptSession(sessionId));
  assert.equal(resumed.createDiffSourceResult().files[0].path, 'file.txt');
  assert.equal((await resumed.executeUndo()).ok, true);
  assert.equal(fs.readFileSync(target, 'utf8'), 'before\n');

  fs.rmSync(rootDir, {recursive: true, force: true});
  fs.rmSync(cwd, {recursive: true, force: true});
});

test('AppContext exposes semantic subcontexts for resume sessions and composer state', async () => {
  const transcriptStore = createFakeTranscriptStore([
    {
      sessionId: 'saved-session',
      createdAt: '2026-05-19T00:00:00.000Z',
      updatedAt: '2026-05-19T00:00:00.000Z',
      records: [{ role: 'assistant', text: 'latest reply' }]
    }
  ]);
  const context = createContext({ transcriptStore });

  composerOps.setText(context.composerContext.composer, 'draft question');
  context.composerContext.recordInput(composerOps.captureSnapshot(composerOps.createComposer('previous input')));
  context.turnContext.responding = true;

  assert.equal(context.composerContext.getText(), 'draft question');
  assert.deepEqual(context.composerContext.getInputHistory(), ['previous input']);
  assert.equal(context.turnContext.isResponding(), true);
  const candidate = context.transcriptContext.listSessionSummaries()[0];
  assert.equal(candidate.sessionId, 'saved-session');
  assert.equal('previewRecords' in candidate, false);
  assert.deepEqual(await context.transcriptContext.loadSessionPreview(candidate), {
    sessionId: 'saved-session',
    previewRecords: [{role: 'assistant', text: 'latest reply'}]
  });
  assert.deepEqual(context.transcriptContext.getResidentRecords(), []);
});

test('AppContext lists reference sessions without current session and clears pending references on load and clear', () => {
  const transcriptStore = createFakeTranscriptStore([
    {
      sessionId: 'source-session',
      createdAt: '2026-05-18T00:00:00.000Z',
      updatedAt: '2026-05-18T00:00:00.000Z',
      records: [{role: 'user', text: 'source title'}, {role: 'assistant', text: 'source answer'}]
    },
    {
      sessionId: 'current-session',
      createdAt: '2026-05-19T00:00:00.000Z',
      updatedAt: '2026-05-19T00:00:00.000Z',
      records: [{role: 'user', text: 'current'}]
    }
  ]);
  const context = createContext({transcriptStore});
  assert.ok(context.loadTranscriptSession('current-session'));
  const candidates = context.transcriptContext.listReferenceSessions();
  assert.deepEqual(candidates.map((session) => session.sessionId), ['source-session']);
  const listCallCount = transcriptStore.listCallCount;
  const source = context.transcriptContext.loadReferenceSession(candidates[0]);
  assert.equal(source.title, 'source title');
  assert.equal(source.sourcePath, '/tmp/source-session.jsonl');
  assert.equal(context.transcriptContext.currentSessionId, 'current-session');
  assert.equal(transcriptStore.listCallCount, listCallCount);

  context.conversationReferenceContext.setPending({
    materialSegments: [{kind: 'record', header: '[user]', text: 'source'}],
    projectionMode: 'full', sourcePath: source.sourcePath, sourceSessionId: 'source-session', title: source.title
  });
  assert.ok(context.conversationReferenceContext.getPending());
  context.clearTranscriptRecords();
  assert.equal(context.conversationReferenceContext.getPending(), null);

  context.conversationReferenceContext.setPending({
    materialSegments: [{kind: 'record', header: '[user]', text: 'source'}],
    projectionMode: 'full', sourcePath: source.sourcePath, sourceSessionId: 'source-session', title: source.title
  });
  assert.ok(context.loadTranscriptSession('source-session'));
  assert.equal(context.conversationReferenceContext.getPending(), null);
});

test('AppContext clears pending messages on transcript clear and successful session load', () => {
  const transcriptStore = createFakeTranscriptStore([
    {
      sessionId: 'saved-session',
      createdAt: '2026-05-19T00:00:00.000Z',
      updatedAt: '2026-05-19T00:00:00.000Z',
      records: [{role: 'user', text: 'saved'}]
    }
  ]);
  const context = createContext({transcriptStore});

  assert.equal(context.pendingMessageContext.enqueue('clear me'), true);
  context.clearTranscriptRecords();
  assert.equal(context.pendingMessageContext.getPending(), null);

  assert.equal(context.pendingMessageContext.enqueue('load me'), true);
  assert.ok(context.loadTranscriptSession('saved-session'));
  assert.equal(context.pendingMessageContext.getPending(), null);
});

test('AppContext projects only the pending message preview and updates the Esc status hint', () => {
  const context = createContext();

  context.pendingMessageContext.enqueue('queued\nrequest');
  const state = context.createRenderState();

  assert.deepEqual(state.pendingMessage, {preview: 'queued request'});
  assert.equal(state.statusLine.keyHint, 'Esc 移除待发送');
});

test('AppContext browseHistory only enters history mode from an empty idle composer', () => {
  const context = createContext();

  context.composerContext.recordInput(composerOps.captureSnapshot(composerOps.createComposer('first')));
  context.composerContext.recordInput(composerOps.captureSnapshot(composerOps.createComposer('second')));
  assert.equal(context.composerContext.browseHistory(1), false);

  composerOps.setText(context.composerContext.composer, 'draft');
  assert.equal(context.composerContext.browseHistory(-1), false);

  context.composerContext.reset();
  assert.equal(context.composerContext.browseHistory(-1), true);
  assert.equal(composerOps.getText(context.composerContext.composer), 'second');
  assert.equal(context.composerContext.historyIndex, 1);

  assert.equal(context.composerContext.browseHistory(-1), true);
  assert.equal(composerOps.getText(context.composerContext.composer), 'first');
  assert.equal(context.composerContext.historyIndex, 0);

  context.turnContext.responding = true;
  assert.equal(context.composerContext.browseHistory(-1), false);
  context.turnContext.responding = false;

  assert.equal(context.composerContext.browseHistory(1), true);
  assert.equal(composerOps.getText(context.composerContext.composer), 'second');
  assert.equal(context.composerContext.historyIndex, 1);

  assert.equal(context.composerContext.browseHistory(1), true);
  assert.equal(composerOps.getText(context.composerContext.composer), '');
  assert.equal(context.composerContext.historyIndex, null);
});

test('AppContext failAssistantTurn clears pending state and redacts local error records', () => {
  const context = createContext();

  context.beginUserTurn('fail please');
  context.turnContext.setStreamingPending('partial');

  const errorRecord = context.turnContext.failAssistantTurn(new Error('upstream failed Bearer secret-value sk-test-secret'));

  assert.equal(context.turnContext.responding, false);
  assert.equal(context.turnContext.getPending(), null);
  assert.deepEqual(errorRecord, {
    role: 'error',
    text: '模型响应失败：upstream failed Bearer <redacted> <redacted>'
  });
  assert.deepEqual(context.transcriptContext.getResidentRecords(), [
    { role: 'user', text: 'fail please', metadata: {} },
    errorRecord
  ]);
});

test('AppContext owns assistant turn identity, abort signal, and pending draft interruption', () => {
  const context = createContext();

  context.beginUserTurn('stop please');
  const firstTurn = context.beginAssistantTurn();
  context.turnContext.setStreamingPending('partial');

  assert.equal(context.turnContext.isCurrentAssistantTurn(firstTurn), true);

  const result = context.interruptActiveAssistantTurn();

  assert.equal(result.interrupted, true);
  assert.equal(firstTurn.abortSignal.aborted, true);
  assert.equal(context.turnContext.responding, false);
  assert.deepEqual(result.partialRecord, { role: 'assistant', text: 'partial' });
  assert.deepEqual(result.noticeRecord, { role: 'local_notice', text: '已中断模型回答' });
  assert.equal(context.turnContext.isCurrentAssistantTurn(firstTurn), false);
});

test('AppContext interrupts active assistant turn while thinking', () => {
  const context = createContext();

  context.beginUserTurn('think');
  const turn = context.beginAssistantTurn();
  context.turnContext.enterSpinnerState('thinking');

  const result = context.interruptActiveAssistantTurn();

  assert.equal(result.interrupted, true);
  assert.equal(turn.abortSignal.aborted, true);
  assert.equal(context.turnContext.responding, false);
  assert.equal(context.turnContext.getPending(), null);
  assert.equal(context.turnContext.getWorking(), null);
  assert.equal(result.partialRecord, undefined);
  assert.deepEqual(result.noticeRecord, { role: 'local_notice', text: '已中断模型回答' });
});

test('AppContext closes a pending tool call as a paired interrupted result when the turn is interrupted', () => {
  const transcriptStore = createFakeTranscriptStore();
  const context = createContext({transcriptStore});
  const toolCall = {
    callId: 'call-tool',
    toolName: 'grep',
    argumentsText: '{"pattern":"hello"}'
  };

  context.beginUserTurn('use tool');
  const turn = context.beginAssistantTurn();
  context.turnContext.setToolCallPending(toolCall);

  const result = context.interruptActiveAssistantTurn();

  assert.equal(result.interrupted, true);
  assert.equal(turn.abortSignal.aborted, true);
  assert.equal(context.turnContext.responding, false);
  assert.equal(context.turnContext.getPending(), null);
  assert.equal(result.partialRecord, undefined);
  assert.deepEqual(result.noticeRecord, { role: 'local_notice', text: '已中断模型回答' });
  assert.deepEqual(result.interruptedToolRecords, [
    {
      role: 'tool_call',
      text: 'grep({"pattern":"hello"})',
      toolCallId: 'call-tool',
      toolName: 'grep',
      argumentsText: '{"pattern":"hello"}'
    },
    {
      role: 'tool_result',
      text: 'Tool execution was interrupted by the user before it returned a result.',
      toolCallId: 'call-tool',
      toolName: 'grep',
      ok: false,
      details: {kind: 'generic', interrupted: true}
    }
  ]);
  assert.deepEqual(context.transcriptContext.getResidentRecords(), [
    { role: 'user', text: 'use tool', metadata: {} },
    ...result.interruptedToolRecords,
    { role: 'local_notice', text: '已中断模型回答' }
  ]);
  const toolOperation = transcriptStore.operations
    .flatMap((operation) => (operation.op === 'batch' ? operation.operations : [operation]))
    .find((operation) => operation.op === 'append_records' && operation.records.some((record) => record.role === 'tool_call'));
  assert.deepEqual(toolOperation.records.map((record) => `${record.role}:${record.toolCallId}`), [
    'tool_call:call-tool',
    'tool_result:call-tool'
  ]);
});

test('AppContext closes every pending tool call in provider order with one journal batch', () => {
  const transcriptStore = createFakeTranscriptStore();
  const context = createContext({transcriptStore});
  const first = {callId: 'call-1', toolName: 'grep', argumentsText: '{"pattern":"one"}'};
  const second = {callId: 'call-2', toolName: 'read_files', argumentsText: '{"paths":["a.ts"]}'};

  context.beginUserTurn('inspect');
  context.beginAssistantTurn();
  context.turnContext.setToolCallPending(first);
  context.turnContext.setToolCallPending(second);

  const result = context.interruptActiveAssistantTurn();

  assert.deepEqual(result.interruptedToolRecords.map((record) => `${record.role}:${record.toolCallId}`), [
    'tool_call:call-1',
    'tool_result:call-1',
    'tool_call:call-2',
    'tool_result:call-2'
  ]);
  assert.deepEqual(
    result.interruptedToolRecords.filter((record) => record.role === 'tool_result').map((record) => record.ok),
    [false, false]
  );
  const toolOperation = transcriptStore.operations
    .flatMap((operation) => (operation.op === 'batch' ? operation.operations : [operation]))
    .find((operation) => operation.op === 'append_records' && operation.records.some((record) => record.role === 'tool_call'));
  assert.deepEqual(toolOperation.records.map((record) => `${record.role}:${record.toolCallId}`), [
    'tool_call:call-1',
    'tool_result:call-1',
    'tool_call:call-2',
    'tool_result:call-2'
  ]);
});

test('AppContext interrupts active assistant turn while waiting for provider with no pending preview', () => {
  const context = createContext();

  context.beginUserTurn('wait');
  const turn = context.beginAssistantTurn();

  const result = context.interruptActiveAssistantTurn();

  assert.equal(result.interrupted, true);
  assert.equal(turn.abortSignal.aborted, true);
  assert.equal(context.turnContext.responding, false);
  assert.equal(context.turnContext.getPending(), null);
  assert.equal(result.partialRecord, undefined);
  assert.deepEqual(result.noticeRecord, { role: 'local_notice', text: '已中断模型回答' });
  assert.equal(result.interruptedToolRecords, undefined);
});

test('UserQuestionPrompt Esc closes surface without interrupting assistant turn, then second Esc can interrupt', async () => {
  const context = createContext();
  const userQuestion = new UserQuestionPrompt(() => {});
  const call = {
    callId: 'call_questions',
    toolName: 'ask_user_questions',
    argumentsText: '{}'
  };

  context.beginUserTurn('need clarification');
  const turn = context.beginAssistantTurn();
  const pending = userQuestion.request(call, {
    questions: [
      { question: 'Pick?', options: [{ label: 'A' }] }
    ]
  });

  assert.equal(userQuestion.handleEvent({ type: INPUT_EVENTS.ESCAPE }), true);
  const cancelled = await pending;

  assert.equal(cancelled.ok, false);
  assert.deepEqual(JSON.parse(cancelled.text), { cancelled: true, reason: 'User cancelled ask_user_questions' });
  assert.equal(userQuestion.hasActiveRequest(), false);
  assert.equal(turn.abortSignal.aborted, false);
  assert.equal(context.turnContext.responding, true);
  assert.equal(context.turnContext.isCurrentAssistantTurn(turn), true);

  const interrupted = context.interruptActiveAssistantTurn();

  assert.equal(interrupted.interrupted, true);
  assert.equal(turn.abortSignal.aborted, true);
  assert.equal(context.turnContext.responding, false);
  assert.deepEqual(interrupted.noticeRecord, { role: 'local_notice', text: '已中断模型回答' });
});

test('UserQuestionPrompt shows trusted Worker source and exposes one cancellation operation', async () => {
  const userQuestion = new UserQuestionPrompt(() => {});
  const call = {callId: 'worker-question', toolName: 'ask_user_questions', argumentsText: '{}'};
  const pending = userQuestion.request(call, {
    questions: [{question: 'Proceed?', options: [{label: 'Yes'}, {label: 'No'}]}]
  }, {agentName: 'worker'});

  assert.equal(userQuestion.getSurface().title, 'QUESTION · WORKER');
  userQuestion.cancelActiveRequest('parent turn ended');
  assert.deepEqual(JSON.parse((await pending).text), {cancelled: true, reason: 'parent turn ended'});
  assert.equal(userQuestion.getSurface(), null);
});

test('UserQuestionPrompt and status detail format custom and malformed subagent names defensively', () => {
  const call = {callId: 'custom-question', toolName: 'ask_user_questions', argumentsText: '{}'};
  const customQuestion = new UserQuestionPrompt(() => {});
  customQuestion.request(call, {
    questions: [{question: 'Proceed?', options: [{label: 'Yes'}]}]
  }, {agentName: 'security-reviewer'});
  assert.equal(customQuestion.getSurface().title, 'QUESTION · security-reviewer');

  const invalidName = 'safe\u001b[31m\nINJECTED';
  const invalidQuestion = new UserQuestionPrompt(() => {});
  invalidQuestion.request(call, {
    questions: [{question: 'Proceed?', options: [{label: 'Yes'}]}]
  }, {agentName: invalidName});
  assert.equal(invalidQuestion.getSurface().title, 'QUESTION · Subagent');

  const context = createContext();
  context.subagentRunContext.acceptRecords([{
    role: 'subagent', text: 'inspect', agentName: invalidName, parentToolCallId: 'outer', runId: 'run',
    event: {kind: 'start', task: 'inspect'}
  }]);
  context.subagentRunContext.updateActivity({
    agentName: 'security-reviewer', phase: 'tool', runId: 'run', task: 'inspect', toolName: 'grep'
  });
  assert.equal(context.createRenderState().statusLine.detail, 'security-reviewer · grep');
  context.subagentRunContext.updateActivity({
    agentName: invalidName, phase: 'tool', runId: 'run', task: 'inspect', toolName: 'grep'
  });
  assert.equal(context.createRenderState().statusLine.detail, 'Subagent · grep');
});

test('UserQuestionPrompt supports multi-select answers and submits them from the final tab', async () => {
  let userQuestion;
  const surfaces = [];
  userQuestion = new UserQuestionPrompt(() => surfaces.push(userQuestion.getSurface()));
  const call = {
    callId: 'call_questions',
    toolName: 'ask_user_questions',
    argumentsText: '{}'
  };
  const pending = userQuestion.request(call, {
    questions: [
      {
        question: 'Pick many?',
        multiSelect: true,
        options: [
          {label: 'A'},
          {label: 'B'},
          {label: 'C'}
        ]
      },
      {
        question: 'Pick one?',
        options: [
          {label: 'Yes'},
          {label: 'No'}
        ]
      }
    ]
  });
  let resolved = false;
  pending.then(() => {
    resolved = true;
  });

  assert.equal(userQuestion.getSurface().selectionMode, 'multiple');
  assert.equal(userQuestion.getSurface().optionsTitle, '答案（多选）');
  assert.equal(userQuestion.getSurface().focusedIndex, 0);
  assert.deepEqual(userQuestion.getSurface().options.map((option) => option.checked), [false, false, false, false]);

  assert.equal(userQuestion.handleEvent({type: INPUT_EVENTS.SUBMIT}), true);
  await Promise.resolve();

  assert.equal(resolved, false);
  assert.equal(userQuestion.hasActiveRequest(), true);

  assert.equal(userQuestion.handleEvent({type: INPUT_EVENTS.TEXT, value: ' '}), true);
  assert.deepEqual(userQuestion.getSurface().options.map((option) => option.checked), [true, false, false, false]);

  assert.equal(userQuestion.handleEvent({type: INPUT_EVENTS.MOVE_DOWN}), true);
  assert.equal(userQuestion.handleEvent({type: INPUT_EVENTS.TEXT, value: ' '}), true);
  assert.deepEqual(userQuestion.getSurface().options.map((option) => option.checked), [true, true, false, false]);
  assert.equal(userQuestion.handleEvent({type: INPUT_EVENTS.TEXT, value: ' '}), true);
  assert.deepEqual(userQuestion.getSurface().options.map((option) => option.checked), [true, false, false, false]);

  assert.equal(userQuestion.handleEvent({type: INPUT_EVENTS.MOVE_DOWN}), true);
  assert.equal(userQuestion.handleEvent({type: INPUT_EVENTS.TEXT, value: ' '}), true);
  assert.deepEqual(userQuestion.getSurface().options.map((option) => option.checked), [true, false, true, false]);

  assert.equal(userQuestion.handleEvent({type: INPUT_EVENTS.MOVE_DOWN}), true);
  assert.equal(userQuestion.getSurface().focusedIndex, 3);
  assert.equal(userQuestion.handleEvent({type: INPUT_EVENTS.TEXT, value: 'custom'}), true);
  assert.equal(userQuestion.handleEvent({type: INPUT_EVENTS.TEXT, value: ' '}), true);
  assert.equal(userQuestion.handleEvent({type: INPUT_EVENTS.TEXT, value: 'answer'}), true);
  assert.equal(userQuestion.getSurface().options.at(-1).checked, true);
  assert.equal(userQuestion.getSurface().options.at(-1).inlineInput.text, 'custom answer');

  assert.equal(userQuestion.handleEvent({type: INPUT_EVENTS.SUBMIT}), true);
  assert.equal(userQuestion.getSurface().title, 'Question 2/2');
  assert.equal(userQuestion.getSurface().selectionMode, undefined);
  assert.equal(userQuestion.getSurface().optionsTitle, '答案（单选）');
  assert.equal(userQuestion.getSurface().focusedIndex, 0);
  assert.equal(userQuestion.getSurface().options.at(-1).inlineInput.text, '');

  assert.equal(userQuestion.handleEvent({type: INPUT_EVENTS.MOVE_DOWN}), true);
  assert.equal(userQuestion.handleEvent({type: INPUT_EVENTS.SUBMIT}), true);
  assert.equal(userQuestion.getSurface().title, '提交答案');
  assert.match(userQuestion.getSurface().message, /Pick many\?/);
  assert.match(userQuestion.getSurface().message, /A, C, Other：custom answer/);
  assert.match(userQuestion.getSurface().message, /Pick one\?/);
  assert.match(userQuestion.getSurface().message, /No/);
  assert.equal(resolved, false);

  assert.equal(userQuestion.handleEvent({type: INPUT_EVENTS.SUBMIT}), true);
  const result = await pending;

  assert.equal(resolved, true);
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(result.text), {
    answers: [
      {index: 0, multiSelect: true, selectedOptions: ['A', 'C', 'Other'], customText: 'custom answer'},
      {index: 1, selected: 'No'}
    ]
  });
  assert.equal(userQuestion.hasActiveRequest(), false);
  assert.ok(surfaces.some((surface) => surface && surface.selectionMode === 'multiple'));
});

test('UserQuestionPrompt preserves question drafts across tabs and keeps Other arrow editing local', () => {
  const userQuestion = new UserQuestionPrompt(() => {});
  const call = {
    callId: 'call_questions_tabs',
    toolName: 'ask_user_questions',
    argumentsText: '{}'
  };

  userQuestion.request(call, {
    questions: [
      {question: 'First?', options: [{label: 'A'}, {label: 'B'}]},
      {question: 'Second?', options: [{label: 'Yes'}, {label: 'No'}]}
    ]
  });

  userQuestion.handleEvent({type: INPUT_EVENTS.SUBMIT});
  assert.equal(userQuestion.getSurface().title, 'Question 2/2');

  userQuestion.handleEvent({type: INPUT_EVENTS.MOVE_LEFT});
  assert.equal(userQuestion.getSurface().title, 'Question 1/2');
  assert.deepEqual(userQuestion.getSurface().options.map((option) => option.selected), [true, false, false]);

  userQuestion.handleEvent({type: INPUT_EVENTS.MOVE_DOWN});
  assert.equal(userQuestion.getSurface().focusedIndex, 1);
  assert.deepEqual(userQuestion.getSurface().options.map((option) => option.selected), [true, false, false]);

  userQuestion.handleEvent({type: INPUT_EVENTS.MOVE_DOWN});
  assert.equal(userQuestion.getSurface().focusedIndex, 2);
  userQuestion.handleEvent({type: INPUT_EVENTS.TEXT, value: 'abc'});
  userQuestion.handleEvent({type: INPUT_EVENTS.MOVE_LEFT});
  assert.equal(userQuestion.getSurface().title, 'Question 1/2');
  assert.equal(userQuestion.getSurface().options.at(-1).inlineInput.cursor, 2);

  userQuestion.handleEvent({type: INPUT_EVENTS.MOVE_UP});
  userQuestion.handleEvent({type: INPUT_EVENTS.MOVE_RIGHT});
  assert.equal(userQuestion.getSurface().title, 'Question 2/2');
});

test('UserQuestionPrompt blocks incomplete submission and reports missing question tabs', () => {
  const userQuestion = new UserQuestionPrompt(() => {});
  const call = {
    callId: 'call_questions_validation',
    toolName: 'ask_user_questions',
    argumentsText: '{}'
  };

  userQuestion.request(call, {
    questions: [
      {question: 'First?', options: [{label: 'A'}]},
      {question: 'Second?', options: [{label: 'B'}]}
    ]
  });

  userQuestion.handleEvent({type: INPUT_EVENTS.MOVE_LEFT});
  assert.equal(userQuestion.getSurface().title, '提交答案');
  assert.match(userQuestion.getSurface().message, /未选择/);
  assert.deepEqual(userQuestion.getSurface().tabs.map((tab) => tab.status), ['missing', 'missing', 'blocked']);

  userQuestion.handleEvent({type: INPUT_EVENTS.SUBMIT});
  assert.match(userQuestion.getSurface().message, /请先回答：Q1、Q2/);
  assert.equal(userQuestion.hasActiveRequest(), true);
});

test('ToolApprovalPrompt Esc denies request without interrupting assistant turn, then next Esc can interrupt', async () => {
  const context = createContext();
  const toolApproval = new ToolApprovalPrompt(() => {});
  const call = {
    callId: 'call_tool',
    toolName: 'grep',
    argumentsText: '{"pattern":"hello"}'
  };

  context.beginUserTurn('use tool');
  const turn = context.beginAssistantTurn();
  const pending = toolApproval.request(call, { preview: 'grep hello' });

  assert.equal(toolApproval.handleEvent({ type: INPUT_EVENTS.ESCAPE }), true);
  const decision = await pending;

  assert.deepEqual(decision, { kind: 'deny' });
  assert.equal(toolApproval.hasActiveRequest(), false);
  assert.equal(turn.abortSignal.aborted, false);
  assert.equal(context.turnContext.responding, true);

  const interrupted = context.interruptActiveAssistantTurn();

  assert.equal(interrupted.interrupted, true);
  assert.equal(turn.abortSignal.aborted, true);
});

test('ToolApprovalPrompt toggles allow-all session state and returns cached decisions', async () => {
  let updateCount = 0;
  const toolApproval = new ToolApprovalPrompt(() => {
    updateCount += 1;
  });
  const call = {
    callId: 'call_tool',
    toolName: 'grep',
    argumentsText: '{"pattern":"hello"}'
  };

  assert.equal(toolApproval.isAllowAllForSession(), false);
  assert.equal(toolApproval.toggleAllowAllForSession(), true);
  assert.equal(toolApproval.isAllowAllForSession(), true);
  assert.equal(updateCount, 1);

  const decision = toolApproval.request(call);

  assert.deepEqual(decision, {kind: 'allow_all_for_session'});
  assert.equal(typeof decision.then, 'undefined');
  assert.equal(toolApproval.hasActiveRequest(), false);
  assert.equal(toolApproval.toggleAllowAllForSession(), false);
  assert.equal(toolApproval.isAllowAllForSession(), false);
  assert.equal(updateCount, 2);
});

test('ToolApprovalPrompt returns synchronous cached tool and command decisions', async () => {
  const toolApproval = new ToolApprovalPrompt(() => {});
  const toolCall = {
    callId: 'call_patch',
    toolName: 'apply_patch',
    argumentsText: '{"patch":"invalid"}'
  };
  const toolPending = toolApproval.request(toolCall);

  assert.equal(typeof toolPending.then, 'function');
  toolApproval.handleEvent({type: INPUT_EVENTS.MOVE_DOWN});
  toolApproval.handleEvent({type: INPUT_EVENTS.SUBMIT});
  assert.deepEqual(await toolPending, {kind: 'allow_tool_for_session', toolName: 'apply_patch'});

  const cachedToolDecision = toolApproval.request({...toolCall, callId: 'call_patch_cached'});
  assert.deepEqual(cachedToolDecision, {kind: 'allow_tool_for_session', toolName: 'apply_patch'});
  assert.equal(typeof cachedToolDecision.then, 'undefined');
  assert.equal(toolApproval.hasActiveRequest(), false);

  const commandApproval = new ToolApprovalPrompt(() => {});
  const commandCall = {
    callId: 'call_bash',
    toolName: 'run_bash_command',
    argumentsText: '{"command":"rm --help"}'
  };
  const commandPending = commandApproval.request(commandCall);

  assert.equal(typeof commandPending.then, 'function');
  commandApproval.handleEvent({type: INPUT_EVENTS.MOVE_DOWN});
  commandApproval.handleEvent({type: INPUT_EVENTS.SUBMIT});
  assert.deepEqual(await commandPending, {
    kind: 'allow_command_for_session',
    toolName: 'run_bash_command',
    command: 'rm --help'
  });

  const cachedCommandDecision = commandApproval.request({...commandCall, callId: 'call_bash_cached'});
  assert.deepEqual(cachedCommandDecision, {
    kind: 'allow_command_for_session',
    toolName: 'run_bash_command',
    command: 'rm --help'
  });
  assert.equal(typeof cachedCommandDecision.then, 'undefined');
  assert.equal(commandApproval.hasActiveRequest(), false);
});

test('AppContext keeps stale assistant turn cleanup from clearing a newer turn', () => {
  const context = createContext();

  context.beginUserTurn('first');
  const firstTurn = context.beginAssistantTurn();
  const secondTurn = context.beginAssistantTurn();

  context.turnContext.clearAssistantTurnIfCurrent(firstTurn);

  assert.equal(context.turnContext.isCurrentAssistantTurn(firstTurn), false);
  assert.equal(context.turnContext.isCurrentAssistantTurn(secondTurn), true);
});

test('AppContext change history writes stay constant per turn instead of growing with stack depth', (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-history-growth-'));
  t.after(() => fs.rmSync(rootDir, {recursive: true, force: true}));
  const cwd = '/tmp/echo_tui/history-growth';
  const store = createTranscriptStore({rootDir});
  const context = createContext({transcriptStore: store, cwd});

  context.transcriptContext.appendRecord({role: 'user', text: 'base'});
  // 每个 checkpoint 都内联这份摘要，因此整份重写会让第 N 轮重写 N 份摘要。
  context.transcriptContext.applyCompaction({
    summaryText: 's'.repeat(20000),
    activeStartIndex: 1,
    createdAt: '2026-05-19T00:00:00.000Z'
  });

  for (let turn = 0; turn < 100; turn += 1) {
    context.beginChangeCheckpoint();
    context.transcriptContext.appendRecord({role: 'user', text: `turn ${turn}`});
    context.finalizeChangeCheckpoint();
  }

  const journalPath = store.getSessionFilePath(cwd, context.transcriptContext.currentSessionId);
  const entries = fs.readFileSync(journalPath, 'utf8').trim().split('\n')
    .map((line) => ({line, entry: JSON.parse(line)}));
  // 只测 push 行不足以证明没有整份重写：必须同时断言 journal 里不存在整份替换或弹出。
  assert.equal(entries.filter(({entry}) => entry.op === 'set_change_history').length, 0);
  assert.equal(entries.filter(({entry}) => entry.op === 'pop_change_checkpoint').length, 0);
  const pushBytes = entries
    .filter(({entry}) => entry.op === 'push_change_checkpoint')
    .map(({line}) => Buffer.byteLength(line));

  assert.equal(pushBytes.length, 100);
  // 栈深 1 与栈深 100 的单次写入同阶：写入量不随栈深增长。
  assert.ok(pushBytes.at(-1) < pushBytes[0] * 1.5, `first=${pushBytes[0]} last=${pushBytes.at(-1)}`);
  // 线性度：100 轮的字节量约为前 10 轮的 10 倍；整份重写会是约 100 倍。
  const firstTen = pushBytes.slice(0, 10).reduce((sum, bytes) => sum + bytes, 0);
  const all = pushBytes.reduce((sum, bytes) => sum + bytes, 0);
  assert.ok(all / firstTen < 20, `ratio=${all / firstTen}`);
});

test('AppContext projects the estimated output rate only inside an active assistant turn', () => {
  const context = createContext();

  context.beginUserTurn('measure throughput');
  context.beginAssistantTurn();

  // turn 刚建立、还没有任何增量时速率仍是 0：这正是"模型尚未出词"的可见反馈。
  assert.equal(context.createRenderState().statusLine.outputRatePerSecond, 0);

  context.turnContext.recordStreamDelta('abcdefgh');
  assert.ok(context.createRenderState().statusLine.outputRatePerSecond > 0);
});

test('AppContext stops projecting output rate outside an active assistant turn', () => {
  const context = createContext();

  context.beginUserTurn('local work');
  context.turnContext.beginShellCommand('ls', false);

  // shell 本地执行复用 working 状态但没有模型出词，不应显示速率。
  assert.equal(context.createRenderState().statusLine.outputRatePerSecond, undefined);

  context.turnContext.responding = false;
  context.beginUserTurn('after shell');
  context.beginAssistantTurn();
  context.turnContext.recordStreamDelta('abcdefgh');
  assert.ok(context.createRenderState().statusLine.outputRatePerSecond > 0);

  context.turnContext.responding = false;
  assert.equal(context.createRenderState().statusLine.outputRatePerSecond, undefined);
});

test('AppContext status line keeps the turn timer while a subagent run is active', () => {
  const context = createContext();

  context.beginUserTurn('delegate');
  context.beginAssistantTurn();
  context.turnContext.enterSpinnerState('working');
  // 主 turn 已经跑了 65s，而子 agent 的计时器刚从 0 开始。
  context.turnContext.workingStartedAt = Date.now() - 65000;
  // 子运行必须先由记录注册，之后的活动快照才会进入 footer 投影。
  context.subagentRunContext.acceptRecords([{
    role: 'subagent',
    text: 'investigate',
    agentName: 'explorer',
    parentToolCallId: 'outer',
    runId: 'run-1',
    event: {kind: 'start', task: 'investigate'}
  }]);
  context.subagentRunContext.updateActivity({
    agentName: 'explorer',
    phase: 'tool',
    runId: 'run-1',
    task: 'investigate',
    toolName: 'grep'
  });

  const renderState = context.createRenderState();

  assert.equal(renderState.pending.kind, 'subagent');
  assert.equal(renderState.statusLine.detail, 'explorer · grep');
  assert.equal(renderState.statusLine.activity.kind, 'working');
  // 子 agent 的 elapsedMs 从它自己的 run 开始计；状态行必须继续显示本轮累积时间。
  assert.ok(renderState.statusLine.activity.elapsedMs >= 65000, String(renderState.statusLine.activity.elapsedMs));
});

test('AppContext status line falls back to parallel subagent activity without a turn timer', () => {
  const context = createContext();

  context.subagentRunContext.acceptRecords([
    {
      role: 'subagent',
      text: 'first',
      agentName: 'explorer',
      parentToolCallId: 'outer-1',
      runId: 'run-1',
      event: {kind: 'start', task: 'first', parallelSize: 2}
    },
    {
      role: 'subagent',
      text: 'second',
      agentName: 'explorer',
      parentToolCallId: 'outer-2',
      runId: 'run-2',
      event: {kind: 'start', task: 'second', parallelSize: 2}
    }
  ]);
  context.subagentRunContext.updateActivity({agentName: 'explorer', phase: 'thinking', runId: 'run-1', task: 'first'});
  context.subagentRunContext.updateActivity({agentName: 'explorer', phase: 'tool', runId: 'run-2', task: 'second', toolName: 'grep'});

  const renderState = context.createRenderState();

  // 与 render 层同一优先级：没有主 turn 计时器时，并行子运行取最长 elapsed。
  assert.equal(renderState.pending.kind, 'subagents');
  assert.equal(renderState.statusLine.activity.kind, 'working');
  assert.equal(typeof renderState.statusLine.activity.elapsedMs, 'number');
});

/** 目录切换测试仍需真实进入源目录（按 cwd 分区），因此用 realpath 化的临时目录并在 finally 恢复。 */
function createCwdSwitchHarness() {
  const originalCwd = process.cwd();
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-cwd-switch-root-'));
  const fromCwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'echo-cwd-switch-from-')));
  const toCwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'echo-cwd-switch-to-')));
  const transcriptStore = createTranscriptStore({rootDir});
  const settingsStore = createSessionModelSettingsStore(transcriptStore);

  process.chdir(fromCwd);

  return {
    fromCwd,
    toCwd,
    transcriptStore,
    settingsStore,
    restore() {
      process.chdir(originalCwd);
    }
  };
}

test('switchCwd migrates the current session journal and keeps appending in the new directory', () => {
  const harness = createCwdSwitchHarness();

  try {
    const context = createContext({
      cwd: () => process.cwd(),
      transcriptStore: harness.transcriptStore,
      sessionModelSettingsStore: harness.settingsStore
    });
    context.transcriptContext.appendRecord({role: 'user', text: 'hello'});
    const sessionId = context.transcriptContext.getCurrentSessionId();
    context.setContextUsage({usedTokens: 100, contextWindow: 1000, source: 'provider'});

    const result = context.switchCwd(harness.toCwd);

    assert.deepEqual(result, {ok: true, cwd: harness.toCwd, changed: true, migrated: true});
    // /resume 走命令端口时会补一次 clearContextUsage；switchCwd 绕过了端口，必须自己清。
    assert.equal(context.getContextUsage(), null);
    // 工作目录只属于这个实例：切换不调用 process.chdir，其他标签与进程本身都不受影响。
    assert.equal(process.cwd(), harness.fromCwd);
    assert.equal(context.getCurrentCwd(), harness.toCwd);
    assert.equal(context.transcriptContext.getCurrentSessionId(), sessionId);
    assert.deepEqual(context.transcriptContext.getResidentRecords().map((record) => record.text), ['hello']);
    assert.equal(fs.existsSync(harness.transcriptStore.getSessionFilePath(harness.fromCwd, sessionId)), false);
    assert.equal(fs.existsSync(harness.transcriptStore.getSessionFilePath(harness.toCwd, sessionId)), true);

    context.transcriptContext.appendRecord({role: 'assistant', text: 'next'});
    assert.deepEqual(
      harness.transcriptStore.loadSession(harness.toCwd, sessionId).session.records.map((record) => record.text),
      ['hello', 'next']
    );
    assert.equal(harness.transcriptStore.loadSession(harness.fromCwd, sessionId), null);
  } finally {
    harness.restore();
  }
});

test('switchCwd carries session sidecars and keeps the session usable after reload', () => {
  const harness = createCwdSwitchHarness();

  try {
    const relaunch = [];
    const context = createContext({
      cwd: () => process.cwd(),
      transcriptStore: harness.transcriptStore,
      sessionModelSettingsStore: harness.settingsStore
    });
    context.attachToolApprovalPrompt({
      clearForNewSession() {},
      discardSession() {},
      inheritToNewSession() {},
      relocateSession(fromCwd, toCwd, sessionId) {
        relaunch.push({fromCwd, toCwd, sessionId});
      },
      restoreForSession() {}
    });
    context.transcriptContext.appendRecord({role: 'user', text: 'hello'});
    const sessionId = context.transcriptContext.getCurrentSessionId();
    harness.settingsStore.write(harness.fromCwd, {
      sessionId,
      modelProfileId: 'profile-a',
      reasoningEffortOverride: 'none'
    });

    assert.equal(context.switchCwd(harness.toCwd).ok, true);

    assert.deepEqual(relaunch, [{fromCwd: harness.fromCwd, toCwd: harness.toCwd, sessionId}]);
    const moved = harness.settingsStore.read(harness.toCwd, sessionId);
    assert.equal(moved.kind, 'found');
    assert.equal(moved.settings.modelProfileId, 'profile-a');
    assert.equal(moved.settings.reasoningEffortOverride, 'none');
    assert.deepEqual(harness.settingsStore.read(harness.fromCwd, sessionId), {kind: 'missing'});
  } finally {
    harness.restore();
  }
});

test('switchCwd on an empty session only changes the working directory', () => {
  const harness = createCwdSwitchHarness();

  try {
    const context = createContext({
      cwd: () => process.cwd(),
      transcriptStore: harness.transcriptStore,
      sessionModelSettingsStore: harness.settingsStore
    });
    context.setContextUsage({usedTokens: 42, contextWindow: 1000, source: 'provider'});

    const result = context.switchCwd(harness.toCwd);

    assert.deepEqual(result, {ok: true, cwd: harness.toCwd, changed: true, migrated: false});
    assert.equal(context.getContextUsage(), null);
    // 目录只属于本实例：进程本身仍停在源目录。
    assert.equal(process.cwd(), harness.fromCwd);
    assert.equal(context.transcriptContext.getCurrentSessionId(), null);
    assert.deepEqual(fs.readdirSync(harness.toCwd), []);

    // 首次提交必须落在新分区，而不是回填源目录。
    context.transcriptContext.appendRecord({role: 'user', text: 'first'});
    const sessionId = context.transcriptContext.getCurrentSessionId();
    assert.equal(context.getCurrentCwd(), harness.toCwd);
    assert.equal(harness.transcriptStore.loadSession(harness.fromCwd, sessionId), null);
    assert.equal(harness.transcriptStore.loadSession(harness.toCwd, sessionId).session.records.length, 1);
  } finally {
    harness.restore();
  }
});

test('switchCwd keeps the working directory and session when the journal cannot be relocated', () => {
  const harness = createCwdSwitchHarness();

  try {
    const context = createContext({
      cwd: () => process.cwd(),
      transcriptStore: harness.transcriptStore,
      sessionModelSettingsStore: harness.settingsStore
    });
    context.transcriptContext.appendRecord({role: 'user', text: 'hello'});
    const sessionId = context.transcriptContext.getCurrentSessionId();
    fs.rmSync(harness.transcriptStore.getSessionFilePath(harness.fromCwd, sessionId));

    const result = context.switchCwd(harness.toCwd);

    assert.equal(result.ok, false);
    assert.match(result.error, /已不存在/);
    assert.equal(process.cwd(), harness.fromCwd);
    assert.equal(context.getCurrentCwd(), harness.fromCwd);
    assert.equal(context.transcriptContext.getCurrentSessionId(), sessionId);
    assert.equal(fs.existsSync(harness.transcriptStore.getSessionFilePath(harness.toCwd, sessionId)), false);
  } finally {
    harness.restore();
  }
});

test('switchCwd reports no change when the target is already the current directory', () => {
  const harness = createCwdSwitchHarness();

  try {
    const context = createContext({
      cwd: () => process.cwd(),
      transcriptStore: harness.transcriptStore,
      sessionModelSettingsStore: harness.settingsStore
    });
    context.transcriptContext.appendRecord({role: 'user', text: 'hello'});
    const journalPath = context.transcriptContext.getCurrentSessionJournalPath();
    const before = fs.readFileSync(journalPath, 'utf8');

    assert.deepEqual(context.switchCwd(harness.fromCwd), {
      ok: true,
      cwd: harness.fromCwd,
      changed: false,
      migrated: false
    });
    assert.equal(fs.readFileSync(journalPath, 'utf8'), before);
  } finally {
    harness.restore();
  }
});
