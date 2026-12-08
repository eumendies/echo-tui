const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {createCommandHost, createCopyableRecords} = require('../../src/app/command/command-host');
const {ModelContext} = require('../../src/app/state/model-context');
const {readBuiltinTheme} = require('../../src/config/theme-config');
const {UserConfigContext} = require('../../src/config/user-config-context');
const {SurfaceViewStore} = require('../../src/app/command/surface-view-store');

function withTemporaryThemeConfig(content, callback) {
  const originalHomedir = os.homedir;
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-theme-host-'));
  const themePath = path.join(homeDir, '.echo', 'theme.json');

  fs.mkdirSync(path.dirname(themePath), {recursive: true});
  if (content !== null) {
    fs.writeFileSync(themePath, content, 'utf8');
  }
  os.homedir = () => homeDir;

  try {
    return callback({
      readThemeConfig() {
        return JSON.parse(fs.readFileSync(themePath, 'utf8'));
      },
      themePath
    });
  } finally {
    os.homedir = originalHomedir;
    fs.rmSync(homeDir, {recursive: true, force: true});
  }
}

function withTemporaryUserConfig(content, callback) {
  const originalHomedir = os.homedir;
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-host-config-'));
  const configPath = path.join(homeDir, '.echo', 'config.json');

  fs.mkdirSync(path.dirname(configPath), {recursive: true});
  if (content !== null) {
    fs.writeFileSync(configPath, content, 'utf8');
  }
  os.homedir = () => homeDir;

  function cleanup() {
    os.homedir = originalHomedir;
    fs.rmSync(homeDir, {recursive: true, force: true});
  }

  try {
    const result = callback({
      configPath,
      readConfig() {
        return JSON.parse(fs.readFileSync(configPath, 'utf8'));
      }
    });

    if (result && typeof result.then === 'function') {
      return result.finally(cleanup);
    }

    cleanup();
    return result;
  } catch (error) {
    cleanup();
    throw error;
  }
}

function createHostHarness(options = {}) {
  const setThemes = [];
  const userConfigContext = options.userConfigContext || new UserConfigContext();
  const calls = {
    contextUsageClears: 0,
    hookConfigs: [],
    modelRefreshes: 0,
    resizeRecoveries: 0,
    settingsRefreshes: 0
  };
  const appContext = {
      captureUserConfigSnapshot() {
        return (options.appUserConfigContext || userConfigContext).capture();
      },
      clearContextUsage() {
        calls.contextUsageClears += 1;
      },
      getCurrentCwd() {
        return options.cwd || '/tmp/echo_tui';
      },
      getInteractionMode() {
        return options.interactionMode || 'plan';
      },
      setMcpBootstrapStatus() {},
      modelContext: options.modelContext || {
        createActiveLlmConfig() {
          return {error: 'LLM 配置缺少 models'};
        },
        createStatusInfo() {
          return {error: 'LLM 配置缺少 models'};
        },
        refreshModelState() {
          calls.modelRefreshes += 1;
        }
      },
      applyModelConfigSnapshot() {
        calls.modelRefreshes += 1;
        return options.modelContext?.refreshModelState() || false;
      },
      applyAppSettingsSnapshot() {
        calls.settingsRefreshes += 1;
        return {
          agentInstructionFileChanged: false,
          reasoningVisibilityChanged: false,
          skillCatalogContextRatioChanged: true,
          slashSuggestionLimitChanged: false
        };
      },
      transcriptContext: {
        getCurrentSessionId() {
          return options.sessionId || null;
        },
        listReferenceSessions() {
          return [];
        },
        loadReferenceSession() {
          return null;
        }
      },
      conversationReferenceContext: {
        getPending() {
          return null;
        },
        setPending() {},
        beginPreparation() {
          return new AbortController();
        },
        cancelPreparation() {
          return false;
        },
        completePreparation() {
          return false;
        },
        failPreparation() {},
        isPreparing() {
          return false;
        },
        clear() {}
      },
      turnContext: {
        startSpinner() {},
        stopSpinner() {},
        clearWorking() {}
      },
      setTheme(theme) {
        setThemes.push(theme);
      }
    };
  userConfigContext.subscribe((change) => {
    const modelChanged = change.domains.llm ? appContext.applyModelConfigSnapshot(change.snapshot) : false;
    const settingsRefresh = change.domains.appSettings
      ? appContext.applyAppSettingsSnapshot(change.snapshot)
      : null;
    if ((change.domains.llm && !modelChanged) || change.domains.tools) {
      appContext.clearContextUsage();
    }
    if (settingsRefresh?.reasoningVisibilityChanged) {
      calls.resizeRecoveries += 1;
    }
  });
  const host = createCommandHost({
    viewStore: new SurfaceViewStore(),
    btw: {
      open() {},
      handleEvent() {},
      close() {}
    },
    appContext,
    renderRecords() {},
    notifyNotice() {},
    exit() {},
    // CommandHostApp['assistant'] 要求该端口可用；缺失会让 fake host 不满足真实协议。
    submitUserMessage: async () => true,
    hooks: {
      updateConfig(config) {
        calls.hookConfigs.push(config);

        if (options.reloadError) {
          throw new Error(options.reloadError);
        }
      }
    },
    mcpManager: options.mcpManager || {
      getDiagnostics() {
        return [];
      },
      listTools() {
        return [];
      },
      async reload() {}
    },
    render() {},
    renderResizeRecovery() {
      calls.resizeRecoveries += 1;
    },
    usageStore: {
      listDailyUsage() {
        return [];
      }
    },
    userConfigContext
  });

  return {calls, host, setThemes};
}

