import {INPUT_EVENTS} from '../input/event-types';
import * as composer from '../input/composer';
import {moveFocusId, resolveFocusId, surfaceFocusIds} from '../types/command';

import type {ComposerState} from '../types/composer';
import type {
  CommandHandler,
  CommandHost,
  CommandSession,
  MemoryCatalogForm,
  MemoryCommandSection,
  MemoryCommandPreview,
  MemoryCommandSurface,
  MemoryCommandSurfaceMode,
  MemoryItemCounts
} from '../types/command';
import type {SurfaceContent, SurfaceFocusEntry} from '../types/command';
import type {InputEvent} from '../types/input';
import type {AgentMemoryCatalog, AgentMemoryItem, AgentMemoryScope, UserMemory} from '../types/memory';

type EditTarget = 'user' | 'catalog-new' | 'catalog-edit' | 'item-new' | 'item-edit';

type MemoryDeleteTarget = {
  kind: 'user' | 'catalog' | 'item'; // 被删除对象的存储类别。
  id: string; // 稳定 id；详情层的焦点索引指向动作行，不能反推删除对象。
};

type MemoryCache = {
  memories: UserMemory[]; // 一级菜单与 user 列表复用的 user memory 快照。
  catalogs: AgentMemoryCatalog[]; // 全部 scope 的 catalog 索引快照。
  itemsByCatalogId: Record<string, AgentMemoryItem[]>; // 按 catalog id 缓存的 item 列表。
};

type MemoryData = {
  section: MemoryCommandSection; // 当前层级，决定行集合与 Esc 返回目标。
  scope?: AgentMemoryScope['kind']; // agent 层级的 global/project 范围。
  memories: UserMemory[]; // user memory 列表数据。
  catalogs: AgentMemoryCatalog[]; // 当前 scope 的 catalog 列表数据。
  agentItems: AgentMemoryItem[]; // 当前 catalog 的 item 列表数据。
  itemCounts: MemoryItemCounts; // 一级类型菜单的条目统计。
  cache: MemoryCache; // 跨层级复用的读取快照。
  selectedCatalog?: AgentMemoryCatalog; // catalog 详情层对应的 catalog。
  selectedId: string; // 当前层级 rows 中的焦点行 id；行集合刷新后不复用位置。
  focusId?: string; // 进入详情或编辑前的行 id，返回父层时据此恢复焦点。
  detailEntryId?: string; // 详情层对应的条目 id。
  mode: MemoryCommandSurfaceMode; // 行列表、编辑或删除确认。
  draft?: ComposerState; // 单行/多行编辑器草稿。
  catalogDrafts?: ComposerState[]; // catalog 表单的逐字段草稿。
  formIndex?: number; // catalog 表单当前字段索引。
  editTarget?: EditTarget; // 当前编辑器写入的目标。
  editingId?: string; // 编辑已有条目时的稳定 id；新建时缺省。
  editReturnSection?: MemoryCommandSection; // 保存或取消编辑后返回的层级。
  deleteTarget?: MemoryDeleteTarget; // 确认层要删除的对象。
  deleteReturnSection?: MemoryCommandSection; // 取消删除后返回的层级。
  deleteReturnId?: string; // 删除成功后要落到的邻居行 id；目标行本身会被删除。
  error?: string; // 最近一次校验或持久化失败的中文说明。
};

function cloneCatalog(value: AgentMemoryCatalog): AgentMemoryCatalog {
  return {...value, scope: {...value.scope}};
}

function cloneCache(cache: MemoryCache): MemoryCache {
  return {
    memories: cache.memories.map((memory) => ({...memory})),
    catalogs: cache.catalogs.map(cloneCatalog),
    itemsByCatalogId: Object.fromEntries(Object.entries(cache.itemsByCatalogId).map(([id, items]) => [id, items.map((item) => ({...item}))]))
  };
}

/** 把多行内容压成单行预览，供列表行与删除摘要复用。 */
function previewMemory(content: string): string {
  return content.replace(/\s+/g, ' ').trim();
}

/** 当前实体的启停开关行；id 固定，切换语义按 section 分派。 */
const TOGGLE_ID = 'toggle:enabled';

/** 可聚焦项 id 本身即领域身份。 */

/** 从 `entry:` 前缀取出领域对象 id；其他前缀返回 undefined。 */
function entryIdOf(rowId: string): string | undefined {
  return rowId.startsWith('entry:') ? rowId.slice('entry:'.length) : undefined;
}

function emptyContent(): SurfaceContent {
  return {entries: []};
}

/** 条目里的启停开关；与动作分开，因为它承载的是状态而不是命令。 */
function toggleEntry(enabled: boolean): SurfaceFocusEntry {
  return {kind: 'toggle', entry: {id: TOGGLE_ID, label: '启用', status: enabled ? 'enabled' : 'disabled'}};
}

/** 只读事实行。 */
function factEntry(id: string, label: string, value: string): SurfaceFocusEntry {
  return {kind: 'fact', entry: {id, label, value}};
}

/** 动作行。 */
function actionEntry(id: string, title: string, tone?: 'danger'): SurfaceFocusEntry {
  return {kind: 'action', entry: {id, title, ...(tone ? {tone} : {})}};
}

/** user memory 与 agent item 的条目投影只有内容预览与启停态差异，共用一份构造。 */
function memoryItemOf(id: string, content: string, enabled: boolean): SurfaceFocusEntry {
  return {
    kind: 'item',
    entry: {id: `entry:${id}`, title: previewMemory(content), status: enabled ? 'enabled' : 'disabled'}
  };
}

