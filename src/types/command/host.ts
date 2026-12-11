import type {AgentDefinitionMutationResult, AgentManagementScope} from '../../agent/subagent/management-store';
import type {CustomSubagentManifest} from '../../agent/subagent/manifest';
import type {AgentsSettingsMutationResult, BuiltinSubagentName, BuiltinSubagentOverride} from '../../agent/subagent/settings';
import type {AppSettings} from '../../config/app-settings-config';
import type {MainAgentToolsConfig} from '../../config/main-agent-tools-config';
import type {ContextUsage, InteractionMode, ReasoningEffort} from '../agent';
import type {BackgroundTaskReference, BackgroundTaskView} from '../background-task';
import type {UndoExecuteResult, UndoSummary} from '../change-history';
import type {DiffSourceResult} from '../diff';
import type {LifecycleHookConfigDraft, LifecycleHookDraftEntry, LifecycleHookEventName, LifecycleHookTestResult} from '../hooks';
import type {InputEvent} from '../input';
import type {TransientNotice} from '../notice';
import type {McpConfigEditDraft, McpConfigEditIssue, McpPromptMessage} from '../mcp';
import type {AgentMemoryCatalogListResult, AgentMemoryCatalogReadResult, AgentMemoryMutationResult, AgentMemoryScope, UserMemoryMutationResult, UserMemoryReadResult} from '../memory';
import type {CompactionState, PendingConversationReference, PreparedConversationReference, TranscriptForkResult, TranscriptRecord, TranscriptSessionDeleteResult, TranscriptSessionSummary, TranscriptSessionPreview, UserTranscriptMetadata} from '../transcript';
import type {MainAgentToolCatalogEntry} from '../tool';
import type {UsageDailyAggregate, UsageModelAggregate, UsageQueryOptions} from '../usage';
import type {CommandAgentsSnapshot} from './agents-surface';
import type {CommandConfigListModelsResult, CommandThemeInfo, ConfigProviderDraft, LlmConfigDraft, SandboxConfigDraft, ToolApprovalModelProfile} from './config-surface';
import type {SystemPromptDynamicSection} from './system-prompt-surface';
import type {SystemPromptSnapshot, SystemPromptTarget} from '../agent';
import type {CommandMcpInventoryItem, CommandMcpPromptInfo, CommandMcpServerFacts, CommandMcpServerInfo, McpInventorySection} from './mcp-surface';
import type {CommandEffortInfoResult, CommandModelInfoResult, CommandSkillInfo} from './model-skills-surface';
import type {CommandCodexUsageResult, CommandDeepseekBalanceResult, CommandOpencodeUsageResult, CommandStatusSnapshot} from './status-surface';
import type {CopyableMessageRecord, SlashCommandDescriptor} from './surface';
import type {CommandViewPort} from './view';
import type {UserPromptMutationResult, UserPromptReadResult, UserPromptSaveInput} from '../prompt';

export type ClipboardWriteResult =
  | {ok: true}
  | {error: string; ok: false};

export type CommandConfigSaveResult = {
  ok: boolean;
  error?: string;
};

/**
 * 一次事务内提交的配置域草稿；省略某域表示本次不修改它。
 * 域级草稿由命令层提供，落盘形状由 config 层自己解释。
 */
export type CommandConfigSaveChanges = {
  settings: AppSettings; // 常规设置草稿；每次提交都必须带上，沙箱等其它域是可选的。
  sandbox?: SandboxConfigDraft; // 沙箱草稿（tools.sandbox）。
};

export type CommandSystemPromptReadResult =
  | {
      ok: true; // 表示快照已构建。
      dynamicSections?: SystemPromptDynamicSection[]; // 仅按需返回的动态段摘要，段级失败已降级。
      snapshot: SystemPromptSnapshot; // 两个写入目标与当前生效来源的事实快照。
    }
  | {
      ok: false; // 表示快照整体无法构建，例如项目根判定抛错。
      error: string; // 可直接展示的中文原因。
    };

export type CommandSystemPromptSaveResult =
  | {
      ok: true; // 表示内容已落盘，或与现有内容一致而未写盘。
      filePath: string; // 实际写入目标绝对路径。
      overwritten: boolean; // 写入前目标是否已存在。
      unchanged: boolean; // 为真时没有发生写盘。
    }
  | {
      ok: false; // 表示内容为空或磁盘写入失败。
      error: string; // 可直接展示的中文原因。
    };

