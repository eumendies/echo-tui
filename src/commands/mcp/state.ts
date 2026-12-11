import {validateMcpConfigEditDraft} from '../../config/mcp-config';
import {resolveFocusId} from '../../types/command';

import type {
  CommandMcpInventoryItem,
  CommandMcpServerFacts,
  McpCommandServerSummary,
  McpInventorySection,
  McpSurfaceView,
  SurfaceContent,
  SurfaceFocusEntry
} from '../../types/command';
import type {McpConfigEditDraft, McpConfigEditIssue, McpSecretEntryDraft, McpServerEditDraft} from '../../types/mcp';

type McpEntriesSection = 'args' | 'env' | 'headers';
type McpEditTarget =
  | {kind: 'field'; field: 'name' | 'url' | 'command' | 'cwd' | 'timeoutMs'} // server 视图的标量字段。
  | {kind: 'entryKey'} // entryDetail 的键行。
  | {kind: 'entryValue'}; // entryDetail 的值行（args 也只有这一行）。

type McpPanelData = {
  view: McpSurfaceView; // 当前视图。
  draft: McpConfigEditDraft; // 面板持有的完整草稿。
  initialFingerprint: string; // 脏检查基线。
  overviewId: string; // 总览选中行 id（`global` / `server:<草稿 id>` / `addServer` / `save`）。
  serverId: string; // 当前 server 的草稿 id；增删与重命名后仍指向同一个 server。
  fieldId: string; // server 视图选中行 id；transport 切换导致行集合变化后仍留在同一字段。
  entriesSection?: McpEntriesSection; // 当前集合字段子视图所属段。
  entriesIndex: number; // entries 视图选中下标；args/env 的顺序即身份，位置就是领域标识。
  entryDetailField: 'key' | 'value'; // entryDetail 当前行。
  inventorySection: McpInventorySection; // inventory 段。
  inventoryIndex: number; // inventory 选中下标；清单是打开时的只读快照，集合内位置稳定。
  inventory: CommandMcpInventoryItem[]; // 打开清单时的只读快照。
  factsByName: Record<string, CommandMcpServerFacts>; // 面板打开或保存后刷新的运行事实。
  editTarget?: McpEditTarget; // 当前内联输入作用的目标。
  editBuffer?: string; // 内联输入缓冲。
  editReplacePending?: boolean; // true 表示首次输入替换原值。
  discardId: string; // 确认视图选中项 id（`confirm:accept` / `confirm:cancel`）。
  deleteServerId?: string; // 待确认删除的 server 草稿 id。
  returnView?: McpSurfaceView; // error 视图返回目标。
  error?: string; // 当前错误提示。
  errorIssues?: McpConfigEditIssue[]; // 保存校验失败的问题列表。
  feedback?: string; // 最近一次成功提示。
};

const SECRET_MASK = '••••';
const SAVE_ROW_ID = 'save';
const CONFIRM_ACCEPT_ID = 'confirm:accept'; // 确认视图第一个选项：丢弃或删除。
const CONFIRM_CANCEL_ID = 'confirm:cancel'; // 确认视图第二个选项：取消。

function createDraftFingerprint(draft: McpConfigEditDraft): string {
  return JSON.stringify(draft);
}

function isDirty(data: Pick<McpPanelData, 'draft' | 'initialFingerprint'>): boolean {
  return createDraftFingerprint(data.draft) !== data.initialFingerprint;
}

function markSaved(data: McpPanelData): McpPanelData {
  return {
    ...data,
    error: undefined,
    errorIssues: undefined,
    feedback: '✓ MCP 配置已保存',
    initialFingerprint: createDraftFingerprint(data.draft)
  };
}

function currentServer(data: McpPanelData): McpServerEditDraft | undefined {
  return data.draft.servers.find((server) => server.id === data.serverId);
}

/** MCP 面板的开关只有开/关两态，状态文案由渲染层生成。 */
function statusOf(enabled: boolean): 'enabled' | 'disabled' {
  return enabled ? 'enabled' : 'disabled';
}

