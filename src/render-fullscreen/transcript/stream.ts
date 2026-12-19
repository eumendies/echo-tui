import {renderReasoningSummaryLines} from '../../render/blocks/message-renderer';
import {getCommittableStreamingText} from '../../render/blocks/streaming-text';
import {ShellLiveRenderer} from '../../render/live/shell-renderer';
import {StreamingLiveRenderer} from '../../render/live/streaming-renderer';
import {splitRenderedBlock} from '../../render/transcript-renderer';
import type {FullscreenRenderState, ReasoningStreamingPendingState, ShellOutputPendingState, StreamingPendingState} from '../../types/render';
import type {TranscriptRecord} from '../../types/transcript';
import type {ContentId} from './record';

type StreamSegment = {
  source: Extract<ContentId, {kind: 'stream'}>; // 本标签内每段独立编号，撤销和重建后不复用。
  renderedLines: string[]; // 只含可定位的确定行，不含跟随态独有的尾部。
};

type SettleSegment = (segment: StreamSegment, record?: TranscriptRecord) => void;
type StreamDraft = ReasoningStreamingPendingState | StreamingPendingState | ShellOutputPendingState;
type StreamRole = 'assistant' | 'reasoning_summary' | 'shell';

/** 当前视图本次尝试的临时段。正式位置和交接时的行校验由调用方负责。 */
export class TranscriptStream {
  private readonly active = new Map<StreamRole, StreamSegment>();
  private readonly shell = new ShellLiveRenderer();
  private previous?: StreamDraft;
  private owner = 'main';
  private serial = 0;
  revision = 0; // 只有确定行增减才改变，未稳定的尾部由帧布局单独绘制。

  get segments(): StreamSegment[] {
    return [...this.active.values()];
  }

  /** 破坏性重排时调用方已清理旧位置，不再逐段交接。 */
  reset(): void {
    if (this.active.size) {
      this.revision++;
    }
    this.active.clear();
    this.shell.reset();
    this.previous = undefined;
  }

  private discard(settle: SettleSegment): void {
    for (const segment of this.active.values()) {
      settle(segment);
    }
    this.reset();
  }

  private append(role: StreamRole, lines: string[], start = 0): void {
    if (lines.length <= start) {
      return;
    }
    this.revision++;
    let segment = this.active.get(role);
    if (!segment) {
      segment = {
        source: {kind: 'stream', owner: this.owner, segment: ++this.serial},
        renderedLines: []
      };
      this.active.set(role, segment);
    }
    for (let i = start; i < lines.length; i++) {
      segment.renderedLines.push(lines[i]);
    }
  }

  /**
   * 只让共享渲染器处理上次确定边界之后的草稿。Markdown 边界停在块间换行前，
   * 摘要也可能停在软换行处。保留或补一个前导换行，再丢掉首行，续行就不会重复角色前缀。
   */
  private advance(state: FullscreenRenderState, draft: ReasoningStreamingPendingState | StreamingPendingState,
    history = '', closeSummary = false): string {
    const role = draft.kind === 'streaming' ? 'assistant' : 'reasoning_summary';
    const rest = draft.text.slice(history.length);
    const pad = history && !rest.startsWith('\n') ? '\n' : '';
    const text = pad + rest;
    if (closeSummary) {
      if (rest) {
        this.append(role, renderReasoningSummaryLines(text, state.width, state.theme), history ? 1 : 0);
      }
      this.append(role, ['']);
      return draft.text;
    }

    const live = new StreamingLiveRenderer();
    const options = {...state, pending: {kind: draft.kind, text}};
    const lines = live.snapshotLines(options);
    const pending = live.injectHistory(options).pending;
    if (pending?.kind !== 'streaming' && pending?.kind !== 'reasoning_streaming') {
      return history;
    }
    this.append(role, lines, history ? 1 : 0);
    return history + (pending.historyText ?? '').slice(pad.length);
  }

  /** 正式记录可能分批通知。摘要交接后正文仍可继续，正文或命令落库才结束本次输出。 */
  private settleCommitted(committed: readonly TranscriptRecord[], settle: SettleSegment) {
    let summaryCommitted = false;
    let outputFinished = false;
    for (const record of committed) {
      const role = record.role;
      if (role !== 'assistant' && role !== 'reasoning_summary' && role !== 'shell') {
        continue;
      }
      if (role === 'reasoning_summary') {
        summaryCommitted = true;
      } else {
        outputFinished = true;
      }
      const segment = this.active.get(role);
      if (segment) {
        settle(segment, record);
        this.active.delete(role);
        this.revision++;
      }
    }
    return {summaryCommitted, outputFinished};
  }