export type CommandSystemPromptDeleteResult =
  | {ok: true; filePath: string} // 目标已删除，或删除前已不存在。
  | {ok: false; error: string}; // 删除失败，文件可能仍然存在。

export type CommandSelectModelResult = {
  ok: boolean;
  error?: string;
};

/**
 * 预设调用组装结果。
 *
 * `text` 是交给 provider 的正文（可能已追加参数），`displayText` 由调用方提供，
 * 因此这里不重复返回；`missing` 表示该名称当前没有对应预设，handler 据此回落到既有路由。
 */
export type CommandPromptSubmissionResult =
  | {ok: true; metadata: UserTranscriptMetadata; text: string} // 已按预设正文与参数拼装完成。
  | {ok: false; reason: 'missing'} // 名称当前没有对应预设；调用方应视为未命中命令。
  | {ok: false; message: string; reason: 'failed'}; // 预设存储不可读，message 可直接展示。

export type CommandSelectEffortResult = {
  ok: boolean;
  error?: string;
};

export type CommandSelectThemeResult =
  | {ok: true}
  | {ok: false; error: string};

export type CommandMcpPromptReadResult =
  | {
      ok: true; // 表示成功取回 prompt 消息。
      messages: McpPromptMessage[]; // 按 server 返回顺序排列，注入时保持顺序。
    }
  | {
      ok: false; // 表示目录中不存在该 prompt。
      reason: 'missing';
      message: string; // 可直接展示的未命中原因。
    }
  | {
      ok: false; // 表示 prompts/get 调用失败。
      reason: 'failed';
      message: string; // 已经过脱敏的有界错误信息。
    };

export type CommandMcpSaveResult = {
  ok: boolean;
  diagnostics?: string[];
  error?: string;
  issues?: McpConfigEditIssue[];
};

export type CommandHooksSaveResult =
  | {ok: true}
  | {error: string; ok: false};

export type CommandSkillInvocationResult =
  | {
      ok: true;
      text: string;
      metadata: UserTranscriptMetadata;
      modelProfileId?: string;
      reasoningEffortOverride?: ReasoningEffort;
    }
  | {
      ok: false;
      reason: 'disabled' | 'missing';
      message: string;
    };

export type CommandCompactionResult = {
  didCompact: boolean;
  reason: 'compacted' | 'below_threshold' | 'no_boundary';
  compaction?: CompactionState;
};

export type CommandReferencePrepareResult =
  | {
      ok: true; // 表示所选历史会话已保存为 pending 引用。
    }
  | {
      ok: false; // 表示选择阶段未能生成 pending 引用。
      reason: 'failed'; // 区分可展示失败与成功结果，选择阶段不产生取消状态。
      error?: string; // 经过脱敏、可直接展示在错误 surface 中的原因。
    };

export type CommandReferenceSubmissionOptions = {
  modelProfileIdOverride?: string; // 当前消息通过 skill 等入口指定的本轮模型覆盖。
  reference?: PendingConversationReference; // 普通 composer 提交时捕获的引用素材；省略时读取当前 live composer 附件。
  reasoningEffortOverride?: ReasoningEffort; // 当前消息覆盖模型配置的本轮 reasoning effort。
};

export type CommandReferenceSubmissionResult =
  | {
      ok: true; // 表示引用已可附加到当前用户消息。
      reference: PreparedConversationReference; // 已完成全文或总结投影的历史会话引用。
    }
  | {
      ok: false; // 表示发送前准备未产生可用引用。
      reason: 'cancelled' | 'failed'; // 区分用户取消与可展示的准备失败。
      error?: string; // 仅失败状态携带的脱敏展示文案。
    };

export type CommandWorkspaceSwitchResult =
  | {
      ok: true; // 表示目标目录已生效。
      cwd: string; // 切换后生效的工作目录绝对路径。
      changed: boolean; // false 表示目标就是当前目录，未迁移也未重放会话。
      migrated: boolean; // true 表示已落盘会话的 journal 随之搬到了新分区。
    }
  | {
      ok: false; // 表示工作目录与会话均保持切换前的状态。
      error: string; // 经过脱敏、可直接展示在错误 surface 中的中文原因。
    };

export type CommandWorkspacePathResult =
  | {
      ok: true; // 表示该写法已解析成绝对路径。
      path: string; // 解析后的绝对路径；相对写法已按当前工作目录展开。
    }
  | {
      ok: false; // 表示该写法不受支持，调用方应放弃后续操作。
      error: string; // 可直接展示的中文原因，与 `switchTo` 的失败文案同源。
    };

