import {isAbortError} from '../types/agent';
import {createToolApprovalResolver} from './tool-approval/resolver';

import type {AgentCallbacks, AgentToolPolicy, ReasoningEffort, RunAgent, ToolApprovalDecision} from '../types/agent';
import type {SandboxModeOverride} from '../sandbox/types';
import type {AssistantTurnScope, Observation} from '../observation/observation';
import type {ToolApprovalRequest, ToolCall, ToolResultAttachment} from '../types/tool';
import type {SubagentTranscriptRecord, TranscriptRecord, UserTranscriptMetadata} from '../types/transcript';
import type {AppContext} from './state/app-context';
import type {SessionTitleGenerator} from './session-title-generator';
import type {ToolApprovalPrompt} from './ui-controller/tool-approval-prompt';
import type {ToolApprovalReviewer} from './tool-approval/resolver';
import type {UserQuestionPrompt} from './ui-controller/user-question-prompt';
import type {TransientNotice} from '../types/notice';

type AssistantTurnRunnerInput = {
  appContext: AppContext;
  runAgent: RunAgent;
  toolApproval: ToolApprovalPrompt;
  userQuestion: UserQuestionPrompt;
  userText: string;
  userRequestText: string; // 展开前的用户原始输入，不能退化为 provider-facing 展开文本。
  displayText?: string;
  metadata?: UserTranscriptMetadata;
  modelProfileIdOverride?: string;
  reasoningEffortOverride?: ReasoningEffort;
  toolPolicy?: AgentToolPolicy; // workflow 为本轮声明的运行级工具策略。
  sandboxModeOverride?: SandboxModeOverride; // workflow 为本轮声明的运行级沙箱收紧。
  attachments?: ToolResultAttachment[];
  observation: Observation;
  observationScope: AssistantTurnScope;
  renderRecords: (records: TranscriptRecord[]) => void;
  render: (finalizeRecord?: Extract<TranscriptRecord, {role: 'assistant' | 'reasoning_summary'}>) => void;
  notifyNotice: (notice: TransientNotice) => void; // 瞬时反馈出口；provider 重试等一次性状态不进 transcript。
  toolApprovalReviewer?: ToolApprovalReviewer; // 仅交互式 auto 审批使用的独立模型判断器。
  sessionTitleGenerator?: SessionTitleGenerator; // 会话标题生成器；未提供时完全不发起标题请求。
};

/**
 * 驱动一次普通 assistant turn，把 agent callback 翻译为 app 状态变化和 transcript 追加。
 * 调用方负责提交前路由；本模块只处理 user record 之后的模型响应生命周期。
 */
/** 一轮主会话工作的收尾结论；用于给非活动标签发一次跨标签反馈。 */
type AssistantTurnOutcome = 'completed' | 'failed' | 'interrupted';