function createModelContext() {
  const userConfigContext = new UserConfigContext();
  return new ModelContext({
    config: {
      getModelInfo() {
        return userConfigContext.refresh().snapshot.getLlmModelConfigInfo();
      },
      resolveLlmConfig(options) {
        return userConfigContext.capture().resolveLlmConfig(options);
      }
    }
  });
}

function writeProjectSkill(cwd, name, description = 'Test skill') {
  const rootDir = path.join(cwd, '.echo', 'skills');
  const skillDir = path.join(rootDir, name);
  fs.mkdirSync(skillDir, {recursive: true});
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n`, 'utf8');
  return rootDir;
}

test('createCommandHost composes the complete command protocol from domain ports', () => {
  const {host} = createHostHarness();

  // 端口集合是运行时协议：每个域都必须存在；插入顺序不是契约。
  assert.deepEqual(Object.keys(host).sort(), [
    'agents', 'assistant', 'background', 'btw', 'clipboard', 'config', 'context', 'diff', 'hooks',
    'mcp', 'memory', 'mode', 'model', 'notice', 'prompts', 'reference', 'skills', 'status', 'theme', 'transcript',
    'ui', 'undo', 'usage', 'view', 'workspace'
  ]);
  for (const method of ['listSessionSummaries', 'loadSessionPreview', 'cancelPreparation', 'prepare', 'prepareForSubmission']) {
    assert.equal(typeof host.reference[method], 'function', method);
  }
});

test('createCommandHost rejects a UserConfigContext different from AppContext', () => {
  const appUserConfigContext = new UserConfigContext();
  const commandUserConfigContext = new UserConfigContext();

  assert.throws(
    () => createHostHarness({appUserConfigContext, userConfigContext: commandUserConfigContext}),
    /必须共享同一个 UserConfigContext/
  );
  appUserConfigContext.close();
  commandUserConfigContext.close();
});

test('CommandHost theme facade lists selected builtin theme and applies selection', () => {
  withTemporaryThemeConfig(JSON.stringify({
    theme: 'amber',
    footer: {
      colors: {
        accent: '#010203'
      }
    }
  }), ({readThemeConfig}) => {
    const {calls, host, setThemes} = createHostHarness();
    const themes = host.theme.listThemes();
    const selected = themes.filter((theme) => theme.selected);
    const violetTheme = readBuiltinTheme('violet');

    // 主题从随包目录动态枚举：只验证排序与关键项，不钉死全量清单。
    const themeIds = themes.map((theme) => theme.id);
    assert.deepEqual([...themeIds].sort(), themeIds);
    for (const expectedId of ['default', 'amber', 'violet']) {
      assert.ok(themeIds.includes(expectedId), expectedId);
    }
    assert.deepEqual(selected.map((theme) => theme.id), ['amber']);
    assert.deepEqual(host.theme.selectTheme('violet'), {ok: true});
    assert.equal(readThemeConfig().theme, 'violet');
    assert.deepEqual(readThemeConfig().footer.colors.accent, '#010203');
    assert.equal(calls.resizeRecoveries, 1);
    assert.equal(setThemes.length, 1);
    assert.deepEqual(setThemes[0].footer.colors.accent, {kind: 'rgb', value: [1, 2, 3]});
    assert.deepEqual(setThemes[0].footer.colors.accentStrong, violetTheme.footer.colors.accentStrong);
  });
});

test('CommandHost memory facade persists user memories without exposing filesystem access to handlers', () => {
  withTemporaryUserConfig(null, () => {
    const {host} = createHostHarness();
    const created = host.memory.create('使用 TypeScript');

    assert.equal(created.ok, true);
    assert.equal(host.memory.list().memories[0].content, '使用 TypeScript');
    assert.equal(host.memory.update(created.memories[0].id, '使用 TypeScript 和中文注释').ok, true);
    assert.equal(host.memory.delete(created.memories[0].id).ok, true);
    assert.deepEqual(host.memory.list(), {ok: true, memories: []});
  });
});

test('CommandHost prompts facade stores presets and assembles submissions without exposing the file path', () => {
  withTemporaryUserConfig(null, () => {
    const {host} = createHostHarness();

    assert.deepEqual(host.prompts.list(), {ok: true, prompts: []});
    assert.deepEqual(host.prompts.listDescriptors(), []);

    const saved = host.prompts.save({name: 'pr-notes', description: '生成 PR 说明', body: '根据当前改动生成 PR 说明。'});
    assert.equal(saved.ok, true);
    assert.deepEqual(host.prompts.listDescriptors(), [{name: 'pr-notes', description: '生成 PR 说明'}]);

    // 参数以空行追加到正文末尾；metadata 只带上参数原文，不重复正文。
    assert.deepEqual(host.prompts.createSubmission('pr-notes', '  这次只写风险  '), {
      ok: true,
      text: '根据当前改动生成 PR 说明。\n\n这次只写风险',
      metadata: {promptInvocation: {name: 'pr-notes', argumentsText: '这次只写风险'}}
    });
    assert.deepEqual(host.prompts.createSubmission('pr-notes', '   '), {
      ok: true,
      text: '根据当前改动生成 PR 说明。',
      metadata: {promptInvocation: {name: 'pr-notes'}}
    });
    assert.deepEqual(host.prompts.createSubmission('missing'), {ok: false, reason: 'missing'});

    // 保存失败把字段带回给面板，handler 不需要自己判断哪一列出错。
    assert.deepEqual(host.prompts.save({name: 'Release Notes', body: 'x'}), {
      ok: false,
      error: '调用命令仅限小写字母、数字和单个连字符',
      field: 'name'
    });

    // 补全描述来自可能被手工编辑的文件：控制序列必须在进入补全前剥掉。
    assert.equal(host.prompts.save({name: 'hostile', description: 'a\u001b[31mb', body: 'c'}).ok, true);
    assert.deepEqual(host.prompts.listDescriptors(), [
      {name: 'pr-notes', description: '生成 PR 说明'},
      {name: 'hostile', description: 'a[31mb'}
    ]);

    host.prompts.remove('hostile');
    assert.deepEqual(host.prompts.remove('pr-notes'), {ok: true, prompts: []});
  });
});

test('CommandHost skill invocation exposes effective root model and effort overrides separately from metadata', () => {
  withTemporaryUserConfig(JSON.stringify({}), ({configPath}) => {
    const homeDir = path.dirname(path.dirname(configPath));
    const cwd = path.join(homeDir, 'project');
    const rootDir = writeProjectSkill(cwd, 'review', 'Review code');
    fs.writeFileSync(path.join(rootDir, 'skills.json'), JSON.stringify({
      schemaVersion: 2,
      disabled: [],
      effortOverrides: {review: 'none'},
      modelOverrides: {review: 'review-profile'}
    }), 'utf8');
    const {host} = createHostHarness({cwd});
    const result = host.skills.createSkillInvocation('review', 'src/foo.ts');

    assert.equal(result.ok, true);
    assert.equal(result.modelProfileId, 'review-profile');
    assert.equal(result.reasoningEffortOverride, 'none');
    assert.equal('modelProfileId' in result.metadata.skillInvocation, false);
    assert.equal('reasoningEffortOverride' in result.metadata.skillInvocation, false);
    assert.match(result.text, /\[Skill Invocation\]/);
    assert.match(result.text, /\[User Request\]\nsrc\/foo\.ts/);
  });
});

test('CommandHost memory facade manages scoped agent catalogs through current cwd', () => {
  withTemporaryUserConfig(null, () => {
    const {host} = createHostHarness();
    const created = host.memory.addAgentMemory({catalog: 'rendering', description: 'Terminal rules', content: 'Use real cursors'});
    assert.equal(created.ok, true);
    const listed = host.memory.listAgentCatalogs();
    assert.equal(listed.ok, true);
    assert.equal(listed.catalogs[0].scope.kind, 'project');
    const read = host.memory.readAgentCatalog('rendering');
    assert.equal(read.ok, true);
    assert.equal(read.memories[0].content, 'Use real cursors');
    assert.equal(host.memory.setAgentCatalogEnabled('rendering', false).catalog.enabled, false);
    assert.equal(host.memory.setAgentItemEnabled('rendering', read.memories[0].id, false).memories[0].enabled, false);
    assert.equal(host.memory.updateAgentItem('rendering', read.memories[0].id, 'Use terminal cursors').ok, true);
    assert.equal(host.memory.removeAgentItem('rendering', read.memories[0].id).removedCatalog, true);
  });
});

test('CommandHost theme facade keeps current theme when selection cannot be saved', () => {
  withTemporaryThemeConfig('{broken', () => {
    const {calls, host, setThemes} = createHostHarness();
    const result = host.theme.selectTheme('amber');

    assert.equal(result.ok, false);
    assert.match(result.error, /无法读取/);
    assert.equal(calls.resizeRecoveries, 0);
    assert.deepEqual(setThemes, []);
  });
});

test('CommandHost hooks facade saves draft and reloads dispatcher config', () => {
  withTemporaryUserConfig(JSON.stringify({theme: 'amber', hooks: {assistant_turn_end: ['echo old']}}), ({readConfig}) => {
    const {calls, host} = createHostHarness();
    const draft = host.hooks.readDraft();
    const assistantTurnEnd = draft.events.find((eventDraft) => eventDraft.event === 'assistant_turn_end');

    assert.deepEqual(assistantTurnEnd.entries, [{command: 'echo old', enabled: true, timeoutMs: 5000}]);
    assistantTurnEnd.entries = [
      {command: 'echo new', enabled: true, timeoutMs: 1000},
      {command: 'echo disabled', enabled: false, timeoutMs: 1000}
    ];

    assert.deepEqual(host.hooks.saveDraft(draft), {ok: true});
    assert.deepEqual(readConfig(), {
      theme: 'amber',
      hooks: {
        assistant_turn_end: [
          {command: 'echo new', timeoutMs: 1000},
          {command: 'echo disabled', timeoutMs: 1000, enabled: false}
        ]
      }
    });
    assert.deepEqual(calls.hookConfigs, [{assistant_turn_end: [{command: 'echo new', timeoutMs: 1000}]}]);
  });
});

test('CommandHost hooks facade reports save and reload failures without transcript side effects', () => {
  withTemporaryUserConfig('{broken', () => {
    const {calls, host} = createHostHarness();
    const draft = {
      configPath: path.join(os.homedir(), '.echo', 'config.json'),
      diagnostics: [],
      events: [
        {event: 'assistant_turn_start', entries: [{command: 'echo valid', enabled: true, timeoutMs: 1000}]},
        {event: 'assistant_turn_end', entries: []},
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
    };
    const result = host.hooks.saveDraft(draft);

    assert.equal(result.ok, false);
    assert.match(result.error, /不是有效 JSON/);
    assert.deepEqual(calls.hookConfigs, []);
  });

  withTemporaryUserConfig(JSON.stringify({}), () => {
    const {calls, host} = createHostHarness({reloadError: 'reload failed'});
    const draft = host.hooks.readDraft();
    draft.events[0].entries.push({command: 'echo valid', enabled: true, timeoutMs: 1000});
    const result = host.hooks.saveDraft(draft);

    assert.equal(result.ok, false);
    assert.match(result.error, /reload failed/);
    assert.deepEqual(calls.hookConfigs, [{assistant_turn_start: [{command: 'echo valid', timeoutMs: 1000}]}]);
  });

});

test('CommandHost hooks facade creates synthetic payload and maps test result', async () => {
  await withTemporaryUserConfig(JSON.stringify({}), async () => {
    const cwd = process.cwd();
    const {host} = createHostHarness({cwd});

    const result = await host.hooks.testEntry('tool_call_start', {
      command: 'node -e "let s = \'\'; process.stdin.on(\'data\', c => s += c); process.stdin.on(\'end\', () => { const p = JSON.parse(s); process.stdout.write(process.env.ECHO_HOOK_EVENT + \':\' + p.toolName + \':\' + p.cwd); });"',
      enabled: false,
      timeoutMs: 1000
    });

    assert.equal(result.ok, true);
    assert.match(result.stdout, new RegExp(`tool_call_start:hook_test:${cwd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    assert.equal(result.stderr, '');
  });
});

