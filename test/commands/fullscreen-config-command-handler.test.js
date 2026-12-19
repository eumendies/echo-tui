const test = require('node:test');
const assert = require('node:assert/strict');

const {DEFAULT_APP_SETTINGS} = require('../../src/config/app-settings-config');
const {INPUT_EVENTS} = require('../../src/input/event-types');
const {createCommandRuntime} = require('../../src/app/command/command-runtime');
const {createViewCommandPort} = require('../../src/app/command/view-command-port');
const {SurfaceViewStore} = require('../../src/app/command/surface-view-store');
const {FullscreenConfigCommandHandler} = require('../../src/commands/fullscreen/config-command-handler');
const {createFullscreenCommandHandlers} = require('../../src/commands/fullscreen');
const {getFullscreenGeneralRowIds} = require('../../src/commands/fullscreen/general-config-rows');

function createHarness(settings = DEFAULT_APP_SETTINGS) {
  const store = new SurfaceViewStore();
  const view = createViewCommandPort({
    appContext: {renderContext: {terminal: {getSize: () => ({columns: 100, rows: 30})}, theme: undefined}},
    store
  });
  const handler = new FullscreenConfigCommandHandler();
  const calls = {combined: [], renders: 0, savedSandbox: [], savedSettings: [], saveError: undefined};
  const runtime = createCommandRuntime({
    resolveSlashCommand: () => handler,
    viewStore: store,
    host: {
      ui: {
        render() {
          calls.renders += 1;
        },
        exit() {}
      },
      view,
      config: {
        readSettings: () => structuredClone(settings),
        listApprovalModelProfiles: () => [],
        readSandboxDraft: () => ({mode: 'workspace-write', network: true, extraWritablePaths: []}),
        saveConfigDomains(changes) {
          calls.combined.push(changes);

          if (changes.settings) {
            calls.savedSettings.push(structuredClone(changes.settings));
          }

          if (changes.sandbox) {
            calls.savedSandbox.push(structuredClone(changes.sandbox));
          }

          return calls.saveError ? {ok: false, error: calls.saveError} : {ok: true};
        },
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
        readDraft: () => ({
          providers: [{
            id: 'chat',
            label: 'Chat',
            preset: 'openai-chat-compatible-api',
            apiKey: 'key',
            models: [{id: 'm1', model: 'gpt-chat'}]
          }],
          selectedModelId: 'm1',
          rootConfig: {}
        }),
        readToolsDraft: () => ({disabledTools: []}),
        listToolCatalog: () => [],
        listModels: () => Promise.resolve({ok: true, models: []})
      },
      theme: {listThemes: () => [], selectTheme: () => ({ok: true})},
      notice: {notify() {}},
      transcript: {append() {}},
      configRevision: {current: () => ({})}
    }
  });
  runtime.startFromText('/config');
  const surface = () => runtime.getSurface();
  const send = (type, value) => runtime.handleEvent(value === undefined ? {type} : {type, value});

  return {calls, runtime, send, store, surface};
}

test('the fullscreen handler starts on the general group list with four tabs', () => {
  const harness = createHarness();
  const session = harness.surface();

  assert.equal(session.view, 'general');
  assert.deepEqual(session.tabs.map((tab) => tab.id), ['general', 'models', 'tools', 'appearance']);
  assert.equal(harness.store.focusedPane(), 'list');
  assert.equal(getFullscreenGeneralRowIds(session.state)[session.state.selectedIndex], 'renderMode');

  return (async () => {
    const tabs = [];
    for (let index = 0; index < 4; index += 1) {
      tabs.push(harness.surface().activeTab);
      await harness.send(INPUT_EVENTS.TAB);
    }
    assert.deepEqual(tabs, ['general', 'models', 'tools', 'appearance']);
    assert.equal(harness.surface().activeTab, 'general');
  })();
});

test('全屏常规页跳过 inline 预算，切换模式并保存仍保留原值', async () => {
  const harness = createHarness({...DEFAULT_APP_SETTINGS, renderMode: 'fullscreen', historyRenderLineLimit: 0});
  const rows = () => getFullscreenGeneralRowIds(harness.surface().state);
  assert.equal(rows().includes('historyRenderLineLimit'), false);

  await harness.send(INPUT_EVENTS.MOVE_RIGHT);
  await harness.send(INPUT_EVENTS.SUBMIT);
  assert.equal(harness.surface().state.draft.renderMode, 'inline');
  await harness.send(INPUT_EVENTS.MOVE_DOWN);
  assert.equal(rows()[harness.surface().state.selectedIndex], 'checkUpdatesOnStartup');
  await harness.send(INPUT_EVENTS.MOVE_LEFT);
  for (let i = 0; i < 6; i++) await harness.send(INPUT_EVENTS.MOVE_DOWN);
  await harness.send(INPUT_EVENTS.SUBMIT);
  assert.equal(harness.calls.savedSettings[0].historyRenderLineLimit, 0);
});

