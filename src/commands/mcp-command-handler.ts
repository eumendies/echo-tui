import {INPUT_EVENTS} from '../input/event-types';
import {DEFAULT_MCP_TIMEOUT_MS, nextDraftServerId} from '../config/mcp-config';
import {
  CONFIRM_ACCEPT_ID,
  CONFIRM_CANCEL_ID,
  SAVE_ROW_ID,
  createDraftFingerprint,
  createConfirmContent,
  createEntriesContent,
  createEntryDetailContent,
  createErrorContent,
  createInventoryContent,
  createOverviewContent,
  createServerContent,
  currentEntryDefinition,
  currentServer,
  isDirty,
  markSaved,
  validateDraft
} from './mcp/state';
import {moveFocusId, resolveFocusId, surfaceFocusIds} from '../types/command';

import type {CommandHandler, CommandHost, CommandMcpServerFacts, CommandSession, McpCommandSurface, SurfaceContent, SurfaceFocusEntry} from '../types/command';
import type {InputEvent} from '../types/input';
import type {McpSecretEntryDraft, McpServerEditDraft} from '../types/mcp';
import type {McpEditTarget, McpPanelData} from './mcp/state';

const TRANSITIONS: ReadonlyArray<McpServerEditDraft['transport']> = ['stdio', 'http'];
const FIELD_EDIT_TARGETS: ReadonlySet<string> = new Set(['name', 'url', 'command', 'cwd', 'timeoutMs']);

/**
 * `/mcp` 面板 handler：总览 → server 编辑 → 集合子视图 → 只读清单。
 * 所有编辑只作用于 session 草稿，只有显式保存行才写回配置并重载 manager。
 */
export class McpCommandHandler implements CommandHandler<McpPanelData> {
  name = 'mcp';
  description = '查看和管理 MCP servers';

  match(text: string): boolean {
    return text.trimEnd() === '/mcp';
  }

  start(_text: string, host: CommandHost): void {
    const data = createPanelData(host);

    host.session.open({
      commandName: 'mcp',
      handler: this,
      surface: createSurface(data),
      data
    });
  }

  handleEvent(session: CommandSession<McpPanelData>, event: InputEvent, host: CommandHost): void | Promise<void> {
    const data = session.data;

    if (!data) {
      if (event.type === INPUT_EVENTS.SUBMIT || event.type === INPUT_EVENTS.ESCAPE) {
        host.session.close();
      }

      return;
    }

    if (data.editTarget) {
      this.handleEditEvent(data, event, host);
      return;
    }

    switch (data.view) {
      case 'overview':
        return this.handleOverviewEvent(data, event, host);
      case 'server':
        return this.handleServerEvent(data, event, host);
      case 'entries':
        return this.handleEntriesEvent(data, event, host);
      case 'entryDetail':
        return this.handleEntryDetailEvent(data, event, host);
      case 'inventory':
        return this.handleInventoryEvent(data, event, host);
      case 'discardConfirm':
      case 'deleteConfirm':
        return this.handleConfirmEvent(data, event, host);
      case 'error':
        this.update(host, {...data, view: data.returnView || 'overview', error: undefined, errorIssues: undefined});
        return;
    }
  }

  /** 内联输入：首次输入替换原值，Enter 提交、Esc 取消，退格只作用于缓冲。 */
  private handleEditEvent(data: McpPanelData, event: InputEvent, host: CommandHost): void {
    const target = data.editTarget as McpEditTarget;
    const buffer = data.editBuffer || '';

    if (event.type === INPUT_EVENTS.ESCAPE) {
      this.update(host, {...data, editTarget: undefined, editBuffer: undefined, editReplacePending: undefined});
      return;
    }

    if (event.type === INPUT_EVENTS.BACKSPACE) {
      this.update(host, {...data, editBuffer: Array.from(buffer).slice(0, -1).join(''), editReplacePending: false});
      return;
    }

    if (event.type === INPUT_EVENTS.TEXT) {
      this.update(host, {...data, editBuffer: data.editReplacePending ? event.value : `${buffer}${event.value}`, editReplacePending: false});
      return;
    }

    if (event.type === INPUT_EVENTS.SUBMIT) {
      this.commitEdit(data, target, buffer, host);
    }
  }