test('CommandHost MCP save reloads once from the installed revision without another config read', async () => {
  await withTemporaryUserConfig(JSON.stringify({
    mcp: {
      enabled: true,
      servers: {
        docs: {enabled: true, transport: 'http', url: 'https://example.invalid/mcp'}
      }
    }
  }), async ({configPath}) => {
    let reads = 0;
    let reloads = 0;
    const context = new UserConfigContext({
      configPath,
      readFile(filePath, encoding) {
        reads += 1;
        return fs.readFileSync(filePath, encoding);
      }
    });
    const mcpManager = {
      getDiagnostics() { return []; },
      listTools() { return []; },
      async reload() {
        reloads += 1;
        assert.equal(context.capture().getMcpConfig().servers.length, 0);
      }
    };
    const {host} = createHostHarness({mcpManager, userConfigContext: context});
    const result = await host.mcp.saveConfigDraft({
      enabled: true,
      servers: [{
        id: 'server-1',
        name: 'docs',
        originalName: 'docs',
        editable: true,
        enabled: false,
        transport: 'http',
        url: 'https://example.invalid/mcp',
        args: [],
        env: [],
        headers: [],
        timeoutMs: 30_000
      }]
    });

    assert.deepEqual(result, {ok: true, diagnostics: []});
    assert.equal(reads, 2);
    assert.equal(reloads, 1);
    assert.equal(context.capture().revision, 2);
    context.close();
  });
});

