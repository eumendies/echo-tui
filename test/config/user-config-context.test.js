const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {DEFAULT_APP_SETTINGS} = require('../../src/config/app-settings-config');
const {UserConfigContext} = require('../../src/config/user-config-context');

function createConfigRoot(overrides = {}) {
  return {
    llm: {
      selectedModel: 'fast',
      providers: {fake: {preset: 'fake-agent'}},
      models: [{id: 'fast', provider: 'fake', model: 'echo-fast'}]
    },
    ...overrides
  };
}

function createMemoryContext(initialRoot, overrides = {}) {
  const state = {
    raw: typeof initialRoot === 'string' || initialRoot instanceof Error ? initialRoot : JSON.stringify(initialRoot),
    reads: 0,
    writes: [],
    renames: []
  };
  const context = new UserConfigContext({
    configPath: '/tmp/echo/config.json',
    createTempPath: () => '/tmp/echo/config.json.tmp',
    mkdir() {},
    readFile() {
      state.reads += 1;
      if (state.raw instanceof Error) throw state.raw;
      return state.raw;
    },
    writeFile(filePath, data) {
      state.writes.push([filePath, data]);
      overrides.writeFile?.(filePath, data);
    },
    rename(from, to) {
      overrides.rename?.(from, to);
      state.renames.push([from, to]);
      state.raw = state.writes.at(-1)[1];
    },
    watchConfig: overrides.watchConfig
  });
  return {context, state};
}

test('main tools reads ignore legacy modes and normalize Todo preferences without writing', () => {
  for (const tools of [undefined, ...[undefined, null, 'apply_patch', 'edit_file', 'invalid', true, {}, []].map((mode) => ({fileEdit: {mode}})), {mainAgent: {disabledTools: ['create_todos']}}, {mainAgent: {disabledTools: ['complete_todo']}}]) {
    const {context, state} = createMemoryContext(createConfigRoot({tools}));
    const original = state.raw;
    const expected = {disabledTools: tools?.mainAgent ? ['create_todos', 'complete_todo'] : []};
    assert.deepEqual(new Set(context.capture().getMainAgentToolsConfig().disabledTools), new Set(expected.disabledTools));
    assert.deepEqual(new Set(context.capture().getMainAgentToolsDraft().disabledTools), new Set(expected.disabledTools));
    assert.equal(state.reads, 1);
    assert.equal(state.raw, original);
    assert.equal(state.writes.length, 0);
    assert.equal(state.renames.length, 0);
    context.close();
  }
});

test('main tools save atomically merges latest root and publishes only the tools domain', () => {
  const root = createConfigRoot({
    tools: {
      mainAgent: {disabledTools: ['mcp__offline__read', 'unknown'], future: true},
      fileEdit: {mode: 'edit_file', kept: true},
      bash: {timeoutMs: 1234},
      sandbox: {mode: 'off'},
      approval: {mode: 'manual'},
      readFiles: {autoCompressImages: false}
    },
    unknown: {kept: true}, hooks: {assistant_turn_end: ['echo done']}, mcp: {enabled: false}
  });
  const {context, state} = createMemoryContext(root);
  const previous = context.capture();
  const toolsDraft = previous.getMainAgentToolsDraft();
  const appDraft = previous.getAppSettingsDraft();
  appDraft.showReasoningSummary = false;
  toolsDraft.disabledTools.push('create_todos', 'run_bash_command');
  const latest = {...root, externallyAdded: {kept: true}};
  state.raw = JSON.stringify(latest);
  const changes = [];
  context.subscribe((change) => changes.push(change));
  const saved = context.saveMainAgentToolsDraft(toolsDraft);
  const expected = structuredClone(latest);
  expected.tools.mainAgent.disabledTools = ['mcp__offline__read', 'unknown', 'create_todos', 'complete_todo'];
  assert.deepEqual(JSON.parse(state.writes[0][1]), expected);
  assert.deepEqual(state.renames, [['/tmp/echo/config.json.tmp', '/tmp/echo/config.json']]);
  assert.deepEqual(saved.domains, {appSettings: false, hooks: false, llm: false, mcp: false, tools: true});
  assert.equal(saved.revision, previous.revision + 1);
  assert.equal(saved.snapshot.getAppSettings().showReasoningSummary, true);
  assert.equal(appDraft.showReasoningSummary, false);
  assert.deepEqual(previous.getMainAgentToolsConfig().disabledTools, ['mcp__offline__read', 'unknown']);
  assert.equal(changes.length, 1);
  assert.equal(context.refresh().changed, false);
  assert.equal(changes.length, 1);
  context.close();
});