  private commitEdit(data: McpPanelData, target: McpEditTarget, buffer: string, host: CommandHost): void {
    const committed: McpPanelData = {...data, editTarget: undefined, editBuffer: undefined, editReplacePending: undefined, feedback: undefined};

    const server = currentServer(committed);

    if (!server) {
      this.update(host, committed);
      return;
    }

    if (target.kind === 'field') {
      if (target.field === 'name') {
        const name = buffer.trim();

        // 名称在草稿内必须唯一且非空;它与 originalName 分离,保存时按新名写回。
        if (name === '' || committed.draft.servers.some((candidate) => candidate.id !== committed.serverId && candidate.name.trim() === name)) {
          this.update(host, {...committed, error: name === '' ? 'server 名不能为空' : `server 名已存在：${name}`});
          return;
        }

        server.name = name;
        this.update(host, committed);
        return;
      }

      if (target.field === 'timeoutMs') {
        const parsed = Number(buffer.trim());

        if (!Number.isInteger(parsed)) {
          this.update(host, {...committed, error: 'timeoutMs 必须是整数毫秒'});
          return;
        }

        server.timeoutMs = parsed;
      } else {
        const value = buffer.trim();
        server[target.field] = value === '' ? undefined : value;
      }

      this.update(host, committed);
      return;
    }

    if (committed.entriesSection === 'args') {
      server.args[committed.entriesIndex] = buffer;
      this.update(host, committed);
      return;
    }

    const entry = currentEntryDefinition(committed);

    if (!entry) {
      this.update(host, committed);
      return;
    }

    if (target.kind === 'entryKey') {
      entry.key = buffer.trim();
      this.update(host, committed);
      return;
    }

    // 密钥值:空输入表示未改动,显式清空由 entryDetail 的空值动作完成。
    entry.value = buffer === '' ? undefined : buffer;
    this.update(host, committed);
  }

  private handleOverviewEvent(data: McpPanelData, event: InputEvent, host: CommandHost): void | Promise<void> {
    const content = createOverviewContent(data);
    const rowId = resolveFocusId(content, data.overviewId);

    if (event.type === INPUT_EVENTS.ESCAPE) {
      if (isDirty(data)) {
        this.update(host, {...data, view: 'discardConfirm', discardId: CONFIRM_ACCEPT_ID, returnView: 'overview'});
        return;
      }

      host.session.close();
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      const direction = event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1;
      this.update(host, {...data, overviewId: moveFocusId(content, data.overviewId, direction)});
      return;
    }

    if (!rowId) {
      return;
    }

    if (event.type === INPUT_EVENTS.TEXT && event.value === ' ') {
      if (rowId === 'global') {
        this.update(host, {...data, draft: {...data.draft, enabled: !data.draft.enabled}});
        return;
      }

      if (rowId.startsWith('server:')) {
        const server = findServerByRowId(data, rowId);

        if (!server) {
          return;
        }

        server.enabled = !server.enabled;
        this.update(host, {...data});
      }

      return;
    }

    if (event.type !== INPUT_EVENTS.SUBMIT) {
      return;
    }

    if (rowId.startsWith('server:')) {
      const server = findServerByRowId(data, rowId);

      if (!server) {
        return;
      }

      this.update(host, {...data, view: 'server', serverId: server.id, fieldId: '', error: undefined});
      return;
    }

    if (rowId === 'addServer') {
      // 新增直接进入二级编辑页,名称作为该页第一个字段,由用户就地改名。
      const server: McpServerEditDraft = {
        id: nextDraftServerId(data.draft.servers),
        name: createDraftServerName(data.draft),
        editable: true,
        enabled: true,
        transport: 'stdio',
        args: [],
        env: [],
        headers: [],
        timeoutMs: DEFAULT_MCP_TIMEOUT_MS
      };
      data.draft.servers.push(server);
      this.update(host, {...data, view: 'server', serverId: server.id, fieldId: '', error: undefined});
      return;
    }

    if (rowId === SAVE_ROW_ID) {
      return this.saveConfig(data, host);
    }
  }