test('CommandHost MCP prompt facade exposes normalized commands and reads messages through the manager', async () => {
  const mcpManager = {
    getDiagnostics() { return []; },
    listTools() { return []; },
    listPrompts() {
      return [{
        serverName: 'docs api',
        promptName: 'code review',
        description: 'Review code',
        arguments: [{name: 'code', required: true}]
      }];
    },
    async getPrompt(serverName, promptName, args) {
      return {messages: [{role: 'user', content: {kind: 'text', text: `${serverName}|${promptName}|${args.code}`}}]};
    },
    async reload() {}
  };
  const {host} = createHostHarness({mcpManager});

  // 命令名把 server/prompt 里的空白归一为 `-`；描述符与目录共用同一份归一结果。
  assert.deepEqual(host.mcp.listPromptCommands(), [{name: 'docs-api:code-review', description: 'Review code'}]);
  assert.equal(host.mcp.listPrompts()[0].commandName, 'docs-api:code-review');

  assert.deepEqual(await host.mcp.getPromptMessages('docs api', 'code review', {code: 'x'}), {
    ok: true,
    messages: [{role: 'user', content: {kind: 'text', text: 'docs api|code review|x'}}]
  });

  // 目录未命中返回 missing 且不调用 manager；调用失败返回经脱敏的失败结果。
  assert.deepEqual(await host.mcp.getPromptMessages('docs api', 'missing', {}), {
    ok: false,
    reason: 'missing',
    message: 'MCP prompt not found: docs api:missing'
  });

  mcpManager.listPrompts = () => [{serverName: 'docs', promptName: 'broken', arguments: []}];
  mcpManager.getPrompt = async () => {
    throw new Error('Authorization: Bearer secret-token');
  };

  const failed = await host.mcp.getPromptMessages('docs', 'broken', {});

  assert.equal(failed.ok, false);
  assert.equal(failed.reason, 'failed');
  assert.match(failed.message, /<redacted>/u);
});