  /** 每帧先按真实通知逐段交接，再推进本帧草稿；无关记录不消费任何临时行。 */
  update(state: FullscreenRenderState, committed: readonly TranscriptRecord[], settle: SettleSegment): FullscreenRenderState {
    const owner = state.streamingOwner || 'main';
    if (owner !== this.owner) {
      this.discard(settle);
    }
    this.owner = owner;

    const {summaryCommitted, outputFinished} = this.settleCommitted(committed, settle);
    const {pending} = state;
    // Esc 同时清空两份草稿，但可能先通知摘要。保留正文段，等待下一次交接。
    const awaitingBody = !pending && summaryCommitted && !outputFinished && this.previous?.kind === 'streaming';
    if (awaitingBody) {
      return state;
    }

    const hasTextDraft = pending?.kind === 'streaming' || pending?.kind === 'reasoning_streaming';
    if (!hasTextDraft && pending?.kind !== 'shell_output') {
      this.discard(settle);
      return state;
    }

    // 即使新草稿与上一段有相同前缀，正式输出结束后也必须从头推进。
    if (outputFinished || (this.previous && !continues(this.previous, pending))) {
      this.discard(settle);
    }
    if (pending.kind === 'shell_output') {
      this.append('shell', splitRenderedBlock(this.shell.commitDeltas(state)));
      this.previous = pending;
      return {
        ...state,
        pending: this.shell.injectHistory(state).pending
      };
    }

    const previous = this.previous;
    const showSummary = !summaryCommitted && state.renderPreferences.showReasoningSummary;
    const reasoningText = pending.kind === 'streaming' && showSummary
      ? this.freezeSummary(state, pending) : undefined;
    const prior = previous?.kind === pending.kind ? previous : undefined;
    let historyText = prior?.historyText;
    if (prior?.text !== pending.text) {
      // 后续分隔符可能把已显示的正文变成表头。只撤回正文，不动冻结的摘要。
      if (prior?.kind === 'streaming' && historyText && reopensTable(prior.text, pending.text, historyText)) {
        const body = this.active.get('assistant');
        if (body) {
          settle(body);
        }
        this.active.delete('assistant');
        this.revision++;
        historyText = undefined;
      }
      historyText = this.advance(state, pending, historyText) || undefined;
    }
    this.previous = pending.kind === 'streaming'
      ? {...pending, historyText, reasoningText}
      : {...pending, historyText};
    return {...state, pending: this.previous};
  }

  /** 正文首帧补齐摘要；后续帧沿用当时的展示值，不让迟到的推理内容重开摘要。 */
  private freezeSummary(state: FullscreenRenderState, pending: StreamingPendingState): string | undefined {
    if (this.previous?.kind === 'streaming') {
      return this.previous.reasoningText;
    }
    if (!pending.reasoningText) {
      return;
    }

    const history = this.previous?.kind === 'reasoning_streaming' ? this.previous.historyText : undefined;
    this.advance(state, {kind: 'reasoning_streaming', text: pending.reasoningText}, history, true);
    return pending.reasoningText;
  }
}

/** 只有连续增长的同一尝试才能沿用确定边界。 */
function continues(previous: StreamDraft, pending: StreamDraft): boolean {
  if (previous.kind === 'shell_output') {
    return pending.kind === 'shell_output' &&
      pending.commandLine === previous.commandLine &&
      pending.output.startsWith(previous.output);
  }
  if (previous.kind === 'reasoning_streaming' && pending.kind === 'streaming') {
    return !!pending.reasoningText?.startsWith(previous.text);
  }
  return pending.kind === previous.kind && pending.text.startsWith(previous.historyText ?? previous.text);
}

/** 无外边线的表格可能在下一行收到首个竖线时才被识别（如 a|b 后的 --- 变成 ---|）。 */
function reopensTable(previous: string, text: string, history: string): boolean {
  const start = history.length + 1;
  if (previous.includes('\n', start) || previous.includes('|', start) || !text.includes('|', start)) {
    return false;
  }
  const end = text.indexOf('\n', start);
  const firstLine = end < 0 ? text : text.slice(0, end);
  return firstLine.includes('|', start) && history.includes('|', history.lastIndexOf('\n') + 1) &&
    getCommittableStreamingText(firstLine).length < history.length;
}