/** 一级菜单统计全部条目，包含 disabled。 */
function contentForTypes(data: MemoryData): SurfaceContent {
  const counts = data.itemCounts;
  return {entries: [
    {kind: 'item', entry: {id: 'type:user', title: 'User memories', detail: `${counts.user} items`}},
    {kind: 'item', entry: {id: 'type:global', title: 'Agent memories · global', detail: `${counts.global} items`}},
    {kind: 'item', entry: {id: 'type:project', title: 'Agent memories · project', detail: `${counts.project} items`}}
  ]};
}

/** 新增动作固定在末尾，与「条目在前、动作在后」的展开顺序一致。 */
function contentForUserList(data: MemoryData): SurfaceContent {
  return {entries: [
    ...data.memories.map((memory) => memoryItemOf(memory.id, memory.content, memory.enabled)),
    actionEntry('action:add-user', '+ 新增 memory')
  ]};
}

function contentForUserDetail(data: MemoryData): SurfaceContent {
  const memory = data.memories.find((item) => item.id === data.detailEntryId);

  if (!memory) {
    return emptyContent();
  }

  return {entries: [
    toggleEntry(memory.enabled),
    actionEntry('action:edit-user', '编辑内容'),
    actionEntry('action:delete-user', '删除 memory', 'danger')
  ]};
}

function contentForCatalogList(data: MemoryData): SurfaceContent {
  return {entries: [
    ...data.catalogs.map((catalog) => ({kind: 'item' as const, entry: {
      id: `entry:${catalog.id}`,
      title: catalog.name,
      detail: catalog.description,
      status: catalog.enabled ? 'enabled' as const : 'disabled' as const
    }})),
    actionEntry('action:add-catalog', '+ 新建 catalog')
  ]};
}

/** catalog 详情同时承载元信息、item 列表与 catalog 自身的动作。 */
function contentForCatalogDetail(data: MemoryData): SurfaceContent {
  const catalog = data.selectedCatalog;

  if (!catalog) {
    return emptyContent();
  }

  return {entries: [
    factEntry('field:name', '名称', catalog.name),
    factEntry('field:description', '描述', catalog.description),
    toggleEntry(catalog.enabled),
    ...data.agentItems.map((item) => memoryItemOf(item.id, item.content, item.enabled)),
    actionEntry('action:add-item', '+ 新增 item'),
    actionEntry('action:edit-catalog', '编辑 catalog'),
    actionEntry('action:delete-catalog', '删除 catalog', 'danger')
  ]};
}

function contentForItemDetail(data: MemoryData): SurfaceContent {
  const item = data.agentItems.find((candidate) => candidate.id === data.detailEntryId);

  if (!item) {
    return emptyContent();
  }

  return {entries: [
    toggleEntry(item.enabled),
    actionEntry('action:edit-item', '编辑内容'),
    actionEntry('action:delete-item', '删除 item', 'danger')
  ]};
}

/** 确认层同时提供目标摘要与默认取消的两个选项。 */
function contentForDeleteConfirm(data: MemoryData): SurfaceContent {
  return {entries: [
    factEntry('field:delete-target', '目标', createDeleteSummary(data)),
    actionEntry('option:cancel', '取消'),
    actionEntry('option:delete', '删除', 'danger')
  ]};
}

function createDeleteSummary(data: MemoryData): string {
  const target = data.deleteTarget;

  if (!target) {
    return '（未选择）';
  }

  if (target.kind === 'user') {
    return previewMemory(data.memories.find((item) => item.id === target.id)?.content || '');
  }

  if (target.kind === 'item') {
    return previewMemory(data.agentItems.find((item) => item.id === target.id)?.content || '');
  }

  const catalog = data.catalogs.find((item) => item.id === target.id);
  return catalog ? `${catalog.name} — ${catalog.description}` : '';
}

function getContent(data: MemoryData): SurfaceContent {
  if (data.section === 'types') return contentForTypes(data);
  if (data.section === 'user-list') return contentForUserList(data);
  if (data.section === 'user-detail') return contentForUserDetail(data);
  if (data.section === 'catalog-list') return contentForCatalogList(data);
  if (data.section === 'catalog-detail') return contentForCatalogDetail(data);
  return contentForItemDetail(data);
}

function getSurfaceContent(data: MemoryData): SurfaceContent {
  return data.mode === 'deleteConfirm' ? contentForDeleteConfirm(data) : getContent(data);
}

/** 详情正文只在行列表模式投影，编辑与确认层不叠加正文。 */
function getDetailContent(data: MemoryData): string | undefined {
  if (data.mode !== 'list') {
    return undefined;
  }

  if (data.section === 'user-detail') {
    return data.memories.find((item) => item.id === data.detailEntryId)?.content;
  }

  if (data.section === 'item-detail') {
    return data.agentItems.find((item) => item.id === data.detailEntryId)?.content;
  }

  return undefined;
}

function createMemorySurface(data: MemoryData): MemoryCommandSurface {
  const detailContent = getDetailContent(data);
  const preview = createPreview(data);

  return {
    kind: 'memory',
    title: createTitle(data),
    mode: data.mode,
    section: data.section,
    scope: data.scope,
    content: getSurfaceContent(data),
    selectedId: data.selectedId,
    itemCounts: data.itemCounts,
    ...(detailContent !== undefined ? {detailContent} : {}),
    ...(preview ? {preview} : {}),
    ...(data.catalogDrafts ? {catalogForm: createCatalogForm(data)} : {}),
    ...(data.editingId ? {editingId: data.editingId} : {}),
    ...(data.draft ? {editText: composer.getText(data.draft), editCursor: data.draft.cursor} : {}),
    ...(data.error ? {error: data.error} : {})
  };
}

