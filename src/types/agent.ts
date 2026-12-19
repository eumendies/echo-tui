import type {CompactionState, SubagentTranscriptRecord, SubagentWorkspaceOutcomeFacts, TodoState, TranscriptRecord, UsageAnchor} from './transcript';
import type {AskUserQuestionsRequest, ToolApprovalRequest, ToolCall, ToolExecutionOptions, ToolExecutionResult} from './tool';
import type {BackgroundTaskManager} from './background-task';
import type {ChangeFileRecorder} from './change-history';
import type {SandboxMode, SandboxModeOverride} from '../sandbox/types';
import type {MainAgentToolsConfig} from '../config/main-agent-tools-config';

export type InteractionMode = 'normal' | 'plan' | 'shell' | 'shell-local';

export type AgentExecutionMode =
  | {kind: 'interactive'}
  | {kind: 'headless'; approvalPolicy: 'deny' | 'full-access'};

export type AgentToolPolicy = 'default' | 'readonly';
export type AgentConversationKind = 'primary' | 'btw' | 'subagent';

export type ActiveTurnMessagePolicy = 'pending' | 'steer';

export type AgentSteeringInputPort = {
  hasReady(): boolean; // 是否存在属于当前运行且已准备成功的引导消息。
  claim(): Extract<TranscriptRecord, {role: 'user'}> | null; // 在安全边界原子消费一条消息，调用方同步提交到两份历史。
  subscribe(listener: () => void): () => void; // 监听就绪输入，返回取消订阅入口；通知本身不消费消息。
};

export type SubagentRunMetadata = {
  agentName: string; // 当前内置或自定义子 Agent 名称，用于 prompt、审批和可见投影。
  depth: number; // 当前嵌套深度；主 run 为 0，第一版子 Agent 为 1。
  parentToolCallId: string; // 触发本次运行的外层 run_subagent call id。
  runId: string; // 当前子 Agent 运行的进程内稳定身份。
};

export type SubagentActivityPhase = 'thinking' | 'reasoning' | 'streaming' | 'tool' | 'waiting_approval' | 'waiting_question';

export type SubagentActivity = {
  agentName: string; // 当前活动的子 Agent 名称。
  argumentsText?: string; // tool 阶段的原始参数，供现有 pending renderer 投影。
  draft?: string; // reasoning 或 assistant 的完整 transient 草稿。
  phase: SubagentActivityPhase; // 当前可见活动阶段。
  runId: string; // 用于 app 隔离迟到活动更新。
  task: string; // 当前委派任务，供 footer 和恢复边界识别。
  toolName?: string; // tool 阶段的 provider-neutral 工具名。
};

export type SubagentRunResult =
  | {
      ok: true; // 表示子 Agent 已生成可返回父 Agent 的最终报告。
      text: string; // 成功时返回父 Agent 的最终调查报告。
      workspace?: SubagentWorkspaceOutcomeFacts; // 受管工作区成果定位；缺省表示该运行按共享目录执行。
    }
  | {
      ok: false; // 表示子运行非取消失败或预算/参数边界拒绝。
      text: string; // 进入外层 tool result 的失败交接；runtime 启动前拒绝保持简洁诊断。
      workspace?: SubagentWorkspaceOutcomeFacts; // 失败现场定位；成果仍未集成。
    };

export type SubagentExecutionPolicy = 'readonly_investigation' | 'general_purpose'; // 子运行固定的工具风险与执行边界策略。

/** Git 探测的明确失败分类；全部为硬错误，不得降级成非 Git 回退。 */
export type SubagentWorkspaceProbeErrorCode =
  | 'git_missing' // PATH 中找不到 git 可执行文件。
  | 'git_failed' // git 以非预期方式失败，无法归类到更具体原因。
  | 'bare_repository' // 当前目录位于 bare 仓库，没有可用的工作树。
  | 'unborn_head' // 仓库存在但尚无任何 commit，没有可冻结的基线。
  | 'unsupported_layout'; // cwd 与解析出的仓库根关系不成立，无法映射执行目录。

/** Worker 工作区与源仓库共有的 Git 事实；段级快照与 worktree 身份都从这里派生。 */
export type SubagentSharedGitFacts = {
  baseCommit: string; // 冻结的完整 HEAD commit SHA。
  execRelativeCwd: string; // 父 cwd 相对仓库根的子目录，空字符串表示仓库根，使用 / 分隔。
  gitCommonDir: string; // 共享 Git 元数据目录绝对路径；只读事实，不是额外写授权。
  repoRoot: string; // 源仓库根绝对路径。
};