test('invalid main tools do not affect other config selectors or regular saves', () => {
  const {context, state} = createMemoryContext(createConfigRoot({tools: {mainAgent: {disabledTools: null}, fileEdit: {mode: 'edit_file'}}}));
  const snapshot = context.capture();
  assert.throws(() => snapshot.getMainAgentToolsConfig(), /tools\.mainAgent\.disabledTools/);
  assert.throws(() => snapshot.getMainAgentToolsDraft(), /tools\.mainAgent\.disabledTools/);
  assert.equal(snapshot.getAppSettings().showReasoningSummary, true);
  assert.equal(snapshot.getLlmConfigDraft().providers.length, 1);
  assert.equal(Object.hasOwn(snapshot.resolveLlmConfig().tools, 'fileEditMode'), false);
  assert.deepEqual(snapshot.getSandboxConfigDraft(), {mode: 'workspace-write', network: true, extraWritablePaths: []});
  context.saveAppSettingsDraft({...snapshot.getAppSettingsDraft(), showReasoningSummary: false});
  const saved = JSON.parse(state.writes.at(-1)[1]);
  assert.equal(saved.tools.mainAgent.disabledTools, null);
  assert.equal(saved.tools.fileEdit.mode, 'edit_file');
  assert.equal(saved.ui.showReasoningSummary, false);
  context.close();
});

test('main tools save creates missing config and failures never install a revision', () => {
  const missing = createMemoryContext(Object.assign(new Error('missing'), {code: 'ENOENT'}));
  assert.deepEqual(missing.context.capture().getMainAgentToolsDraft(), {disabledTools: []});
  missing.context.saveMainAgentToolsDraft({disabledTools: []});
  assert.deepEqual(JSON.parse(missing.state.writes[0][1]), {tools: {mainAgent: {disabledTools: []}}});
  missing.context.close();

  for (const failure of ['validation', 'write', 'rename']) {
    const {context, state} = createMemoryContext(createConfigRoot(), {
      ...(failure === 'write' ? {writeFile() { throw new Error('write failed'); }} : {}),
      ...(failure === 'rename' ? {rename() { throw new Error('rename failed'); }} : {})
    });
    const before = context.capture();
    assert.throws(() => context.saveMainAgentToolsDraft({disabledTools: failure === 'validation' ? [''] : []}), /disabledTools|failed/);
    assert.equal(context.capture(), before);
    if (failure === 'validation') assert.equal(state.writes.length, 0);
    context.close();
  }
});

test('UserConfigContext reads once and reuses one immutable revision across selectors', () => {
  const {context, state} = createMemoryContext(createConfigRoot({
    hooks: {assistant_turn_end: ['echo done']},
    mcp: {servers: {docs: {enabled: false, transport: 'http', url: 'https://example.invalid/mcp'}}},
    tools: {bash: {timeoutMs: 1000}}
  }));
  const snapshot = context.capture();

  assert.equal(state.reads, 1);
  assert.equal(snapshot.getAppSettings().compactionThresholdRatio, 0.8);
  assert.deepEqual(snapshot.getMainAgentToolsConfig(), {disabledTools: []});
  assert.equal(Object.isFrozen(snapshot.getMainAgentToolsConfig()), true);
  assert.equal(Object.isFrozen(snapshot.getMainAgentToolsConfig().disabledTools), true);
  const toolsDraft = snapshot.getMainAgentToolsDraft();
  toolsDraft.disabledTools.push('web_search');
  assert.deepEqual(snapshot.getMainAgentToolsDraft(), {disabledTools: []});
  assert.equal(snapshot.getLlmModelConfigInfo().selectedModelId, 'fast');
  assert.equal(snapshot.resolveLlmConfig().tools.bash.timeoutMs, 1000);
  assert.equal(snapshot.getMcpConfigDraft().servers[0].name, 'docs');
  assert.equal(snapshot.getLifecycleHookConfig().assistant_turn_end[0].command, 'echo done');
  assert.equal(state.reads, 1);

  assert.equal(Object.isFrozen(snapshot.getAppSettings()), true);
  assert.equal(Object.isFrozen(snapshot.resolveLlmConfig()), true);
  assert.equal(Object.isFrozen(snapshot.resolveLlmConfig().tools), true);
  assert.equal(Object.isFrozen(snapshot.getLlmModelConfigInfo()), true);
  assert.equal(Object.isFrozen(snapshot.getLlmModelConfigInfo().models), true);
  assert.equal(Object.isFrozen(snapshot.getMcpConfig()), true);
  assert.equal(Object.isFrozen(snapshot.getMcpConfig().servers), true);
  assert.equal(Object.isFrozen(snapshot.getLifecycleHookConfig()), true);
  assert.equal(Object.isFrozen(snapshot.getLifecycleHookConfig().assistant_turn_end), true);

  const llmDraft = snapshot.getLlmConfigDraft();
  llmDraft.providers[0].models[0].model = 'changed-only-in-draft';
  assert.equal(snapshot.getLlmConfigDraft().providers[0].models[0].model, 'echo-fast');
  context.close();
});

