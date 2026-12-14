import {redactSensitiveText} from '../../agent/agent-errors';

import type {PendingState, StatusLineModelState, WorkingState} from '../../types/render';
import {createInterruptedToolResultTranscriptRecord, createToolCallTranscriptRecord, createToolResultTranscriptRecord} from '../../tools/tool-transcript-record';
import {createShellRecord, formatShellCommandLine} from '../../tools/shell-transcript-record';
import {createOutputRateTracker} from './output-rate-tracker';

import type {OutputRateTracker} from './output-rate-tracker';

import type {ToolCall, ToolExecutionResult} from '../../types/tool';
import type {TranscriptRecord, UserTranscriptMetadata} from '../../types/transcript';
import type {ActiveTurnMessagePolicy} from '../../types/agent';
import type {BashCommandOutputEvent, BashCommandRunResult} from '../../tools/bash-command-runner';

type TranscriptTurnBridge = {
  appendRecord: <Record extends TranscriptRecord>(record: Record) => Record;
  appendRecords: (records: TranscriptRecord[]) => TranscriptRecord[];
  getRecordCount: () => number; // 包含已经逐出的历史，轮次起点不随驻留窗口移动。
};

type SpinnerKind = 'thinking' | 'working';

type ShellOutputDraft = {
  commandLine: string; // 运行期 echo 的完整命令行文本；与最终 shell record 首行同源。
  output: string; // 已到达的运行期合并输出原始文本。
};

type AssistantTurnHandle = {
  id: number;
  abortSignal: AbortSignal;
  userRecordIndex: number; // 本轮原始提问的全局记录下标，不随即时引导改变。
};

type ActiveAssistantTurn = {
  id: number; // 隔离本轮回调与下一轮运行的身份。
  userRecordIndex: number; // 与句柄共享同一起点，不持有可能被压缩逐出的记录。
  controller: AbortController; // Esc 使用的整轮取消，不用于引导抢占。
  statusLineModel?: StatusLineModelState; // 本轮已解析的模型展示快照。
  messagePolicy: ActiveTurnMessagePolicy; // 本轮固定的响应期间消息策略。
};

type InterruptAssistantTurnResult = {
  interrupted: boolean; // 当前 Esc 是否实际取消了一个有效 assistant turn。
  reasoningRecord?: Extract<TranscriptRecord, {role: 'reasoning_summary'}>; // 中断时由完整 reasoning 草稿落成的 partial summary。
  partialRecord?: Extract<TranscriptRecord, {role: 'assistant'}>; // 中断时由完整 assistant 草稿落成的 partial record。
  interruptedToolRecords?: TranscriptRecord[]; // 中断时按 provider 原始顺序补齐的相邻 tool call/result 对。
  noticeRecord?: TranscriptRecord; // 在 partial records 之后追加的本地中断提示。
};

const ASSISTANT_INTERRUPTED_NOTICE = '已中断模型回答';

/**
 * 管理响应锁、pending preview、spinner 时间锚点和 turn 生命周期。
 * spinner 帧由渲染层根据 elapsedMs 推算；共享 activity timer 由 app 组合根持有。
 * token 与 shell chunk 只累积 pending 状态，由 app 周期 tick 批量投影到 footer。
 */
class TurnContext {
  transcriptContext: TranscriptTurnBridge;
  responding: boolean;
  pendingKind: 'thinking' | 'reasoning_streaming' | 'streaming' | 'tool_calls' | 'shell_output' | null;
  streamingDraft: string;
  reasoningDraft: string;
  shellOutputDraft: ShellOutputDraft | null;
  pendingToolCalls: ToolCall[];
  thinkingStartedAt: number | null;
  workingStartedAt: number | null;
  activeAssistantTurn: ActiveAssistantTurn | null;
  nextAssistantTurnId: number;
  private outputRateTracker: OutputRateTracker;

  constructor(transcriptContext: TranscriptTurnBridge) {
    this.transcriptContext = transcriptContext;
    this.responding = false;
    this.pendingKind = null;
    this.streamingDraft = '';
    this.reasoningDraft = '';
    this.shellOutputDraft = null;
    this.pendingToolCalls = [];
    this.thinkingStartedAt = null;
    this.workingStartedAt = null;
    this.activeAssistantTurn = null;
    this.nextAssistantTurnId = 1;
    this.outputRateTracker = createOutputRateTracker();
  }