test('external hooks revision changes do not reload the dispatcher', () => {
  withTemporaryUserConfig(JSON.stringify({hooks: {assistant_turn_end: ['echo old']}}), ({configPath}) => {
    let notify;
    const context = new UserConfigContext({
      configPath,
      watchConfig(onChange) {
        notify = onChange;
        return {close() {}};
      }
    });
    const {calls} = createHostHarness({userConfigContext: context});
    context.startWatching();
    fs.writeFileSync(configPath, JSON.stringify({hooks: {assistant_turn_end: ['echo external']}}), 'utf8');
    notify();

    assert.equal(context.capture().revision, 2);
    assert.deepEqual(calls.hookConfigs, []);
    context.close();
  });
});

test('CommandHost config facade refreshes model catalog while preserving current session selection', () => {
  withTemporaryUserConfig(JSON.stringify({
    instructions: {fileName: 'CLAUDE.md'},
    llm: {
      selectedModel: 'fast',
      providers: {
        openai: {preset: 'openai-responses-api', apiKey: 'openai-api-key'}
      },
      models: [
        {id: 'fast', provider: 'openai', model: 'gpt-fast'}
      ]
    }
  }), ({readConfig}) => {
    const modelContext = createModelContext();
    const {calls, host} = createHostHarness({modelContext});

    assert.equal(modelContext.getStatusLineModelState().modelLabel, 'gpt-fast');

    const result = host.config.saveDraft({
      providers: [{
        id: 'openai',
        label: 'OpenAI',
        preset: 'openai-responses-api',
        apiKey: 'openai-api-key',
        models: [
          {id: 'fast', model: 'gpt-fast'},
          {id: 'deep', model: 'gpt-deep', reasoning: {effort: 'high'}}
        ]
      }],
      selectedModelId: 'deep',
      rootConfig: readConfig()
    });

    assert.deepEqual(result, {ok: true});
    assert.equal(calls.contextUsageClears, 1);
    assert.equal(modelContext.getStatusLineModelState().modelLabel, 'gpt-fast');
    assert.equal(modelContext.getStatusLineModelState().reasoningEffort, undefined);
    assert.equal(readConfig().llm.selectedModel, 'deep');
  });
});

test('CommandHost config facade saves and refreshes skill catalog context ratio', () => {
  withTemporaryUserConfig(JSON.stringify({unknown: {kept: true}}), ({readConfig}) => {
    const {calls, host} = createHostHarness();
    const result = host.config.saveConfigDomains({settings: {
      activeTurnMessagePolicy: 'pending',
      agentInstructionFileName: 'CLAUDE.md',
      autoCompressImages: false,
      checkUpdatesOnStartup: false,
      compactionThresholdRatio: 0.8,
      defaultInteractionMode: 'plan',
      historyRenderLineLimit: 1000,
      mouseInteractionEnabled: false,
      renderMode: 'inline',
      skillCatalogContextRatio: 0.03,
      slashSuggestionMaxVisible: 8,
      showReasoningSummary: true,
      statusLineSegments: {approval: true, contextUsage: true, dir: true, effort: true, model: true, rate: true, title: true},
      toolApprovalMode: 'manual',
      titleGenerationEnabled: true
    }});

    assert.deepEqual(result, {ok: true});
    assert.equal(calls.settingsRefreshes, 1);
    assert.equal(readConfig().skills.catalogContextRatio, 0.03);
    assert.equal(readConfig().ui.defaultInteractionMode, 'plan');
    assert.equal(readConfig().ui.historyRenderLineLimit, 1000);
    assert.equal(readConfig().ui.mouseInteractionEnabled, false);
    assert.equal(readConfig().tools.fileEdit, undefined);
    assert.equal(readConfig().tools.readFiles.autoCompressImages, false);
    assert.equal(readConfig().updates.checkOnStartup, false);
    assert.deepEqual(readConfig().unknown, {kept: true});
  });
});