/**
 * 列表层焦点条目的完整内容：列表行本身只有截断预览，右栏要展示原文。
 * 只有 `entry:` 行有实体；开关、字段与动作行不产生预览，右栏因此留白而不是沿用上一项。
 */
function createPreview(data: MemoryData): MemoryCommandPreview | undefined {
  if (data.mode !== 'list') {
    return undefined;
  }

  const entryId = entryIdOf(data.selectedId);

  if (!entryId) {
    return undefined;
  }

  if (data.section === 'user-list') {
    const memory = data.memories.find((item) => item.id === entryId);
    return memory
      ? {text: memory.content, status: memory.enabled ? 'enabled' : 'disabled', scope: 'user'}
      : undefined;
  }

  if (data.section === 'catalog-list') {
    const catalog = data.catalogs.find((item) => item.id === entryId);
    return catalog
      ? {
        title: catalog.name,
        text: catalog.description,
        status: catalog.enabled ? 'enabled' : 'disabled',
        scope: catalog.scope.kind,
        itemCount: data.cache.itemsByCatalogId[catalog.id]?.length ?? 0
      }
      : undefined;
  }

  if (data.section === 'catalog-detail') {
    const item = data.agentItems.find((candidate) => candidate.id === entryId);
    return item
      ? {text: item.content, status: item.enabled ? 'enabled' : 'disabled', scope: data.selectedCatalog?.scope.kind}
      : undefined;
  }

  return undefined;
}

function createTitle(data: MemoryData): string {
  if (data.editTarget === 'catalog-new') return `NEW CATALOG · ${data.scope || 'project'}`;
  if (data.editTarget === 'catalog-edit') return `EDIT CATALOG · ${data.scope || 'project'}`;

  const base = createSectionTitle(data);
  return data.mode === 'deleteConfirm' ? `${base} · 确认删除` : base;
}

function createSectionTitle(data: MemoryData): string {
  if (data.section === 'user-list') return 'USER MEMORIES';
  if (data.section === 'user-detail') return 'USER MEMORY';
  if (data.section === 'catalog-list') return `AGENT CATALOGS · ${data.scope || 'project'}`;
  if (data.section === 'catalog-detail') return `CATALOG · ${data.selectedCatalog?.name || 'UNKNOWN'}`;
  if (data.section === 'item-detail') return `CATALOG ITEM · ${data.selectedCatalog?.name || 'UNKNOWN'}`;
  return 'MEMORY';
}

function createCatalogForm(data: MemoryData): MemoryCatalogForm {
  return {
    fields: (data.catalogDrafts || []).map((draft, index) => ({
      label: data.editTarget === 'catalog-new'
        ? ['名称', '描述', '首个 item'][index]
        : ['名称', '描述'][index],
      text: composer.getText(draft),
      cursor: draft.cursor,
      // 新建目录的第三个字段是首条记忆正文，按段落编辑；其余字段都是单行。
      multiline: data.editTarget === 'catalog-new' && index === 2
    })),
    selectedIndex: data.formIndex || 0
  };
}

/** 复制 session 数据并钳制焦点，避免删除或刷新后索引越界。 */
function normalizeData(data: MemoryData): MemoryData {
  return {
    ...data,
    selectedId: resolveFocusId(getSurfaceContent(data), data.selectedId),
    memories: data.memories.map((item) => ({...item})),
    catalogs: data.catalogs.map(cloneCatalog),
    agentItems: data.agentItems.map((item) => ({...item})),
    itemCounts: {...data.itemCounts},
    cache: cloneCache(data.cache),
    ...(data.draft ? {draft: structuredClone(data.draft)} : {}),
    ...(data.catalogDrafts ? {catalogDrafts: data.catalogDrafts.map((draft) => structuredClone(draft))} : {})
  };
}

function createTypeData(): MemoryData {
  return {
    section: 'types',
    memories: [],
    catalogs: [],
    agentItems: [],
    itemCounts: {user: 0, global: 0, project: 0},
    cache: {memories: [], catalogs: [], itemsByCatalogId: {}},
    selectedId: '',
    mode: 'list'
  };
}

export class MemoryCommandHandler implements CommandHandler<MemoryData> {
  name = 'memory';
  description = '查看和管理持久 memory';

  match(text: string): boolean {
    return text.trimEnd() === '/memory';
  }

  start(_text: string, host: CommandHost): void {
    const data = this.loadTypeData(host);
    host.session.open({
      commandName: 'memory',
      handler: this,
      surface: createMemorySurface(data),
      data
    });
  }

  handleEvent(session: CommandSession<MemoryData>, event: InputEvent, host: CommandHost): void {
    const data = session.data;

    if (!data) {
      return;
    }

    if (event.type === INPUT_EVENTS.ESCAPE) {
      this.handleEscape(data, host);
      return;
    }

    if (data.mode === 'list' && this.scrollDetail(session, event, host)) {
      return;
    }

    if (data.mode === 'edit') {
      this.handleEdit(data, event, host);
      return;
    }

    if (data.mode === 'deleteConfirm') {
      this.handleDeleteConfirm(data, event, host);
      return;
    }

    this.handleRows(data, event, host);
  }