  /** 启动指定 spinner 阶段；周期重绘由 app 级共享 activity timer 驱动。 */
  startSpinner(kind: SpinnerKind): void {
    this.enterSpinnerState(kind);
  }

  /** 停止当前 spinner 计时，pending 等业务状态仍由对应生命周期方法清理。 */
  stopSpinner(): void {
    this.thinkingStartedAt = null;
    this.workingStartedAt = null;
  }

  /** 返回共享 activity timer 当前是否需要投影主会话活动。 */
  hasTimedActivity(): boolean {
    return this.thinkingStartedAt !== null || this.workingStartedAt !== null;
  }

  /**
   * 返回当前是否处于响应中。
   */
  isResponding(): boolean {
    return this.responding;
  }

  /**
   * 返回当前 assistant turn 是否真实可通过 Esc 中断；手动压缩等仅占用 response lock 的流程不算。
   */
  canInterruptAssistantTurn(): boolean {
    const activeTurn = this.activeAssistantTurn;
    return this.responding && Boolean(activeTurn) && !activeTurn?.controller.signal.aborted;
  }

  /**
   * 在原始提问入账后固定本轮起点、身份与中断信号；后续即时引导不另起轮次。
   */
  beginAssistantTurn(statusLineModel?: StatusLineModelState, messagePolicy: ActiveTurnMessagePolicy = 'pending'): AssistantTurnHandle {
    const activeTurn = {
      id: this.nextAssistantTurnId,
      userRecordIndex: this.transcriptContext.getRecordCount() - 1,
      controller: new AbortController(),
      messagePolicy,
      ...(statusLineModel ? {statusLineModel: {...statusLineModel}} : {})
    };

    this.nextAssistantTurnId += 1;
    this.activeAssistantTurn = activeTurn;
    // 速率窗口只属于当前 turn：上一轮的样本不能抬高本轮的初始读数。
    this.outputRateTracker.reset();

    return {id: activeTurn.id, abortSignal: activeTurn.controller.signal, userRecordIndex: activeTurn.userRecordIndex};
  }

  /**
   * 返回当前 assistant turn 的临时 status line 模型 (skill override)；普通 turn 不覆盖全局模型展示。
   */
  getActiveStatusLineModelState(): StatusLineModelState | undefined {
    const statusLineModel = this.activeAssistantTurn?.statusLineModel;
    return statusLineModel ? {...statusLineModel} : undefined;
  }

  /**
   * 用 agent runtime 实际解析出的模型更新当前 turn；旧 turn 回调不会覆盖新 turn。
   */
  setActiveStatusLineModelState(turn: AssistantTurnHandle, model: StatusLineModelState): boolean {
    if (!this.isCurrentAssistantTurn(turn)) {
      return false;
    }

    this.activeAssistantTurn!.statusLineModel = {...model};
    return true;
  }

  /**
   * 判断回调是否仍属于当前 assistant turn，避免旧异步回调污染新 turn。
   */
  isCurrentAssistantTurn(turn: AssistantTurnHandle): boolean {
    return this.activeAssistantTurn?.id === turn.id;
  }

  /**
   * 当前 turn 正常收尾后清除身份；旧 turn 的 finally 不应影响新 turn。
   */
  clearAssistantTurnIfCurrent(turn: AssistantTurnHandle): void {
    if (this.isCurrentAssistantTurn(turn)) {
      this.activeAssistantTurn = null;
    }
  }

