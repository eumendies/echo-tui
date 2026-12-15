import type {ApplyPatchDisplayMetadata, BashBackgroundTaskDetails, EditFileDisplayMetadata, GlobDisplayMetadata, GrepDisplayMetadata, ToolResultAttachment} from './tool';
import type {ChangeCheckpoint} from './change-history';
import type {InteractionMode, ReasoningEffort} from './agent';
import type {SkillSourceKind} from './skill';

export const OPENAI_REASONING_EXTENSION_KIND = 'openai_reasoning';
export const OPENAI_CHAT_REASONING_EXTENSION_KIND = 'openai_chat_reasoning';
export const ANTHROPIC_THINKING_EXTENSION_KIND = 'anthropic_thinking';
export const GEMINI_THINKING_EXTENSION_KIND = 'gemini_thinking';

export type KnownTranscriptRole = 'user' | 'assistant' | 'system' | 'error' | 'compaction_notice' | 'local_notice' | 'reasoning_summary' | 'shell' | 'tool_call' | 'tool_result' | 'subagent';

export type TranscriptRole = KnownTranscriptRole | 'extension';

type TranscriptRecordBase = {
  text: string;
  createdAt?: string;
};

export type UserTranscriptMetadata = {
  agentWorkflow?: {
    source: 'builtin';
    name: string;
    argumentsText?: string;
  };
  interactionMode?: InteractionMode;
  modeTransition?: {
    from: 'normal' | 'plan';
    to: 'normal' | 'plan';
  };
  skillInvocation?: {
    source: 'slash';
    skillName: string;
    argumentsText?: string;
    userRequestText?: string;
    sourceKind: SkillSourceKind;
    sourcePath: string;
  };
  mcpPrompt?: {
    server: string; // 提供该 prompt 的 MCP server 名。
    name: string; // server 侧 prompt 名称。
    argumentsText?: string; // 用户在命令后传入的原始参数字符串。
  };
  promptInvocation?: {
    name: string; // 被调用的用户预设名称（不含前导 `/`）。
    argumentsText?: string; // 追加到正文末尾的原始参数；未提供时缺省。
  };
  conversationReference?: ConversationReferenceMetadata; // 标识该用户消息附加了一段历史会话引用。
};

export type ConversationReferenceProjectionMode = 'full' | 'summary';

// 引用素材单区块类型：record 来自单条源记录；compacted_summary 来自源会话压缩摘要；omission 是发送阶段头尾截断生成的中段省略标注。
export type ConversationReferenceMaterialSegmentKind = 'record' | 'compacted_summary' | 'omission';

export type ConversationReferenceMaterialSegment = {
  kind: ConversationReferenceMaterialSegmentKind; // 决定区块语义与截断时的保留优先级；omission 段仅由发送阶段截断生成。
  header: string; // 模型可见区块头（如 [user]、[compacted_summary]）；omission 段为空字符串。
  text: string; // 已按单条记录上限截断的区块正文；omission 段为省略数量标注。
};

export type ConversationReferenceMetadata = {
  projectionMode: ConversationReferenceProjectionMode; // 记录该引用最终使用全文还是模型总结。
  sourcePath: string; // 指向被引用会话的源 journal，供精确细节回读。
  sourceSessionId: string; // 标识被引用会话，但不展示在引用卡片中。
  title: string; // 供引用卡片和 provider 上下文识别历史会话。
};

export type PendingConversationReference = ConversationReferenceMetadata & {
  materialSegments: ConversationReferenceMaterialSegment[]; // 源会话活跃投影的按记录粒度中立段，发送前按当前模型预算与上限重组。
};

export type PreparedConversationReference = ConversationReferenceMetadata & {
  projectionText: string; // 已按预算保留全文或生成总结的 provider-facing 文本。
  omittedRecordCount: number; // 总结素材头尾截断省略的中间记录段数量；0 表示未截断。
};

export type UserTranscriptRecord = TranscriptRecordBase & {
  role: 'user';
  displayText?: string;
  attachments?: ToolResultAttachment[];
  metadata?: UserTranscriptMetadata;
};

type PlainTextTranscriptRole = 'assistant' | 'system' | 'error' | 'compaction_notice' | 'local_notice' | 'reasoning_summary';

export type PlainTextTranscriptRecord = {
  [Role in PlainTextTranscriptRole]: TranscriptRecordBase & {role: Role};
}[PlainTextTranscriptRole];