  private handleServerEvent(data: McpPanelData, event: InputEvent, host: CommandHost): void | Promise<void> {
    const content = createServerContent(data);
    const rowId = resolveFocusId(content, data.fieldId);

    if (event.type === INPUT_EVENTS.ESCAPE) {
      // server 视图的 Esc 只回上一层;丢弃确认只在总览真正退出面板时出现。
      this.update(host, {...data, view: 'overview'});
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      const direction = event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1;
      this.update(host, {...data, fieldId: moveFocusId(content, data.fieldId, direction)});
      return;
    }

    if (!rowId) {
      return;
    }

    const server = currentServer(data);

    if (!server) {
      return;
    }

    if (event.type === INPUT_EVENTS.TEXT && event.value === ' ' && rowId === 'enabled') {
      server.enabled = !server.enabled;
      this.update(host, {...data});
      return;
    }

    if (event.type !== INPUT_EVENTS.SUBMIT) {
      return;
    }

    if (rowId === 'transport') {
      const currentIndex = TRANSITIONS.indexOf(server.transport);
      server.transport = TRANSITIONS[(currentIndex + 1) % TRANSITIONS.length];
      this.update(host, {...data});
      return;
    }

    if (FIELD_EDIT_TARGETS.has(rowId)) {
      const currentValue = rowId === 'timeoutMs'
        ? String(server.timeoutMs)
        : rowId === 'name'
          ? server.name
          : (server[rowId as 'url' | 'command' | 'cwd'] || '');
      this.update(host, {
        ...data,
        editTarget: {kind: 'field', field: rowId as 'url' | 'command' | 'cwd' | 'timeoutMs'},
        editBuffer: currentValue,
        editReplacePending: true,
        error: undefined
      });
      return;
    }

    if (rowId === 'args' || rowId === 'env' || rowId === 'headers') {
      this.update(host, {...data, view: 'entries', entriesSection: rowId, entriesIndex: 0});
      return;
    }

    if (rowId.startsWith('inventory:')) {
      const focus = focusEntryOf(content, rowId);

      if (focus?.kind === 'action' && focus.entry.disabled) {
        return;
      }

      const section = rowId.replace('inventory:', '');
      this.update(host, {
        ...data,
        view: 'inventory',
        inventorySection: section as McpPanelData['inventorySection'],
        inventory: host.mcp.listInventory(server.name, section as McpPanelData['inventorySection']),
        inventoryIndex: 0
      });
      return;
    }

    if (rowId === 'deleteServer') {
      this.update(host, {...data, view: 'deleteConfirm', deleteServerId: data.serverId, discardId: CONFIRM_ACCEPT_ID, returnView: 'server'});
      return;
    }

    if (rowId === SAVE_ROW_ID) {
      return this.saveConfig(data, host);
    }
  }