test('UserConfigContext deduplicates semantic JSON and reports only changed known domains', () => {
  const root = createConfigRoot({unknown: {value: 1}});
  const {context, state} = createMemoryContext(root);
  const changes = [];
  const unsubscribe = context.subscribe((change) => changes.push(change));

  state.raw = JSON.stringify({unknown: {value: 1}, llm: root.llm}, null, 4);
  assert.equal(context.refresh().changed, false);
  assert.equal(context.capture().revision, 1);

  state.raw = JSON.stringify({...root, unknown: {value: 2}});
  const unknownChange = context.refresh();
  assert.equal(unknownChange.changed, true);
  assert.deepEqual(unknownChange.domains, {
    appSettings: false,
    hooks: false,
    llm: false,
    mcp: false,
    tools: false
  });

  state.raw = JSON.stringify({...root, unknown: {value: 2}, ui: {showReasoningSummary: false}});
  const appChange = context.refresh();
  assert.equal(appChange.domains.appSettings, true);
  assert.equal(appChange.domains.llm, false);
  assert.equal(changes.length, 2);

  unsubscribe();
  state.raw = JSON.stringify({...root, ui: {showReasoningSummary: true}});
  context.refresh();
  assert.equal(changes.length, 2);
  context.close();
});

test('UserConfigContext installs invalid source states and recovers without last-known-good values', () => {
  const {context, state} = createMemoryContext(createConfigRoot({ui: {showReasoningSummary: false}}));
  const validSnapshot = context.capture();

  state.raw = '{broken';
  const invalid = context.refresh().snapshot;
  assert.equal(invalid.sourceState, 'invalid_json');
  assert.equal(invalid.revision, 2);
  assert.deepEqual(invalid.getAppSettings(), DEFAULT_APP_SETTINGS);
  assert.throws(() => invalid.resolveLlmConfig(), /不是有效 JSON/);
  assert.throws(() => invalid.getAppSettingsDraft(), /不是有效 JSON/);
  assert.throws(() => invalid.getMainAgentToolsDraft(), /不是有效 JSON/);
  assert.throws(() => invalid.getMainAgentToolsConfig(), /不是有效 JSON/);
  assert.equal(validSnapshot.getAppSettings().showReasoningSummary, false);

  state.raw = JSON.stringify(createConfigRoot({ui: {showReasoningSummary: true}}));
  const recovered = context.refresh().snapshot;
  assert.equal(recovered.sourceState, 'valid');
  assert.equal(recovered.revision, 3);
  assert.equal(recovered.getAppSettings().showReasoningSummary, true);
  context.close();
});

test('UserConfigContext instances and watcher lifecycles are isolated', () => {
  let firstOnChange;
  let firstClosed = 0;
  let secondClosed = 0;
  const first = createMemoryContext(createConfigRoot(), {
    watchConfig(onChange) {
      firstOnChange = onChange;
      return {close() { firstClosed += 1; }};
    }
  });
  const second = createMemoryContext(createConfigRoot({ui: {showReasoningSummary: false}}), {
    watchConfig() {
      return {close() { secondClosed += 1; }};
    }
  });
  const firstChanges = [];

  first.context.subscribe((change) => firstChanges.push(change));
  first.context.startWatching();
  first.context.startWatching();
  second.context.startWatching();
  first.state.raw = JSON.stringify(createConfigRoot({ui: {showReasoningSummary: false}}));
  firstOnChange();

  assert.equal(firstChanges.length, 1);
  assert.equal(first.context.capture().revision, 2);
  assert.equal(second.context.capture().revision, 1);
  first.context.close();
  second.context.close();
  assert.equal(firstClosed, 1);
  assert.equal(secondClosed, 1);
});

