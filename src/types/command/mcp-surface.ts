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