  /**
   * 返回当前 pending 预览。读取时根据当前时钟把 thinking 状态投影为 elapsedMs。
   */
  getPending(): PendingState | null {
    if (this.pendingKind === null) {
      return null;
    }

    if (this.pendingKind === 'thinking') {
      const startedAt = this.thinkingStartedAt;
      const elapsedMs = startedAt === null ? 0 : Math.max(0, Date.now() - startedAt);
      return {kind: 'thinking', elapsedMs};
    }

    if (this.pendingKind === 'reasoning_streaming') {
      return {kind: 'reasoning_streaming', text: this.reasoningDraft};
    }

    if (this.pendingKind === 'streaming') {
      return {
        kind: 'streaming',
        text: this.streamingDraft,
        ...(this.reasoningDraft ? {reasoningText: this.reasoningDraft} : {})
      };
    }

    if (this.pendingKind === 'shell_output') {
      const draft = this.shellOutputDraft;
      return draft
        ? {kind: 'shell_output', commandLine: draft.commandLine, output: draft.output}
        : null;
    }

    if (this.pendingToolCalls.length === 0) {
      return null;
    }

    if (this.pendingToolCalls.length === 1) {
      const [call] = this.pendingToolCalls;
      return {kind: 'tool_call', toolName: call.toolName, argumentsText: call.argumentsText};
    }

    return {
      kind: 'tool_calls',
      calls: this.pendingToolCalls.map((call) => ({
        callId: call.callId,
        toolName: call.toolName,
        argumentsText: call.argumentsText
      }))
    };
  }

  /**
   * 返回当前本轮工作状态；首次访问后才生效，elapsedMs 实时由当前时钟派生。
   */
  getWorking(): WorkingState | null {
    if (this.workingStartedAt === null) {
      return null;
    }

    return {elapsedMs: Math.max(0, Date.now() - this.workingStartedAt)};
  }

  /**
   * 记录一段模型原始输出（正文、reasoning 或工具参数分片），用于估算本轮输出速率。
   * 只影响 status line 的瞬时展示，不产生 transcript、journal 或 usage 记录。
   */
  recordStreamDelta(text: string): void {
    this.outputRateTracker.record(text);
  }

  /** 返回最近 3 秒的每秒估算输出 token 数；窗口内无样本或 turn 外调用返回 0。 */
  getOutputRate(): number {
    return this.outputRateTracker.getRate();
  }

  /**
   * 把 agent 失败转换成可见但不泄露敏感值的本地 error 消息。
   */
  createAgentErrorRecord(error: unknown): TranscriptRecord {
    return this.createErrorRecord(error, '模型响应失败');
  }

  private createErrorRecord(error: unknown, prefix: string): TranscriptRecord {
    const message = error instanceof Error && typeof error.message === 'string' && error.message.trim() !== ''
      ? redactSensitiveText(error.message)
      : '未知错误';

    return {
      role: 'error',
      text: `${prefix}：${message}`
    };
  }

  /**
   * 提交用户消息并进入响应中状态。
   */
  beginUserTurn(userText: string, options: {displayText?: string; metadata?: UserTranscriptMetadata; attachments?: ToolExecutionResult['attachments']} = {}): TranscriptRecord {
    this.responding = true;
    this.clearPending();
    this.clearWorking();

    return this.transcriptContext.appendRecord({
      role: 'user',
      text: userText,
      ...(options.displayText ? {displayText: options.displayText} : {}),
      ...(options.attachments && options.attachments.length > 0 ? {attachments: options.attachments} : {}),
      ...(options.metadata ? {metadata: options.metadata} : {})
    });
  }

  /**
   * 进入手动压缩的响应中状态：不追加 user record，仅占用响应锁并清理 pending/working，
   * 供 /compact 后台异步压缩使用；结束由 finishAssistantTurn('') 或 failAssistantTurn 释放。
   */
  beginManualCompaction(): void {
    this.responding = true;
    this.clearPending();
    this.clearWorking();
  }

  /**
   * 进入用户 shell 命令执行态，并用 working spinner 表示本地执行中。
   * 提交后立即进入 shell_output pending：首个投影即可展示命令行，而不是等第一个输出 chunk。
   */
  beginShellCommand(command: string, includeInContext: boolean): void {
    this.responding = true;
    this.clearPending();
    this.clearWorking();
    this.shellOutputDraft = {commandLine: formatShellCommandLine(command, includeInContext), output: ''};
    this.pendingKind = 'shell_output';
    this.enterSpinnerState('working');
  }

  /**
   * 记录 shell 执行结果并释放响应锁。
   */
  finishShellCommand(result: BashCommandRunResult, includeInContext: boolean): TranscriptRecord {
    this.stopSpinner();
    this.clearPending();
    this.clearWorking();
    this.responding = false;

    return this.transcriptContext.appendRecord(createShellRecord(result, includeInContext));
  }

