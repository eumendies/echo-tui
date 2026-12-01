import type {BackgroundTaskView} from '../background-task';
import type {LifecycleHookDraftEntry, LifecycleHookEventName, LifecycleHookTestResult} from '../hooks';
import type {AgentMemoryScope} from '../memory';
import type {SurfaceContent, SurfaceStatus} from './item';
import type {SurfaceEntityId} from './selection';

export type MemoryCommandSurfaceMode = 'list' | 'edit' | 'deleteConfirm';

// 层级由 section 表达；list 与 detail 在渲染层同构，都是可聚焦行列表，Esc 据此逐级返回。
export type MemoryCommandSection =
  | 'types' // 一级类型选择：user memory / agent global / agent project。
  | 'user-list' // user memory 列表。
  | 'user-detail' // 单条 user memory 详情。
  | 'catalog-list' // agent catalog 列表。
  | 'catalog-detail' // catalog 详情：元信息、启停、item 列表与 catalog 动作。
  | 'item-detail'; // 单条 agent item 详情。

export type MemoryItemCounts = {
  user: number;
  global: number;
  project: number;
};

export type MemoryCatalogForm = {
  fields: {label: string; text: string; cursor: number; multiline?: boolean}[]; // cursor 是 grapheme 下标；multiline 表示该字段按段落编辑。
  selectedIndex: number;
};

/**
 * 列表层焦点条目的完整内容预览：列表行只有截断后的单行文本，右栏需要原文。
 * 字段都是领域取值，范围与状态文案由渲染层本地化。
 */
export type MemoryCommandPreview = {
  title?: string; // 有名称的实体（catalog）给出名称；记忆正文没有名称，渲染层使用固定标签。
  text: string; // 完整正文或 catalog 描述；折行与截断由渲染层完成。
  itemCount?: number; // catalog 内的条目数；非 catalog 条目缺省。
  scope?: 'user' | 'global' | 'project'; // 条目所属范围；一级菜单与动作行缺省。
  status?: SurfaceStatus; // 与列表行一致的启停状态。
};

export type MemoryCommandSurface = {
  kind: 'memory'; // footer 独立 surface 分派标识。
  title: string; // 当前层级标题。
  mode: MemoryCommandSurfaceMode; // 行列表、编辑或删除确认；只有后两者是模态。
  section: MemoryCommandSection; // 当前层级，决定行集合与 Esc 返回目标。
  scope?: AgentMemoryScope['kind']; // agent 层级的 global/project 范围。
  content: SurfaceContent; // 当前层级的事实、开关、条目与动作；列布局由渲染层自行决定。
  selectedId: SurfaceEntityId; // 当前焦点行的领域 id；行集合刷新后不复用位置。
  detailContent?: string; // 详情层正文原文，按宽度折行由渲染层完成。
  itemCounts?: MemoryItemCounts; // 一级菜单与副标题使用的 canonical 计数；inline 卡片仍读条目 detail。
  preview?: MemoryCommandPreview; // 列表层焦点条目的完整内容；详情层用 detailContent，不重复投影。
  catalogForm?: MemoryCatalogForm; // catalog 新建/编辑的多字段表单状态。
  editingId?: string; // 正在编辑的既有条目 id；缺省表示新建，供页面区分标题。
  editText?: string; // 普通编辑器的可见文本。
  editCursor?: number; // 普通编辑器的 grapheme 光标位置。
  error?: string; // 最近一次校验或持久化失败的中文说明。
};

export type HooksCommandSurfaceMode = 'events' | 'entries' | 'entryDetail';

export type HooksCommandEditTarget = 'command' | 'timeoutMs';

export type HooksCommandSurfaceTest = {
  command: string;
  entryIndex: number;
  event: LifecycleHookEventName;
  result?: LifecycleHookTestResult;
  status: 'running' | 'completed';
};

export type HooksCommandSurface = {
  diagnostics?: string[];
  editBuffer?: string;
  editCursor?: number;
  editTarget?: HooksCommandEditTarget;
  detailIndex?: number;
  entries: LifecycleHookDraftEntry[];
  entryIndex: number;
  error?: string;
  eventIndex: number;
  events: Array<{
    count: number;
    event: LifecycleHookEventName;
  }>;
  kind: 'hooks';
  mode: HooksCommandSurfaceMode;
  selectedEvent: LifecycleHookEventName;
  test?: HooksCommandSurfaceTest;
  title: string;
};

export type TasksCommandSurfaceMode = 'list' | 'detail' | 'confirmStop';

export type TasksCommandSurface = {
  kind: 'tasks'; // footer 独立 surface 分派标识。
  title: string; // 当前层级标题,含可见任务数。
  mode: TasksCommandSurfaceMode; // 列表、详情或停止确认。
  tasks: BackgroundTaskView[]; // 进入或刷新时取得的快照,不随运行态自动更新。
  selectedId: SurfaceEntityId; // 列表焦点任务的 taskId；刷新快照后不复用位置。
  logLines?: string[]; // 详情层展示的有界日志尾部。
  logTruncated?: boolean; // 日志尾部被预算截断,不是完整输出。
  logUnavailable?: string; // 日志不可读取时的中文原因。
  error?: string; // 停止等操作失败的中文说明。
};