  /**
   * 详情层正文按页滚动：偏移由视图端口持有，handler 不读终端尺寸。
   * 只要当前是带正文的详情层就消费按键，避免到边界后继续把 PageUp/PageDown 交给行导航。
   */
  private scrollDetail(session: CommandSession<MemoryData>, event: InputEvent, host: CommandHost): boolean {
    if (event.type !== INPUT_EVENTS.PAGE_UP && event.type !== INPUT_EVENTS.PAGE_DOWN) {
      return false;
    }

    if (session.surface.kind !== 'memory' || session.surface.detailContent === undefined) {
      return false;
    }

    const direction = event.type === INPUT_EVENTS.PAGE_UP ? -1 : 1;

    if (host.view.scrollContentByPage(session.surface, direction)) {
      host.ui.render();
    }

    return true;
  }

  /** Esc 逐级返回：确认层与编辑层先回进入前层级，行列表按 section 回上一层，types 关闭面板。 */
  private handleEscape(data: MemoryData, host: CommandHost): void {
    if (data.mode === 'deleteConfirm') {
      this.cancelDelete(data, host);
      return;
    }

    if (data.mode === 'edit') {
      this.cancelEdit(data, host);
      return;
    }

    if (data.section === 'types') {
      host.session.close();
      return;
    }

    if (data.section === 'user-list' || data.section === 'catalog-list') {
      this.update(host, this.createTypeDataFromCache(data.cache));
      return;
    }

    if (data.section === 'user-detail') {
      this.returnTo(data, 'user-list', host);
      return;
    }

    if (data.section === 'catalog-detail') {
      this.returnTo(data, 'catalog-list', host);
      return;
    }

    this.returnTo(data, 'catalog-detail', host);
  }

  /** 返回父层并尽量把焦点恢复到进入前的同一行。 */
  private returnTo(data: MemoryData, section: MemoryCommandSection, host: CommandHost): void {
    const leavingCatalogDetail = section === 'catalog-list';

    const next: MemoryData = {
      ...data,
      section,
      mode: 'list',
      detailEntryId: undefined,
      error: undefined,
      ...(leavingCatalogDetail ? {selectedCatalog: undefined, agentItems: []} : {})
    };

    // 离开正文详情时把阅读位置归零：下次进入另一条记忆应从首行开始。
    this.updateWithScrollReset(host, next, data.focusId);
  }

  private cancelEdit(data: MemoryData, host: CommandHost): void {
    this.update(host, {
      ...data,
      section: data.editReturnSection || data.section,
      mode: 'list',
      draft: undefined,
      catalogDrafts: undefined,
      formIndex: undefined,
      editTarget: undefined,
      editingId: undefined,
      editReturnSection: undefined,
      error: undefined
    }, data.focusId);
  }

  private cancelDelete(data: MemoryData, host: CommandHost): void {
    this.update(host, {
      ...data,
      section: data.deleteReturnSection || data.section,
      mode: 'list',
      deleteTarget: undefined,

      deleteReturnSection: undefined,
      deleteReturnId: undefined,
      error: undefined
    }, data.focusId);
  }

  private handleDeleteConfirm(data: MemoryData, event: InputEvent, host: CommandHost): void {
    const content = contentForDeleteConfirm(data);

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      const offset = event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1;
      this.update(host, {...data, selectedId: moveFocusId(content, data.selectedId, offset)});
      return;
    }

    if (event.type !== INPUT_EVENTS.SUBMIT) {
      return;
    }

    const rowId = resolveFocusId(content, data.selectedId);

    if (rowId === 'option:delete') {
      this.confirmDelete(data, host);
      return;
    }