/** 只读事实行；未设置的值统一在这里归一，避免每个视图各写一遍。 */
function factEntry(id: string, label: string, value: string | undefined, note?: string): SurfaceFocusEntry {
  return {kind: 'fact', entry: {id, label, value: value || '（未设置）', ...(note ? {note} : {})}};
}

function createOverviewContent(data: McpPanelData): SurfaceContent {
  const entries: SurfaceFocusEntry[] = [
    {kind: 'toggle', entry: {id: 'global', label: 'MCP', status: statusOf(data.draft.enabled)}}
  ];

  for (const server of data.draft.servers) {
    entries.push({
      kind: 'item',
      entry: {
        id: `server:${server.id}`,
        title: server.name,
        detail: createServerSummary(server, getServerFacts(data, server)),
        status: statusOf(server.enabled)
      }
    });
  }

  entries.push({kind: 'action', entry: {id: 'addServer', title: '+ 新增 server'}});
  entries.push({kind: 'action', entry: {id: SAVE_ROW_ID, title: '保存并重载', detail: saveDetail(data)}});
  return {entries};
}

/** 保存行的右侧提示复用于总览与 server 视图。 */
function saveDetail(data: McpPanelData): string {
  return isDirty(data) ? '有未保存改动' : '写入 config.json';
}

function createServerSummary(server: McpServerEditDraft, facts: CommandMcpServerFacts | undefined): string {
  if (!server.editable) {
    return '配置无法解析 · 仅可查看诊断';
  }

  const parts: string[] = [server.transport];

  if (facts) {
    parts.push(`${facts.toolCount} tools`, `${facts.resourceCount} resources`, `${facts.promptCount} prompts`);
  }

  const diagnostic = facts?.diagnostics[0];

  if (diagnostic) {
    parts.push(diagnostic);
  }

  return parts.join(' · ');
}

function createServerContent(data: McpPanelData): SurfaceContent {
  const server = currentServer(data);

  if (!server) {
    return {entries: []};
  }

  const entries: SurfaceFocusEntry[] = [];

  if (server.editable) {
    entries.push(factEntry('name', '名称', server.name));
  }

  // 开关紧跟名称，早于 transport：层级结构属于领域语义，顺序仍由 command 层给出。
  entries.push({kind: 'toggle', entry: {id: 'enabled', label: '启用', status: statusOf(server.enabled)}});
  entries.push(factEntry('transport', 'transport', server.transport));

  if (!server.editable) {
    entries.push(factEntry('unparseable', '配置', '无法解析', getServerFacts(data, server)?.diagnostics[0]));
    return {entries};
  }

  if (server.transport === 'stdio') {
    entries.push(factEntry('command', 'command', server.command));
    entries.push(factEntry('args', 'args', `${server.args.length} 项`));
    entries.push(factEntry('cwd', 'cwd', server.cwd));
    entries.push(factEntry('env', 'env', `${server.env.length} 项`));
  } else {
    entries.push(factEntry('url', 'url', server.url));
    entries.push(factEntry('headers', 'headers', `${server.headers.length} 项`));
  }

  entries.push(factEntry('timeoutMs', 'timeoutMs', `${server.timeoutMs} ms`));

  const facts = getServerFacts(data, server);
  const initialized = facts?.initialized === true;
  const sections: Array<{section: McpInventorySection; label: string; count: number}> = [
    {section: 'tools', label: 'Tools', count: facts?.toolCount || 0},
    {section: 'resources', label: 'Resources', count: facts?.resourceCount || 0},
    {section: 'templates', label: 'Resource templates', count: facts?.resourceTemplateCount || 0},
    {section: 'prompts', label: 'Prompts', count: facts?.promptCount || 0}
  ];

  // 清单入口是「跳转到子视图」的动作，未初始化时只保留诊断说明。
  for (const entry of sections) {
    entries.push({
      kind: 'action',
      entry: {
        id: `inventory:${entry.section}`,
        title: entry.label,
        detail: initialized ? `${entry.count} 项` : '未初始化 · 仅可查看诊断',
        disabled: !initialized
      }
    });
  }

  entries.push({kind: 'action', entry: {id: 'deleteServer', title: '删除该 server', detail: '从草稿移除', tone: 'danger'}});
  entries.push({kind: 'action', entry: {id: SAVE_ROW_ID, title: '保存并重载', detail: saveDetail(data)}});
  return {entries};
}