test('CommandHost config facade does not refresh model cache when save fails', () => {
  withTemporaryUserConfig(JSON.stringify({}), () => {
    const {calls, host} = createHostHarness();
    const result = host.config.saveDraft({providers: [], rootConfig: {}});

    assert.equal(result.ok, false);
    assert.match(result.error, /至少需要配置一个 provider/);
    assert.equal(calls.modelRefreshes, 0);
    assert.equal(calls.contextUsageClears, 0);
  });
});

test('CommandHost status facade aggregates non-sensitive runtime state', () => {
  withTemporaryUserConfig(JSON.stringify({
    instructions: {fileName: 'CLAUDE.md'},
    llm: {
      selectedModel: 'codex-main',
      providers: {
        codex: {preset: 'openai-codex-oauth', codexAuthFile: '/tmp/codex-auth.json'}
      },
      models: [{id: 'codex-main', provider: 'codex', model: 'gpt-codex'}]
    }
  }), ({configPath}) => {
    const homeDir = path.dirname(path.dirname(configPath));
    const cwd = path.join(homeDir, 'project');
    fs.mkdirSync(path.join(cwd, '.git'), {recursive: true});
    fs.writeFileSync(path.join(homeDir, '.echo', 'CLAUDE.md'), 'global instructions', 'utf8');
    fs.writeFileSync(path.join(cwd, 'CLAUDE.md'), 'project instructions', 'utf8');
    const modelContext = createModelContext();
    const {host} = createHostHarness({
      cwd,
      modelContext,
      sessionId: 'session-status'
    });

    host.memory.create('enabled user memory');
    const disabled = host.memory.create('disabled user memory');
    host.memory.setEnabled(disabled.memories.at(-1).id, false);
    const catalogResult = host.memory.addAgentMemory({catalog: 'runtime', description: 'Runtime preferences', content: 'catalog item', scope: 'global'});
    assert.equal(catalogResult.ok, true);

    const snapshot = host.status.createSnapshot();

    assert.equal(snapshot.cwd, cwd);
    assert.equal(snapshot.sessionId, 'session-status');
    assert.equal(snapshot.agentInstructionFileName, 'CLAUDE.md');
    assert.deepEqual(snapshot.model, {agentType: 'codex', model: 'gpt-codex', provider: 'codex'});
    assert.deepEqual(snapshot.agentInstructions.map((source) => source.sourceKind), ['global', 'project']);
    assert.deepEqual(snapshot.agentInstructions.map((source) => source.label), ['CLAUDE.md', 'CLAUDE.md']);
    assert.equal(snapshot.userMemoryCount, 1);
    assert.deepEqual(snapshot.agentMemoryCatalogs, [{name: 'runtime', scope: 'global'}]);
    assert.deepEqual(snapshot.diagnostics, []);
  });
});

test('CommandHost status facade reflects the plan-mode read-only sandbox tightening', () => {
  withTemporaryUserConfig(JSON.stringify({tools: {sandbox: {mode: 'workspace-write', network: true}}}), () => {
    const planSnapshot = createHostHarness({interactionMode: 'plan'}).host.status.createSnapshot();
    const normalSnapshot = createHostHarness({interactionMode: 'normal'}).host.status.createSnapshot();

    assert.equal(planSnapshot.sandbox.mode, 'read-only');
    assert.equal(planSnapshot.sandbox.network, false);
    assert.equal(normalSnapshot.sandbox.mode, 'workspace-write');
    assert.equal(normalSnapshot.sandbox.network, true);
  });
});

test('CommandHost status facade keeps an explicit sandbox off in plan mode', () => {
  withTemporaryUserConfig(JSON.stringify({tools: {sandbox: {mode: 'off'}}}), () => {
    const snapshot = createHostHarness({interactionMode: 'plan'}).host.status.createSnapshot();

    assert.deepEqual(snapshot.sandbox, {mode: 'off', network: false, provider: null, available: false});
  });
});

