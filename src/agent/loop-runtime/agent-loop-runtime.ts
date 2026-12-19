import {createHash} from 'node:crypto';
import {DEFAULT_APP_SETTINGS} from '../../config/app-settings-config';
import {createToolExecutor} from '../../tools/tool-executor';
import {classifyToolCallConcurrency} from '../../tools/tool-concurrency-classifier';
import {createToolCallTranscriptRecord, createToolResultTranscriptRecord} from '../../tools/tool-transcript-record';
import {createSkillManager} from '../../skills/skill-manager';
import {captureSkillSnapshot} from '../../skills/skill-snapshot';
import {throwIfAborted} from '../../types/agent';
import {normalizeError} from '../agent-errors';
import {calibrateContextUsageSegments, estimateContextUsageSegments} from '../context/context-usage-breakdown';
import {resolveMemoryPrompt} from '../context/memory-prompt';
import {resolveProviderPromptMaterials} from '../context/provider-request-prefix';
import {prepareAgent} from '../agent-setup';
import {createCompactionNoticeRecord, runCompaction} from '../context/context-compaction';
import {boundConversationImages} from '../context/conversation-image-budget';
import {createUsageCwdHash} from '../../persistence/usage-store';
import {resolveRunSandboxFacts} from '../../sandbox/provider';
import {createModeTransitionUserMessage} from '../context/interaction-mode';
import {createSubagentSchemaPort, createSubagentToolPort} from '../subagent/runtime';
import {createSubagentLoopRuntime} from './subagent-loop-runtime';
import type {SandboxModeOverride} from '../../sandbox/types';
import {assembleProviderRecords, buildProviderProjection, createRejectedToolResult, hasRecordableProviderUsage} from './shared';
import {executeToolCall} from './tool-call-runner';
import {executeReadOnlyConcurrently, executeWorkersConcurrently, isWorkerCandidate} from './tool-concurrency-executor';
import type {ToolConcurrencyRuntime} from './tool-concurrency-executor';
import {disabledObservation} from '../../observation/observation';
import {runProviderStep} from './provider-step';

import type {UsageAnchor} from '../../types/transcript';
import type {MemoryPromptResolution} from '../context/memory-prompt';
import type {AgentCallbacks, AgentConversationKind, AgentExecutionMode, AgentInstruction, AgentInstructionFileName, AgentSessionInput, AgentToolPolicy, AgentTurnCallbacks, AgentUserConfigSnapshot, InteractionMode, LlmConfig, ProviderAgent, ProviderRetry, ProviderUsage, RunAgent, SandboxToolConfig, SubagentToolPort} from '../../types/agent';
import type {BackgroundTaskManager} from '../../types/background-task';
import type {UsageStore} from '../../types/usage';
import type {SkillCatalogEntry} from '../../types/skill';
import type {SkillCatalogPromptProjection} from '../../skills/skill-catalog-prompt';
import type {SkillSnapshot} from '../../skills/skill-snapshot';
import type {ToolCall, ToolDefinition} from '../../types/tool';
import type {CompactionState, SubagentTranscriptRecord, TranscriptRecord} from '../../types/transcript';
import type {McpManager} from '../../mcp/manager';
import type {Observation, ProviderObservationConfig} from '../../observation/observation';

const INTERACTIVE_EXECUTION_MODE: AgentExecutionMode = {kind: 'interactive'};