  /**
   * 进入指定状态。thinking 时锚定起点用于推算 elapsedMs；working 同理且只锚定一次。
   */
  enterSpinnerState(kind: SpinnerKind): void {
    if (kind === 'thinking') {
      this.pendingKind = 'thinking';
      if (this.thinkingStartedAt === null) {
        this.thinkingStartedAt = Date.now();
      }
      return;
    }

    if (this.workingStartedAt === null) {
      this.workingStartedAt = Date.now();
    }
  }

  /** 更新当前 provider segment 的 assistant 正文草稿。 */
  setStreamingPending(draft: string): void {
    this.pendingKind = 'streaming';
    this.streamingDraft = draft;
  }

  /** 更新当前可读 reasoning 草稿。 */
  setReasoningStreamingPending(draft: string): void {
    this.reasoningDraft = draft;
    if (this.pendingKind !== 'streaming') {
      this.pendingKind = 'reasoning_streaming';
    }
  }

  /** 丢弃当前 attempt 的 reasoning 预览；由 provider 重试触发，避免上一个 attempt 的预览残留到新 attempt。 */
  clearReasoningStreamingPending(): void {
    this.reasoningDraft = '';

    if (this.pendingKind === 'reasoning_streaming') {
      this.pendingKind = 'thinking';
    }
  }

  /**
   * 追加 shell 命令运行中的本地输出预览；只更新 footer pending，不追加 transcript。
   */
  appendShellOutputPending(event: BashCommandOutputEvent): void {
    if (!this.shellOutputDraft) {
      return;
    }

    this.pendingKind = 'shell_output';
    this.shellOutputDraft.output += event.chunk;
  }

  /**
   * 更新 tool call pending 预览，并暂存 call 供 result 到达后落盘。
   */
  setToolCallPending(call: ToolCall): void {
    const existingIndex = this.pendingToolCalls.findIndex((pendingCall) => pendingCall.callId === call.callId);
    if (existingIndex >= 0) {
      this.pendingToolCalls[existingIndex] = call;
    } else {
      this.pendingToolCalls.push(call);
    }
    this.pendingKind = 'tool_calls';
  }

  /**
   * 清空当前 working 状态。
   */
  clearWorking(): void {
    this.workingStartedAt = null;
  }

  /**
   * 清空当前 pending 预览。
   */
  clearPending(): void {
    this.pendingKind = null;
    this.streamingDraft = '';
    this.reasoningDraft = '';
    this.shellOutputDraft = null;
    this.pendingToolCalls = [];
    this.thinkingStartedAt = null;
  }

  /** 把当前 assistant segment 落成完整 record，并清空对应草稿。 */
  finalizeAssistantSegment(text: string): Extract<TranscriptRecord, {role: 'assistant'}> | null {
    this.streamingDraft = '';
    if (this.pendingKind === 'streaming') {
      this.pendingKind = null;
    }

    if (text.trim() === '') {
      return null;
    }

    return this.transcriptContext.appendRecord({role: 'assistant', text});
  }

  /**
   * 完成 assistant 响应，提交最后一个 segment 并释放 response lock。
   */
  finishAssistantTurn(finalText: string): Extract<TranscriptRecord, {role: 'assistant'}> | null {
    const result = this.finalizeAssistantSegment(finalText);
    this.clearPending();
    this.clearWorking();
    this.responding = false;
    return result;
  }

  /** 把当前 reasoning 草稿落成完整 record，并消费该草稿。 */
  finalizeReasoning(text = this.reasoningDraft): Extract<TranscriptRecord, {role: 'reasoning_summary'}> | null {
    if (text.trim() === '') {
      return null;
    }

    this.reasoningDraft = '';
    this.thinkingStartedAt = null;
    if (this.pendingKind === 'thinking' || this.pendingKind === 'reasoning_streaming') {
      this.pendingKind = null;
    }

    return this.transcriptContext.appendRecord({role: 'reasoning_summary', text});
  }

  /**
   * 记录模型请求执行的工具调用，保持响应锁。
   */
  appendToolCall(call: ToolCall): TranscriptRecord {
    this.clearPending();

    return this.transcriptContext.appendRecord(createToolCallTranscriptRecord(call));
  }

  /**
   * 记录本地工具执行结果，保持响应锁。
   */
  appendToolResult(result: ToolExecutionResult): TranscriptRecord {
    this.clearPending();

    return this.transcriptContext.appendRecord(createToolResultTranscriptRecord(result));
  }