/** 一次工作区探测结论：只有 non_git 允许共享目录回退。 */
export type SubagentWorkspaceProbe =
  | ({kind: 'git'} & SubagentSharedGitFacts) // 有效 Git 工作区；段内领取并行资格。
  | {kind: 'non_git'} // 明确非 Git 项目；维持共享 cwd 串行。
  | {code: SubagentWorkspaceProbeErrorCode; kind: 'error'; message: string}; // 硬错误；调用必须原序失败。

/** 受管 worktree 的已核验归属；恢复与清理前都要重新核对。 */
export type SubagentWorkspaceGitIdentity = SubagentSharedGitFacts & {
  worktreeGitDir: string; // 该 worktree 私有 gitDir（HEAD/index/锁等）。
};

/** 单个受管 worktree 的运行期视图；路径全部由系统生成。 */
export type PreparedSubagentWorkspace = {
  execCwd: string; // Worker 工具与 Bash 的实际执行目录。
  git: SubagentWorkspaceGitIdentity; // 已核验的 Git 归属。
  workspaceId: string; // 受管登记身份，同时是登记目录名。
  workspaceRoot: string; // 完整 worktree 根；生效沙箱的默认 workspace 写根。
};

/** 一次受管工作区分配的结论；失败必须在原调用位置提交，不得回退共享目录。 */
export type SubagentWorkspaceAllocation =
  | {kind: 'ok'; runId: string; workspace: PreparedSubagentWorkspace} // 已创建并核验的工作区。
  | {kind: 'failed'; message: string}; // 创建或核验失败的可诊断原因。

/**
 * 调度器为一次委派选定的工作区方式。
 * 两种方式互斥，用单个联合字段表达，避免「两个可选字段同时缺省/同时存在」的歧义。
 */
export type SubagentWorkspaceSelection =
  | {
      kind: 'managed_worktree'; // 受管 detached worktree。
      runId: string; // 调度器预留的子运行身份；工作区登记与稳定记录必须共用它。
      workspace: PreparedSubagentWorkspace; // 已创建并核验的工作区。
    }
  | {
      kind: 'shared_cwd'; // 明确非 Git 项目；复用父 cwd 串行执行。
    };

export type SubagentDescriptor = {
  description: string; // 主 Agent工具目录中展示的子 Agent能力说明。
  executionPolicy: SubagentExecutionPolicy; // 并发分类与渲染分叉使用的子运行执行策略。
  name: string; // `run_subagent` 参数使用的稳定子 Agent名称。
};

export type SubagentToolPort = {
  listDefinitions(): readonly SubagentDescriptor[]; // 返回当前父 run可委派的子 Agent目录。
  run(agentName: string, task: string, call: ToolCall, options?: ToolExecutionOptions): Promise<SubagentRunResult>; // 按名称在父 run边界内同步执行隔离子 Agent。
  probeWorkspace?(options: {abortSignal?: AbortSignal}): Promise<SubagentWorkspaceProbe>; // 屏障后异步探测段级工作区类型并冻结基线。
  allocateWorkerWorkspace?(options: {abortSignal?: AbortSignal; call: ToolCall; probe: Extract<SubagentWorkspaceProbe, {kind: 'git'}>}): Promise<SubagentWorkspaceAllocation>; // 为单个调用创建受管 worktree。
  releaseWorkerWorkspace?(options: {status: 'cancelled'; workspace: PreparedSubagentWorkspace}): Promise<void>; // 结算已分配但未真正运行的受管工作区。
};

export function isShellInteractionMode(mode: InteractionMode): boolean {
  return mode === 'shell' || mode === 'shell-local';
}

export type CompactionDecision = {
  mode: 'forced'; // 手动压缩跳过预算检查，不生成估算数据。
} | {
  mode: 'incremental' | 'full'; // 自动检查使用锚点增量估算或全量估算。
  fallback?: 'missing' | 'incompatible' | 'images'; // 未采用增量估算的原因。
  baseline?: number; // 锚点提供的 token 基数。
  delta?: number; // 相对锚点新增的估算 token 数。
  estimated: number; // 本次检查采用的上下文 token 估值。
  contextWindow?: number; // 已知的模型上下文窗口。
  threshold?: number; // 根据窗口与压缩比例计算的 token 阈值。
  imageBytes: number; // 活跃区间内图片占用的字节数。
  imageBudget: number; // 独立于 token 阈值的图片字节上限。
  tokensExceeded: boolean; // token 估值是否触发压缩。
  imagesExceeded: boolean; // 图片占用是否触发压缩。
};