test('UserConfigContext catches changes made before watcher registration and deduplicates the later event', () => {
  let onChange;
  const root = createConfigRoot();
  const {context, state} = createMemoryContext(root, {
    watchConfig(nextOnChange) {
      onChange = nextOnChange;
      return {close() {}};
    }
  });
  const changes = [];
  context.subscribe((change) => changes.push(change));

  state.raw = JSON.stringify(createConfigRoot({ui: {showReasoningSummary: false}}));
  context.startWatching();

  assert.equal(context.capture().revision, 2);
  assert.equal(context.capture().getAppSettings().showReasoningSummary, false);
  assert.equal(changes.length, 1);
  assert.equal(state.reads, 2);

  onChange();
  assert.equal(context.capture().revision, 2);
  assert.equal(changes.length, 1);
  assert.equal(state.reads, 3);
  context.close();
});

test('UserConfigContext registers the watcher before performing its startup catch-up read', () => {
  let reads = 0;
  let watching = false;
  const context = new UserConfigContext({
    configPath: '/tmp/echo/config.json',
    readFile() {
      reads += 1;
      if (reads === 2) assert.equal(watching, true);
      return JSON.stringify(createConfigRoot({unknown: {revision: reads}}));
    },
    watchConfig() {
      watching = true;
      return {close() {}};
    }
  });

  context.startWatching();
  assert.equal(reads, 2);
  assert.equal(context.capture().revision, 2);
  context.close();
});

test('UserConfigContext writers merge the latest disk root and install exactly one revision', () => {
  const root = createConfigRoot({unknown: {initial: true}});
  const {context, state} = createMemoryContext(root);
  const changes = [];
  context.subscribe((change) => changes.push(change));

  state.raw = JSON.stringify({...root, externallyAdded: {kept: true}});
  const saved = context.saveAppSettingsDraft({
    ...DEFAULT_APP_SETTINGS,
    showReasoningSummary: false
  });
  const written = JSON.parse(state.writes[0][1]);

  assert.equal(saved.revision, 2);
  assert.equal(saved.snapshot.getAppSettings().showReasoningSummary, false);
  assert.deepEqual(written.externallyAdded, {kept: true});
  assert.equal(changes.length, 1);
  assert.equal(context.refresh().changed, false);
  assert.equal(changes.length, 1);
  context.close();
});

test('UserConfigContext validation, read, write, and rename failures never install a draft revision', () => {
  const cases = [
    {
      name: 'validation',
      create() { return createMemoryContext(createConfigRoot()); },
      save(context) { context.saveAppSettingsDraft({...DEFAULT_APP_SETTINGS, compactionThresholdRatio: 2}); },
      error: /50% 到 95%/
    },
    {
      name: 'read',
      create() {
        const fixture = createMemoryContext(createConfigRoot());
        fixture.state.raw = Object.assign(new Error('read failed'), {code: 'EACCES'});
        return fixture;
      },
      save(context) { context.saveAppSettingsDraft(DEFAULT_APP_SETTINGS); },
      error: /无法读取配置文件/
    },
    {
      name: 'write',
      create() { return createMemoryContext(createConfigRoot(), {writeFile() { throw new Error('write failed'); }}); },
      save(context) { context.saveAppSettingsDraft(DEFAULT_APP_SETTINGS); },
      error: /write failed/
    },
    {
      name: 'rename',
      create() { return createMemoryContext(createConfigRoot(), {rename() { throw new Error('rename failed'); }}); },
      save(context) { context.saveAppSettingsDraft(DEFAULT_APP_SETTINGS); },
      error: /rename failed/
    }
  ];

  for (const scenario of cases) {
    const {context} = scenario.create();
    const before = context.capture();
    assert.throws(() => scenario.save(context), scenario.error, scenario.name);
    assert.equal(context.capture(), before, scenario.name);
    assert.equal(context.capture().revision, 1, scenario.name);
    context.close();
  }
});