    if (rowId === 'option:cancel') {
      this.cancelDelete(data, host);
    }
  }

  private handleRows(data: MemoryData, event: InputEvent, host: CommandHost): void {
    const content = getContent(data);

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      const offset = event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1;
      this.update(host, {...data, selectedId: moveFocusId(content, data.selectedId, offset), error: undefined});
      return;
    }

    const rowId = resolveFocusId(content, data.selectedId);

    if (!rowId) {
      return;
    }

    if (event.type === INPUT_EVENTS.TEXT && event.value === ' ') {
      this.toggleRow(data, rowId, host);
      return;
    }

    if (event.type !== INPUT_EVENTS.SUBMIT) {
      return;
    }

    this.activateRow(data, rowId, host);
  }

  /** Enter 语义完全由行角色决定，避免同层出现查看与编辑两种隐含行为。 */
  private activateRow(data: MemoryData, rowId: string, host: CommandHost): void {
    if (data.section === 'types') {
      this.openType(data, rowId, host);
      return;
    }

    if (rowId === TOGGLE_ID) {
      this.toggleRow(data, rowId, host);
      return;
    }

    if (entryIdOf(rowId)) {
      this.openEntry(data, rowId, host);
      return;
    }

    if (rowId.startsWith('action:')) {
      this.runAction(data, rowId, host);
    }
  }

  private openType(data: MemoryData, typeRowId: string, host: CommandHost): void {
    if (typeRowId === 'type:user') {
      this.update(host, {
        ...data,
        section: 'user-list',
        scope: undefined,
        memories: data.cache.memories,
        catalogs: [],
        agentItems: [],
        selectedId: '',
        focusId: undefined,
        error: undefined
      });
      return;
    }

    const scope = typeRowId === 'type:global' ? 'global' : 'project';
    this.update(host, {
      ...data,
      section: 'catalog-list',
      scope,
      memories: [],
      catalogs: data.cache.catalogs.filter((catalog) => catalog.scope.kind === scope),
      agentItems: [],
      selectedId: '',
      focusId: undefined,
      error: undefined
    });
  }

  private openEntry(data: MemoryData, rowId: string, host: CommandHost): void {
    const entryId = entryIdOf(rowId);

    if (!entryId) {
      return;
    }

    if (data.section === 'user-list') {
      const next: MemoryData = {
        ...data,
        section: 'user-detail',
        detailEntryId: entryId,
        focusId: rowId,
        selectedId: '',
        error: undefined
      };

      // 进入正文详情前归零：上一条记忆的阅读位置不应带到这一条。
      this.updateWithScrollReset(host, next);
      return;
    }

    if (data.section === 'catalog-list') {
      this.openCatalogDetail(data, entryId, rowId, host);
      return;
    }

    if (data.section === 'catalog-detail') {
      const next: MemoryData = {
        ...data,
        section: 'item-detail',
        detailEntryId: entryId,
        focusId: rowId,
        selectedId: '',
        error: undefined
      };

      // agent item 详情同样展示完整正文，进入前归零阅读位置。
      this.updateWithScrollReset(host, next);
    }
  }

  private openCatalogDetail(data: MemoryData, catalogId: string, focusId: string, host: CommandHost): void {
    const catalog = data.catalogs.find((candidate) => candidate.id === catalogId);

    if (!catalog) {
      return;
    }

    const cachedItems = data.cache.itemsByCatalogId[catalog.id];
    const result = cachedItems
      ? {ok: true as const, memories: cachedItems}
      : host.memory.readAgentCatalog(catalog.name, catalog.scope.kind);

    this.update(host, {
      ...data,
      section: 'catalog-detail',
      selectedCatalog: catalog,
      agentItems: result.ok ? result.memories : [],
      selectedId: '',
      focusId,
      ...(result.ok
        ? {cache: {...data.cache, itemsByCatalogId: {...data.cache.itemsByCatalogId, [catalog.id]: result.memories}}, error: undefined}
        : {error: result.error})
    });
  }

  private runAction(data: MemoryData, rowId: string, host: CommandHost): void {
    if (rowId === 'action:add-user') {
      this.beginEdit(data, {target: 'user', returnSection: 'user-list', focusId: rowId}, host);
      return;
    }

    if (rowId === 'action:edit-user') {
      const memory = data.memories.find((item) => item.id === data.detailEntryId);
      this.beginEdit(data, {
        target: 'user',
        editingId: memory?.id,
        text: memory?.content,
        returnSection: 'user-detail',
        focusId: rowId
      }, host);
      return;
    }

    if (rowId === 'action:add-item') {
      this.beginEdit(data, {target: 'item-new', returnSection: 'catalog-detail', focusId: rowId}, host);
      return;
    }

    if (rowId === 'action:edit-item') {
      const item = data.agentItems.find((candidate) => candidate.id === data.detailEntryId);
      this.beginEdit(data, {
        target: 'item-edit',
        editingId: item?.id,
        text: item?.content,
        returnSection: 'item-detail',
        focusId: rowId
      }, host);
      return;
    }

    if (rowId === 'action:add-catalog') {
      this.beginEdit(data, {
        target: 'catalog-new',
        catalogDrafts: [composer.createComposer(), composer.createComposer(), composer.createComposer()],
        returnSection: 'catalog-list',
        focusId: rowId
      }, host);
      return;
    }

    if (rowId === 'action:edit-catalog' && data.selectedCatalog) {
      this.beginEdit(data, {
        target: 'catalog-edit',
        editingId: data.selectedCatalog.id,
        catalogDrafts: [composer.createComposer(data.selectedCatalog.name), composer.createComposer(data.selectedCatalog.description)],
        returnSection: 'catalog-detail',
        focusId: rowId
      }, host);
      return;
    }

    this.beginDelete(data, rowId, rowId, host);
  }

  private beginEdit(data: MemoryData, options: {
    target: EditTarget; // 编辑器写入目标。
    editingId?: string; // 编辑已有条目时的稳定 id。
    text?: string; // 单字段编辑器的初始文本。
    catalogDrafts?: ComposerState[]; // catalog 表单的逐字段草稿。
    returnSection: MemoryCommandSection; // 保存或取消后返回的层级。
    focusId: string; // 进入编辑前的行 id。
  }, host: CommandHost): void {
    this.update(host, {
      ...data,
      mode: 'edit',
      editTarget: options.target,
      editingId: options.editingId,
      editReturnSection: options.returnSection,
      focusId: options.focusId,
      draft: options.catalogDrafts ? undefined : composer.createComposer(options.text || ''),
      catalogDrafts: options.catalogDrafts,
      formIndex: options.catalogDrafts ? 0 : undefined,
      error: undefined
    });
  }

  /** Space 与 toggle 行的 Enter 共用同一入口；只对启停语义的行生效。 */
  private toggleRow(data: MemoryData, rowId: string, host: CommandHost): void {
    if (rowId === TOGGLE_ID) {
      if (data.section === 'user-detail' && data.detailEntryId) {
        this.toggleUserMemory(data, data.detailEntryId, host);
        return;
      }

      if (data.section === 'catalog-detail' && data.selectedCatalog) {
        this.toggleAgentCatalog(data, data.selectedCatalog.id, host);
        return;
      }

      if (data.section === 'item-detail' && data.detailEntryId) {
        this.toggleAgentItem(data, data.detailEntryId, host);
      }

      return;
    }

    const entryId = entryIdOf(rowId);

    if (!entryId) {
      return;
    }

    if (data.section === 'user-list') {
      this.toggleUserMemory(data, entryId, host);
      return;
    }

    if (data.section === 'catalog-list') {
      this.toggleAgentCatalog(data, entryId, host);
      return;
    }

    if (data.section === 'catalog-detail') {
      this.toggleAgentItem(data, entryId, host);
    }
  }

  private handleEdit(data: MemoryData, event: InputEvent, host: CommandHost): void {
    if (data.catalogDrafts) {
      this.handleCatalogForm(data, event, host);
      return;
    }

    const draft = data.draft || composer.createComposer();

    if (event.type === INPUT_EVENTS.SUBMIT) {
      this.saveEdit(data, draft, host);
      return;
    }

    if (event.type === INPUT_EVENTS.INSERT_NEWLINE) {
      composer.insertNewline(draft);
    } else if (event.type === INPUT_EVENTS.MOVE_UP) {
      composer.moveUp(draft);
    } else if (event.type === INPUT_EVENTS.MOVE_DOWN) {
      composer.moveDown(draft);
    } else if (!composer.applyComposerEditEvent(draft, event)) {
      return;
    }

    this.update(host, {...data, draft, error: undefined});
  }

  /** 普通编辑器只处理 user memory 和 agent item；catalog 由独立表单提前接管。 */
  private saveEdit(data: MemoryData, draft: ComposerState, host: CommandHost): void {
    if (data.editTarget === 'user') {
      this.saveUserMemory(data, draft, host);
      return;
    }

    this.saveAgentItem(data, draft, host);
  }

  private handleCatalogForm(data: MemoryData, event: InputEvent, host: CommandHost): void {
    const drafts = data.catalogDrafts || [];
    const formIndex = data.formIndex || 0;
    const draft = drafts[formIndex];

    if (!draft) return;
    if (event.type === INPUT_EVENTS.SUBMIT) {
      this.saveCatalogForm(data, host);
      return;
    }
    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      const offset = event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1;
      this.update(host, {...data, formIndex: Math.min(Math.max(0, formIndex + offset), drafts.length - 1), error: undefined});
      return;
    }
    if (event.type === INPUT_EVENTS.INSERT_NEWLINE) composer.insertNewline(draft);
    else if (!composer.applyComposerEditEvent(draft, event)) return;
    this.update(host, {...data, catalogDrafts: drafts, error: undefined});
  }

  private saveCatalogForm(data: MemoryData, host: CommandHost): void {
    const values = (data.catalogDrafts || []).map(composer.getText);

    if (data.editTarget === 'catalog-new') {
      const result = host.memory.addAgentMemory({catalog: values[0] || '', description: values[1] || '', content: values[2] || '', scope: data.scope});
      if (!result.ok) { this.update(host, {...data, error: result.error}); return; }
      const cache = result.catalog && result.memories
        ? {...data.cache, itemsByCatalogId: {...data.cache.itemsByCatalogId, [result.catalog.id]: result.memories}}
        : data.cache;
      this.refreshCatalogs({...data, cache}, host, {selectedId: result.catalog?.id, section: 'catalog-list'});
      return;
    }

    if (!data.selectedCatalog) return;
    const result = host.memory.updateAgentCatalog(data.selectedCatalog.name, {name: values[0] || '', description: values[1] || ''}, data.scope);
    if (!result.ok) { this.update(host, {...data, error: result.error}); return; }
    this.refreshCatalogs(data, host, {selectedId: result.catalog?.id, section: data.editReturnSection || 'catalog-detail'});
  }

  private saveUserMemory(data: MemoryData, draft: ComposerState, host: CommandHost): void {
    const text = composer.getText(draft);
    const editingId = data.editingId;
    const result = editingId
      ? host.memory.update(editingId, text)
      : host.memory.create(text);

    if (!result.ok) {
      this.update(host, {...data, draft, error: result.error});
      return;
    }

    const section = data.editReturnSection || 'user-list';
    const saved = editingId
      ? result.memories.find((item) => item.id === editingId)
      : result.memories[result.memories.length - 1];

    this.update(host, {
      ...data,
      memories: result.memories,
      cache: {...data.cache, memories: result.memories},
      section,
      mode: 'list',
      detailEntryId: editingId ? data.detailEntryId : undefined,
      selectedId: '',
      draft: undefined,
      catalogDrafts: undefined,
      formIndex: undefined,
      editTarget: undefined,
      editingId: undefined,
      editReturnSection: undefined,
      error: undefined
    }, editingId ? 'toggle:enabled' : saved ? `entry:${saved.id}` : undefined);
  }

  private saveAgentItem(data: MemoryData, draft: ComposerState, host: CommandHost): void {
    if (!data.selectedCatalog) {
      return;
    }

    const text = composer.getText(draft);
    const editingId = data.editTarget === 'item-edit' ? data.editingId : undefined;
    const result = editingId
      ? host.memory.updateAgentItem(data.selectedCatalog.name, editingId, text, data.scope)
      : host.memory.addAgentMemory({catalog: data.selectedCatalog.name, content: text, scope: data.scope});

    if (!result.ok) {
      this.update(host, {...data, draft, error: result.error});
      return;
    }

    const memories = result.memories || [];
    const saved = editingId
      ? memories.find((item) => item.id === editingId)
      : memories[memories.length - 1];

    this.update(host, {
      ...data,
      selectedCatalog: result.catalog || data.selectedCatalog,
      agentItems: memories,
      cache: {...data.cache, itemsByCatalogId: {...data.cache.itemsByCatalogId, [data.selectedCatalog.id]: memories}},
      section: data.editReturnSection || 'catalog-detail',
      mode: 'list',
      detailEntryId: editingId ? data.detailEntryId : undefined,
      selectedId: '',
      draft: undefined,
      catalogDrafts: undefined,
      formIndex: undefined,
      editTarget: undefined,
      editingId: undefined,
      editReturnSection: undefined,
      error: undefined
    }, editingId ? 'toggle:enabled' : saved ? `entry:${saved.id}` : undefined);
  }

  private beginDelete(data: MemoryData, actionId: string, focusId: string, host: CommandHost): void {
    const target = this.resolveDeleteTarget(data, actionId);

    if (!target) {
      return;
    }

    this.update(host, {
      ...data,
      mode: 'deleteConfirm',
      deleteTarget: target,
      selectedId: 'option:cancel',
      deleteReturnSection: data.section,
      deleteReturnId: this.resolveDeleteNeighborId(data, target),
      focusId,
      error: undefined
    });
  }

  private resolveDeleteTarget(data: MemoryData, actionId: string): MemoryDeleteTarget | undefined {
    if (actionId === 'action:delete-user' && data.detailEntryId) {
      return {kind: 'user', id: data.detailEntryId};
    }

    if (actionId === 'action:delete-item' && data.detailEntryId) {
      return {kind: 'item', id: data.detailEntryId};
    }

    if (actionId === 'action:delete-catalog' && data.selectedCatalog) {
      return {kind: 'catalog', id: data.selectedCatalog.id};
    }

    return undefined;
  }

  /**
   * 删除成功后要落到的邻居行 id：优先下一条，末尾时取上一条。
   * 目标行本身会被删除，因此不能把它的 id 当作删除后的焦点。
   */
  private resolveDeleteNeighborId(data: MemoryData, target: MemoryDeleteTarget): string {
    const ids = target.kind === 'user'
      ? data.memories.map((item) => `entry:${item.id}`)
      : target.kind === 'item'
        ? data.agentItems.map((item) => `entry:${item.id}`)
        : data.catalogs.map((item) => `entry:${item.id}`);
    const index = ids.indexOf(`entry:${target.id}`);

    return ids[index + 1] ?? ids[index - 1] ?? '';
  }

  private confirmDelete(data: MemoryData, host: CommandHost): void {
    const target = data.deleteTarget;

    if (!target) {
      this.cancelDelete(data, host);
      return;
    }

    if (target.kind === 'user') {
      this.deleteUserMemory(data, target.id, host);
      return;
    }

    if (target.kind === 'catalog') {
      this.deleteCatalog(data, target.id, host);
      return;
    }

    this.deleteAgentItem(data, target.id, host);
  }

  private deleteUserMemory(data: MemoryData, id: string, host: CommandHost): void {
    const result = host.memory.delete(id);

    if (!result.ok) {
      this.update(host, {...data, error: result.error});
      return;
    }

    this.update(host, {
      ...data,
      section: 'user-list',
      mode: 'list',
      memories: result.memories,
      cache: {...data.cache, memories: result.memories},
      detailEntryId: undefined,
      selectedId: data.deleteReturnId ?? '',
      deleteTarget: undefined,

      deleteReturnSection: undefined,
      deleteReturnId: undefined,
      error: undefined
    });
  }

  private deleteCatalog(data: MemoryData, id: string, host: CommandHost): void {
    const catalog = data.catalogs.find((item) => item.id === id);

    if (!catalog) {
      this.cancelDelete(data, host);
      return;
    }

    const result = host.memory.removeAgentCatalog(catalog.name, data.scope);

    if (!result.ok) {
      this.update(host, {...data, error: result.error});
      return;
    }

    this.refreshCatalogs({...data, detailEntryId: undefined, selectedCatalog: undefined, agentItems: []}, host, {
      section: 'catalog-list',
      focusRowId: data.deleteReturnId
    });
  }

  private deleteAgentItem(data: MemoryData, id: string, host: CommandHost): void {
    if (!data.selectedCatalog) {
      return;
    }

    const result = host.memory.removeAgentItem(data.selectedCatalog.name, id, data.scope);

    if (!result.ok) {
      this.update(host, {...data, error: result.error});
      return;
    }

    if (result.removedCatalog) {
      this.refreshCatalogs({...data, detailEntryId: undefined, selectedCatalog: undefined, agentItems: []}, host, {
        section: 'catalog-list',
        focusRowId: data.deleteReturnId
      });
      return;
    }

    const memories = result.memories || [];
    this.update(host, {
      ...data,
      section: 'catalog-detail',
      mode: 'list',
      agentItems: memories,
      cache: {...data.cache, itemsByCatalogId: {...data.cache.itemsByCatalogId, [data.selectedCatalog.id]: memories}},
      detailEntryId: undefined,
      selectedId: data.deleteReturnId ?? '',
      deleteTarget: undefined,

      deleteReturnSection: undefined,
      deleteReturnId: undefined,
      error: undefined
    });
  }

  private toggleUserMemory(data: MemoryData, id: string, host: CommandHost): void {
    const selected = data.memories.find((item) => item.id === id);

    if (!selected) {
      return;
    }

    const result = host.memory.setEnabled(selected.id, !selected.enabled);
    this.update(host, result.ok
      ? {...data, memories: result.memories, cache: {...data.cache, memories: result.memories}, error: undefined}
      : {...data, error: result.error});
  }

  private toggleAgentCatalog(data: MemoryData, id: string, host: CommandHost): void {
    const selected = data.catalogs.find((item) => item.id === id);

    if (!selected) {
      return;
    }

    const result = host.memory.setAgentCatalogEnabled(selected.name, !selected.enabled, selected.scope.kind);
    if (!result.ok) {
      this.update(host, {...data, error: result.error});
      return;
    }

    const catalog = result.catalog || result.catalogs.find((item) => item.id === selected.id);
    if (!catalog) {
      this.update(host, {...data, error: 'agent memory catalog 启停结果无效'});
      return;
    }

    const replaceCatalog = (item: AgentMemoryCatalog): AgentMemoryCatalog => item.id === catalog.id ? catalog : item;
    this.update(host, {
      ...data,
      catalogs: data.catalogs.map(replaceCatalog),
      selectedCatalog: data.selectedCatalog?.id === catalog.id ? catalog : data.selectedCatalog,
      cache: {...data.cache, catalogs: data.cache.catalogs.map(replaceCatalog)},
      error: undefined
    });
  }

  private toggleAgentItem(data: MemoryData, id: string, host: CommandHost): void {
    const selected = data.agentItems.find((item) => item.id === id);

    if (!selected || !data.selectedCatalog) {
      return;
    }

    const result = host.memory.setAgentItemEnabled(data.selectedCatalog.name, selected.id, !selected.enabled, data.selectedCatalog.scope.kind);
    if (!result.ok) {
      this.update(host, {...data, error: result.error});
      return;
    }

    if (!result.memories) {
      this.update(host, {...data, error: 'agent memory item 启停结果无效'});
      return;
    }

    this.update(host, {
      ...data,
      agentItems: result.memories,
      cache: {...data.cache, itemsByCatalogId: {...data.cache.itemsByCatalogId, [data.selectedCatalog.id]: result.memories}},
      error: undefined
    });
  }

  /** catalog 写入后重新读取索引，确保 rename、删除和 scope 筛选使用持久化后的事实。 */
  private refreshCatalogs(data: MemoryData, host: CommandHost, options: {focusRowId?: string; section?: MemoryCommandSection; selectedId?: string} = {}): void {
    const result = host.memory.listAgentCatalogs();

    if (!result.ok) {
      this.update(host, {...data, section: options.section || 'catalog-list', mode: 'list', error: result.error});
      return;
    }

    const catalogs = result.catalogs.filter((catalog) => catalog.scope.kind === data.scope);
    const catalogIds = new Set(result.catalogs.map((catalog) => catalog.id));
    const itemsByCatalogId = Object.fromEntries(Object.entries(data.cache.itemsByCatalogId).filter(([id]) => catalogIds.has(id)));
    const section = options.section || 'catalog-list';
    const selected = options.selectedId ? catalogs.find((catalog) => catalog.id === options.selectedId) : undefined;
    const detail = section === 'catalog-detail';
    const focusId = options.focusRowId ?? (!detail && selected ? `entry:${selected.id}` : undefined);

    this.update(host, {
      ...data,
      section,
      catalogs,
      cache: {...data.cache, catalogs: result.catalogs, itemsByCatalogId},
      selectedCatalog: detail ? selected : undefined,
      agentItems: detail && selected ? itemsByCatalogId[selected.id] || [] : [],
      selectedId: options.focusRowId ?? '',
      mode: 'list',
      detailEntryId: undefined,
      draft: undefined,
      catalogDrafts: undefined,
      formIndex: undefined,
      editTarget: undefined,
      editingId: undefined,
      editReturnSection: undefined,
      deleteTarget: undefined,

      deleteReturnSection: undefined,
      deleteReturnId: undefined,
      error: undefined
    }, focusId);
  }

  /** 焦点优先按行 id 恢复；行已不存在时保留调用方给出的钳制索引。 */
  private update(host: CommandHost, data: MemoryData, focusId?: string): void {
    const next = normalizeData(data);

    if (focusId) {
      if (surfaceFocusIds(getSurfaceContent(next)).includes(focusId)) {
        next.selectedId = focusId;
      }
    }

    host.session.update({surface: createMemorySurface(next), data: next});
  }

  /**
   * 切换进入或离开正文详情：先把阅读位置归零，再更新 session。
   * 归零需要一份 surface 来定位滚动域，这里统一构造，避免三处调用各自拼一次。
   */
  private updateWithScrollReset(host: CommandHost, data: MemoryData, focusId?: string): void {
    host.view.resetContentScroll(createMemorySurface(data));
    this.update(host, data, focusId);
  }

  /** 一级菜单需读取各 catalog 的 item，统计值不依赖未持久化的 session 列表。 */
  private loadTypeData(host: CommandHost): MemoryData {
    const userResult = host.memory.list();
    const catalogResult = host.memory.listAgentCatalogs();
    const itemCounts: MemoryItemCounts = {
      user: userResult.ok ? userResult.memories.length : 0,
      global: 0,
      project: 0
    };
    let error = userResult.ok ? undefined : userResult.error;
    const itemsByCatalogId: Record<string, AgentMemoryItem[]> = {};

    if (catalogResult.ok) {
      for (const catalog of catalogResult.catalogs) {
        const result = host.memory.readAgentCatalog(catalog.name, catalog.scope.kind);

        if (!result.ok) {
          error = error || result.error;
          continue;
        }

        itemCounts[catalog.scope.kind] += result.memories.length;
        itemsByCatalogId[catalog.id] = result.memories;
      }
    } else {
      error = error || catalogResult.error;
    }

    const cache: MemoryCache = {
      memories: userResult.ok ? userResult.memories : [],
      catalogs: catalogResult.ok ? catalogResult.catalogs : [],
      itemsByCatalogId
    };
    return normalizeData({...createTypeData(), itemCounts, cache, ...(error ? {error} : {})});
  }

  private createTypeDataFromCache(cache: MemoryCache): MemoryData {
    const itemCounts: MemoryItemCounts = {user: cache.memories.length, global: 0, project: 0};
    for (const catalog of cache.catalogs) {
      itemCounts[catalog.scope.kind] += cache.itemsByCatalogId[catalog.id]?.length || 0;
    }
    return normalizeData({...createTypeData(), cache, itemCounts});
  }
}

export {createMemorySurface};