export type ContextUsage = {
  usedTokens: number;
  contextWindow: number;
  source: 'provider';
  segments?: ContextUsageSegment[];
};

export type ProviderUsage = {
  inputTokens?: number;
  cacheCreationInputTokens?: number;
  cacheReadInputTokens?: number;
  outputTokens?: number;
};

export type ProviderRetry = {
  retryCount: number; // 当前重试次数，从 1 开始。
  maxRetries: number; // 当前 provider turn 允许的最大重试次数。
  delayMs: number; // 发起下一次请求前等待的退避毫秒数。
  kind: ProviderErrorKind; // 触发本次重试的失败类别，供日志与指标消费，不参与 UI 渲染。
  reason: string; // 失败类别的可读标签，供日志与调试消费；UI 文案统一使用 message。
  message: string; // 可直接展示给用户的本地提示文案，已包含 reason 与等待时长。
};

// provider 流式失败的语义类别；重试决策只依赖该类别，不依赖具体错误文案。
// `aborted` 由调用方在分类前拦截（executor 已直接抛 AgentAbortError），保留它只为让类别枚举完整覆盖协议语义。
export type ProviderErrorKind =
  | 'transient'
  | 'rate_limit'
  | 'overloaded'
  | 'stream_incomplete'
  | 'provider_incomplete'
  | 'content_filter'
  | 'invalid_request'
  | 'context_overflow'
  | 'auth'
  | 'quota'
  | 'aborted'
  | 'unknown';

export type ResolvedAgentModel = {
  model: string;
  reasoningEffort?: ReasoningEffort;
};

export type ContextUsageSegmentCategory = 'system' | 'memory' | 'skills' | 'tools' | 'messages' | 'reasoning';

export type ContextUsageSegment = {
  category: ContextUsageSegmentCategory;
  tokens: number;
};

export type ToolApprovalDecision =
  | {kind: 'allow_once'}
  | {kind: 'deny'; message?: string}
  | {kind: 'allow_tool_for_session'; toolName: string}
  | {kind: 'allow_command_for_session'; toolName: 'run_bash_command'; command: string}
  | {kind: 'allow_all_for_session'}
  | {kind: 'provide_feedback'; message: string};

export type AgentCallbacks = {
  onUserMessage?: (record: Extract<TranscriptRecord, {role: 'user'}>) => void; // 同轮引导的唯一 user record 持久化入口，不启动新的 turn。
  onRequestPreempted?: () => void; // 请求抢占时冻结正文与推理预览，等待收尾后唯一提交，不释放响应锁。
  changeRecorder?: ChangeFileRecorder;
  onModelResolved?: (model: ResolvedAgentModel) => void;
  onThinking?: () => void;
  onToken?: (token: string, draft: string) => void;
  onStreamDelta?: (text: string) => void; // 模型原始输出片段（正文、reasoning、工具参数分片）；仅供速率统计，不解析也不落盘。
  onReasoningUpdate?: (update: ReasoningUpdate) => void; // provider turn 的可读 reasoning 草稿与完成边界。
  onProviderRetry?: (retry: ProviderRetry) => void;
  onProviderRecords?: (records: TranscriptRecord[]) => void;
  onAssistantSegment?: (text: string) => void;
  onToolCall?: (call: ToolCall) => void;
  onToolApprovalRequest?: (call: ToolCall, request?: ToolApprovalRequest) => Promise<ToolApprovalDecision> | ToolApprovalDecision;
  onUserQuestionRequest?: (call: ToolCall, request: AskUserQuestionsRequest) => Promise<ToolExecutionResult> | ToolExecutionResult;
  onToolResult?: (result: ToolExecutionResult) => void;
  onSubagentRecords?: (records: SubagentTranscriptRecord[]) => void; // 发布已进入父 runtime record region 的稳定子 Agent 过程。
  onSubagentActivity?: (activity: SubagentActivity | null) => void; // 更新或清空不持久化的子 Agent footer 活动。
  onSubagentUserQuestionRequest?: (metadata: SubagentRunMetadata, call: ToolCall, request: AskUserQuestionsRequest) => Promise<ToolExecutionResult> | ToolExecutionResult; // 把受 run identity 保护的子 Agent 问题桥接到共享交互 surface。
  onTodoStateChange?: (todoState: TodoState) => void;
  onComplete?: (finalText: string) => void;
  onCompacted?: (next: CompactionState) => void; // 同步持久化压缩及 notice；成功返回后 runtime 才采纳边界并释放前缀。
  onUsageAnchor?: (anchor: UsageAnchor | null) => void; // 仅提交普通请求的估算基线，不影响状态栏或用量账单。
  onContextUsage?: (usage: ContextUsage) => void;
};

