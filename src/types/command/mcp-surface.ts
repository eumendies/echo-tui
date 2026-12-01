import type {McpPromptArgument} from '../mcp';
import type {SurfaceContent} from './item';
import type {SurfaceEntityId} from './selection';

export type McpSurfaceView = 'overview' | 'server' | 'entries' | 'entryDetail' | 'inventory' | 'discardConfirm' | 'deleteConfirm' | 'error';

export type McpInventorySection = 'tools' | 'resources' | 'templates' | 'prompts';

export type CommandMcpServerFacts = {
  initialized: boolean; // server 是否初始化成功；false 时清单不可用。
  capabilities: {tools: boolean; resources: boolean; prompts: boolean}; // server 声明的能力。
  toolCount: number;
  readOnlyToolCount: number;
  resourceCount: number;
  resourceTemplateCount: number;
  promptCount: number;
  diagnostics: string[]; // 该 server 的配置与运行诊断摘要。
};

export type CommandMcpInventoryItem = {
  label: string; // 主展示文本（工具名、uri、命令名）。
  detail?: string; // 次级信息（只读标记、mime、参数签名、描述）。
};

/**
 * 选中 server 的运行事实摘要：列表与详情层级共用一份，供整屏页面在右栏展示。
 *
 * 只包含已归一的事实与 canonical 取值，运行态文案、能力名与单位由渲染层生成。
 */
export type McpCommandServerSummary = {
  capabilities: Array<'tools' | 'resources' | 'prompts'>; // server 声明且已初始化的能力，按固定顺序。
  counts?: {prompts: number; resources: number; templates: number; tools: number}; // 初始化后的清单条目数；未初始化时缺省。
  diagnostics: string[]; // 该 server 的配置与运行诊断，按出现顺序去重。
  enabled: boolean; // 草稿启停与全局开关合并后的有效状态；false 时运行态不可用。
  initialized: boolean; // server 是否初始化成功；false 时清单不可用。
  name: string; // server 的草稿名。
  readOnlyToolCount?: number; // 已初始化时的只读工具数；未初始化时缺省。
  transport: 'stdio' | 'http'; // 草稿 transport；运行态使用的 transport 不在 surface 中。
};

export type McpCommandSurface = {
  kind: 'mcp';
  view: McpSurfaceView; // 当前面板视图，决定行语义与键位。
  title: string;
  content: SurfaceContent; // 当前视图的事实、开关、条目与动作；列布局由渲染层决定。
  selectedId: SurfaceEntityId; // 当前焦点条目的领域 id；集合刷新后不复用位置。
  emptyLines?: string[]; // 总览无 server 时的空状态说明。
  feedback?: string; // 最近一次成功的提示（例如保存完成）。
  error?: string; // 当前视图的错误提示。
  dirty: boolean; // 草稿是否存在未保存改动。
  entriesSection?: 'args' | 'env' | 'headers'; // 集合子视图所属段；args 与密钥段的编辑语义不同。
  summary?: McpCommandServerSummary; // 总览与 server 视图中当前 server 的运行事实；无选中 server 时缺省。
  editing?: boolean; // 当前是否处于行内字段编辑态；编辑态只接受提交与取消。
  editingId?: string; // 正在内联编辑的条目 id；缺省表示没有编辑中的行。
  editText?: string; // 内联编辑的缓冲原文。
  editMasked?: boolean; // 缓冲是否为密钥值：渲染层负责掩码显示。
};

export type CommandMcpServerInfo = {
  name: string;
  enabled: boolean;
  valid: boolean;
  summary: string;
  kind: 'global' | 'server';
  transport?: 'stdio' | 'http';
  diagnostic?: string;
  toolCount?: number;
  resourceCount?: number;
  promptCount?: number;
};

export type CommandMcpPromptInfo = {
  serverName: string; // prompt 所属的 server 名。
  promptName: string; // server 侧 prompt 名称。
  commandName: string; // 归一后的命令名 `<server>:<prompt>`，供匹配与补全共用。
  description?: string; // 可选描述，用于命令建议。
  arguments: McpPromptArgument[]; // 按 server 声明顺序排列的参数，供解析与缺失收集。
};