function createEntriesContent(data: McpPanelData): SurfaceContent {
  const server = currentServer(data);
  const section = data.entriesSection;

  if (!server || !section) {
    return {entries: []};
  }

  const entries: SurfaceFocusEntry[] = [];

  if (section === 'args') {
    server.args.forEach((argument, index) => entries.push({
      kind: 'item',
      entry: {id: `entry:${index}`, title: `#${index + 1}`, detail: argument || '（空）'}
    }));
  } else {
    const list = section === 'env' ? server.env : server.headers;
    list.forEach((entry, index) => entries.push({
      kind: 'item',
      entry: {id: `entry:${index}`, title: entry.key || '（未命名）', detail: createSecretDisplay(entry)}
    }));
  }

  // 键位提示由 surface-hints 生成，内容里不再重复写「回车…」。
  entries.push({kind: 'action', entry: {id: 'addEntry', title: '+ 新增条目'}});
  return {entries};
}

function createSecretDisplay(entry: McpSecretEntryDraft): string {
  if (entry.value !== undefined) {
    return entry.value === '' ? '（将清空）' : SECRET_MASK;
  }

  return entry.stored ? SECRET_MASK : '（未设置）';
}

function createEntryDetailContent(data: McpPanelData): SurfaceContent {
  const entries: SurfaceFocusEntry[] = [];

  if (data.entriesSection !== 'args') {
    entries.push(factEntry('key', '键', currentEntryDefinition(data)?.key));
  }

  entries.push(factEntry('value', '值', data.entriesSection === 'args'
    ? currentArgument(data)
    : createSecretDisplay(currentEntryDefinition(data) || {key: '', stored: false})));
  return {entries};
}

function currentArgument(data: McpPanelData): string {
  return currentServer(data)?.args[data.entriesIndex] ?? '';
}

function currentEntryDefinition(data: McpPanelData): McpSecretEntryDraft | undefined {
  const server = currentServer(data);

  if (!server || data.entriesSection === 'args' || !data.entriesSection) {
    return undefined;
  }

  return (data.entriesSection === 'env' ? server.env : server.headers)[data.entriesIndex];
}

function createInventoryContent(data: McpPanelData): SurfaceContent {
  return {entries: data.inventory.map((item, index) => ({
    kind: 'item',
    entry: {id: `inventory:${index}`, title: item.label, ...(item.detail ? {note: item.detail} : {})}
  }))};
}

function createConfirmContent(data: McpPanelData, kind: 'discard' | 'delete'): SurfaceContent {
  const target = kind === 'delete' ? data.draft.servers.find((server) => server.id === data.deleteServerId)?.name : undefined;

  // 「当前选择」提示属于选中态呈现，由渲染层按 active 生成，不进内容集合。
  return {entries: [
    {
      kind: 'action',
      entry: {
        id: CONFIRM_ACCEPT_ID,
        title: kind === 'delete' ? `确认删除 ${target || '该 server'}` : '丢弃未保存改动',
        tone: 'danger'
      }
    },
    {kind: 'action', entry: {id: CONFIRM_CANCEL_ID, title: '取消'}}
  ]};
}

function createErrorContent(data: McpPanelData): SurfaceContent {
  const issues = data.errorIssues || [];

  if (issues.length === 0) {
    return {entries: [factEntry('issue:empty', '保存失败', data.error || '未知错误')]};
  }

  return {entries: issues.map((issue, index) => factEntry(`issue:${index}`, issue.serverName || '配置', issue.message))};
}