export type AgentSessionInput = {
  backgroundTaskManager?: BackgroundTaskManager; // 注入即表示本次运行允许后台 bash;只有交互式主会话携带,BTW/子运行/headless 必须缺省。
  steeringInput?: AgentSteeringInputPort; // 仅交互式主运行使用的有界引导输入端口，子运行与 headless 不继承。
  cwd?: string; // 本次运行的工作目录快照；多标签下由所属标签提供，缺省回退到运行时注入的进程级 getter。
  records: TranscriptRecord[]; // 当前回合的连续驻留后缀；缺省不修改调用方数组。
  baseRecordIndex?: number; // records 首条在完整历史中的位置；旧版完整快照缺省为 0，不写入 journal。
  recordsOwnership?: 'transfer'; // 仅转移独立 records 数组，允许原地追加及裁剪；其余 session 元数据不是运行输出。
  usageAnchor?: UsageAnchor; // 当前会话上次实测的候选，运行时核验投影。
  compaction?: CompactionState; // 已持久化的上下文压缩状态，缺省时从未压缩状态开始。
  todoState?: TodoState; // 当前会话的待办状态，供 agent 在工具调用间延续。
  sessionJournalPath?: string; // 当前 session 的 transcript journal 文件绝对路径，供压缩后模型按需回读原始记录；headless 无 session 时缺省。
  sessionId?: string; // 当前会话的稳定身份；sessionHeader 类 provider 用它注入会话亲和 header，fork/resume/clear 后自动换新。
  abortSignal?: AbortSignal; // 取消当前 agent 运行及其可中断下游操作的信号。
  interactionMode?: InteractionMode; // 首次提交的执行模式；主运行可在引导应用边界采用后续提交的模式。
  executionMode?: AgentExecutionMode; // 本回合的 interactive 或 headless 执行与审批策略。
  modelProfileId?: string; // 本回合已解析并验证的最终模型 profile，不是未验证的 skill override。
  reasoningEffortOverride?: ReasoningEffort; // 仅本回合生效的推理强度覆盖，包含显式 none。
  compactionThresholdRatio?: number; // 触发自动上下文压缩时占模型窗口的比例覆盖。
  skillCatalogContextRatio?: number; // 技能目录 prompt 可占模型上下文窗口的比例覆盖。
  toolPolicy?: AgentToolPolicy; // 本次运行的工具执行边界；readonly 保持 schema 但拒绝副作用调用。
  sandboxModeOverride?: SandboxModeOverride; // 本次运行对 bash 沙箱的只读收紧；配置 off 时保持关闭。
  conversationKind?: AgentConversationKind; // 本地生命周期标识，不得改变 built-in system prompt。
  userConfigSnapshot?: AgentUserConfigSnapshot; // 本回合捕获的用户配置 revision；仅驻留内存，不得持久化到 transcript。
};