test('CommandHost status facade preserves empty state and reports local read failures', async () => {
  await withTemporaryUserConfig('{broken config', async ({configPath}) => {
    fs.writeFileSync(path.join(path.dirname(configPath), 'memories.json'), '{broken memories', 'utf8');
    const {host} = createHostHarness({modelContext: createModelContext()});

    const snapshot = host.status.createSnapshot();
    const usage = await host.status.queryCodexUsage();
    const balance = await host.status.queryDeepseekBalance();

    assert.equal(snapshot.model, null);
    assert.equal(snapshot.sessionId, null);
    assert.equal(snapshot.userMemoryCount, 0);
    assert.equal(snapshot.agentMemoryCatalogs.length, 0);
    assert.equal(snapshot.diagnostics.length >= 2, true);
    assert.equal(usage.status, 'unavailable');
    assert.equal(balance.status, 'unavailable');
  });
});

test('CommandHost status facade skips Codex request for non-Codex provider', async () => {
  await withTemporaryUserConfig(JSON.stringify({
    llm: {
      providers: {chat: {preset: 'openai-chat-compatible-api', apiKey: 'secret'}},
      models: [{id: 'chat', provider: 'chat', model: 'gpt-chat'}]
    }
  }), async () => {
    let didQuery = false;
    const {host} = createHostHarness({
      modelContext: createModelContext(),
      async queryCodexUsage() {
        didQuery = true;
        throw new Error('should not query');
      }
    });

    assert.deepEqual(await host.status.queryCodexUsage(), {status: 'not_applicable'});
    assert.equal(didQuery, false);
  });
});

test('CommandHost status facade skips DeepSeek balance for non-DeepSeek provider', async () => {
  await withTemporaryUserConfig(JSON.stringify({
    llm: {
      providers: {chat: {preset: 'openai-chat-compatible-api', apiKey: 'secret'}},
      models: [{id: 'chat', provider: 'chat', model: 'gpt-chat'}]
    }
  }), async () => {
    const {host} = createHostHarness({modelContext: createModelContext()});

    assert.deepEqual(await host.status.queryDeepseekBalance(), {status: 'not_applicable'});
  });
});

