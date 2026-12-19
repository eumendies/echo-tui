import {createUsageCwdHash} from '../../persistence/usage-store';
import {USE_SKILL_TOOL_NAME} from '../../tools/use-skill-tool-handler';
import {createScopedSkillRegistry} from '../../skills/skill-snapshot';
import {
  ASK_USER_QUESTIONS_TOOL_NAME
} from '../../tools/ask-user-questions-tool-handler';
import {createToolExecutor} from '../../tools/tool-executor';
import {classifyReadonlyToolCall, classifySubagentToolCall, classifyToolCallRisk} from '../../tools/tool-risk-classifier';
import {createToolCallTranscriptRecord, createToolResultTranscriptRecord} from '../../tools/tool-transcript-record';
import {executeTodoToolCall, isTodoToolName} from '../../tools/todo-tool-handler';
import {throwIfAborted} from '../../types/agent';
import {prepareAgent} from '../agent-setup';
import {createWorkspacePromptSection} from '../subagent/workspace/workspace-note';
import {normalizeError} from '../agent-errors';
import {resolveRuntimeMaterials} from '../context/provider-request-prefix';
import {createCompactionNoticeRecord, runCompaction} from '../context/context-compaction';
import {
  assembleProviderRecords,
  buildProviderProjection,
  createRejectedToolResult,
  createRejectedToolResultFromDecision,
  executeUserQuestionToolCall,
  hasRecordableProviderUsage,
  isToolExecutionAllowed
} from './shared';
import {disabledObservation} from '../../observation/observation';

import type {TokenUsageAnchor} from '../context/context-compaction';
import type {AgentTurnCallbacks, LlmConfig, ProviderAgent, ProviderRetry, ProviderUsage, ToolApprovalDecision} from '../../types/agent';
import type {SkillCatalogEntry} from '../../types/skill';
import type {SkillCatalogPromptProjection} from '../../skills/skill-catalog-prompt';
import type {ToolCall, ToolDefinition, ToolExecutionResult, ToolExecutor, ToolRegistry} from '../../types/tool';
import type {CompactionState, TodoState, TranscriptRecord} from '../../types/transcript';
import type {UsageStore} from '../../types/usage';
import type {InheritedAgentRunContext, RunSubagentAgent, SubagentLoopCallbacks, SubagentLoopInput} from './types';
import type {SubagentDefinition} from '../subagent/definition';
import type {McpManager} from '../../mcp/manager';
import type {AgentRunScope, Observation, ProviderObservationConfig} from '../../observation/observation';

type SubagentLoopRunState = {
  agent: ProviderAgent; // 已绑定子 Agent裁剪工具目录的 provider adapter。
  contextWindow: number; // 子运行压缩和上下文估算使用的模型窗口。
  execCwd: string; // 本子运行的实际执行目录；与工具相对路径、Bash cwd 和审批展示同源。
  sessionId?: string; // 父会话稳定身份；子运行继承它以保持 provider 缓存亲和。
  executor: ToolExecutor; // 只解析子 registry中真实存在 handler的执行器。
  model: string; // 子运行固定的 provider模型名。
  observation: Observation; // 单一旁路观察边界。
  observationProvider: ProviderObservationConfig; // 从完整配置显式挑选的非敏感 provider 诊断事实。
  observationScope: AgentRunScope; // 当前子运行复用的语义 scope。
  providerType: LlmConfig['agentType']; // usage记录使用的 provider协议类型。
  providerId?: string; // 当前解析配置的非敏感 provider 标识；写 usage 时保留归因。
  reasoningEffort?: LlmConfig['reasoningEffort']; // 子运行固定的推理强度。
  registry: ToolRegistry; // 子 provider schema与执行器共用的裁剪目录。
  skillCatalog: SkillCatalogEntry[]; // 子 scope 内一次投影后的有界 skill 目录。
  skillCatalogTokens: number; // 子 skill 目录投影的估算 token数。
  skillCatalogProjection: Pick<SkillCatalogPromptProjection, 'budgetTokens' | 'mode' | 'originalTokens'>; // 子运行自身窗口的预算诊断事实。
  todoState: TodoState | undefined; // general 子 Agent 独立维护的待办状态；readonly 子 Agent 始终为空。
  toolDefinitions: ToolDefinition[]; // 真正发送给子 provider的工具 schema。
  sandboxNote: string | null; // 配置档位下的沙箱基线说明;进入 system prompt,不随父运行级收紧变化。
  sandboxOverrideNote: string | null; // 继承的收紧与基线不同时的真实边界;进入 runtime context suffix。
  readonlyMcpToolNames?: ReadonlySet<string>; // 子运行启动时固定的 MCP 只读工具名称集合；定义未声明 MCP 可见性时缺省。
  readonlyBashSandboxed: boolean; // 只读父运行且 bash 沙箱实际生效;true 时子 bash 豁免文本白名单与审批。
  planBashSandboxed: boolean; // plan 父运行(default 工具策略)且继承的沙箱收紧实际生效;true 时 general Worker bash 由内核边界兜底。
};