export type ToolCallTranscriptRecord = TranscriptRecordBase & {
  role: 'tool_call';
  toolCallId: string;
  toolName: string;
  argumentsText: string;
};

type ToolResultTranscriptRecordBase = TranscriptRecordBase & {
  role: 'tool_result';
  toolCallId: string;
  toolName: string;
  ok: boolean;
  attachments?: ToolResultAttachment[];
};

export type ToolResultTranscriptDetails =
  | {
      kind: 'generic';
      interrupted?: boolean; // interrupted 仅标识 Esc 为未返回的工具调用补出的失败结果，不代表工具自身失败。
      workspace?: SubagentWorkspaceOutcomeFacts; // run_subagent 的成果定位；compact 投影据此保留成果入口。
    }
  | {
      kind: 'bash';
      exitCode?: number | null;
      timedOut?: boolean;
      truncated?: boolean;
      durationMs?: number;
      background?: BashBackgroundTaskDetails; // 存在时表示这是一次后台启动记录,不代表命令已执行完成。
    }
  | {
      kind: 'glob';
      exitCode?: number | null;
      truncated: boolean;
      display?: GlobDisplayMetadata; // 持久化 glob handler 已保留的路径事实，供重放专属 renderer。
    }
  | {
      kind: 'grep';
      exitCode?: number | null;
      truncated: boolean;
      display?: GrepDisplayMetadata; // 持久化 grep handler 已保留的匹配事实，供重放专属 renderer。
    }
  | {
      kind: 'read_files';
      truncated: boolean;
    }
  | {
      kind: 'web_fetch' | 'web_search';
      timedOut: boolean;
      truncated: boolean;
    }
  | {
      kind: 'apply_patch';
      display?: ApplyPatchDisplayMetadata;
    }
  | {
      kind: 'edit_file';
      display?: EditFileDisplayMetadata;
    };

export type ToolResultTranscriptRecord = ToolResultTranscriptRecordBase & {
  details: ToolResultTranscriptDetails;
};

/**
 * 子运行工作区的稳定事实。
 *
 * 这些字段只描述系统已核验的工作区身份与基线；缺省表示旧记录或该运行没有受管工作区。
 * owner 固定指向创建者，fork 继承记录也不会改变它。
 */
export type SubagentWorkspaceRecordFacts = {
  baseCommit?: string; // 固定基线；managed_worktree 方式必有。
  execCwd?: string; // Worker 实际执行目录。
  mode: 'managed_worktree' | 'shared_cwd'; // 本实例实际采用的工作区方式。
  owner: {
    projectCwd: string; // 创建者项目身份；恢复与归属展示的唯一分区依据。
    sessionId?: string; // 创建者会话；headless 缺省，不伪造 journal。
  };
  workspaceRoot?: string; // 完整 worktree 根；shared_cwd 缺省。
};

/**
 * 终态工作区事实；只表达「还在不在」，不表示已集成。
 *
 * 成果就是 worktree 里的文件本身，因此不需要在记录里重复变化清单或索引路径：
 * 父 Agent 直接从工作区读取即可。
 */
export type SubagentWorkspaceOutcomeFacts = {
  retained: boolean; // 工作区是否仍保留在现场。
  workspaceRoot: string; // 受管 worktree 的完整根；共享目录运行的终态不带该字段。
};

export type SubagentTranscriptEvent =
  | {
      kind: 'start'; // 子 Agent 已通过校验并开始运行。
      task: string; // 外层 handler 交付的完整调查任务。
      parallelSize?: number; // 并行分组内的 run_subagent 调用总数；缺省表示单委派，渲染据此分叉。
      model?: string; // 子运行实际使用的模型名；旧记录缺省时窗口回退主模型显示。
      reasoningEffort?: ReasoningEffort; // 解析 effortPolicy 后实际生效的推理强度。
      workspace?: SubagentWorkspaceRecordFacts; // 受管工作区身份与基线；旧记录缺省。
    }
  | {
      kind: 'reasoning_summary'; // Provider 已确认稳定的可见推理摘要。
    }
  | {
      kind: 'assistant'; // 工具前段落或最终回答的稳定文本。
    }
  | {
      kind: 'tool_call'; // 子 Agent 内部工具调用事实。
      toolCallId: string; // 内部 provider tool call id。
      toolName: string; // 内部 provider-neutral 工具名。
      argumentsText: string; // 内部工具原始 JSON 参数文本。
    }
  | {
      kind: 'tool_result'; // 子 Agent 内部工具执行结果事实。
      toolCallId: string; // 与内部 tool_call 配对的 call id。
      toolName: string; // 内部 provider-neutral 工具名。
      ok: boolean; // 内部工具是否成功完成。
      details: ToolResultTranscriptDetails; // 供恢复后复用专属工具 renderer 的结构化事实。
      attachments?: ToolResultAttachment[]; // 内部工具产生的受支持附件。
    }
  | {
      kind: 'completed'; // 子 Agent 已成功返回最终回答。
      durationMs: number; // 从 start 到成功完成的墙钟耗时。
      workspace?: SubagentWorkspaceOutcomeFacts; // 成果定位；旧记录缺省表示该运行没有受管工作区。
    }
  | {
      kind: 'failed'; // 子 Agent 因非父级取消错误结束。
      durationMs: number; // 从 start 到失败的墙钟耗时。
      workspace?: SubagentWorkspaceOutcomeFacts; // 失败现场定位；成果仍未集成。
    }
  | {
      kind: 'cancelled'; // 子 Agent 随父 turn 主动取消。
      durationMs: number; // 从 start 到取消的墙钟耗时。
      workspace?: SubagentWorkspaceOutcomeFacts; // 取消现场定位；恢复只读引用。
    };