export type AgentUserConfigSnapshot = {
  revision: number; // 本回合使用的用户配置 revision，仅用于一致性与诊断。
  getMainAgentToolsConfig(): MainAgentToolsConfig; // 主运行独立解析的工具选择，不自动应用到子运行。
  getAppSettings(): {
    activeTurnMessagePolicy?: ActiveTurnMessagePolicy; // 主 turn 启动时固定的消息策略；旧 snapshot 缺省仍按排队处理。
    agentInstructionFileName: AgentInstructionFileName; // 本回合加载项目指令时使用的文件名。
    compactionThresholdRatio: number; // 本回合自动压缩触发比例。
    skillCatalogContextRatio: number; // 本回合 skill catalog 的上下文预算比例。
    toolApprovalMode: 'manual' | 'auto'; // 本回合工具审批策略。
    toolApprovalModelProfileId?: string; // 本回合自动审批严格引用的 profile。
    titleGenerationEnabled?: boolean; // 本回合是否允许发起标题生成；缺省视为开启。
    titleGenerationModelProfileId?: string; // 本回合标题生成严格引用的 profile；缺失时使用当前模型。
  };
  getLlmModelConfigInfo(): {
    kind: 'profiles'; // 当前配置使用 profile 目录模型。
    selectedModelId: string; // 宽松主运行选择最终命中的 profile id。
    models: readonly {
      id: string; // manifest 和内置 override 可持久化引用的稳定 profile id。
      provider: string; // 非敏感 provider 配置 id，不包含凭据和 headers。
      model: string; // provider 接收的模型名称。
      reasoningEffort?: ReasoningEffort; // profile 自身配置的默认推理强度。
      reasoningSummary?: ReasoningSummary; // profile 自身配置的 reasoning summary 策略。
      contextWindow?: number; // profile 显式配置的上下文窗口。
    }[];
  };
  resolveLlmConfig(options?: {
    modelProfileId?: string; // 当前 session 或 skill 已解析出的 profile id。
    reasoningEffortOverride?: ReasoningEffort; // 当前回合显式 effort 覆盖。
  }): LlmConfig;
  resolveLlmConfigStrict(options: {
    modelProfileId: string; // 必须存在于当前 revision 的 profile id，失效时禁止回退。
    reasoningEffortOverride?: ReasoningEffort; // 若提供则覆盖目标 profile 默认 effort，包含 none。
  }): LlmConfig;
  resolveLlmConfigForProfile(modelProfileId: string): LlmConfig; // 严格解析同一 revision 内的指定 profile。
};

export type AgentInstructionSourceKind = 'global' | 'project';

export type AgentInstructionFileName = 'AGENTS.md' | 'CLAUDE.md';

export type AgentInstruction = {
  content: string;
  filePath: string;
  label: string;
  sourceKind: AgentInstructionSourceKind;
};

export type RunAgent = (session: AgentSessionInput, callbacks?: AgentCallbacks) => Promise<unknown>;

export type ReasoningUpdate =
  | {
      kind: 'draft'; // 表示当前文本仍是可变的 transient reasoning preview。
      text: string; // provider turn 内按协议顺序合并后的最新可见 reasoning 全文。
    }
  | {
      kind: 'complete'; // 表示 provider 已确认当前可见 reasoning 不会再被后续事件修改。
      text: string; // 可以立即提交为 reasoning_summary transcript 的权威全文。
    };

export type AgentTurnCallbacks = Pick<AgentCallbacks, 'onProviderRetry' | 'onReasoningUpdate' | 'onStreamDelta' | 'onToken'>;

export type AgentTurnOptions = {
  abortSignal?: AbortSignal;
  isCompaction?: boolean;
  sessionId?: string; // 本次运行的会话稳定身份；ChatGPT Codex 用它生成会话级缓存键。
  includeToolDefinitions?: boolean; // 摘要请求是否携带与普通 turn 同源的工具定义；压缩摘要为对齐前缀缓存而置位，引用总结缺省保持剥离。
};

export type AgentTurnResult = {
  draft: string;
  providerRecords?: TranscriptRecord[];
  toolCalls: ToolCall[];
  usage?: ProviderUsage;
  usageInputTokens?: number;
};

export type ProviderAgent = {
  runTurn: (records: TranscriptRecord[], callbacks?: AgentTurnCallbacks, options?: AgentTurnOptions) => Promise<AgentTurnResult>;
};

export class AgentAbortError extends Error {
  constructor(message = '模型回答已中断') {
    super(message);
    this.name = 'AgentAbortError';
  }
}

export function isAbortError(error: unknown): boolean {
  if (error instanceof AgentAbortError) {
    return true;
  }

  if (typeof error !== 'object' || error === null) {
    return false;
  }

  const candidate = error as {name?: unknown; code?: unknown};
  return candidate.name === 'AbortError' || candidate.code === 'ABORT_ERR';
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new AgentAbortError();
  }
}

export type AgentType = 'openai' | 'openai-chat' | 'anthropic' | 'gemini' | 'codex' | 'fake';

export const REASONING_EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

export type ReasoningEffort = typeof REASONING_EFFORTS[number];

export const REASONING_SUMMARIES = ['auto', 'concise', 'detailed'] as const;

export type ReasoningSummary = typeof REASONING_SUMMARIES[number];