/**
 * 执行子 Agent内部工具；定义策略决定Todo/提问、风险分类、审批和headless边界。
 * 父 run 为 readonly 时,只读子代理改用 fail-closed 分类:未知 Bash 直接拒绝,不进入人工审批。
 */
async function executeSubagentToolCall(toolCall: ToolCall, input: SubagentLoopInput, state: SubagentLoopRunState, callbacks: SubagentLoopCallbacks, definition: SubagentDefinition): Promise<ToolExecutionResult> {
  throwIfAborted(input.abortSignal);
  const generalPurpose = definition.executionPolicy === 'general_purpose';

  // provider 输出不可信；仅定义白名单映射后真实存在的 handler 可以进入特殊分支或执行器。
  if (!state.registry.getHandler(toolCall.toolName)) {
    return createRejectedToolResult(toolCall, `Unknown tool: ${toolCall.toolName}`);
  }

  if (generalPurpose && isTodoToolName(toolCall.toolName)) {
    const todoResult = executeTodoToolCall(toolCall, state.todoState);
    if (todoResult.ok) {
      state.todoState = todoResult.todoState;
    }
    return todoResult.result;
  }

  if (generalPurpose && toolCall.toolName === ASK_USER_QUESTIONS_TOOL_NAME) {
    return executeUserQuestionToolCall(toolCall, {
      abortSignal: input.abortSignal,
      executionMode: input.executionMode,
      onRequest: (call, request) => state.observation.userQuestionRequested({scope: state.observationScope, call, request}),
      onResponse: (call, result) => state.observation.userQuestionCompleted({scope: state.observationScope, call, result}),
      onWaiting: callbacks.onWaitingQuestion,
      request: callbacks.onUserQuestionRequest
    });
  }

  const assessment = generalPurpose
    ? classifyToolCallRisk(toolCall, input.interactionMode, state.readonlyMcpToolNames, state.planBashSandboxed)
    : input.toolPolicy === 'readonly'
      ? classifyReadonlyToolCall(toolCall, undefined, state.readonlyBashSandboxed)
      : classifySubagentToolCall(toolCall, input.metadata);
  state.observation.toolRiskAssessed({scope: state.observationScope, call: toolCall, assessment});

  if (assessment.risk === 'rejected') {
    return createRejectedToolResult(toolCall, assessment.message);
  }
  if (assessment.risk === 'approval_required') {
    const approval = {
      ...(assessment.approval || {}),
      origin: {
        kind: 'subagent' as const,
        agentName: input.metadata.agentName,
        cwd: state.execCwd,
        runId: input.metadata.runId,
        task: input.task
      }
    };
    callbacks.onWaitingApproval?.(toolCall);
    let decision: ToolApprovalDecision;

    if (input.executionMode.kind === 'headless') {
      state.observation.toolApprovalRequested({scope: state.observationScope, call: toolCall, approval});
      decision = generalPurpose && input.executionMode.approvalPolicy === 'full-access'
        ? {kind: 'allow_once'}
        : {
            kind: 'deny',
            message: generalPurpose
              ? `Tool execution requires approval in headless mode: ${toolCall.toolName}. Re-run with --full-access to allow it.`
              : `Tool execution requires interactive manual approval and is unavailable in headless mode: ${toolCall.toolName}.`
          };
    } else {
      decision = callbacks.onToolApprovalRequest
        ? await callbacks.onToolApprovalRequest(toolCall, approval)
        : {kind: 'deny'};
    }
    state.observation.toolApprovalResolved({
      scope: state.observationScope,
      call: toolCall,
      approval: {decision, emitLifecycleEvent: input.executionMode.kind === 'headless', required: true}
    });

    throwIfAborted(input.abortSignal);
    if (!isToolExecutionAllowed(decision.kind)) {
      return createRejectedToolResultFromDecision(toolCall, decision);
    }
  } else {
    state.observation.toolApprovalResolved({
      scope: state.observationScope,
      call: toolCall,
      approval: {emitLifecycleEvent: false, required: false}
    });
  }

  const result = await state.executor.execute(toolCall, {
    abortSignal: input.abortSignal,
    changeRecorder: callbacks.changeRecorder
  });
  throwIfAborted(input.abortSignal);
  return result;
}