export type SubagentTranscriptRecord = TranscriptRecordBase & {
  role: 'subagent';
  agentName: string; // 内置或自定义子 Agent 的稳定目录名称。
  parentToolCallId: string; // 外层 run_subagent 调用身份。
  runId: string; // 同一次子 Agent 过程记录的分组身份。
  event: SubagentTranscriptEvent; // 当前稳定过程事件。
};

export type ShellTranscriptRecord = TranscriptRecordBase & {
  role: 'shell';
  command: string;
  durationMs?: number;
  error?: string;
  exitCode?: number | null;
  includeInContext?: boolean;
  output: string;
  timedOut?: boolean;
  truncated?: boolean;
};

/**
 * Gemini 原生响应 part 的签名事实。
 *
 * Gemini 3/4 推理模型要求把 `thoughtSignature` 原样回传到与响应时相同的 part 上，
 * 因此按 part 出现顺序逐条保存，而不是只存一段拼接后的思考文本。
 */
export type GeminiThinkingEntry = {
  text?: string; // 思考或空文本块的原文；仅携带签名的块省略。
  thought?: boolean; // true 表示该 part 来自 `thought: true` 思考块。
  thoughtSignature?: string; // 服务端签名，多轮续传必须原样回传。
  toolCallId?: string; // 存在时表示该签名属于对应 functionCall part，而不是独立文本 part。
};

export type TranscriptExtension =
  | {
      kind: typeof OPENAI_REASONING_EXTENSION_KIND;
      item: {
        type: 'reasoning';
        encrypted_content: string;
        [key: string]: unknown;
      };
    }
  | {
      kind: typeof OPENAI_CHAT_REASONING_EXTENSION_KIND;
      reasoningContent: string;
    }
  | {
      kind: typeof ANTHROPIC_THINKING_EXTENSION_KIND;
      block:
        | {type: 'thinking'; thinking: string; signature: string}
        | {type: 'redacted_thinking'; data: string};
    }
  | {
      kind: typeof GEMINI_THINKING_EXTENSION_KIND;
      parts: GeminiThinkingEntry[]; // 按响应 part 顺序排列的思考/签名事实。
    }
  | {
      kind: 'unknown';
      name: string;
      payload: Record<string, unknown>;
    };

export type TranscriptExtensionRecord = TranscriptRecordBase & {
  role: 'extension';
  extension: TranscriptExtension;
};

export type TranscriptRecord =
  | UserTranscriptRecord
  | PlainTextTranscriptRecord
  | ShellTranscriptRecord
  | ToolCallTranscriptRecord
  | ToolResultTranscriptRecord
  | SubagentTranscriptRecord
  | TranscriptExtensionRecord;

export type CompactionState = {
  summaryText: string;
  activeStartIndex: number;
  createdAt: string;
};

export type UsageAnchor = {
  version: 1; // 用量缓存独立版本，不改变 journal 主体版本。
  usageInputTokens: number; // 普通请求实测的输入用量，含缓存命中，不含输出。
  activeStartIndex: number; // 请求发出时活跃历史在完整记录中的起点。
  measuredEndExclusive: number; // 已测输入在完整历史中的排他末端，不含本次响应。
  projectionHash: string; // 稳定请求投影的 SHA-256 小写十六进制指纹，不保存原文。
  suffixTokens: number; // 实测输入已包含的临时后缀估算量，供后续请求差量校正。
};

