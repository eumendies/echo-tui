const test = require('node:test');
const assert = require('node:assert/strict');

const {stripAnsi} = require('../../src/render/layout');
const {renderMcpSurface} = require('../../src/render/footer/mcp-surface');

test('renderMcpSurface renders dot markers, two-column rows and action hints', () => {
  const layout = renderMcpSurface({
    kind: 'mcp',
    view: 'server',
    title: 'MCP · docs',
    selectedId: 'url',
    dirty: true,
    content: {entries: [
      {kind: 'toggle', entry: {id: 'enabled', label: '启用', status: 'enabled'}},
      {kind: 'fact', entry: {id: 'transport', label: 'transport', value: 'http'}},
      {kind: 'fact', entry: {id: 'url', label: 'url', value: 'https://example.invalid/mcp'}},
      {kind: 'fact', entry: {id: 'headers', label: 'headers', value: '2 项'}},
      {kind: 'action', entry: {id: 'inventory:tools', title: 'Tools', detail: '3 项'}},
      {kind: 'action', entry: {id: 'deleteServer', title: '删除该 server', detail: '从草稿移除', tone: 'danger'}}
    ]},
  }, 100);

  const text = stripAnsi(layout.lines.join('\n'));

  assert.equal(layout.showCursor, false);
  assert.match(text, /MCP · docs/);
  assert.match(text, /未保存/);
  assert.match(text, /● 启用/);
  assert.match(text, /已启用/);
  assert.match(text, /https:\/\/example\.invalid\/mcp/);
  assert.match(text, /Tools/);
  assert.match(text, /3 项/);
  assert.match(text, /删除该 server/);
  assert.match(text, /从草稿移除/);
  // 编辑视图不再输出能力/计数块,避免浪费空间。
  assert.doesNotMatch(text, /能力：/);
  assert.doesNotMatch(text, /计数：/);
  assert.match(text, /Space 启停/);
});

test('renderMcpSurface renders empty state, off dot and inline block cursor', () => {
  const empty = renderMcpSurface({
    kind: 'mcp',
    view: 'overview',
    title: 'MCP',
    content: {entries: []},
    selectedId: '',
    emptyLines: ['当前没有配置 MCP server。'],
    dirty: false,
  }, 80);

  assert.match(stripAnsi(empty.lines.join('\n')), /当前没有配置 MCP server/);
  assert.equal(empty.showCursor, false);

  const editing = renderMcpSurface({
    kind: 'mcp',
    view: 'overview',
    title: 'MCP',
    selectedId: 'addServer',
    dirty: false,
    content: {entries: [
      {kind: 'toggle', entry: {id: 'global', label: 'MCP', status: 'disabled'}},
      {kind: 'fact', entry: {id: 'addServer', label: '+ 新增 server', value: '（未设置）'}}
    ]},
    editing: true,
    editingId: 'addServer',
    editText: 'docs',
  }, 80);
  const editingText = stripAnsi(editing.lines.join('\n'));

  assert.match(editingText, /○ MCP/);
  assert.match(editingText, /docs█/);
  assert.equal(editing.showCursor, false);
});

test('renderMcpSurface masks secret input buffers', () => {
  const layout = renderMcpSurface({
    kind: 'mcp',
    view: 'entryDetail',
    title: 'MCP · docs · 条目 1',
    selectedId: 'value',
    dirty: true,
    content: {entries: [
      {kind: 'fact', entry: {id: 'key', label: '键', value: 'Authorization'}},
      {kind: 'fact', entry: {id: 'value', label: '值', value: '（未设置）'}}
    ]},
    editing: true,
    editingId: 'value',
    editText: 'tvly-secret',
    editMasked: true,
  }, 90);
  const text = stripAnsi(layout.lines.join('\n'));

  assert.match(text, /Authorization/);
  assert.match(text, /•••••••••••/);
  assert.doesNotMatch(text, /tvly-secret/);
});