test('general group navigation and inline editing stay inside the current group', async () => {
  const harness = createHarness();

  await harness.send(INPUT_EVENTS.MOVE_DOWN);
  const general = harness.surface();
  assert.equal(getFullscreenGeneralRowIds(general.state)[general.state.selectedIndex], 'compactionThreshold');

  await harness.send(INPUT_EVENTS.MOVE_RIGHT);
  assert.equal(harness.store.focusedPane(), 'content');

  await harness.send(INPUT_EVENTS.MOVE_DOWN);
  assert.equal(getFullscreenGeneralRowIds(harness.surface().state)[harness.surface().state.selectedIndex], 'skillCatalogRatio');

  await harness.send(INPUT_EVENTS.SUBMIT);
  assert.equal(harness.surface().state.inlineEdit.rowId, 'skillCatalogRatio');

  await harness.send(INPUT_EVENTS.TEXT, '5');
  await harness.send(INPUT_EVENTS.SUBMIT);
  assert.equal(harness.surface().state.inlineEdit, undefined);
  assert.equal(harness.surface().state.draft.skillCatalogContextRatio, 0.05);

  // 非法输入保留编辑态并报错。
  await harness.send(INPUT_EVENTS.MOVE_UP);
  await harness.send(INPUT_EVENTS.SUBMIT);
  await harness.send(INPUT_EVENTS.BACKSPACE);
  await harness.send(INPUT_EVENTS.BACKSPACE);
  await harness.send(INPUT_EVENTS.TEXT, '0');
  await harness.send(INPUT_EVENTS.SUBMIT);
  assert.match(harness.surface().state.error, /50–95/);
  assert.equal(harness.surface().state.inlineEdit.rowId, 'compactionThreshold');
});

test('sandbox rows stay on the general page and Esc returns to the group list', async () => {
  const harness = createHarness();
  const groups = ['会话与界面', '上下文与预算', '工具与审批', '项目与提示词', '状态栏', '沙箱'];
  for (let index = 1; index < groups.length; index += 1) {
    await harness.send(INPUT_EVENTS.MOVE_DOWN);
  }

  assert.equal(getFullscreenGeneralRowIds(harness.surface().state)[harness.surface().state.selectedIndex], 'sandbox:mode');

  await harness.send(INPUT_EVENTS.SUBMIT);
  assert.equal(harness.store.focusedPane(), 'content');

  // 沙箱首行直接切换档位，不打开子视图。
  const before = harness.surface().state.sandbox.mode;
  await harness.send(INPUT_EVENTS.SUBMIT);
  assert.notEqual(harness.surface().state.sandbox.mode, before);
  assert.equal(harness.surface().view, 'general');

  await harness.send(INPUT_EVENTS.ESCAPE);
  assert.equal(harness.store.focusedPane(), 'list');
});

test('unhandled keys on the general page do not re-clamp the expanded row set', async () => {
  const harness = createHarness();
  // 进入沙箱组并进入字段区；首行是沙箱档位，索引已经超过 inline 行表长度。
  for (let index = 1; index < 6; index += 1) {
    await harness.send(INPUT_EVENTS.MOVE_DOWN);
  }

  await harness.send(INPUT_EVENTS.SUBMIT);
  assert.equal(harness.store.focusedPane(), 'content');
  assert.equal(getFullscreenGeneralRowIds(harness.surface().state)[harness.surface().state.selectedIndex], 'sandbox:mode');

  // Home 与普通字符在字段区没有语义，不能把焦点截回 inline 行表的范围内。
  await harness.send(INPUT_EVENTS.MOVE_HOME);
  assert.equal(getFullscreenGeneralRowIds(harness.surface().state)[harness.surface().state.selectedIndex], 'sandbox:mode');
  await harness.send(INPUT_EVENTS.TEXT, 'x');
  assert.equal(getFullscreenGeneralRowIds(harness.surface().state)[harness.surface().state.selectedIndex], 'sandbox:mode');
});

test('the save group persists straight from the list and keeps the list focus', async () => {
  const harness = createHarness();
  // 「保存」是第七个分组：从第一个分组向下六次移到它。
  for (let index = 1; index < 7; index += 1) {
    await harness.send(INPUT_EVENTS.MOVE_DOWN);
  }

  assert.equal(getFullscreenGeneralRowIds(harness.surface().state)[harness.surface().state.selectedIndex], 'save');
  assert.equal(harness.store.focusedPane(), 'list');

  await harness.send(INPUT_EVENTS.SUBMIT);

  // 常规与沙箱走同一次事务提交，而不是两次写盘。
  assert.equal(harness.calls.combined.length, 1);
  assert.deepEqual(harness.calls.combined[0].sandbox.extraWritablePaths, []);
  assert.equal(harness.calls.combined[0].settings.compactionThresholdRatio, DEFAULT_APP_SETTINGS.compactionThresholdRatio);
  assert.equal(harness.store.focusedPane(), 'list');
  assert.match(harness.surface().state.feedback, /已保存/);
  assert.equal(harness.surface().state.error, undefined);
});

