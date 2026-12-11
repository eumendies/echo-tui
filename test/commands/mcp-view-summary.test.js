'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {createViewSummary, selectContent} = require('../../src/commands/mcp/state');

/** 与 handler 相同：内容集合只构建一次，摘要与选中 id 共用。 */
function summarize(data) {
  return createViewSummary(data, selectContent(data));
}

/** 两个 server：一个已初始化，一个配置无法解析；facts 按配置原名索引。 */
function createData(overrides = {}) {
  const draft = {
    enabled: true,
    servers: [
      {id: 'workspace', name: 'workspace', editable: true, enabled: true, transport: 'stdio', command: 'fixture', args: [], env: [], headers: [], timeoutMs: 30000},
      {id: 'broken', name: 'broken', editable: false, enabled: true, transport: 'http', args: [], env: [], headers: [], timeoutMs: 30000}
    ]
  };

  return {
    view: 'overview',
    draft,
    initialFingerprint: JSON.stringify(draft),
    overviewId: 'server:workspace',
    serverId: '',
    fieldId: '',
    entriesIndex: 0,
    entryDetailField: 'key',
    inventorySection: 'tools',
    inventoryIndex: 0,
    inventory: [],
    factsByName: {
      workspace: {
        initialized: true,
        capabilities: {tools: true, resources: true, prompts: false},
        toolCount: 4,
        readOnlyToolCount: 3,
        resourceCount: 2,
        resourceTemplateCount: 1,
        promptCount: 0,
        diagnostics: ['运行诊断']
      },
      broken: {
        initialized: false,
        capabilities: {tools: false, resources: false, prompts: false},
        toolCount: 0,
        readOnlyToolCount: 0,
        resourceCount: 0,
        resourceTemplateCount: 0,
        promptCount: 0,
        diagnostics: ['配置无法解析：transport 不受支持。']
      }
    },
    discardId: 'confirm:cancel',
    ...overrides
  };
}

test('createViewSummary projects the focused server facts for the overview', () => {
  const summary = summarize(createData());

  assert.deepEqual(summary, {
    enabled: true,
    name: 'workspace',
    transport: 'stdio',
    initialized: true,
    capabilities: ['tools', 'resources'],
    counts: {prompts: 0, resources: 2, templates: 1, tools: 4},
    readOnlyToolCount: 3,
    diagnostics: ['运行诊断']
  });
});

test('createViewSummary omits the summary when focus is not a server row', () => {
  assert.equal(summarize(createData({overviewId: 'save'})), undefined);
  assert.equal(summarize(createData({overviewId: 'global'})), undefined);
  assert.equal(summarize(createData({overviewId: 'addServer'})), undefined);
});

test('createViewSummary keeps uninitialized servers diagnostic-only', () => {
  const summary = summarize(createData({overviewId: 'server:broken'}));

  assert.deepEqual(summary, {
    enabled: true,
    name: 'broken',
    transport: 'http',
    initialized: false,
    capabilities: [],
    diagnostics: ['配置无法解析：transport 不受支持。']
  });
});

test('createViewSummary follows the global switch and the server view', () => {
  const disabled = createData();
  disabled.draft.enabled = false;
  assert.equal(summarize(disabled).enabled, false);

  const server = summarize(createData({view: 'server', serverId: 'workspace', fieldId: 'name'}));
  assert.equal(server.name, 'workspace');
  assert.equal(server.initialized, true);

  assert.equal(summarize(createData({view: 'entries', entriesSection: 'args'})), undefined);
  assert.equal(summarize(createData({view: 'error'})), undefined);
});

test('createViewSummary stays empty when a stale selection falls back to the toggle', () => {
  // 集合刷新后失效的选中标识回落到首项（全局开关），摘要跟随同一口径：不猜测任何 server。
  assert.equal(summarize(createData({overviewId: 'server:removed'})), undefined);
});