export type TodoItemStatus = 'open' | 'completed';

export type TodoItem = {
  id: string;
  text: string;
  status: TodoItemStatus;
};

export type TodoState = {
  items: TodoItem[];
  updatedAt: string;
};

export type TranscriptSession = {
  schemaVersion: number;
  sessionId: string;
  cwd: string;
  createdAt: string;
  updatedAt: string;
  records: TranscriptRecord[];
  changeHistory?: ChangeCheckpoint[];
  compaction?: CompactionState;
  usageAnchor?: UsageAnchor; // 重放后与历史区间匹配的候选，发起请求前仍需核对投影。
  todoState?: TodoState;
};

export type TranscriptSessionPreviewRecord = {
  role: TranscriptRole;
  text: string;
  createdAt?: string;
};

export type TranscriptJournalFingerprint = {
  size: number; // journal 当前字节数，用于发现追加、修复或替换。
  mtimeMs: number; // journal 最近修改时间，用于发现同尺寸外部改写。
};

export type TranscriptSessionSummary = {
  sessionId: string; // 左侧列表候选对应的持久化 session 身份。
  createdAt: string; // session 首次创建时间，仅来自 journal header。
  updatedAt: string; // journal 最后一个有效操作的语义更新时间。
  cwd: string; // session 所属工作目录，必须与当前项目分区一致。
  messageCount: number; // replay 最终状态中仍然存在的 record 数量。
  title: string; // 从 replay 后第一条用户消息派生的稳定列表标题。
  titleSource?: 'derived' | 'generated'; // 标题来源：derived 随 records 重算，generated 不被 records 变化覆盖；缺失按 derived 处理以兼容旧 index。
  fingerprint: TranscriptJournalFingerprint; // 生成该摘要时对应的 journal 文件版本。
};

export type TranscriptSessionIndex = {
  schemaVersion: 1; // session index 的持久化 schema 版本。
  sessions: TranscriptSessionSummary[]; // 当前项目下按 sessionId 唯一的轻量摘要集合。
};

export type TranscriptSessionIndexState = {
  messageCount: number; // 完整有效历史的记录总数，包含已压缩且不再驻留的前缀。
  title: string; // 该 session 当前应展示的标题；调用方必须显式给出，避免依赖 index 旧值。
  titleSource: 'derived' | 'generated'; // 标题来源：derived 随 records 重算，generated 不被 records 变化覆盖。
};

export type TranscriptSessionPreview = {
  sessionId: string; // 本次预览所属 session，用于隔离迟到异步结果。
  previewRecords: TranscriptSessionPreviewRecord[]; // replay 最终状态派生的有界右栏记录。
};

export type ConversationReferenceSource = {
  session: TranscriptSession; // 从源 journal 重放得到且不会替换当前 transcript 的会话。
  sourcePath: string; // 供最终引用暴露给 read_files 的 journal 路径。
  title: string; // 与候选 summary 保持一致的会话标题。
};

export type TranscriptJournalStart = {
  schemaVersion: 1;
  op: 'session_start';
  sessionId: string;
  cwd: string;
  createdAt: string;
};

export type AppendRecordsJournalOperation = {
  op: 'append_records';
  records: TranscriptRecord[];
};

export type TruncateRecordsJournalOperation = {
  op: 'truncate_records';
  recordCount: number;
};

export type SetChangeHistoryJournalOperation = {
  op: 'set_change_history';
  changeHistory: ChangeCheckpoint[];
};

export type PushChangeCheckpointJournalOperation = {
  op: 'push_change_checkpoint'; // 追加一个 change checkpoint 到栈顶，写入量不随栈深增长。
  checkpoint: ChangeCheckpoint; // 本轮新增的 checkpoint，重放时按顺序成为新的栈顶。
};

export type PopChangeCheckpointJournalOperation = {
  op: 'pop_change_checkpoint'; // 弹出栈顶 change checkpoint；重放时栈为空按不可恢复处理。
};

export type SetCompactionJournalOperation = {
  op: 'set_compaction';
  compaction: CompactionState | null;
};

export type SetTodoStateJournalOperation = {
  op: 'set_todo_state';
  todoState: TodoState;
};

export type TranscriptJournalSubOperation =
  | AppendRecordsJournalOperation
  | TruncateRecordsJournalOperation
  | SetChangeHistoryJournalOperation
  | PushChangeCheckpointJournalOperation
  | PopChangeCheckpointJournalOperation
  | SetCompactionJournalOperation
  | SetTodoStateJournalOperation;