test('CommandHost status facade queries DeepSeek balance with the configured api key', async () => {
  await withTemporaryUserConfig(JSON.stringify({
    llm: {
      providers: {deepseek: {preset: 'deepseek-api', apiKey: 'ds-secret'}},
      models: [{id: 'deepseek-main', provider: 'deepseek', model: 'deepseek-chat'}]
    }
  }), async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, options) => {
      assert.equal(url, 'https://api.deepseek.com/user/balance');
      assert.equal(options.method, 'GET');
      assert.equal(options.headers.Authorization, 'Bearer ds-secret');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          is_available: true,
          balance_infos: [
            {currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00'}
          ]
        })
      };
    };

    try {
      const {host} = createHostHarness({modelContext: createModelContext()});

      assert.deepEqual(await host.status.queryDeepseekBalance(), {
        status: 'available',
        isAvailable: true,
        balanceInfos: [
          {currency: 'CNY', totalBalance: '110.00', grantedBalance: '10.00', toppedUpBalance: '100.00'}
        ]
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test('CommandHost status facade follows the active session model selection', async () => {
  await withTemporaryUserConfig(JSON.stringify({
    llm: {
      selectedModel: 'codex-main',
      providers: {
        codex: {preset: 'openai-codex-oauth', codexAuthFile: '/tmp/missing-codex-auth.json'},
        deepseek: {preset: 'deepseek-api', apiKey: 'ds-secret'}
      },
      models: [
        {id: 'codex-main', provider: 'codex', model: 'gpt-codex'},
        {id: 'deepseek-main', provider: 'deepseek', model: 'deepseek-chat'}
      ]
    }
  }), async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, options) => {
      assert.equal(url, 'https://api.deepseek.com/user/balance');
      assert.equal(options.headers.Authorization, 'Bearer ds-secret');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          is_available: true,
          balance_infos: [
            {currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00'}
          ]
        })
      };
    };

    try {
      const modelContext = createModelContext();
      const {host} = createHostHarness({modelContext});

      // 配置默认是 codex：只尝试 Codex 用量（auth 文件缺失 → unavailable），余额不适用。
      assert.equal((await host.status.queryCodexUsage()).status, 'unavailable');
      assert.deepEqual(await host.status.queryDeepseekBalance(), {status: 'not_applicable'});

      // /model 切到 deepseek：Codex 用量不再查询，余额查询跟随当前模型。
      assert.deepEqual(modelContext.selectModel('deepseek-main'), {ok: true});
      assert.deepEqual(await host.status.queryCodexUsage(), {status: 'not_applicable'});
      assert.deepEqual(await host.status.queryDeepseekBalance(), {
        status: 'available',
        isAvailable: true,
        balanceInfos: [
          {currency: 'CNY', totalBalance: '110.00', grantedBalance: '10.00', toppedUpBalance: '100.00'}
        ]
      });

      // 切回 codex：余额查询隐藏。
      assert.deepEqual(modelContext.selectModel('codex-main'), {ok: true});
      assert.deepEqual(await host.status.queryDeepseekBalance(), {status: 'not_applicable'});
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});


test('createCopyableRecords only returns user and assistant original text', () => {
  const records = [
    {role: 'system', text: 'system'},
    {role: 'user', text: 'hello', createdAt: '2026-01-01T00:00:00.000Z'},
    {role: 'tool_call', text: 'tool'},
    {role: 'assistant', text: 'answer'},
    {role: 'local_notice', text: 'notice'}
  ];

  assert.deepEqual(createCopyableRecords(records), [
    {id: 'message-1', role: 'user', text: 'hello', createdAt: '2026-01-01T00:00:00.000Z'},
    {id: 'message-3', role: 'assistant', text: 'answer', createdAt: undefined}
  ]);
});

test('CommandHost tools facade uses shared snapshots, preserves unrelated fields and refreshes usage once', () => {
  withTemporaryUserConfig(JSON.stringify({
    tools: {fileEdit: {mode: 'edit_file'}, bash: {timeoutMs: 12345}, mainAgent: {disabledTools: ['web_fetch', 'unknown_tool'], kept: true}},
    unknown: {kept: true}
  }), ({configPath, readConfig}) => {
    let reads = 0;
    const context = new UserConfigContext({
      configPath,
      readFile(filePath, encoding) {
        reads += 1;
        return fs.readFileSync(filePath, encoding);
      }
    });
    const {host, calls} = createHostHarness({userConfigContext: context});
    const initialReads = reads;
    const draft = host.config.readToolsDraft();
    assert.deepEqual(draft.disabledTools, ['web_fetch', 'unknown_tool']);
    draft.disabledTools.push('edit_file');
    assert.deepEqual(host.config.readToolsDraft().disabledTools, ['web_fetch', 'unknown_tool']);
    assert.equal(reads, initialReads);
    const result = host.config.saveToolsDraft({disabledTools: ['unknown_tool', 'complete_todo', 'run_bash_command']});
    assert.deepEqual(result, {ok: true});
    assert.deepEqual(new Set(readConfig().tools.mainAgent.disabledTools), new Set(['unknown_tool', 'create_todos', 'complete_todo']));
    assert.deepEqual(readConfig().tools.fileEdit, {mode: 'edit_file'});
    assert.deepEqual(readConfig().tools.bash, {timeoutMs: 12345});
    assert.equal(readConfig().tools.mainAgent.kept, true);
    assert.deepEqual(readConfig().unknown, {kept: true});
    assert.equal(calls.contextUsageClears, 1);
    assert.equal(calls.modelRefreshes, 0);
    assert.equal(calls.settingsRefreshes, 0);
    assert.equal(reads, initialReads + 1);
  });
});

test('CommandHost tools facade returns save failures without revision or refresh', () => {
  withTemporaryUserConfig('{}', () => {
    const {host, calls} = createHostHarness();
    const result = host.config.saveToolsDraft({disabledTools: ['']});
    assert.equal(result.ok, false);
    assert.match(result.error, /disabledTools/);
    assert.equal(calls.contextUsageClears, 0);
    assert.deepEqual(host.config.readToolsDraft(), {disabledTools: []});
  });
});

test('CommandHost tool catalog reads current discovered MCP tools without provider reads or connecting', () => {
  withTemporaryUserConfig(JSON.stringify({llm: {providers: 'invalid'}, tools: {mainAgent: {disabledTools: ['apply_patch', 'mcp__offline__search']}}}), ({configPath}) => {
    let reads = 0;
    const context = new UserConfigContext({
      configPath,
      readFile(filePath, encoding) {
        reads += 1;
        return fs.readFileSync(filePath, encoding);
      }
    });
    let tools = [{serverName: 'docs', toolName: 'search', namespacedName: 'mcp__docs__search', description: '搜索文档', inputSchema: {type: 'object'}}];
    const mcpManager = {
      getDiagnostics: () => [],
      listTools: () => tools,
      listServerNames: () => ['docs'],
      bootstrap() { assert.fail('catalog must not connect'); },
      reload() { assert.fail('catalog must not reload'); }
    };
    const {host} = createHostHarness({userConfigContext: context, mcpManager});
    const initialReads = reads;
    const catalog = host.config.listToolCatalog();
    assert.equal(reads, initialReads);
    assert.ok(catalog.some((entry) => entry.name === 'apply_patch' && entry.available));
    assert.ok(catalog.some((entry) => entry.name === 'edit_file'));
    assert.ok(catalog.some((entry) => entry.name === 'create_todos'));
    assert.ok(catalog.some((entry) => entry.name === 'complete_todo'));
    assert.ok(catalog.some((entry) => entry.name === 'mcp__docs__search' && entry.serverName === 'docs' && entry.available));
    assert.ok(catalog.some((entry) => entry.name === 'mcp__offline__search' && !entry.available));
    tools = [];
    assert.equal(host.config.listToolCatalog().some((entry) => entry.name === 'mcp__docs__search'), false);
    assert.equal(reads, initialReads);
  });
});