  private handleEntriesEvent(data: McpPanelData, event: InputEvent, host: CommandHost): void {
    const content = createEntriesContent(data);
    const ids = surfaceFocusIds(content);
    const rowId = ids[data.entriesIndex] ?? '';

    if (event.type === INPUT_EVENTS.ESCAPE) {
      this.update(host, {...data, view: 'server', entriesSection: undefined});
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      this.update(host, {...data, entriesIndex: clamp(data.entriesIndex + (event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1), ids.length)});
      return;
    }

    if (!rowId) {
      return;
    }

    if (event.type === INPUT_EVENTS.TEXT && event.value === 'd' && rowId.startsWith('entry:')) {
      this.deleteEntry(data, data.entriesIndex);
      this.update(host, {...data, entriesIndex: clamp(data.entriesIndex, surfaceFocusIds(createEntriesContent(data)).length)});
      return;
    }

    if (event.type !== INPUT_EVENTS.SUBMIT) {
      return;
    }

    if (rowId === 'addEntry') {
      this.addEntry(data);
      this.update(host, {...data, view: 'entryDetail', entriesIndex: Math.max(0, getEntriesCount(data) - 1), entryDetailField: data.entriesSection === 'args' ? 'value' : 'key'});
      return;
    }

    this.update(host, {...data, view: 'entryDetail', entryDetailField: data.entriesSection === 'args' ? 'value' : 'key'});
  }

  private handleEntryDetailEvent(data: McpPanelData, event: InputEvent, host: CommandHost): void {
    const ids = surfaceFocusIds(createEntryDetailContent(data));

    if (event.type === INPUT_EVENTS.ESCAPE) {
      this.update(host, {...data, view: 'entries'});
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      const currentIndex = Math.max(0, ids.indexOf(data.entryDetailField));
      const nextIndex = clamp(currentIndex + (event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1), ids.length);
      this.update(host, {...data, entryDetailField: ids[nextIndex] === 'key' ? 'key' : 'value'});
      return;
    }

    if (event.type === INPUT_EVENTS.TEXT && event.value === 'd' && data.entryDetailField === 'value' && data.entriesSection !== 'args') {
      const entry = currentEntryDefinition(data);

      if (entry) {
        entry.value = '';
        this.update(host, {...data});
      }

      return;
    }

    if (event.type !== INPUT_EVENTS.SUBMIT) {
      return;
    }

    const entry = currentEntryDefinition(data);
    const isSecretValue = data.entryDetailField === 'value' && data.entriesSection !== 'args';
    const currentValue = data.entryDetailField === 'key'
      ? (entry?.key || '')
      : data.entriesSection === 'args'
        ? (currentServer(data)?.args[data.entriesIndex] || '')
        : '';

    this.update(host, {
      ...data,
      editTarget: {kind: data.entryDetailField === 'key' ? 'entryKey' : 'entryValue'},
      editBuffer: isSecretValue ? '' : currentValue,
      editReplacePending: true
    });
  }

  private handleInventoryEvent(data: McpPanelData, event: InputEvent, host: CommandHost): void {
    if (event.type === INPUT_EVENTS.ESCAPE) {
      this.update(host, {...data, view: 'server', inventory: []});
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      this.update(host, {...data, inventoryIndex: clamp(data.inventoryIndex + (event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1), data.inventory.length)});
    }
  }

  private handleConfirmEvent(data: McpPanelData, event: InputEvent, host: CommandHost): void {
    if (event.type === INPUT_EVENTS.ESCAPE) {
      this.cancelConfirm(data, host);
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      this.update(host, {...data, discardId: data.discardId === CONFIRM_ACCEPT_ID ? CONFIRM_CANCEL_ID : CONFIRM_ACCEPT_ID});
      return;
    }

    if (event.type !== INPUT_EVENTS.SUBMIT) {
      return;
    }

    if (data.discardId === CONFIRM_CANCEL_ID) {
      this.cancelConfirm(data, host);
      return;
    }

    if (data.view === 'discardConfirm') {
      host.session.close();
      return;
    }

    // 删除前先算出邻居行：被删 server 的 id 之后不再存在，不能拿它当焦点。
    const overviewIds = surfaceFocusIds(createOverviewContent(data));
    const deletedIndex = overviewIds.indexOf(data.deleteServerId ? `server:${data.deleteServerId}` : '');
    const neighborId = overviewIds[deletedIndex + 1] ?? overviewIds[deletedIndex - 1] ?? '';
    const index = data.draft.servers.findIndex((server) => server.id === data.deleteServerId);

    if (index >= 0) {
      data.draft.servers.splice(index, 1);
    }

    this.update(host, {
      ...data,
      view: 'overview',
      deleteServerId: undefined,
      serverId: '',
      fieldId: '',
      overviewId: neighborId
    });
  }