  /**
   * 工具结果到达后，消费暂存 call 并按既有 transcript 类型顺序构造 records。
   * 调用方必须通过 TranscriptContext 成组落盘，避免 tool pair 被逐条或重复持久化。
   */
  appendPendingToolResult(result: ToolExecutionResult): TranscriptRecord[] {
    const records: TranscriptRecord[] = [];
    const pendingIndex = this.pendingToolCalls.findIndex((call) => call.callId === result.callId);
    const pendingToolCall = pendingIndex >= 0 ? this.pendingToolCalls[pendingIndex] : undefined;

    if (pendingIndex >= 0) {
      this.pendingToolCalls.splice(pendingIndex, 1);
    }
    this.pendingKind = this.pendingToolCalls.length > 0 ? 'tool_calls' : null;

    if (pendingToolCall) {
      records.push(createToolCallTranscriptRecord(pendingToolCall));
    }

    records.push(createToolResultTranscriptRecord(result));

    return records;
  }

  /**
   * 记录本地 error 消息，并释放 response lock。
   */
  failAssistantTurn(error: unknown): TranscriptRecord {
    this.clearPending();
    this.clearWorking();
    this.responding = false;

    return this.transcriptContext.appendRecord(this.createAgentErrorRecord(error));
  }

  /**
   * 记录 shell 执行异常消息，并释放 response lock。
   */
  failShellCommand(error: unknown): TranscriptRecord {
    this.stopSpinner();
    this.clearPending();
    this.clearWorking();
    this.responding = false;

    return this.transcriptContext.appendRecord(this.createErrorRecord(error, 'Shell 执行失败'));
  }

  /**
   * 记录用户主动中断提示，并释放 response lock；partial assistant 由调用方先落盘。
   */
  cancelAssistantTurn(): TranscriptRecord {
    this.clearPending();
    this.clearWorking();
    this.responding = false;

    return this.transcriptContext.appendRecord({
      role: 'local_notice',
      text: ASSISTANT_INTERRUPTED_NOTICE
    });
  }

  /**
   * 中断当前 active assistant turn，并返回需要追加渲染的 partial 和本地提示记录。
   * 已播报但未取得 result 的工具调用在这里成对补齐，避免模型已发起的调用从 transcript 中消失。
   */
  interruptActiveAssistantTurn(): InterruptAssistantTurnResult {
    const activeTurn = this.activeAssistantTurn;

    if (!this.responding || !activeTurn || activeTurn.controller.signal.aborted) {
      return {interrupted: false};
    }

    activeTurn.controller.abort();
    this.stopSpinner();

    const reasoning = this.finalizeReasoning();
    const partial = this.finalizeAssistantSegment(this.streamingDraft);
    // 必须在 clearPending 之前消费 pending 集合：它是本次中断唯一仍持有调用身份的来源。
    const interruptedToolRecords = this.drainInterruptedToolCalls();
    const noticeRecord = this.cancelAssistantTurn();
    this.activeAssistantTurn = null;

    return {
      interrupted: true,
      ...(reasoning ? {reasoningRecord: reasoning} : {}),
      ...(partial ? {partialRecord: partial} : {}),
      ...(interruptedToolRecords.length > 0 ? {interruptedToolRecords} : {}),
      noticeRecord
    };
  }

  /**
   * 把中断时仍 pending 的工具调用按 provider 原始顺序成对落盘：相邻 call record 加合成失败 result。
   * 一次性批量追加保证 journal 不会停在只有 tool_call 的中间状态，恢复后可直接参与 provider 转换。
   */
  private drainInterruptedToolCalls(): TranscriptRecord[] {
    const pendingToolCalls = this.pendingToolCalls;

    if (pendingToolCalls.length === 0) {
      return [];
    }

    this.pendingToolCalls = [];
    const records: TranscriptRecord[] = [];

    for (const call of pendingToolCalls) {
      records.push(createToolCallTranscriptRecord(call), createInterruptedToolResultTranscriptRecord(call));
    }

    this.transcriptContext.appendRecords(records);
    return records;
  }
}

export {
  TurnContext
};
export type {
  AssistantTurnHandle,
  InterruptAssistantTurnResult
};