export type LlmConfig = {
  agentType: AgentType;
  apiKey: string;
  baseURL?: string;
  codexOAuth?: CodexOAuthRuntimeConfig;
  headers?: Record<string, string>;
  providerId?: string; // 用户配置中 provider 目录的非敏感稳定标识；用于本地 usage 归因，不参与 provider 请求。
  sessionHeader?: string; // preset 声明的会话亲和 header 名；值由 agent 装配层按会话注入，不属于用户可编辑 headers。
  model: string;
  reasoningEffort?: ReasoningEffort;
  reasoningSummary?: ReasoningSummary;
  contextWindow?: number;
  streamMaxRetries?: number; // provider turn 的流式重试预算；缺省由 adapter 使用默认值。
  streamIdleTimeoutMs?: number; // 单次 stream attempt 无事件的最长等待毫秒数；缺省由 adapter 使用默认值。
  tools: ToolRuntimeConfig;
};

export type ToolRuntimeConfig = {
  autoCompressImages: boolean; // 控制 read_files 是否把超限图片缩小到最终附件上限内。
  bash: BashToolConfig;
  sandbox: SandboxToolConfig; // run_bash_command 的沙箱策略;由 tools.sandbox 配置解析,macOS 默认 workspace-write 且网络开启。
};

export type BashToolConfig = {
  timeoutMs: number | null;
  maxOutputBytes: number;
};

export type SandboxToolConfig = {
  mode: SandboxMode; // 沙箱档位:off 关闭、read-only 仅临时目录可写并禁网、workspace-write 工作区可写。
  network: boolean; // 是否放行命令网络访问;read-only 档强制禁网。
  extraWritablePaths: string[]; // 追加可写的绝对目录路径;执行前由沙箱 provider realpath 归一化。
};

export type CodexOAuthRuntimeConfig = {
  authFilePath?: string;
};

export type CodexOAuthCredential = {
  accessToken: string;
  accountId?: string;
  expiresAt?: number;
  refreshToken?: string;
};

export type OpenAiAgentDependencies = {
  createClient?: (config: LlmConfig) => unknown;
  OpenAIClient?: new (options: {apiKey: string; baseURL?: string; defaultHeaders?: Record<string, string>; maxRetries?: number}) => unknown;
};

export type CodexAgentDependencies = {
  createClient?: (config: LlmConfig) => unknown;
  OpenAIClient?: new (options: {apiKey: string; baseURL?: string; defaultHeaders?: Record<string, string>; maxRetries?: number}) => unknown;
  resolveCodexOAuthCredential?: (config: CodexOAuthRuntimeConfig) => Promise<CodexOAuthCredential>;
};

export type OpenAiChatAgentDependencies = {
  createClient?: (config: LlmConfig) => unknown;
  OpenAIClient?: new (options: {apiKey: string; baseURL?: string; defaultHeaders?: Record<string, string>; maxRetries?: number}) => unknown;
};

export type AnthropicAgentDependencies = {
  AnthropicClient?: new (options: {apiKey: string; baseURL?: string; defaultHeaders?: Record<string, string>; maxRetries?: number}) => unknown;
  createClient?: (config: LlmConfig) => unknown;
};

// Gemini 没有官方 CommonJS SDK：默认由内置 fetch + SSE 解析实现，测试通过 createClient 注入替代实现。
export type GeminiAgentDependencies = {
  createClient?: (config: LlmConfig) => unknown; // 注入测试或自定义流式 client；缺省使用内置 fetch 实现。
};

export type SystemPromptSourceKind = 'builtin' | 'global' | 'project';

export type SystemPromptTarget = 'global' | 'project';

export type SystemPromptFileFact = {
  content?: string; // 归一化后的完整文本；不存在或不可读时省略。
  exists: boolean; // 文件存在且归一化后非空；空文件按不存在处理。
  filePath: string; // 目标文件绝对路径，展示与写入共用。
  lines: number; // 归一化文本的逻辑行数；不存在时 0。
  unavailableReason?: string; // 文件存在但读取失败时的中文原因。
};

export type SystemPromptSnapshot = {
  baseContent: string; // 当前生效的基础文本；无覆盖文件时为内置 prompt。
  global: SystemPromptFileFact; // 用户级 ~/.echo/SYSTEM.md 的事实快照。
  project: SystemPromptFileFact; // 项目根 SYSTEM.md 的事实快照。
  sourceKind: SystemPromptSourceKind; // 当前生效来源，按项目级、全局级、内置顺序解析。
};