  private cancelConfirm(data: McpPanelData, host: CommandHost): void {
    this.update(host, {...data, view: data.returnView || 'overview', deleteServerId: undefined});
  }

  /** 显式保存：先校验草稿，再写回并重载；失败时保留草稿并把问题投影到 error 视图。 */
  private async saveConfig(data: McpPanelData, host: CommandHost): Promise<void> {
    const issues = validateDraft(data.draft);

    if (issues.length > 0) {
      this.update(host, {...data, view: 'error', returnView: data.view, error: '草稿存在需要修正的问题', errorIssues: issues});
      return;
    }

    const result = await host.mcp.saveConfigDraft(data.draft);

    if (!result.ok) {
      this.update(host, {...data, view: 'error', returnView: data.view, error: result.error || '保存失败', errorIssues: result.issues});
      return;
    }

    const next = markSaved({
      ...data,
      draft: host.mcp.readConfigDraft(),
      factsByName: readFacts(host),
      view: 'overview',
      serverId: '',
      fieldId: '',
      overviewId: '',
      entriesSection: undefined,
      entryDetailField: 'key',
      inventory: []
    });

    host.session.update({surface: createSurface(next), data: next});

    if (result.diagnostics && result.diagnostics.length > 0) {
      host.session.open({
        commandName: 'mcp',
        handler: this,
        surface: {
          kind: 'info',
          title: 'MCP reload',
          lines: ['已保存 MCP 配置，但 reload 产生诊断：', ...result.diagnostics],
          dismissal: 'enter-or-esc'
        },
        data: null
      });
    }
  }

  private update(host: CommandHost, data: McpPanelData): void {
    host.session.update({surface: createSurface(data), data});
  }

  private addEntry(data: McpPanelData): void {
    const server = currentServer(data);

    if (!server || !data.entriesSection) {
      return;
    }

    if (data.entriesSection === 'args') {
      server.args.push('');
      return;
    }

    const entry: McpSecretEntryDraft = {key: '', stored: false};
    (data.entriesSection === 'env' ? server.env : server.headers).push(entry);
  }

  private deleteEntry(data: McpPanelData, index: number): void {
    const server = currentServer(data);

    if (!server || !data.entriesSection) {
      return;
    }

    if (data.entriesSection === 'args') {
      server.args.splice(index, 1);
      return;
    }

    (data.entriesSection === 'env' ? server.env : server.headers).splice(index, 1);
  }
}

function createPanelData(host: CommandHost): McpPanelData {
  const draft = host.mcp.readConfigDraft();

  return {
    view: 'overview',
    draft,
    initialFingerprint: createDraftFingerprint(draft),
    overviewId: '',
    serverId: '',
    fieldId: '',
    entriesIndex: 0,
    entryDetailField: 'key',
    inventorySection: 'tools',
    inventoryIndex: 0,
    inventory: [],
    factsByName: readFacts(host),
    discardId: CONFIRM_ACCEPT_ID
  };
}

/** 新增 server 的占位名：保证草稿内唯一，用户随后在编辑页改成真正的名字。 */
function createDraftServerName(draft: McpPanelData['draft']): string {
  const base = 'new-server';

  if (!draft.servers.some((server) => server.name === base)) {
    return base;
  }

  for (let index = 2; ; index += 1) {
    const candidate = `${base}-${index}`;

    if (!draft.servers.some((server) => server.name === candidate)) {
      return candidate;
    }
  }
}

function readFacts(host: CommandHost): Record<string, CommandMcpServerFacts> {
  const facts: Record<string, CommandMcpServerFacts> = {};

  for (const server of host.mcp.listServers()) {
    if (server.kind === 'server') {
      facts[server.name] = host.mcp.readServerFacts(server.name);
    }
  }

  return facts;
}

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