test('UserConfigContext MCP writer requires an existing config while hooks can create one', () => {
  const missingError = Object.assign(new Error('missing'), {code: 'ENOENT'});
  const mcp = createMemoryContext(missingError);
  assert.throws(() => mcp.context.saveMcpConfigEditDraft({enabled: true, servers: []}), /不存在/);
  assert.equal(mcp.context.capture().revision, 1);
  mcp.context.close();

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-user-config-context-'));
  const configPath = path.join(directory, 'config.json');
  try {
    const hooks = new UserConfigContext({configPath});
    const draft = hooks.capture().getLifecycleHookConfigDraft();
    draft.events.find((event) => event.event === 'assistant_turn_end').entries.push({
      command: 'echo done',
      enabled: true,
      timeoutMs: 1000
    });
    hooks.saveLifecycleHookConfigDraft(draft);
    assert.deepEqual(JSON.parse(fs.readFileSync(configPath, 'utf8')).hooks.assistant_turn_end, [
      {command: 'echo done', timeoutMs: 1000}
    ]);
    hooks.close();
  } finally {
    fs.rmSync(directory, {recursive: true, force: true});
  }
});

test('UserConfigContext sandbox draft reads normalized values and persists via tools domain', () => {
  const {context, state} = createMemoryContext(createConfigRoot({
    tools: {bash: {timeoutMs: 1000}, sandbox: {mode: 'read-only', network: false, extraWritablePaths: ['/tmp/one']}}
  }));
  const before = context.capture();

  assert.deepEqual(before.getSandboxConfigDraft(), {mode: 'read-only', network: false, extraWritablePaths: ['/tmp/one']});

  // 非法字段就地回退缺省(草稿层宽容),保存校验负责把文件修正为合法值。
  const invalid = createMemoryContext(createConfigRoot({tools: {sandbox: {mode: 'bogus', network: 'yes', extraWritablePaths: 'oops'}}}));
  assert.deepEqual(invalid.context.capture().getSandboxConfigDraft(), {mode: 'workspace-write', network: true, extraWritablePaths: []});
  invalid.context.close();

  const result = context.saveSandboxConfigDraft({mode: 'workspace-write', network: true, extraWritablePaths: ['/tmp/two']});

  assert.equal(result.changed, true);
  assert.equal(result.domains.tools, true);
  assert.equal(result.domains.llm, false);
  assert.equal(context.capture().revision, before.revision + 1);
  assert.deepEqual(context.capture().getSandboxConfigDraft(), {mode: 'workspace-write', network: true, extraWritablePaths: ['/tmp/two']});

  const written = JSON.parse(state.writes.at(-1)[1]);
  assert.equal(written.tools.bash.timeoutMs, 1000);
  assert.deepEqual(written.tools.sandbox, {mode: 'workspace-write', network: true, extraWritablePaths: ['/tmp/two']});
  context.close();
});

test('UserConfigContext sandbox draft supports missing files, rejects invalid saves, and keeps other domains intact', () => {
  const enoent = new Error('not found');
  enoent.code = 'ENOENT';
  const {context, state} = createMemoryContext(enoent);

  assert.deepEqual(context.capture().getSandboxConfigDraft(), {mode: 'workspace-write', network: true, extraWritablePaths: []});

  assert.throws(
    () => context.saveSandboxConfigDraft({mode: 'bogus', network: true, extraWritablePaths: []}),
    /tools\.sandbox\.mode/
  );
  assert.equal(state.writes.length, 0);

  context.saveSandboxConfigDraft({mode: 'off', network: false, extraWritablePaths: []});
  const written = JSON.parse(state.writes.at(-1)[1]);
  assert.deepEqual(written.tools.sandbox, {mode: 'off', network: false, extraWritablePaths: []});
  context.close();
});

test('saveConfigDomains commits settings and sandbox in a single write', () => {
  const {context, state} = createMemoryContext(createConfigRoot({}));
  const result = context.saveConfigDomains({
    settings: {...DEFAULT_APP_SETTINGS, compactionThresholdRatio: 0.7},
    sandbox: {mode: 'off', network: false, extraWritablePaths: ['/tmp/extra']}
  });

  assert.equal(state.writes.length, 1);
  assert.equal(result.changed, true);
  const written = JSON.parse(state.writes[0][1]);
  assert.deepEqual(written.tools.sandbox, {mode: 'off', network: false, extraWritablePaths: ['/tmp/extra']});
  assert.equal(written.compaction.thresholdRatio, 0.7);
  context.close();
});

test('saveConfigDomains leaves the file untouched when any domain is invalid', () => {
  const {context, state} = createMemoryContext(createConfigRoot({}));

  assert.throws(
    () => context.saveConfigDomains({
      settings: DEFAULT_APP_SETTINGS,
      sandbox: {mode: 'bogus', network: true, extraWritablePaths: []}
    }),
    /tools\.sandbox\.mode/
  );
  assert.equal(state.writes.length, 0);
  context.close();
});