/**
 * 目录浏览需要的工作目录能力；不含切换事务。
 *
 * `/cd` 参数提示与 fullscreen 目录浮层共用这份形状，避免两侧各写一遍 Pick 后各自漂移。
 */
export type CommandWorkspaceBrowsePort = Pick<CommandHostApp['workspace'], 'getCurrent' | 'isDirectory' | 'listDirectories'>;

/**
 * 恢复历史会话的三种结局。
 *
 * 「目标已由别的标签持有」不是失败：多标签下只切换了焦点，调用方不能据此提示错误，
 * 也不应停止当前标签的后台任务。布尔返回值无法区分这两种情况，因此单独建模。
 */
export type TranscriptSessionLoadOutcome =
  | 'loaded' // journal 已重放并安装为当前会话。
  | 'claimed' // 目标已由某个标签持有，只把焦点切了过去。
  | 'failed'; // 读取失败或目标不存在，当前会话保持不变。

/**
 * command handler 可用的受控 app 协议。
 * 每个域端口由 app/command 下的对应 factory 装配；handler 只应读取自身需要的端口。
 */
export type CommandHostApp = {
  btw: {
    open(initialQuestion?: string): void; // 捕获主会话快照并切换到 BTW 投影。
    handleEvent(event: InputEvent): Promise<void> | void; // 把 BTW composer 输入交给临时会话 controller。
    close(): void; // 中断并丢弃 BTW 后恢复主投影。
  };
  transcript: {
    clear(): void;
    forkSession(): TranscriptForkResult;
    getCurrentSessionId(): string | null; // 当前 app 持有写入 reference 的 session；未首次持久化时为空。
    loadSession(sessionId: string): TranscriptSessionLoadOutcome; // 恢复目标会话；已由别的标签持有时只切焦点。
    stopSessionTasks(sessionId: string | null): Promise<void>; // 停止离开会话的后台任务;无管理器或身份时立即返回。
    deleteSession(sessionId: string): TranscriptSessionDeleteResult; // 请求删除当前 cwd 中的非当前历史 session。
    append(record: TranscriptRecord): void;
    listCopyableRecords(): CopyableMessageRecord[] | null; // 完整有效历史的可复制消息；历史读取失败时为 null。
    listSessionSummaries(): TranscriptSessionSummary[];
    loadSessionPreview(candidate: TranscriptSessionSummary): Promise<TranscriptSessionPreview | null>;
  };
  workspace: {
    getCurrent(): string; // 返回当前工作目录绝对路径，供 handler 解析相对路径与展示。
    resolvePath(raw: string): CommandWorkspacePathResult; // 把用户写的路径解析成绝对路径；执行与参数提示共用同一套 `~` 语义。
    switchTo(target: string): CommandWorkspaceSwitchResult; // 解析并迁移到目标目录；解析与目录校验都在端口内完成。
    listDirectories(absolutePath: string): string[]; // 列出直接子目录名并按名称排序；读取失败返回空数组，供参数提示使用。
    isDirectory(absolutePath: string): boolean; // 该绝对路径当前是否指向已存在的目录，供参数完整性判定使用。
  };
  notice: {
    notify(notice: TransientNotice): void; // 瞬时通知：只显示、不落盘；命令完成后的一次性反馈用它。
  };
  background: {
    list(): BackgroundTaskView[]; // 当前会话的管理器条目 ∪ transcript 引用,按三元身份去重且受管条目优先。
    hasSessionTasks(sessionId: string): boolean; // 该会话是否仍有受管任务;会话切换与 fork 据此决定是否需要等待清理。
    stop(taskId: string): Promise<boolean>; // 按任务身份查找当前实例句柄;历史条目返回 false。
    readLog(taskId: string, maxBytes: number): string | null; // 读取受管任务的有界日志尾部。
    readReferenceLog(reference: BackgroundTaskReference, maxBytes: number): string | null; // 读取仅有文件引用的历史日志尾部。
  };
  reference: {
    cancelPreparation(): boolean; // 取消正在运行的引用总结，同时保留 pending 素材。
    listSessionSummaries(): TranscriptSessionSummary[]; // 返回当前 cwd 中除当前会话外的轻量引用候选。
    loadSessionPreview(candidate: TranscriptSessionSummary): Promise<TranscriptSessionPreview | null>; // 按需只读加载当前引用候选的有界预览。
    prepare(candidate: TranscriptSessionSummary): Promise<CommandReferencePrepareResult>; // 只读完整加载候选会话并创建 pending 引用。
    prepareForSubmission(options?: CommandReferenceSubmissionOptions): Promise<CommandReferenceSubmissionResult>; // 发送前使用本轮模型配置生成最终引用。
  };
  clipboard: {
    writeText(text: string): Promise<ClipboardWriteResult>;
  };
  model: {
    createModelCommandInfo(): CommandModelInfoResult;
    createEffortCommandInfo(): CommandEffortInfoResult;
    selectModel(modelId: string): CommandSelectModelResult;
    selectEffort(effort: ReasoningEffort): CommandSelectEffortResult;
  };
  config: {
    listApprovalModelProfiles(): ToolApprovalModelProfile[];
    readSettings(): AppSettings;
    readDraft(): LlmConfigDraft;
    listModels(provider: ConfigProviderDraft): Promise<CommandConfigListModelsResult>;
    saveConfigDomains(changes: CommandConfigSaveChanges): CommandConfigSaveResult; // 一次事务提交任意多个域；任一域失败则整棵配置不落盘。
    saveDraft(draft: LlmConfigDraft): CommandConfigSaveResult;
    readToolsDraft(): MainAgentToolsConfig; // 读取主 Agent 工具偏好，不读取 provider 配置。
    saveToolsDraft(draft: MainAgentToolsConfig): CommandConfigSaveResult; // 只提交本页禁用名单。
    listToolCatalog(): MainAgentToolCatalogEntry[]; // 枚举现有候选，不主动建立 MCP 连接。
    readSandboxDraft(): SandboxConfigDraft;
    saveSandboxDraft(draft: SandboxConfigDraft): CommandConfigSaveResult;
    readSystemPrompt(options?: {includeDynamicSections?: boolean}): CommandSystemPromptReadResult; // 读取两个 SYSTEM.md 目标；动态段摘要按需计算。
    saveSystemPrompt(target: SystemPromptTarget, content: string): CommandSystemPromptSaveResult; // 原子写入指定目标。
    deleteSystemPrompt(target: SystemPromptTarget): CommandSystemPromptDeleteResult; // 删除指定覆盖文件。
  };
  skills: {
    createSkillInvocation(skillName: string, argumentsText?: string): CommandSkillInvocationResult;
    listSkills(): CommandSkillInfo[];
    listEnabledSkillDescriptors(): SlashCommandDescriptor[];
    saveSkillStates(skills: CommandSkillInfo[]): void;
  };
  prompts: {
    list(): UserPromptReadResult; // 读取全部预设；文件缺失是空列表，结构无效是失败。
    listDescriptors(): SlashCommandDescriptor[]; // slash 补全候选；读取失败时为空数组，不打断输入。
    save(input: UserPromptSaveInput): UserPromptMutationResult; // 新增或改名保存；失败带字段用于定位焦点。
    remove(name: string): UserPromptMutationResult; // 按名称删除并返回剩余列表。
    createSubmission(name: string, argumentsText?: string): CommandPromptSubmissionResult; // 组装正文、参数追加与溯源 metadata。
  };
  mcp: {
    listServers(): CommandMcpServerInfo[];
    readConfigDraft(): McpConfigEditDraft;
    readServerFacts(name: string): CommandMcpServerFacts;
    listInventory(name: string, section: McpInventorySection): CommandMcpInventoryItem[];
    saveConfigDraft(draft: McpConfigEditDraft): Promise<CommandMcpSaveResult>;
    listPrompts(): CommandMcpPromptInfo[];
    listPromptCommands(): SlashCommandDescriptor[];
    getPromptMessages(serverName: string, promptName: string, args: Record<string, string>): Promise<CommandMcpPromptReadResult>;
  };
  memory: {
    list(): UserMemoryReadResult;
    create(content: string): UserMemoryMutationResult;
    update(id: string, content: string): UserMemoryMutationResult;
    setEnabled(id: string, enabled: boolean): UserMemoryMutationResult;
    delete(id: string): UserMemoryMutationResult;
    listAgentCatalogs(): AgentMemoryCatalogListResult;
    readAgentCatalog(name: string, scope?: AgentMemoryScope['kind']): AgentMemoryCatalogReadResult;
    addAgentMemory(input: {catalog: string; description?: string; content: string; scope?: AgentMemoryScope['kind']}): AgentMemoryMutationResult;
    updateAgentCatalog(name: string, updates: {name?: string; description?: string}, scope?: AgentMemoryScope['kind']): AgentMemoryMutationResult;
    setAgentCatalogEnabled(name: string, enabled: boolean, scope?: AgentMemoryScope['kind']): AgentMemoryMutationResult;
    updateAgentItem(catalog: string, itemId: string, content: string, scope?: AgentMemoryScope['kind']): AgentMemoryMutationResult;
    setAgentItemEnabled(catalog: string, itemId: string, enabled: boolean, scope?: AgentMemoryScope['kind']): AgentMemoryMutationResult;
    removeAgentCatalog(name: string, scope?: AgentMemoryScope['kind']): AgentMemoryMutationResult;
    removeAgentItem(catalog: string, itemId: string, scope?: AgentMemoryScope['kind']): AgentMemoryMutationResult;
  };
  hooks: {
    readDraft(): LifecycleHookConfigDraft;
    saveDraft(draft: LifecycleHookConfigDraft): CommandHooksSaveResult;
    testEntry(event: LifecycleHookEventName, entry: LifecycleHookDraftEntry): Promise<LifecycleHookTestResult>;
  };
  agents: {
    list(): CommandAgentsSnapshot; // 扫描物理定义、sidecar 与当前模型目录形成管理快照。
    validate(scope: AgentManagementScope, name: string, draft: Readonly<CustomSubagentManifest>): AgentDefinitionMutationResult; // 无副作用复用路径、manifest 与 runtime 策略校验。
    create(scope: AgentManagementScope, name: string, draft: Readonly<CustomSubagentManifest>): AgentDefinitionMutationResult; // 排他创建规范化定义。
    update(scope: AgentManagementScope, name: string, draft: Readonly<CustomSubagentManifest>, expectedFingerprint: string): AgentDefinitionMutationResult; // 指纹匹配时更新定义。
    delete(scope: AgentManagementScope, name: string, expectedFingerprint: string): AgentDefinitionMutationResult; // 指纹匹配时删除定义。
    writeEnablement(name: string, enabled: boolean | null, expectedFingerprint: string | null): AgentsSettingsMutationResult; // null 仅移除全局名称键，整文件指纹保护其他配置。
    writeBuiltinOverride(scope: AgentManagementScope, name: BuiltinSubagentName, override: Readonly<BuiltinSubagentOverride>, expectedFingerprint: string | null): AgentsSettingsMutationResult; // 乐观写入单个内置策略。
    deleteBuiltinOverride(scope: AgentManagementScope, name: BuiltinSubagentName, expectedFingerprint: string): AgentsSettingsMutationResult; // 乐观删除单个内置策略。
  };
  mode: {
    getInteractionMode(): InteractionMode;
    setInteractionMode(mode: InteractionMode): void;
  };
  theme: {
    listThemes(): CommandThemeInfo[];
    selectTheme(themeId: string): CommandSelectThemeResult;
  };
  context: {
    getUsage(): ContextUsage | null;
  };
  status: {
    createSnapshot(): CommandStatusSnapshot;
    queryDeepseekBalance(): Promise<CommandDeepseekBalanceResult>;
    queryCodexUsage(): Promise<CommandCodexUsageResult>;
    queryOpencodeUsage(): Promise<CommandOpencodeUsageResult>;
  };
  usage: {
    listDailyUsage(options?: UsageQueryOptions): UsageDailyAggregate[];
    listModelUsage(options?: UsageQueryOptions): UsageModelAggregate[];
  };
  diff: {
    getSource(): DiffSourceResult;
  };
  undo: {
    getSummary(): UndoSummary;
    execute(): Promise<UndoExecuteResult>; // 回退可能先停止本轮关联的后台只读任务,因此是异步的。
  };
  assistant: {
    beginManualCompaction(): boolean;
    compactContext(options: {force: true}): Promise<CommandCompactionResult>;
    finishManualCompaction(result: CommandCompactionResult): void;
    fail(error: unknown): void;
    submitUserMessage(input: {text: string; displayText?: string; metadata?: UserTranscriptMetadata}): Promise<boolean>;
  };
  ui: {
    render(): void;
    renderResizeRecovery(): void;
    exit(): void;
  };
  view: CommandViewPort;
};