async function runAssistantTurn(input: AssistantTurnRunnerInput): Promise<AssistantTurnOutcome> {
  const {
    appContext,
    runAgent,
    toolApproval,
    userQuestion,
    userText,
    userRequestText,
    displayText,
    metadata,
    modelProfileIdOverride,
    reasoningEffortOverride,
    toolPolicy,
    sandboxModeOverride,
    attachments,
    observation,
    observationScope: initialObservationScope,
    renderRecords,
    render,
    notifyNotice
  } = input;
  appContext.beginChangeCheckpoint();
  let interactionMode = metadata?.interactionMode ?? appContext.getInteractionMode();
  let observationScope = {...initialObservationScope, interactionMode};
  const userConfigSnapshot = appContext.captureUserConfigSnapshot();
  const toolApprovalSettings = appContext.getToolApprovalSettings(userConfigSnapshot);
  const userRecord = appContext.beginUserTurn(userText, {
    displayText,
    metadata: {...metadata, interactionMode},
    attachments
  });
  // thinking 和 streaming 都只进入 pending preview，完成或 partial 失败后才正式追加 assistant block。
  const messagePolicy = userConfigSnapshot.getAppSettings().activeTurnMessagePolicy ?? 'pending';
  const turn = appContext.beginAssistantTurn(modelProfileIdOverride, reasoningEffortOverride, messagePolicy);
  const steeringInput = messagePolicy === 'steer' ? appContext.pendingMessageContext.createSteeringInputPort(turn.id) : undefined;
  const cancelPromptsOnAbort = () => {
    // 父 turn 结束时一次结算当前与排队请求，避免过期来源在下一轮重新打开 surface。
    userQuestion.cancelAllRequests('User question was interrupted because the assistant turn ended.');
    toolApproval.cancelAllPending();
  };
  turn.abortSignal.addEventListener('abort', cancelPromptsOnAbort, {once: true});
  const turnUserRecordIndex = turn.userRecordIndex;
  const isCurrentTurn = () => appContext.turnContext.isCurrentAssistantTurn(turn);
  startSessionTitleGeneration(input, appContext, userRecord, turnUserRecordIndex, userConfigSnapshot);
  /** 只有创建人工审批 surface 时才发布交互式审批事实。 */
  async function requestManualApproval(call: ToolCall, request?: ToolApprovalRequest): Promise<ToolApprovalDecision> {
    const pendingDecision = toolApproval.requestManual(call, request);
    observation.manualApprovalRequested({scope: observationScope, call, request});
    const decision = await pendingDecision;
    observation.manualApprovalCompleted({scope: observationScope, call, decision, request});
    return decision;
  }
  const toolApprovalResolver = createToolApprovalResolver({
    abortSignal: turn.abortSignal,
    currentUserRequest: userRequestText,
    cwd: () => appContext.getCurrentCwd(),
    observation,
    getRecords: () => appContext.transcriptContext.getCompleteRecords(),
    interactionMode: () => interactionMode,
    isCurrentTurn,
    reviewer: input.toolApprovalReviewer,
    settings: toolApprovalSettings,
    turnUserRecordIndex,
    userConfigSnapshot,
    toolApproval: {
      getCachedDecision: (call) => toolApproval.getCachedDecision(call),
      requestManual: requestManualApproval
    }
  });
  appContext.turnContext.startSpinner('thinking');
  renderRecords([userRecord]);
  const activeStatusLineModel = appContext.turnContext.getActiveStatusLineModelState();
  const hasSkillOverride = Boolean(activeStatusLineModel?.skillOverride);

  if (activeStatusLineModel && hasSkillOverride) {
    const effortText = activeStatusLineModel.reasoningEffort ? `，effort ${activeStatusLineModel.reasoningEffort}` : '';
    renderRecords([appContext.transcriptContext.appendRecord({
      role: 'local_notice',
      text: `当前 skill 本轮使用 ${activeStatusLineModel.modelLabel}${effortText}。`
    })]);
  }
  observation.assistantTurnStarted({scope: observationScope, userText, recordCount: appContext.transcriptContext.getRecordCount()});

  // 默认按「被打断」收尾：只有真的走到完成或失败分支才改写，被新 turn 取代的旧 run 因此不会被报成完成。
  let outcome: AssistantTurnOutcome = 'interrupted';

  try {
    const session = appContext.getAgentSession({modelProfileIdOverride, reasoningEffortOverride}, userConfigSnapshot, toolPolicy);
    const generation = appContext.transcriptContext.getSessionGeneration();
    await runAgent({
      ...session,
      interactionMode,
      ...(toolPolicy ? {toolPolicy} : {}),
      ...(sandboxModeOverride ? {sandboxModeOverride} : {}),
      abortSignal: turn.abortSignal,
      ...(steeringInput ? {steeringInput} : {})
    }, {
      changeRecorder: appContext.changeHistoryContext.createRecorder(),
      onUserMessage(record) {
        if (!isCurrentTurn()) return;
        interactionMode = record.metadata?.interactionMode ?? interactionMode;
        observationScope = {...observationScope, interactionMode};
        // runtime 在工具配对完成后同步领取；此处只追加同一记录，不 beginUserTurn 或释放 response lock。
        renderRecords([appContext.transcriptContext.appendRecord(record)]);
        appContext.turnContext.startSpinner('thinking');
        render();
      },
      /** 冻结预览直到 SDK 收尾后唯一提交；期间整轮 Esc 仍能保存草稿，渲染不丢弃已显示的稳定前缀。 */
      onRequestPreempted() {
        if (!isCurrentTurn()) return;
        render();
      },
      onModelResolved(model) {
        if (!isCurrentTurn()) {
          return;
        }

        appContext.turnContext.setActiveStatusLineModelState(turn, {
          modelLabel: model.model,
          ...(model.reasoningEffort ? {reasoningEffort: model.reasoningEffort} : {}),
          ...(hasSkillOverride ? {skillOverride: true} : {})
        });
        render();
      },
      onThinking() {
        if (!isCurrentTurn()) {
          return;
        }

        if (!appContext.turnContext.getWorking()) {
          appContext.turnContext.startSpinner('thinking');
        }
        render();
      },
      onCompacted(compaction) {
        if (!isCurrentTurn()) {
          return;
        }

        render();
        renderRecords([appContext.transcriptContext.applyCompaction(compaction)]);
      },
      onProviderRetry(retry) {
        if (!isCurrentTurn()) {
          return;
        }

        // 重试是本轮内的瞬时状态：只提示、不落盘，避免污染会话历史与压缩边界。
        notifyNotice({level: 'warning', text: retry.message});
      },
      /** 旧回合或已换出的会话即使迟到返回，也不能覆盖当前会话的实测基线。 */
      onUsageAnchor(anchor) {
        if (isCurrentTurn() && generation === appContext.transcriptContext.getSessionGeneration()) {
          appContext.transcriptContext.setUsageAnchor(anchor);
        }
      },
      onContextUsage(usage) {
        if (!isCurrentTurn()) {
          return;
        }

        appContext.setContextUsage(usage);
        render();
      },
      onToken(_char: string, draft: string) {
        if (!isCurrentTurn()) {
          return;
        }

        const startsAssistant = appContext.turnContext.streamingDraft === '';
        if (!appContext.turnContext.getWorking()) {
          appContext.turnContext.startSpinner('working');
        }
        // 首个正文 token 到达时立即交给 renderer，使 reasoning 尾行先于正文进入终端历史区。
        appContext.turnContext.setStreamingPending(draft);
        if (startsAssistant) {
          render();
        }
      },
      /** 正文、reasoning 与工具参数分片共用同一入口，只累积速率窗口，不改变可见草稿。 */
      onStreamDelta(text: string) {
        if (!isCurrentTurn()) {
          return;
        }

        appContext.turnContext.recordStreamDelta(text);
      },
      onReasoningUpdate(update) {
        if (!isCurrentTurn()) {
          return;
        }

        if (!appContext.turnContext.getWorking()) {
          appContext.turnContext.startSpinner('working');
        }

        if (update.kind === 'draft') {
          // 空 draft 表示执行器正在重试：必须丢弃上一 attempt 的预览，不能当作新的可见推理。
          if (update.text === '') {
            appContext.turnContext.clearReasoningStreamingPending();
            render();
            return;
          }

          appContext.turnContext.setReasoningStreamingPending(update.text);
          return;
        }

        const reasoning = appContext.turnContext.finalizeReasoning(update.text);
        if (reasoning) {
          render(reasoning);
        }
      },
      onProviderRecords(records: TranscriptRecord[]) {
        if (!isCurrentTurn() || records.length === 0) {
          return;
        }

        renderRecords(appContext.transcriptContext.appendRecords(records));
      },
      /** 将完整或引导中止的正文保存为普通记录；renderer 只补稳定前缀之外的尾部，不释放响应锁。 */
      onAssistantSegment(segmentText: string) {
        if (!isCurrentTurn()) {
          return;
        }

        const segment = appContext.turnContext.finalizeAssistantSegment(segmentText);
        if (segment) {
          render(segment);
        }
      },
      onToolCall(call) {
        if (!isCurrentTurn()) {
          return;
        }

        if (!appContext.turnContext.getWorking()) {
          appContext.turnContext.startSpinner('working');
        }
        appContext.turnContext.setToolCallPending(call);
        render();
      },
      onToolApprovalRequest(call, request) {
        if (!isCurrentTurn() || request?.origin && !appContext.subagentRunContext.isCurrentRun(request.origin.runId)) {
          return {kind: 'deny', message: 'Tool execution was interrupted.'};
        }
        return toolApprovalResolver.request(call, request);
      },
      onUserQuestionRequest(call, request) {
        if (!isCurrentTurn()) {
          return {
            callId: call.callId,
            toolName: call.toolName,
            ok: false,
            text: 'User question was interrupted.'
          };
        }

        return userQuestion.request(call, request);
      },
      async onSubagentUserQuestionRequest(runMetadata, call, request) {
        if (!isCurrentTurn() || !appContext.subagentRunContext.isCurrentRun(runMetadata.runId)) {
          return {
            callId: call.callId,
            toolName: call.toolName,
            ok: false,
            details: {kind: 'generic'},
            text: 'User question was interrupted.'
          };
        }

        const result = await userQuestion.request(call, request, {
          agentName: runMetadata.agentName
        });
        if (!isCurrentTurn() || !appContext.subagentRunContext.isCurrentRun(runMetadata.runId)) {
          return {
            callId: call.callId,
            toolName: call.toolName,
            ok: false,
            details: {kind: 'generic'},
            text: 'User question was interrupted.'
          };
        }
        return result;
      },
      onToolResult(result) {
        if (!isCurrentTurn()) {
          return;
        }

        renderRecords(appContext.transcriptContext.appendRecords(appContext.turnContext.appendPendingToolResult(result)));
      },
      onSubagentRecords(records: SubagentTranscriptRecord[]) {
        if (!isCurrentTurn() || records.length === 0 || !appContext.subagentRunContext.acceptRecords(records)) {
          return;
        }

        renderRecords(appContext.transcriptContext.appendRecords(records));
      },
      onSubagentActivity(activity) {
        if (!isCurrentTurn() || !appContext.subagentRunContext.updateActivity(activity)) {
          return;
        }
        // 高频 token 只更新草稿；统一由常驻 timer 读取最新状态并刷新 footer。
      },
      onTodoStateChange(todoState) {
        if (!isCurrentTurn()) {
          return;
        }

        appContext.transcriptContext.updateTodoState(todoState);
      },
      onComplete(finalText: string) {
        if (!isCurrentTurn()) {
          return;
        }

        outcome = 'completed';
        appContext.turnContext.stopSpinner();
        const assistant = appContext.turnContext.finishAssistantTurn(finalText);

        if (assistant) {
          render(assistant);
        } else {
          render();
        }
        observation.assistantTurnCompleted({scope: observationScope, finalText});
      }
    } as AgentCallbacks);

  } catch (error: unknown) {
    if (!isCurrentTurn()) {
      return outcome;
    }

    appContext.turnContext.stopSpinner();
    const reasoning = appContext.turnContext.finalizeReasoning();
    if (reasoning) {
      render(reasoning);
    }
    const partial = appContext.turnContext.finalizeAssistantSegment(appContext.turnContext.streamingDraft);

    if (partial) {
      render(partial);
    }

    if (isAbortError(error) || turn.abortSignal.aborted) {
      outcome = 'interrupted';
      renderRecords([appContext.turnContext.cancelAssistantTurn()]);
      observation.assistantTurnCancelled({scope: observationScope});
    } else {
      outcome = 'failed';
      renderRecords([appContext.turnContext.failAssistantTurn(error)]);
      observation.assistantTurnFailed({scope: observationScope, error});
    }
  } finally {
    appContext.pendingMessageContext.finishTurn(turn.id);
    turn.abortSignal.removeEventListener('abort', cancelPromptsOnAbort);
    const wasCurrentTurn = isCurrentTurn();

    if (wasCurrentTurn) {
      // turn 退出时清算当前与排队请求，保证过期来源不会影响下一轮运行。
      userQuestion.cancelAllRequests('User question was interrupted because the assistant turn ended.');
      toolApproval.cancelAllPending();
      appContext.subagentRunContext.clear();
      appContext.finalizeChangeCheckpoint();
    }
    appContext.turnContext.clearAssistantTurnIfCurrent(turn);

    if (wasCurrentTurn) {
      // 恢复 session 状态只消费 Context 当前已安装 revision；磁盘刷新由 watcher 或显式写入负责。
      appContext.applyModelConfigSnapshot(appContext.captureUserConfigSnapshot());
      render();
    }
  }

  return outcome;
}