test('sandbox paths can be added and removed from the general page', async () => {
  const harness = createHarness();
  // 移到沙箱组并进入字段区；首行是沙箱档位。
  for (let index = 1; index < 6; index += 1) {
    await harness.send(INPUT_EVENTS.MOVE_DOWN);
  }

  await harness.send(INPUT_EVENTS.SUBMIT);
  assert.equal(harness.store.focusedPane(), 'content');

  // 组内下移两次到「添加可写目录」，Enter 打开行内输入。
  await harness.send(INPUT_EVENTS.MOVE_DOWN);
  await harness.send(INPUT_EVENTS.MOVE_DOWN);
  assert.equal(getFullscreenGeneralRowIds(harness.surface().state)[harness.surface().state.selectedIndex], 'sandbox:addPath');

  await harness.send(INPUT_EVENTS.SUBMIT);
  assert.equal(harness.surface().state.inlineEdit.rowId, 'sandbox:addPath');
  await harness.send(INPUT_EVENTS.TEXT, '/tmp/echo-extra');
  await harness.send(INPUT_EVENTS.SUBMIT);

  assert.deepEqual(harness.surface().state.sandbox.extraWritablePaths, ['/tmp/echo-extra']);
  assert.equal(getFullscreenGeneralRowIds(harness.surface().state)[harness.surface().state.selectedIndex], 'sandbox:path:0');

  // 目录行 Enter 直接移除，焦点回到添加行。
  await harness.send(INPUT_EVENTS.SUBMIT);
  assert.deepEqual(harness.surface().state.sandbox.extraWritablePaths, []);
  assert.equal(getFullscreenGeneralRowIds(harness.surface().state)[harness.surface().state.selectedIndex], 'sandbox:addPath');
});

test('the save group never opens an empty detail pane', async () => {
  const harness = createHarness();
  for (let index = 1; index < 7; index += 1) {
    await harness.send(INPUT_EVENTS.MOVE_DOWN);
  }

  await harness.send(INPUT_EVENTS.MOVE_RIGHT);

  assert.equal(harness.store.focusedPane(), 'list');
  assert.equal(harness.calls.savedSettings.length, 0);
  assert.equal(getFullscreenGeneralRowIds(harness.surface().state)[harness.surface().state.selectedIndex], 'save');
});

test('a failed save keeps the error on the page and Enter retries in place', async () => {
  const harness = createHarness();
  for (let index = 1; index < 7; index += 1) {
    await harness.send(INPUT_EVENTS.MOVE_DOWN);
  }

  harness.calls.saveError = '磁盘已满';
  await harness.send(INPUT_EVENTS.SUBMIT);
  assert.equal(harness.surface().state.error, '磁盘已满');
  assert.equal(harness.calls.savedSettings.length, 1);

  // 失败不清焦点也不锁输入：同一位置再按 Enter 即重试。
  harness.calls.saveError = undefined;
  await harness.send(INPUT_EVENTS.SUBMIT);
  assert.equal(harness.surface().state.error, undefined);
  assert.match(harness.surface().state.feedback, /已保存/);
  assert.equal(harness.calls.savedSettings.length, 2);
});

test('Tab moves to models and Enter keeps the provider list while opening the form', async () => {
  const harness = createHarness();
  await harness.send(INPUT_EVENTS.TAB);
  assert.equal(harness.surface().activeTab, 'models');
  assert.equal(harness.store.focusedPane(), 'list');

  await harness.send(INPUT_EVENTS.SUBMIT);
  assert.equal(harness.surface().view, 'models');
  assert.equal(harness.surface().state.mode, 'form');
});

test('closing with a dirty general draft opens the discard confirmation', async () => {
  const harness = createHarness();
  await harness.send(INPUT_EVENTS.MOVE_DOWN);
  await harness.send(INPUT_EVENTS.MOVE_RIGHT);
  await harness.send(INPUT_EVENTS.SUBMIT);
  await harness.send(INPUT_EVENTS.TEXT, '75');
  await harness.send(INPUT_EVENTS.SUBMIT);
  await harness.send(INPUT_EVENTS.ESCAPE);
  await harness.send(INPUT_EVENTS.ESCAPE);

  assert.equal(harness.surface().view, 'discardConfirm');
  assert.deepEqual(harness.surface().dirtyTabs, ['常规']);

  await harness.send(INPUT_EVENTS.MOVE_DOWN);
  await harness.send(INPUT_EVENTS.SUBMIT);
  assert.equal(harness.surface(), null);
});

test('the fullscreen handler replaces only config in the handler list', () => {
  const help = {name: 'help'};
  const config = {name: 'config'};
  const selected = createFullscreenCommandHandlers([help, config]);

  assert.equal(selected[0], help);
  assert.equal(selected[1] instanceof FullscreenConfigCommandHandler, true);
});