type AgentLoopRunState = ToolConcurrencyRuntime & {
  agent: ProviderAgent; // 已绑定本次工具目录的 provider adapter。
  agentInstructions: AgentInstruction[]; // 当前 cwd 适用的项目/用户指令链。
  providerType: LlmConfig['agentType']; // 当前 adapter 的 provider 协议类型。
  providerId?: string; // 当前解析配置的非敏感 provider 标识；写 usage 时保留归因。
  model: string; // 当前运行固定的 provider 模型名。
  reasoningEffort?: LlmConfig['reasoningEffort']; // 当前运行固定的推理强度。
  sandboxConfig: SandboxToolConfig; // 配置快照的沙箱设置，模式变化仅更新派生收紧。
  contextWindow: number; // 自动压缩和 skill 预算使用的模型窗口。
  compactionThresholdRatio: number; // 自动压缩触发占比。
  skillCatalog: SkillCatalogEntry[]; // 本次 system context 可见的有界 skill目录。
  skillCatalogTokens: number; // 当前 skill目录投影的估算 token数。
  skillCatalogProjection: Pick<SkillCatalogPromptProjection, 'budgetTokens' | 'mode' | 'originalTokens'>; // 调试使用的 skill预算事实。
  skillSnapshot: SkillSnapshot; // run 启动时捕获的不可变 enabled Skill 快照；primary 与全部子运行同源。
  basePrompt?: string; // 用户 system prompt override，缺省使用内置主 prompt。
  toolDefinitions: ToolDefinition[]; // 真正发送给当前 provider 的工具 schema。
  mcpManager?: McpManager; // 主运行可用的共享 MCP manager；子运行缺省。
  sessionId?: string; // 本次运行的会话稳定身份；provider 用它生成会话级缓存键。
  observationProvider: ProviderObservationConfig; // 从完整配置显式挑选的非敏感 provider 诊断事实。
  sandboxNote: string | null; // 配置档位下的沙箱基线说明;进入 system prompt,不随运行级收紧变化。
  sandboxOverrideNote: string | null; // 运行级收紧后的真实边界;仅在与基线不同时存在,进入 runtime context suffix。
};

/**
 * 创建 provider-neutral agent loop runtime；该层拥有配置/工具加载和 tool-call continuation 状态机。
 *
 * `cwd` 接受 getter 以便运行期切换工作目录；每次 run 只取一次快照，使同一次运行的
 * system prompt 目录、AGENTS.md 指令链、skill 目录与工具根始终指向同一个事实。
 */