/**
 * 在会话创建后的首条用户记录上触发一次标题生成。
 * 生成是 fire-and-forget：不 await、不进入 pending state、失败静默，且迟到结果按 session id 隔离。
 */
function startSessionTitleGeneration(
  input: AssistantTurnRunnerInput,
  appContext: AppContext,
  userRecord: TranscriptRecord,
  turnUserRecordIndex: number,
  userConfigSnapshot: ReturnType<AppContext['captureUserConfigSnapshot']>
): void {
  const generator = input.sessionTitleGenerator;

  if (!generator || turnUserRecordIndex !== 0 || userRecord.role !== 'user') {
    return;
  }

  const message = String(userRecord.displayText || userRecord.text || '').trim();
  const sessionId = appContext.transcriptContext.getCurrentSessionId();

  if (message === '' || !sessionId) {
    return;
  }

  // 关闭生成时不进入等待态，直接沿用派生标题，避免多一次未命名闪烁。
  if (userConfigSnapshot.getAppSettings().titleGenerationEnabled === false) {
    return;
  }

  appContext.transcriptContext.beginSessionTitleGeneration();

  void generator({firstUserMessage: message, userConfigSnapshot})
    .then((title) => {
      // 会话可能在请求期间被 /resume、/fork 或 /clear 替换，迟到结果不得写入新会话。
      if (appContext.transcriptContext.getCurrentSessionId() !== sessionId) {
        return;
      }

      if (title) {
        appContext.transcriptContext.applySessionTitle(title);
      } else {
        // 生成失败或返回空结果时才回落到派生标题。
        appContext.transcriptContext.settleSessionTitle();
      }

      // 标题可能晚于 turn 结束返回，必须主动重绘，否则状态栏要等到下次交互才更新。
      input.render();
    })
    .catch(() => {
      if (appContext.transcriptContext.getCurrentSessionId() === sessionId) {
        appContext.transcriptContext.settleSessionTitle();
        input.render();
      }
    });
}

export {
  runAssistantTurn
};

export type {AssistantTurnOutcome};