/**
 * 创建定义绑定的 subagent loop runtime；每个实例只运行隔离任务，不接收主 session或完整主 callbacks。
 */
function createSubagentLoopRuntime(projectCwd: string, inheritedContext: InheritedAgentRunContext, definition: SubagentDefinition, observation: Observation = disabledObservation, usageStore?: UsageStore, mcpManager?: McpManager): RunSubagentAgent {
  // usage 永远归入父项目身份：worktree 是临时执行目录，不能因此拆出独立账本。
  const cwdHash = createUsageCwdHash(projectCwd);

  const runSubagentLoop: RunSubagentAgent = async function runSubagentLoop(input, callbacks = {}): Promise<string> {
    throwIfAborted(input.abortSignal);
    // 工具相对路径、Bash cwd 与运行环境提示使用系统决定的执行目录；缺省回退父项目目录。
    const cwd = input.workspace?.execCwd ?? projectCwd;
    // 工作区边界说明在一次子运行内固定：它描述系统已核验的目录与基线，不随请求变化。
    const workspaceNote = input.workspace ? createWorkspacePromptSection(input.workspace) : undefined;
    let state: SubagentLoopRunState;

    try {
      // 端口已预解析时直接复用，保证窗口展示与实际请求使用同一份解析结果。
      const resolvedConfig = input.resolvedLlmConfig ?? resolveSubagentLlmConfig(input, definition);
      // 定义不含 use_skill 时 effective Skill 集合强制为空；否则按三态 allowlist 从父快照派生 scope。
      const exposesUseSkill = definition.localToolNames.includes(USE_SKILL_TOOL_NAME);
      const scopedSkillRegistry = createScopedSkillRegistry(inheritedContext.skillSnapshot, exposesUseSkill ? definition.skillNames : []);
      const {agent, config, registry} = prepareAgent({
        allowedToolNames: new Set(definition.localToolNames),
        config: resolvedConfig,
        cwd,
        executionMode: input.executionMode,
        // 受管 worktree Worker 的只读 Git 检查不应依赖私有 index 刷新；
        // 可写根固定为完整 worktree，而不是映射后的执行子目录。
        ...(input.workspace ? {gitOptionalLocks: true, sandboxWorkspaceRoot: input.workspace.workspaceRoot} : {}),
        // 受管 worktree 的原生编辑必须留在自己的根内；主 Agent 全盘可用路径语义不受影响。
        ...(input.workspace ? {workspaceScopeRoot: input.workspace.workspaceRoot} : {}),
        ...(input.sandboxModeOverride ? {sandboxModeOverride: input.sandboxModeOverride} : {}),
        // 资源读取与 MCP tools 分离:manager 决定资源工具是否可用,includeMcpTools 只控制 tools 合并。
        ...(mcpManager ? {includeMcpTools: definition.includeMcpTools, mcpManager} : {}),
        ...(input.sessionId ? {sessionId: input.sessionId} : {}),
        skillRegistry: scopedSkillRegistry
      });
      // 子运行在最终模型解析后按自身配置解析一次运行派生材料，全部 continuation 复用。
      const runtimeMaterials = resolveRuntimeMaterials({
        config,
        executionMode: input.executionMode,
        registry,
        ...(input.sandboxModeOverride ? {sandboxModeOverride: input.sandboxModeOverride} : {}),
        skillCatalogContextRatio: inheritedContext.skillCatalogContextRatio
      });
      // 复用同上一次 materials 解析的沙箱判定，避免子运行重复探测 provider。
      const bashSandboxEffective = runtimeMaterials.sandboxReadonlyEffective;
      // MCP 只读集合与本次 registry 同源:定义未声明 MCP 可见性时缺省,审批判定保持保守。
      const readonlyMcpToolNames = definition.includeMcpTools && mcpManager ? mcpManager.listReadonlyToolNames() : undefined;
      state = {
        agent,
        contextWindow: runtimeMaterials.contextWindow,
        execCwd: cwd,
        ...(input.sessionId ? {sessionId: input.sessionId} : {}),
        executor: createToolExecutor(registry),
        model: config.model,
        observation,
        observationProvider: {
          agentType: config.agentType,
          ...(config.baseURL ? {baseURL: config.baseURL} : {}),
          ...(typeof config.contextWindow === 'number' ? {contextWindow: config.contextWindow} : {}),
          model: config.model,
          ...(config.reasoningEffort ? {reasoningEffort: config.reasoningEffort} : {}),
          ...(config.reasoningSummary ? {reasoningSummary: config.reasoningSummary} : {})
        },
        observationScope: {
          conversationKind: 'subagent',
          cwd,
          interactionMode: input.interactionMode,
          subagent: input.metadata
        },
        providerType: config.agentType,
        ...(config.providerId ? {providerId: config.providerId} : {}),
        reasoningEffort: config.reasoningEffort,
        registry,
        skillCatalog: runtimeMaterials.skillCatalog,
        skillCatalogTokens: runtimeMaterials.skillCatalogTokens,
        skillCatalogProjection: runtimeMaterials.skillCatalogProjection,
        todoState: undefined,
        toolDefinitions: registry.listDefinitions(),
        ...(readonlyMcpToolNames ? {readonlyMcpToolNames} : {}),
        readonlyBashSandboxed: input.toolPolicy === 'readonly' && bashSandboxEffective,
        // Worker 继承的是父运行同一份收紧与 interaction mode,分层事实按同样的组合重算,保证与主 Agent 一致。
        planBashSandboxed: (input.toolPolicy ?? 'default') === 'default' && input.interactionMode === 'plan' && bashSandboxEffective,
        sandboxNote: runtimeMaterials.sandboxNote ?? null,
        sandboxOverrideNote: runtimeMaterials.sandboxOverrideNote ?? null
      };
    } catch (error: unknown) {
      throw normalizeError(error, '无法加载子 Agent LLM 配置');
    }

    const recordRegion: TranscriptRecord[] = [{role: 'user', text: input.task}];
    let baseRecordIndex = 0;
    let compactionState: CompactionState | undefined;
    let usageAnchor: TokenUsageAnchor | null = null;
    callbacks.onThinking?.();

    function requestProjection() {
      return buildProviderProjection({
        agentInstructions: inheritedContext.agentInstructions,
        basePrompt: inheritedContext.basePrompt,
        compaction: compactionState,
        cwd,
        memoryPrompts: inheritedContext.memoryPrompt.sections,
        rolePrompt: definition.prompt,
        sandboxNote: state.sandboxNote ?? undefined,
        sandboxOverrideNote: state.sandboxOverrideNote ?? undefined,
        skillCatalog: state.skillCatalog,
        todoState: state.todoState,
        ...(workspaceNote ? {workspaceNote} : {})
      });
    }

    /**
     * 子运行独立维护完整历史起点与活跃记录区，采纳摘要后释放前缀，不向主 transcript提交 compaction notice。
     * 摘要请求复用子运行冻结的材料与父记忆投影构造前导，并携带父会话身份以复用缓存路由。
     */
    async function maybeCompact() {
      throwIfAborted(input.abortSignal);
      const projection = requestProjection();
      const result = await runCompaction({
        toolDefinitions: state.toolDefinitions,
        records: recordRegion,
        baseRecordIndex,
        compaction: compactionState,
        anchor: usageAnchor,
        contextWindow: state.contextWindow,
        thresholdRatio: input.configSnapshot.getAppSettings().compactionThresholdRatio,
        force: false,
        agent: state.agent,
        promptPrefix: projection.promptPrefix,
        suffixTokens: projection.suffixTokens,
        ...(state.sessionId ? {sessionId: state.sessionId} : {}),
        abortSignal: input.abortSignal
      });
      throwIfAborted(input.abortSignal);

      state.observation.compactionDecided({scope: state.observationScope, decision: result.decision, result: result.reason});
      if (hasRecordableProviderUsage(result.usage, result.usageInputTokens)) {
        state.observation.providerUsage({scope: state.observationScope, usage: result.usage, usageInputTokens: result.usageInputTokens});
      }
      recordProviderUsage(result.usage, result.usageInputTokens);

      if (!result.didCompact || !result.compaction) {
        return projection;
      }

      compactionState = result.compaction;
      recordRegion.splice(0, compactionState.activeStartIndex - baseRecordIndex);
      baseRecordIndex = compactionState.activeStartIndex;
      usageAnchor = null;
      recordRegion.push(createCompactionNoticeRecord(compactionState));
      state.observation.compactionCompleted({scope: state.observationScope, compaction: compactionState});
      return requestProjection();
    }

    function commitProviderRetry(retry: ProviderRetry): void {
      // 子 Agent 没有独立通知出口，也不把过程记录发布给父 transcript；这条 notice 只参与本运行
      // 自己的上下文与压缩账（provider 转换器会过滤它），因此保持现状而不是跟随主运行改成瞬时通知。
      recordRegion.push({role: 'local_notice', text: retry.message});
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

    while (true) {
      const projection = await maybeCompact();
      throwIfAborted(input.abortSignal);
      const activeStartIndex = compactionState ? compactionState.activeStartIndex : 0;
      const activeRecords = recordRegion.slice(activeStartIndex - baseRecordIndex);
      const memoryPrompt = inheritedContext.memoryPrompt;
      const measuredEndExclusive = baseRecordIndex + recordRegion.length;
      const providerRecords = assembleProviderRecords(projection.promptPrefix, activeRecords, projection.suffix);
      state.observation.providerRequestBuilt({
        scope: state.observationScope,
        request: {
          activeRecordCount: activeRecords.length,
          activeStartIndex,
          agentInstructionsCount: inheritedContext.agentInstructions.length,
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
        onToken: callbacks.onToken
      };
      const {draft, providerRecords: turnProviderRecords, toolCalls, usage, usageInputTokens} = await state.agent.runTurn(providerRecords, providerTurnCallbacks, {
        abortSignal: input.abortSignal,
        ...(state.sessionId ? {sessionId: state.sessionId} : {})
      });
      throwIfAborted(input.abortSignal);

      if (typeof usageInputTokens === 'number' && Number.isSafeInteger(usageInputTokens) && usageInputTokens > 0) {
        usageAnchor = {usageInputTokens, activeStartIndex, measuredEndExclusive, suffixTokens: projection.suffixTokens};
      }
      state.observation.providerUsage({scope: state.observationScope, usage, usageInputTokens});
      recordProviderUsage(usage, usageInputTokens);

      if (turnProviderRecords?.length) {
        recordRegion.push(...turnProviderRecords);
      }
      if (toolCalls.length === 0) {
        callbacks.onComplete?.(draft);
        return draft;
      }
      if (draft.trim() !== '') {
        callbacks.onAssistantSegment?.(draft);
        recordRegion.push({role: 'assistant', text: draft});
      }

      for (const toolCall of toolCalls) {
        throwIfAborted(input.abortSignal);
        callbacks.onToolCall?.(toolCall);
        recordRegion.push(createToolCallTranscriptRecord(toolCall));
        state.observation.toolStarted({scope: state.observationScope, call: toolCall});

        const result = await executeSubagentToolCall(toolCall, input, state, callbacks, definition);
        throwIfAborted(input.abortSignal);
        recordRegion.push(createToolResultTranscriptRecord(result));
        callbacks.onToolResult?.(result);
        state.observation.toolCompleted({scope: state.observationScope, result});
      }

      callbacks.onThinking?.();
    }
  };

  return runSubagentLoop;
}

/**
 * 在父 revision 内解析冻结定义的最终模型策略。
 * inherit 传递父覆盖，default 删除覆盖，固定枚举直接替换；显式 profile 始终严格解析。
 */
function resolveSubagentLlmConfig(input: SubagentLoopInput, definition: SubagentDefinition): LlmConfig {
  const modelProfileId = definition.modelProfileId || input.modelProfileId;
  const reasoningEffortOverride = definition.effortPolicy === 'inherit'
    ? input.reasoningEffortOverride
    : definition.effortPolicy === 'default'
      ? undefined
      : definition.effortPolicy;

  if (modelProfileId) {
    return input.configSnapshot.resolveLlmConfigStrict({
      modelProfileId,
      ...(reasoningEffortOverride !== undefined ? {reasoningEffortOverride} : {})
    });
  }
  return input.configSnapshot.resolveLlmConfig({
    ...(reasoningEffortOverride !== undefined ? {reasoningEffortOverride} : {})
  });
}

export {createSubagentLoopRuntime, resolveSubagentLlmConfig};