function createAgentLoopRuntime(cwd: string | (() => string), configContext: {capture(): AgentUserConfigSnapshot}, mcpManager?: McpManager, observation: Observation = disabledObservation, usageStore?: UsageStore): RunAgent {
  if (!configContext) {
    throw new Error('Agent runtime 必须注入用户配置 Context');
  }

  /**
   * 初始化单次调用的 loop 状态；provider、配置和 registry 由统一装配入口提供。
   */
  function initializeRunState(runCwd: string, interactionMode: InteractionMode, abortSignal: AbortSignal | undefined, executionMode: AgentExecutionMode, compactionThresholdRatio: number, skillCatalogContextRatio: number, agentInstructionFileName: AgentInstructionFileName, toolPolicy: AgentToolPolicy, getSandboxModeOverride: () => SandboxModeOverride | undefined, conversationKind: AgentConversationKind, configSnapshot: AgentUserConfigSnapshot, modelProfileId?: string, reasoningEffortOverride?: LlmConfig['reasoningEffort'], subagentPort?: SubagentToolPort, sessionId?: string, backgroundTaskManager?: BackgroundTaskManager): AgentLoopRunState {
    // 只读 subagent 名称集合在 run 启动时固定；并发分类不得在运行中重新读取目录。
    // 只有主运行能真正执行委派：BTW 携带 schema-only 端口时不能把只读子 Agent 名称算进来，
    // 否则 readonly 分类会放行 run_subagent，再落到执行期"不可用"失败而不是准入期策略拒绝。
    const readonlySubagentNames = conversationKind === 'primary' && subagentPort
      ? new Set(subagentPort.listDefinitions()
          .filter((descriptor) => descriptor.executionPolicy === 'readonly_investigation')
          .map((descriptor) => descriptor.name))
      : undefined;
    // 独立工作区资格只认启用且为 general_purpose 的内置 worker；自定义 Agent 不参与。
    // 与 readonlySubagentNames 共用同一闸门：schema-only 端口不承载执行，派生 worker 名没有意义。
    const workerAgentName = conversationKind === 'primary' && subagentPort
      ? subagentPort.listDefinitions()
          .find((descriptor) => descriptor.name === 'worker' && descriptor.executionPolicy === 'general_purpose')?.name
      : undefined;
    // MCP 只读工具名称集合同样在 run 启动时固定,与本次 registry 同源;普通审批与只读运行准入共用同一份事实。
    const readonlyMcpToolNames = mcpManager ? mcpManager.listReadonlyToolNames() : undefined;
    // 单次 assistant run 只在启动时物化 Skill 快照；primary catalog、use_skill 与全部子 scope 共用同源。
    const skillSnapshot = captureSkillSnapshot(createSkillManager({cwd: runCwd}));
    const {agent, config, registry} = prepareAgent({
      backgroundTaskManager,
      configSnapshot,
      mainAgentTools: configSnapshot.getMainAgentToolsConfig(),
      cwd: runCwd,
      executionMode,
      mcpManager,
      modelProfileId,
      reasoningEffortOverride,
      skillRegistry: skillSnapshot,
      get sandboxModeOverride() { return getSandboxModeOverride(); },
      ...(subagentPort ? {subagentPort} : {}),
      ...(sessionId ? {sessionId} : {})
    });
    const sandboxModeOverride = getSandboxModeOverride();
    // 请求前导材料与手动压缩路径共用同一解析口径，保证压缩请求的前导与普通请求逐字一致。
    const materials = resolveProviderPromptMaterials({
      agentInstructionFileName,
      config,
      cwd: runCwd,
      executionMode,
      ...(sandboxModeOverride ? {sandboxModeOverride} : {}),
      registry,
      skillCatalogContextRatio
    });
    // 执行链路、transient 注记与只读 bash 边界共用 materials 里那一次沙箱解析，不再重复探测。
    const bashSandboxEffective = materials.sandboxReadonlyEffective;

    return {
      agent,
      agentInstructions: materials.agentInstructions,
      basePrompt: materials.basePrompt,
      providerType: config.agentType,
      ...(config.providerId ? {providerId: config.providerId} : {}),
      model: config.model,
      reasoningEffort: config.reasoningEffort,
      interactionMode,
      sandboxConfig: config.tools.sandbox,
      executor: createToolExecutor(registry),
      registry,
      ...(readonlySubagentNames ? {readonlySubagentNames} : {}),
      ...(subagentPort ? {subagentPort} : {}),
      ...(workerAgentName ? {workerAgentName} : {}),
      ...(readonlyMcpToolNames ? {readonlyMcpToolNames} : {}),
      contextWindow: materials.contextWindow,
      compactionThresholdRatio,
      skillCatalog: materials.skillCatalog,
      skillCatalogTokens: materials.skillCatalogTokens,
      skillCatalogProjection: materials.skillCatalogProjection,
      skillSnapshot,
      todoState: undefined,
      toolDefinitions: registry.listDefinitions(),
      mcpManager,
      abortSignal,
      ...(sessionId ? {sessionId} : {}),
      executionMode,
      observation,
      observationProvider: {
        agentType: config.agentType,
        ...(config.baseURL ? {baseURL: config.baseURL} : {}),
        ...(typeof config.contextWindow === 'number' ? {contextWindow: config.contextWindow} : {}),
        model: config.model,
        ...(config.reasoningEffort ? {reasoningEffort: config.reasoningEffort} : {}),
        ...(config.reasoningSummary ? {reasoningSummary: config.reasoningSummary} : {})
      },
      observationScope: {conversationKind, cwd: runCwd, interactionMode},
      toolPolicy,
      readonlyBashSandboxed: toolPolicy === 'readonly' && bashSandboxEffective,
      // 收紧派生只发生在 default 工具策略的 plan 运行,因此该分层事实也只在同样的组合下成立。
      planBashSandboxed: toolPolicy === 'default' && interactionMode === 'plan' && bashSandboxEffective,
      sandboxNote: materials.sandboxNote ?? null,
      sandboxOverrideNote: materials.sandboxOverrideNote ?? null,
    };
  }

  /** 运行独立活跃记录区；仅显式转移的输入快照允许原地裁剪，采纳压缩须先完成同步持久化回调。 */
  const runAgentLoop: RunAgent = async function runAgentLoop(session: AgentSessionInput, callbacks: AgentCallbacks = {}): Promise<string> {
    let baseRecordIndex = session.baseRecordIndex ?? 0;
    // 工作目录在这次 run 内固定：它同时决定工具根、system prompt 目录与 usage 账本分区。
    // 会话输入里的快照优先——多标签下每个标签有自己的目录，进程级 getter 只是兜底。
    const runCwd = session.cwd ?? (typeof cwd === 'function' ? cwd() : cwd);
    const cwdHash = createUsageCwdHash(runCwd);
    const initialActiveStart = Math.max(0, (session.compaction?.activeStartIndex ?? baseRecordIndex) - baseRecordIndex);
    // 默认保留调用方输入，但不让运行闭包继续持有其完整 records；转移的独立快照只保留唯一记录区。
    if (session.recordsOwnership === 'transfer') {
      session.records.splice(0, initialActiveStart);
    } else {
      session = {...session, records: session.records.slice(initialActiveStart)};
    }
    baseRecordIndex += initialActiveStart;
    const abortSignal = session.abortSignal;
    let interactionMode = session.interactionMode || 'normal';
    const executionMode = session.executionMode || INTERACTIVE_EXECUTION_MODE;
    const toolPolicy = session.toolPolicy || 'default';
    // plan 运行默认派生运行级 read-only 收紧:plan 的 bash 分层需要该收紧作为主边界,
    // 否则沙箱生效后会放行工作区写入。显式声明优先,off 与 headless full-access 豁免仍由 resolver 统一收敛。
    let sandboxModeOverride = session.sandboxModeOverride
      ?? (interactionMode === 'plan' && toolPolicy === 'default' ? 'read-only' : undefined);
    const conversationKind = session.conversationKind || 'primary';
    const steeringInput = executionMode.kind === 'interactive' && conversationKind === 'primary' ? session.steeringInput : undefined;
    const configSnapshot = session.userConfigSnapshot || configContext.capture();
    const appSettings = configSnapshot.getAppSettings() || DEFAULT_APP_SETTINGS;
    // 单次 assistant run 固定使用启动时设置，运行中配置变化只影响后续 turn。
    const compactionThresholdRatio = session.compactionThresholdRatio ?? appSettings.compactionThresholdRatio;
    const skillCatalogContextRatio = session.skillCatalogContextRatio ?? appSettings.skillCatalogContextRatio;

    throwIfAborted(abortSignal);
    // 运行态记录区先于 registry 创建，供 run_subagent Port 在外层 tool pair 提交前发布过程事件。
    const recordRegion: TranscriptRecord[] = session.records;
    let compactionState: CompactionState | undefined = session.compaction;
    let usageAnchor = conversationKind === 'primary' && session.sessionId ? session.usageAnchor ?? null : null;
    let currentMemoryPrompt: MemoryPromptResolution | undefined;
    let state: AgentLoopRunState;

    /** 在安全边界让就绪引导生效：领取消息、应用提交时模式并同步发布记录；未领取到消息时返回 false。 */
    function applySteeringMessage(): boolean {
      throwIfAborted(abortSignal);
      const record = steeringInput?.claim();
      if (!record) return false;
      const nextMode = record.metadata?.interactionMode ?? interactionMode;
      const transition = createModeTransitionUserMessage(record.text, interactionMode, nextMode);
      if (transition) {
        record.displayText ??= record.text;
        record.text = transition.text;
        record.metadata = {...record.metadata, modeTransition: transition.metadata};
      }
      interactionMode = nextMode;
      sandboxModeOverride = session.sandboxModeOverride
        ?? (interactionMode === 'plan' && toolPolicy === 'default' ? 'read-only' : undefined);
      state.interactionMode = interactionMode;
      state.observationScope = {...state.observationScope, interactionMode};
      const sandboxOptions = sandboxModeOverride ? {modeOverride: sandboxModeOverride} : {};
      const sandboxFacts = resolveRunSandboxFacts(state.sandboxConfig, executionMode, sandboxOptions);
      const bashReadonly = sandboxFacts.readonlyEffective;
      state.readonlyBashSandboxed = toolPolicy === 'readonly' && bashReadonly;
      state.planBashSandboxed = toolPolicy === 'default' && interactionMode === 'plan' && bashReadonly;
      // sandboxConfig 与 executionMode 在 run 内冻结，基线注记不会变化，只需重算覆盖注记。
      state.sandboxOverrideNote = sandboxFacts.overrideNote ?? null;
      callbacks.onUserMessage?.(record);
      recordRegion.push(record);
      return true;
    }

    function publishSubagentRecords(records: SubagentTranscriptRecord[]): void {
      if (records.length === 0) {
        return;
      }
      recordRegion.push(...records);
      callbacks.onSubagentRecords?.(records);
    }

    // 端口在 provider schema 装配前自行固定目录快照。
    // BTW 使用 schema-only 端口：tool definitions 必须与主会话逐字一致，否则 tools 在第 0 个 token 就分叉，
    // prompt cache 前缀永远无法复用；执行能力仍只属于主运行。
    const subagentPort: SubagentToolPort | undefined = conversationKind === 'primary'
      ? createSubagentToolPort({
          callbacks,
          configSnapshot,
          createRuntime: (inheritedContext, definition) => createSubagentLoopRuntime(runCwd, inheritedContext, definition, observation, usageStore, mcpManager),
          cwd: runCwd,
          executionMode,
          get interactionMode() { return interactionMode; },
          getInheritedContext: () => ({
            agentInstructions: state.agentInstructions,
            basePrompt: state.basePrompt,
            memoryPrompt: currentMemoryPrompt || resolveMemoryPrompt(runCwd, state.contextWindow),
            skillCatalogContextRatio,
            skillSnapshot: state.skillSnapshot
          }),
          modelProfileId: session.modelProfileId,
          observation,
          publishRecords: publishSubagentRecords,
          reasoningEffortOverride: session.reasoningEffortOverride,
          get sandboxModeOverride() { return sandboxModeOverride; },
          toolPolicy,
          sessionId: session.sessionId
        })
      : conversationKind === 'btw'
        ? createSubagentSchemaPort({configSnapshot, cwd: runCwd})
        : undefined;

    try {
      state = initializeRunState(runCwd, interactionMode, abortSignal, executionMode, compactionThresholdRatio, skillCatalogContextRatio, appSettings.agentInstructionFileName, toolPolicy, () => sandboxModeOverride, conversationKind, configSnapshot, session.modelProfileId, session.reasoningEffortOverride, subagentPort, session.sessionId, session.backgroundTaskManager);
    } catch (error: unknown) {
      throw normalizeError(error, '无法加载 LLM 配置');
    }

    callbacks.onModelResolved?.({
      model: state.model,
      ...(state.reasoningEffort ? {reasoningEffort: state.reasoningEffort} : {})
    });
    callbacks.onThinking?.();
    throwIfAborted(abortSignal);

    state.todoState = session.todoState;

    /** 冻结判定与发送共用的前导和动态后缀，采纳新摘要后须重新生成。 */
    function requestProjection(memoryPrompt: MemoryPromptResolution) {
      const projection = buildProviderProjection({
        todoState: state.todoState,
        sandboxOverrideNote: state.sandboxOverrideNote ?? undefined,
        agentInstructions: state.agentInstructions,
        basePrompt: state.basePrompt,
        compaction: compactionState,
        cwd: runCwd,
        memoryPrompts: memoryPrompt.sections,
        sandboxNote: state.sandboxNote ?? undefined,
        sessionJournalPath: session.sessionJournalPath,
        skillCatalog: state.skillCatalog
      });
      // 不散列整段历史。会话内的追加不改变已测前缀，截断与摘要替换由 transcript 使其失效。
      const projectionHash = createHash('sha256').update(JSON.stringify([
        state.sessionId, state.providerId, state.observationProvider, projection.promptPrefix, state.toolDefinitions
      ])).digest('hex');
      return {...projection, projectionHash};
    }

    function updateAnchor(anchor: UsageAnchor | null): void {
      usageAnchor = anchor;
      if (conversationKind === 'primary' && state.sessionId) callbacks.onUsageAnchor?.(anchor);
    }

    /**
     * 发请求前检查：文本、图片或附件字节超预算时调用共享压缩核心，压缩发生时回填运行态并通知 app。
     * 摘要请求复用本次运行冻结的材料与当前记忆投影构造前导，并携带会话身份以复用缓存路由。
     * 摘要供应商请求一旦发生，其 usage 与普通 turn 同款记入观测与 usage 账本。
     */
    async function maybeCompact(memoryPrompt: MemoryPromptResolution) {
      throwIfAborted(abortSignal);
      const projection = requestProjection(memoryPrompt);
      // 版本及标量由 journal 读取端校验，历史区间由压缩核心统一核对。
      const projectionChanged = usageAnchor !== null && usageAnchor.projectionHash !== projection.projectionHash;
      if (projectionChanged) updateAnchor(null);
      const result = await runCompaction({
        toolDefinitions: state.toolDefinitions,
        records: recordRegion,
        baseRecordIndex,
        compaction: compactionState,
        anchor: usageAnchor,
        projectionChanged,
        suffixTokens: projection.suffixTokens,
        contextWindow: state.contextWindow,
        thresholdRatio: state.compactionThresholdRatio,
        agent: state.agent,
        promptPrefix: projection.promptPrefix,
        ...(state.sessionId ? {sessionId: state.sessionId} : {}),
        abortSignal
      });
      state.observation.compactionDecided({scope: state.observationScope, decision: result.decision, result: result.reason});
      throwIfAborted(abortSignal);

      if (hasRecordableProviderUsage(result.usage, result.usageInputTokens)) {
        state.observation.providerUsage({scope: state.observationScope, usage: result.usage, usageInputTokens: result.usageInputTokens});
      }
      recordProviderUsage(result.usage, result.usageInputTokens);

      if (!result.didCompact || !result.compaction) {
        // 越界的已测末端不能因之后追加了足够多的记录而重新生效。
        if (usageAnchor && result.decision.mode === 'full') updateAnchor(null);
        return projection;
      }

      // app 先提交 compaction/notice batch；回调失败不得推进运行边界或逐出旧记录。
      callbacks.onCompacted?.(result.compaction);
      const releasedCount = result.compaction.activeStartIndex - baseRecordIndex;
      recordRegion.splice(0, releasedCount);
      baseRecordIndex = result.compaction.activeStartIndex;
      // session 只转移记录数组所有权；应用元数据由回调采纳，运行边界保留在局部状态。
      compactionState = result.compaction;
      // 压缩后活跃区间已变，旧 usage 锚点失效，回退到纯字符估算直到下一次真值到达。
      usageAnchor = null;
      // app 会持久化同一 notice；runtime 同步追加以保持后续压缩索引与 session records 对齐。
      recordRegion.push(createCompactionNoticeRecord(compactionState));
      state.observation.compactionCompleted({scope: state.observationScope, compaction: compactionState});
      return requestProjection(memoryPrompt);
    }

    function commitProviderRecords(records?: TranscriptRecord[]): void {
      if (!records || records.length === 0) {
        return;
      }

      callbacks.onProviderRecords?.(records);
      recordRegion.push(...records);
    }

    /** 正常 continuation 与引导中止共用正文提交边界；同步发布到 app 和运行历史，不结束 turn。 */
    function commitAssistantSegment(text: string): void {
      if (text.trim() === '') return;
      callbacks.onAssistantSegment?.(text);
      recordRegion.push({role: 'assistant', text});
    }

    function commitProviderRetry(retry: ProviderRetry): void {
      // 重试只是本轮内的瞬时状态：不写入运行记录区，否则会与 app 记录区产生下标错位，
      // 让 compact 边界在两边指向不同记录。提示本身由 app 侧以瞬时通知呈现。
      callbacks.onProviderRetry?.(retry);
    }

    function recordProviderUsage(usage: ProviderUsage | undefined, usageInputTokens: number | undefined): void {
      if (!usageStore || !hasRecordableProviderUsage(usage, usageInputTokens)) {
        return;
      }

      try {
        usageStore.appendEvent({
          cwdHash,
          providerType: state.providerType,
          ...(state.providerId ? {providerId: state.providerId} : {}),
          model: state.model,
          interactionMode,
          contextWindow: state.contextWindow,
          inputTokens: usage?.inputTokens ?? usageInputTokens,
          cacheCreationInputTokens: usage?.cacheCreationInputTokens,
          cacheReadInputTokens: usage?.cacheReadInputTokens,
          outputTokens: usage?.outputTokens
        });
      } catch (error: unknown) {
        state.observation.providerUsageStoreFailed({scope: state.observationScope, error});
      }
    }

    /**
     * ----------------------------
     *            主循环
     * ----------------------------
     */
    while (true) {
      throwIfAborted(abortSignal);
      applySteeringMessage();
      // 记忆投影先于压缩解析：同一次迭代里的压缩请求与普通请求必须共用同一份前导材料。
      const memoryPrompt = resolveMemoryPrompt(runCwd, state.contextWindow);
      currentMemoryPrompt = memoryPrompt;

      const projection = await maybeCompact(memoryPrompt);
      throwIfAborted(abortSignal);
      // 新添素材必须重新检查预算，不能复用压缩前的估计。
      if (applySteeringMessage()) continue;

      const activeStartIndex = compactionState?.activeStartIndex ?? baseRecordIndex;
      const activeRecords = recordRegion.slice(activeStartIndex - baseRecordIndex);
      // 压缩后仍超限（例如最近 20 条记录包含大量图片）时仅约束发送副本；本地历史保持完整。
      const measuredEndExclusive = baseRecordIndex + recordRegion.length;
      const imageBound = boundConversationImages(assembleProviderRecords(projection.promptPrefix, activeRecords, projection.suffix));
      const providerRecords = imageBound.records;
      if (usageAnchor && imageBound.omittedImages > 0) {
        // 上一次 provider usage 可能包含此次删去的图片，不能再当成原始历史的真值锚点。
        updateAnchor(null);
      }
      state.observation.providerRequestBuilt({
        scope: state.observationScope,
        request: {
          activeRecordCount: activeRecords.length,
          activeStartIndex,
          agentInstructionsCount: state.agentInstructions.length,
          compaction: compactionState,
          memoryPrompt,
          provider: state.observationProvider,
          providerRecords,
          skillCatalog: state.skillCatalog,
          skillCatalogProjection: state.skillCatalogProjection,
          skillCatalogTokens: state.skillCatalogTokens,
          toolDefinitions: state.toolDefinitions
        }
      });
      throwIfAborted(abortSignal);
      const providerTurnCallbacks: AgentTurnCallbacks = {
        onProviderRetry: commitProviderRetry,
        ...(callbacks.onReasoningUpdate ? {
          onReasoningUpdate(update) {
            callbacks.onReasoningUpdate?.(update);

            if (update.kind === 'complete') {
              recordRegion.push({role: 'reasoning_summary', text: update.text});
            }
          }
        } : {}),
        onToken: callbacks.onToken,
        // 必须显式透传：速率统计依赖 provider 的原始增量，漏传会让 status line 恒为 0 t/s。
        onStreamDelta: callbacks.onStreamDelta
      };
      const step = await runProviderStep(state.agent, providerRecords, providerTurnCallbacks, {
        abortSignal,
        ...(state.sessionId ? {sessionId: state.sessionId} : {})
      }, steeringInput, callbacks.onRequestPreempted);
      throwIfAborted(abortSignal);
      if (step.reasoningDraft.trim() !== '') {
        providerTurnCallbacks.onReasoningUpdate?.({kind: 'complete', text: step.reasoningDraft});
      }
      if (!step.result) {
        commitAssistantSegment(step.draft);
        continue;
      }
      const {draft, providerRecords: turnProviderRecords, toolCalls, usage, usageInputTokens} = step.result;

      if (typeof usageInputTokens === 'number') {
        const estimatedUsageSegments = estimateContextUsageSegments(providerRecords, state.toolDefinitions, state.skillCatalogTokens, memoryPrompt.estimatedTokens);

        if (!imageBound.omittedImages && Number.isSafeInteger(usageInputTokens) && usageInputTokens > 0) {
          updateAnchor({
            version: 1, usageInputTokens, activeStartIndex, measuredEndExclusive,
            projectionHash: projection.projectionHash, suffixTokens: projection.suffixTokens
          });
        }
        callbacks.onContextUsage?.({
          usedTokens: usageInputTokens,
          contextWindow: state.contextWindow,
          source: 'provider',
          segments: calibrateContextUsageSegments(estimatedUsageSegments, usageInputTokens)
        });
      }
      state.observation.providerUsage({scope: state.observationScope, usage, usageInputTokens});
      recordProviderUsage(usage, usageInputTokens);

      commitProviderRecords(turnProviderRecords);
      if (toolCalls.length === 0) {
        throwIfAborted(abortSignal);
        if (!steeringInput?.hasReady()) {
          callbacks.onComplete?.(draft);
          return draft;
        }
      }

      commitAssistantSegment(draft);

      if (toolCalls.length === 0) {
        applySteeringMessage();
        continue;
      }

      for (let toolIndex = 0; toolIndex < toolCalls.length;) {
        throwIfAborted(abortSignal);
        if (steeringInput?.hasReady()) {
          // 完整响应声明的所有剩余调用都要配对，包括尚未向 app 播报的调用。
          for (; toolIndex < toolCalls.length; toolIndex += 1) {
            const skippedCall = toolCalls[toolIndex];
            const skippedResult = createRejectedToolResult(skippedCall, '新用户指令到达，调用已跳过且未执行。');
            callbacks.onToolCall?.(skippedCall);
            recordRegion.push(createToolCallTranscriptRecord(skippedCall), createToolResultTranscriptRecord(skippedResult));
            callbacks.onToolResult?.(skippedResult);
          }
          break;
        }
        const toolCall = toolCalls[toolIndex];

        const readonlyContext = state.readonlySubagentNames ? {readonlySubagentNames: state.readonlySubagentNames} : {};
        if (classifyToolCallConcurrency(toolCall, readonlyContext) === 'parallel_read') {
          const readonlyCalls: ToolCall[] = [];
          while (toolIndex < toolCalls.length && classifyToolCallConcurrency(toolCalls[toolIndex], readonlyContext) === 'parallel_read') {
            readonlyCalls.push(toolCalls[toolIndex]);
            toolIndex += 1;
          }

          for (const readonlyCall of readonlyCalls) {
            callbacks.onToolCall?.(readonlyCall);
          }
          const results = await executeReadOnlyConcurrently(readonlyCalls, state, callbacks);
          throwIfAborted(abortSignal);

          for (let resultIndex = 0; resultIndex < readonlyCalls.length; resultIndex += 1) {
            const readonlyCall = readonlyCalls[resultIndex];
            const result = results[resultIndex];
            recordRegion.push(createToolCallTranscriptRecord(readonlyCall), createToolResultTranscriptRecord(result));
            callbacks.onToolResult?.(result);
          }
          continue;
        }

        // Worker 候选调用在屏障之后先做异步预检，再决定并发或串行执行方式。
        if (isWorkerCandidate(toolCall, state)) {
          const workerCalls: ToolCall[] = [];
          while (toolIndex < toolCalls.length && isWorkerCandidate(toolCalls[toolIndex], state)) {
            workerCalls.push(toolCalls[toolIndex]);
            toolIndex += 1;
          }

          for (const workerCall of workerCalls) {
            callbacks.onToolCall?.(workerCall);
          }
          const results = await executeWorkersConcurrently(workerCalls, state, callbacks);
          throwIfAborted(abortSignal);

          for (let resultIndex = 0; resultIndex < workerCalls.length; resultIndex += 1) {
            recordRegion.push(
              createToolCallTranscriptRecord(workerCalls[resultIndex]),
              createToolResultTranscriptRecord(results[resultIndex])
            );
            callbacks.onToolResult?.(results[resultIndex]);
          }
          continue;
        }

        callbacks.onToolCall?.(toolCall);
        const callRecord = createToolCallTranscriptRecord(toolCall);
        const commitMode = state.registry.getHandler(toolCall.toolName)?.transcriptCommitMode || 'call_before_execute';
        if (commitMode === 'call_before_execute') {
          recordRegion.push(callRecord);
        }
        state.observation.toolStarted({scope: state.observationScope, call: toolCall});

        const result = await executeToolCall(toolCall, state, callbacks);
        throwIfAborted(abortSignal);
        const resultRecord = createToolResultTranscriptRecord(result);
        if (commitMode === 'pair_after_execute') {
          recordRegion.push(callRecord, resultRecord);
        } else {
          recordRegion.push(resultRecord);
        }
        callbacks.onToolResult?.(result);
        state.observation.toolCompleted({scope: state.observationScope, result});
        toolIndex += 1;
      }

      throwIfAborted(abortSignal);
    }
  };

  return runAgentLoop;
}

export {createAgentLoopRuntime};