function createSurface(data: McpPanelData): McpCommandSurface {
  return {
    kind: 'mcp',
    view: data.view,
    title: createTitle(data),
    content: selectContent(data),
    selectedId: selectRowId(data),
    ...(data.view === 'overview' && data.draft.servers.length === 0
      ? {emptyLines: ['当前没有配置 MCP server。', '配置位置：~/.echo/config.json', 'Enter 新增 server，或保持空态退出']}
      : {}),
    ...(data.feedback ? {feedback: data.feedback} : {}),
    ...(data.error ? {error: data.error} : {}),
    dirty: isDirty(data),
    editing: data.editTarget !== undefined,
    ...describeEdit(data)
  };
}

/**
 * 内联编辑态：只说明「哪一行在编辑、缓冲内容是什么」。
 * 缓冲如何掩码、块光标放在哪里属于呈现，由渲染层按视图决定。
 */
function describeEdit(data: McpPanelData): Partial<McpCommandSurface> {
  const target = data.editTarget;

  if (!target) {
    return {};
  }

  const editingId = target.kind === 'field'
    ? target.field
    : target.kind === 'entryKey' ? 'key' : 'value';

  return {
    editingId,
    editText: data.editBuffer || '',
    ...(target.kind === 'entryValue' && data.entriesSection !== 'args' ? {editMasked: true} : {})
  };
}

function createTitle(data: McpPanelData): string {
  const serverName = currentServer(data)?.name || '';

  switch (data.view) {
    case 'server':
      return `MCP · ${serverName}`;
    case 'entries':
      return `MCP · ${serverName} · ${data.entriesSection || ''}`;
    case 'entryDetail':
      return `MCP · ${serverName} · 条目 ${data.entriesIndex + 1}`;
    case 'inventory':
      return `MCP · ${serverName} · ${data.inventorySection}`;
    default:
      return 'MCP';
  }
}

/**
 * 把当前视图焦点投影为条目 id，使 surface 只暴露一种选中表示。
 * entries 与 inventory 的游标是位置性的，这里换算成 id；其余视图直接就是 id。
 */
function selectRowId(data: McpPanelData): string {
  switch (data.view) {
    case 'overview':
      return resolveFocusId(createOverviewContent(data), data.overviewId);
    case 'server':
      return resolveFocusId(createServerContent(data), data.fieldId);
    case 'entries':
      return surfaceFocusIds(createEntriesContent(data))[data.entriesIndex] ?? '';
    case 'entryDetail':
      return data.entryDetailField;
    case 'inventory':
      return surfaceFocusIds(createInventoryContent(data))[data.inventoryIndex] ?? '';
    case 'discardConfirm':
    case 'deleteConfirm':
      return data.discardId;
    case 'error':
      return surfaceFocusIds(createErrorContent(data))[0] ?? '';
  }
}

/** 按 id 取当前视图的条目描述，用于读取只影响行为的标记（例如清单是否可用）。 */
function focusEntryOf(content: SurfaceContent, rowId: string): SurfaceFocusEntry | undefined {
  return content.entries.find((focus) => focus.entry.id === rowId);
}

function getEntriesCount(data: McpPanelData): number {
  const server = currentServer(data);

  if (!server || !data.entriesSection) {
    return 0;
  }

  if (data.entriesSection === 'args') {
    return server.args.length;
  }

  return (data.entriesSection === 'env' ? server.env : server.headers).length;
}

/** 总览行 id 形如 `server:<草稿 id>`；据它取回对应的草稿 server。 */
function findServerByRowId(data: McpPanelData, rowId: string): McpServerEditDraft | undefined {
  return data.draft.servers.find((server) => `server:${server.id}` === rowId);
}

function clamp(value: number, length: number): number {
  return Math.min(Math.max(0, value), Math.max(0, length - 1));
}

export {
  createDraftServerName,
  createPanelData,
  createSurface,
  readFacts,
  selectContent
};