/**
 * 按配置中的原始名取运行事实：草稿里重命名后 facts 仍然命中同一个 server,
 * 避免改名瞬间把清单入口显示成"未初始化"。
 */
function getServerFacts(data: McpPanelData, server: McpServerEditDraft | undefined): CommandMcpServerFacts | undefined {
  if (!server) {
    return undefined;
  }

  return data.factsByName[server.originalName || server.name];
}

function validateDraft(draft: McpConfigEditDraft): McpConfigEditIssue[] {
  return validateMcpConfigEditDraft(draft);
}

/** 按 view 选择当前视图的内容集合；handler 与摘要投影共用同一份入口。 */
function selectContent(data: McpPanelData): SurfaceContent {
  switch (data.view) {
    case 'overview':
      return createOverviewContent(data);
    case 'server':
      return createServerContent(data);
    case 'entries':
      return createEntriesContent(data);
    case 'entryDetail':
      return createEntryDetailContent(data);
    case 'inventory':
      return createInventoryContent(data);
    case 'discardConfirm':
      return createConfirmContent(data, 'discard');
    case 'deleteConfirm':
      return createConfirmContent(data, 'delete');
    case 'error':
      return createErrorContent(data);
  }
}

/** 总览行 id 形如 `server:<草稿 id>`；据它取回对应的草稿 server。 */
function findServerByRowId(data: McpPanelData, rowId: string): McpServerEditDraft | undefined {
  return data.draft.servers.find((server) => `server:${server.id}` === rowId);
}

const CAPABILITY_KEYS = ['tools', 'resources', 'prompts'] as const;

/**
 * 当前视图选中 server 的运行事实摘要。
 *
 * 总览按选中行取、server 视图取当前 server；焦点落在开关或动作行时缺省，
 * 页面据此收起右栏，而不是猜测最近一次看过的 server。
 */
function createViewSummary(data: McpPanelData, content: SurfaceContent): McpCommandServerSummary | undefined {
  if (data.view === 'overview') {
    const rowId = resolveFocusId(content, data.overviewId);
    return summarizeServer(data, findServerByRowId(data, rowId));
  }

  if (data.view === 'server') {
    return summarizeServer(data, currentServer(data));
  }

  return undefined;
}

function summarizeServer(data: McpPanelData, server: McpServerEditDraft | undefined): McpCommandServerSummary | undefined {
  if (!server) {
    return undefined;
  }

  const facts = getServerFacts(data, server);
  const base = {enabled: data.draft.enabled && server.enabled, name: server.name, transport: server.transport};

  if (!facts || !facts.initialized) {
    return {...base, capabilities: [], diagnostics: facts?.diagnostics ?? [], initialized: false};
  }

  return {
    ...base,
    capabilities: CAPABILITY_KEYS.filter((key) => facts.capabilities[key]),
    counts: {prompts: facts.promptCount, resources: facts.resourceCount, templates: facts.resourceTemplateCount, tools: facts.toolCount},
    diagnostics: facts.diagnostics,
    initialized: true,
    readOnlyToolCount: facts.readOnlyToolCount
  };
}

export {
  CONFIRM_ACCEPT_ID,
  CONFIRM_CANCEL_ID,
  SECRET_MASK,
  SAVE_ROW_ID,
  createViewSummary,
  selectContent,
  createDraftFingerprint,
  createServerSummary,
  currentEntryDefinition,
  currentServer,
  createConfirmContent,
  createEntriesContent,
  createEntryDetailContent,
  createErrorContent,
  findServerByRowId,
  createInventoryContent,
  createOverviewContent,
  createServerContent,
  getServerFacts,
  isDirty,
  markSaved,
  validateDraft
};

export type {
  McpEditTarget,
  McpEntriesSection,
  McpPanelData
};