export type BatchJournalOperation = {
  op: 'batch';
  operations: TranscriptJournalSubOperation[];
};

export type TranscriptJournalOperation = (TranscriptJournalSubOperation | BatchJournalOperation) & {
  usageAnchor?: UsageAnchor | null; // 仅附在既有操作的顶层；缺省不更新，null 显式清除。
};

export type TranscriptJournalEntry = TranscriptJournalOperation & {
  schemaVersion: 1;
  seq: number;
  updatedAt: string;
};

export type TranscriptSessionJournalReference = {
  sessionId: string;
  cwd: string;
  createdAt: string;
  updatedAt: string;
  sequence: number;
};

export type LoadedTranscriptSession = {
  session: TranscriptSession;
  reference: TranscriptSessionJournalReference;
};

export type TranscriptForkResult =
  | {
      ok: true; // 标识新 journal 已创建且当前 session 已切换。
      sessionId: string; // 新分叉 session 的持久化 id。
      sourceSessionId: string; // 分叉前源 session 的持久化 id。
    }
  | {
      ok: false; // 标识当前 session 未发生切换。
      reason: 'empty' | 'failed'; // 区分无可分叉会话与持久化失败。
      error?: string; // 可直接展示给用户的脱敏失败说明。
    };

export type TranscriptSessionDeleteResult =
  | {
      ok: true; // 表示目标 journal 已从当前项目分区移除。
      sessionId: string; // 已删除的稳定 session 身份，供调用方刷新列表和 sidecar。
    }
  | {
      ok: false; // 表示没有完成删除，任何成功路径之外均不得视为目标已移除。
      // 区分当前会话保护、被其他标签持有、I/O 失败和目标已不存在或不属于当前 cwd。
      reason: 'current' | 'failed' | 'in-use' | 'missing';
      error?: string; // 仅 I/O 失败时携带的脱敏用户可见原因。
    };

export type TranscriptSessionRelocateResult =
  | {
      ok: true; // 表示目标 journal 已可加载且源 journal 已移除。
      sessionId: string; // 迁移后仍然稳定的会话身份，与迁移前一致。
      fromCwd: string; // 迁移前所属的项目分区目录。
      toCwd: string; // 迁移后所属的项目分区目录。
    }
  | {
      ok: false; // 表示没有发生迁移，任何成功路径之外均不得视为已搬迁。
      reason: 'missing' | 'conflict' | 'failed'; // 区分源不存在或身份不符、目标已占用与 I/O 失败。
      error?: string; // 仅 I/O 失败时携带的脱敏用户可见原因。
    };

export type TranscriptProjectMetadata = {
  schemaVersion: number;
  cwd: string;
  cwdHash: string;
};

export type TranscriptStore = {
  createSession: (cwd: string, operation: TranscriptJournalOperation, now?: string) => TranscriptSessionJournalReference;
  appendSession: (cwd: string, reference: TranscriptSessionJournalReference, operation: TranscriptJournalOperation, now?: string) => TranscriptSessionJournalReference;
  getDefaultRootDir: () => string;
  getProjectDir: (cwd: string) => string;
  getProjectMetadata: (cwd: string) => TranscriptProjectMetadata;
  getSessionFilePath: (cwd: string, sessionId: string) => string;
  getSessionIndexFilePath: (cwd: string) => string;
  listSessionSummaries: (cwd: string) => TranscriptSessionSummary[];
  loadSession: (cwd: string, sessionId: string) => LoadedTranscriptSession | null;
  loadSessionReadOnly: (cwd: string, sessionId: string) => LoadedTranscriptSession | null; // 重放 journal 但绝不修复或改写源文件。
  loadSessionPreview: (cwd: string, sessionId: string) => Promise<TranscriptSessionPreview | null>;
  deleteSession: (cwd: string, sessionId: string) => TranscriptSessionDeleteResult; // 删除当前 cwd 中已验证的历史 journal，并尽力同步 index。
  updateSessionIndex: (cwd: string, reference: TranscriptSessionJournalReference, state: TranscriptSessionIndexState) => void; // 使用轻量事实更新可重建索引，不重放完整 journal。
  relocateSession: (fromCwd: string, toCwd: string, sessionId: string) => TranscriptSessionRelocateResult; // 把已验证 session 搬到目标分区并改写首行 cwd；提交点是源 journal 已移除。
};
