/**
 * 全屏（alternate screen）输出后端。
 *
 * 与 inline 后端的差异在输出目标与 footer 组合：稳定投影追加到应用私有行缓冲，每帧按
 * 「会话窗口 + footer」切成恰好 `rows` 行再整帧绘制。会话流复用 `src/render/` 的纯计算
 * 原语以保证 transcript 投影一致；footer 由本层自行组合，允许逐面与 inline 分化。
 */
import { isCompactionSummaryNotice } from '../agent/context/context-compaction';
import { renderBanner } from '../render/blocks/banner-renderer';
import { renderCompactionNoticeBlock, renderLocalNoticeBlock } from '../render/blocks/message-renderer';
import { sanitizePendingDisplayText } from '../render/app-renderer';
import { ShellLiveRenderer } from '../render/live/shell-renderer';
import { StreamingLiveRenderer } from '../render/live/streaming-renderer';
import {
  filterParallelSubagentRecords,
  filterPendingSubagentToolCallRecords,
  rebuildSubagentAppendState,
  renderBudgetedTranscriptLines,
  renderTranscriptBlocks,
  renderTranscriptLines,
  splitRenderedBlock,
  trackParallelSubagentRecords
} from '../render/transcript-renderer';
import { createFullscreenProjectionState, getActiveSubagentRunIds, getSubagentAppendState, syncMainBaseRecordIndex } from './transcript/projection';
import { composeFullscreenFrame, renderFullscreenFrameLayout, renderPendingConversationLines, resolveRows } from './frame-layout';
import { createPointerFrame } from '../render/pointer-frame';
import { appendContent, appendLines, createLineBuffer, getBufferLineCount, getBufferWindow, replaceBuffer, resolveLineBufferLimit, setBufferLimit, takeConversationTail, type BufferAppendResult } from './transcript/line-buffer';
import { createFramePaintState, paintFrame, resetFramePaintState, type FramePaintState } from './screen-painter';
import { applyAppendDelta, clampViewport, createTranscriptViewport, isFollowing, resetViewport, scrollViewport } from './transcript/viewport';

import type { FullscreenProjectionState } from './transcript/projection';
import type { FullscreenFrameLayout } from './frame-layout';
import type { LineBuffer } from './transcript/line-buffer';
import type { TranscriptViewport } from './transcript/viewport';
import type {
  AppRenderer,
  PendingState,
  RenderDestructiveOptions,
  RenderInitialOptions,
  RenderRecordsOptions,
  RenderState
} from '../types/render';
import type { PointerFrame, PointerRegion } from '../types/pointer';
import type { TranscriptRecord } from '../types/transcript';
import type { ActiveFullscreenPopover } from '../types/fullscreen-popover';

type FullscreenAppRendererOptions = {
  getActivePopover?: () => ActiveFullscreenPopover | null; // 在整帧合成前读取唯一生效的浮层；不经过共享 RenderState。
};

/**
 * 全屏应用 renderer：把既有投影原语的结果写进行缓冲，并维护视口与整帧绘制状态。
 */
class FullscreenAppRenderer implements AppRenderer {
  private readonly output: NodeJS.WriteStream;
  private readonly buffer: LineBuffer;
  private readonly viewport: TranscriptViewport = createTranscriptViewport();
  private readonly projection: FullscreenProjectionState = createFullscreenProjectionState();
  private readonly streamingLive = new StreamingLiveRenderer();
  private readonly shellLive = new ShellLiveRenderer();
  private paintState: FramePaintState;
  private lastPreparedState: RenderState | null = null;
  private lastWindowRows = 0;
  private lastFooterHeight = -1;
  private renderVersion = 0;

  constructor(output: NodeJS.WriteStream, private readonly options: FullscreenAppRendererOptions) {
    this.output = output;
    this.buffer = createLineBuffer(resolveLineBufferLimit(0));
    this.paintState = createFramePaintState(resolveRows(undefined));
  }

  /** 驻留起点变化时清理主投影缓存；由 coordinator 每帧统一同步，不写终端。 */
  syncMainTranscript(snapshot: { records: TranscriptRecord[]; baseRecordIndex: number }, pending: PendingState | null): void {
    syncMainBaseRecordIndex(this.projection, snapshot, pending);
  }

  /** 启动先输出 banner：全屏下 banner 进入行缓冲头部，随后随提交内容一起上移。 */
  renderInitial({ bannerContext, ...options }: RenderInitialOptions): PointerFrame {
    const prepared = this.prepareRenderState(options);
    this.syncBufferLimit(prepared);
    replaceBuffer(this.buffer, splitRenderedBlock(renderBanner(bannerContext, prepared.theme)));
    resetViewport(this.viewport);
    return this.finishFrame(prepared, true);
  }

  /** 全屏没有独立的临时 footer 帧，退出时由 alternate screen 整体交还终端。 */
  clearFooter(): void {
    resetFramePaintState(this.paintState);
    this.lastFooterHeight = -1;
  }

  /**
   * 提交本轮新增的稳定投影并重绘整帧。
   * finalizeRecord 的尾部补写由 live renderer 负责，这里只消费其返回内容。
   */
  render(options: RenderState, finalizeRecord?: Extract<TranscriptRecord, { role: 'assistant' | 'reasoning_summary' }>): PointerFrame {
    // 与 inline 同序：先按投影身份取状态，再净化 pending，最后提交新增文本。
    getSubagentAppendState(this.projection, options);
    const state = options.pending ? { ...options, pending: sanitizePendingDisplayText(options.pending) } : options;
    this.syncBufferLimit(state);
    const content = this.streamingLive.commitDeltas(state, finalizeRecord) + this.shellLive.commitDeltas(state);
    this.appendCommitted(content);
    return this.finishFrame(this.prepareRenderState(state), false);
  }

  /** 成组新增记录时一次性追加已提交块，语义与 inline 的 append 路径一致。 */
  renderRecords({ records, ...rawState }: RenderRecordsOptions): PointerFrame {
    const options = rawState.pending ? { ...rawState, pending: sanitizePendingDisplayText(rawState.pending) } : rawState;
    const subagentAppendState = getSubagentAppendState(this.projection, options);
    this.syncBufferLimit(options);

    const shellCompletionContent = this.shellLive.takeCompletion(records, options);

    if (shellCompletionContent !== null) {
      this.shellLive.reset();
      this.appendCommitted(shellCompletionContent);
      return this.finishFrame(this.prepareRenderState(options), false);
    }

    if (records.some((record) => record.role === 'shell' || record.role === 'error')) {
      this.shellLive.reset();
    }

    trackParallelSubagentRecords(subagentAppendState, records);
    const visibleRecords = filterParallelSubagentRecords(records, subagentAppendState.parallelRunIds);
    const blocks = renderTranscriptBlocks(visibleRecords, options.width, options.theme, options.renderPreferences, false, subagentAppendState);
    this.appendCommittedLines(blocks.map(splitRenderedBlock).flat());
    return this.finishFrame(this.prepareRenderState(options), false);
  }

  /**
   * 破坏性重绘：按当前宽度与当前 owner 的记录集合重建行缓冲，再整帧覆盖。
   * 不输出清理 scrollback 的序列，也不沿用旧视口偏移。
   */
  renderDestructive({ bannerContext, records, ...rawState }: RenderDestructiveOptions): PointerFrame {
    const options = rawState.pending ? { ...rawState, pending: sanitizePendingDisplayText(rawState.pending) } : rawState;
    const subagentAppendState = getSubagentAppendState(this.projection, options);
    const activeSubagentRunId = options.pending?.kind === 'subagent' ? options.pending.runId : undefined;
    // 隐藏期间积累的稳定投影先推进确定游标，再随完整快照一起重投影。
    const streamingLines = this.streamingLive.snapshotLines(options);
    const shellLines = this.shellLive.snapshotLines(options);
    rebuildSubagentAppendState(subagentAppendState, records, getActiveSubagentRunIds(options.pending), Boolean(options.mainTranscript));
    const prepared = this.prepareRenderState(options);
    const viewProjectionRecords = options.skipParallelSubagentFilter
      ? records
      : filterParallelSubagentRecords(records, subagentAppendState.parallelRunIds);
    let projectedRecords = filterPendingSubagentToolCallRecords(viewProjectionRecords, subagentAppendState);
    const historyHintLines: string[] = [];

    if (options.mainTranscript?.compaction) {
      // 只替代既有成功压缩提示；其他 notice 仍属于可见历史事实。
      projectedRecords = projectedRecords.filter((record) => !isCompactionSummaryNotice(record));
      historyHintLines.push(...splitRenderedBlock(renderCompactionNoticeBlock(
        `较早的 ${options.mainTranscript.baseRecordIndex} 条历史已压缩；完整记录保存在会话文件中。`,
        prepared.width,
        prepared.theme
      )));
    }

    let historyLines: string[];

    if (options.mainTranscript) {
      const projection = renderBudgetedTranscriptLines(
        projectedRecords,
        prepared.width,
        prepared.theme,
        prepared.renderPreferences,
        activeSubagentRunId
      );
      // 全局身份与终态来自全部驻留记录，只有实际投影的标题才让后续事件走 continuation。
      subagentAppendState.runIds = projection.renderedSubagentRunIds;
      if (projection.omittedVisibleHistory) {
        historyHintLines.push(...splitRenderedBlock(renderLocalNoticeBlock(
          '较早的部分历史未展开，未删除记录且不影响模型上下文；可在 /config → 常规 调整历史重绘预算或选择不限。',
          prepared.width,
          prepared.theme
        )));
      }
      historyLines = projection.lines;
    } else {
      historyLines = renderTranscriptLines(
        projectedRecords,
        prepared.width,
        prepared.theme,
        prepared.renderPreferences,
        true,
        activeSubagentRunId
      );
    }

    const bannerLines = splitRenderedBlock(renderBanner(bannerContext, prepared.theme));
    // 上限必须先应用再重建：否则调大预算后的第一次重建会被旧上限裁掉。
    this.syncBufferLimit(prepared);
    replaceBuffer(this.buffer, [...bannerLines, ...historyHintLines, ...historyLines, ...streamingLines, ...shellLines]);
    resetViewport(this.viewport);
    return this.finishFrame(prepared, true);
  }

  /**
   * 移动会话视口；回看期间新内容不会移动窗口，回到偏移 0 后恢复跟随。
   * 返回重绘后的新帧，供路由层同步命中区域；已在边界时不重绘并返回 null。
   */
  scrollViewport(direction: 'up' | 'down'): PointerFrame | null {
    const changed = scrollViewport(this.viewport, direction, getBufferLineCount(this.buffer), this.lastWindowRows);

    if (!changed) {
      return null;
    }

    const state = this.lastPreparedState;
    return state ? this.finishFrame(state, false) : null;
  }

  /** 回到跟随态并重绘；已在跟随时不产生写入，因此也不发布新帧。 */
  scrollViewportToBottom(): PointerFrame | null {
    if (isFollowing(this.viewport)) {
      return null;
    }

    resetViewport(this.viewport);
    const state = this.lastPreparedState;
    return state ? this.finishFrame(state, false) : null;
  }

  /** 按 owner 注入已提交内容边界，避免 footer pending 重复展示已进入缓冲的文本。 */
  private prepareRenderState(options: RenderState): RenderState {
    return this.shellLive.injectHistory(this.streamingLive.injectHistory(options));
  }

  /** 追加已提交内容；回看态下补偿净行数变化，使窗口停在用户正在读的位置。 */
  private appendCommitted(content: string): void {
    if (content === '') {
      return;
    }

    this.trackViewportDelta(appendContent(this.buffer, content));
  }

  /** 追加已拆分的提交行，语义与字符串追加完全一致。 */
  private appendCommittedLines(lines: string[]): void {
    this.trackViewportDelta(appendLines(this.buffer, lines));
  }

  /** 回看态下按实际追加行数补偿，使窗口停在用户正在读的内容上。 */
  private trackViewportDelta({ added }: BufferAppendResult): void {
    applyAppendDelta(this.viewport, added, getBufferLineCount(this.buffer), this.lastWindowRows);
  }

  /** 组装并绘制一帧，返回与既有 footer 协议兼容的快照。 */
  private finishFrame(state: RenderState, full: boolean): PointerFrame {
    const layout = renderFullscreenFrameLayout(state, {
      scrollBack: !isFollowing(this.viewport),
      popover: this.options.getActivePopover?.()
    });

    if (this.paintState.lines.length !== layout.rows) {
      // 终端行数变化后必须丢弃旧帧形状，否则 diff 会错位。
      this.paintState = createFramePaintState(layout.rows);
      full = true;
    }

    clampViewport(this.viewport, getBufferLineCount(this.buffer), layout.windowRows);
    const windowLines = this.buildWindowLines(state, layout.windowRows);
    const frame = composeFullscreenFrame(windowLines, layout);
    const cursor = {
      row: layout.windowRows + layout.footer.cursorRow,
      column: layout.footer.cursorColumn,
      visible: layout.footer.showCursor
    };
    const sequence = paintFrame(this.paintState, frame, cursor, { full });

    if (sequence !== '') {
      this.output.write(sequence);
    }

    this.lastPreparedState = state;
    return this.rememberFrame(layout);
  }

  /** 记录本帧几何并产出快照：footer 坐标保持相对，另附屏幕绝对原点供鼠标换算。 */
  private rememberFrame(layout: FullscreenFrameLayout): PointerFrame {
    const footerHeight = layout.footer.lines.length;
    const footerTopStable = footerHeight === this.lastFooterHeight;
    this.lastFooterHeight = footerHeight;
    this.lastWindowRows = layout.windowRows;
    this.renderVersion += 1;

    return createPointerFrame({
      version: this.renderVersion,
      footerCursorRow: layout.footer.cursorRow,
      footerCursorColumn: layout.footer.cursorColumn,
      footerTopStable,
      footerTopRow: layout.rows - footerHeight + 1,
      // 区域顺序：footer → 浮层（遮罩、菜单项、面板滚轮）→ 窗口滚轮（浮层打开时不暴露）。
      regions: [
        ...(layout.footer.regions || []),
        ...layout.overlayRegions,
        ...(layout.overlay ? [] : createViewportWheelRegions(layout, this.lastPreparedState))
      ]
    });
  }

  /**
   * 组装会话窗口内容。
   * 跟随态把未提交尾部接在已提交投影之后；回看态只从已提交行取窗口，
   * 因此流式内容既不会钉在 composer 上方，也不会在阅读历史时突然出现。
   */
  private buildWindowLines(state: RenderState, windowRows: number): string[] {
    if (!isFollowing(this.viewport)) {
      return getBufferWindow(this.buffer, windowRows, this.viewport.offset);
    }

    return takeConversationTail(this.buffer.lines, renderPendingConversationLines(state, windowRows), windowRows);
  }

  /** 按当前偏好应用缓冲上限；必须在任何缓冲写入之前调用。 */
  private syncBufferLimit(state: RenderState): void {
    setBufferLimit(this.buffer, resolveLineBufferLimit(state.renderPreferences.historyRenderLineLimit));
  }
}

/** 会话窗口滚轮区域：屏幕绝对行号，覆盖整个窗口宽度。 */
function createViewportWheelRegions(
  layout: FullscreenFrameLayout,
  state: RenderState | null
): PointerRegion[] {
  // 鼠标交互关闭时不暴露视口区域，保持既有「无区域即无 tracking」的语义。
  if (layout.windowRows <= 0 || !state?.mouseInteractionEnabled) {
    return [];
  }

  return [{
    kind: 'wheel',
    space: 'screen',
    owner: 'viewport',
    target: {pane: 'transcript'},
    rowStart: 1,
    rowEnd: layout.windowRows,
    columnStart: 1,
    columnEnd: Math.max(1, state.width)
  }];
}

/** 创建全屏后端实例；模式由组合根在启动时固定。 */
export function createFullscreenAppRenderer(output: NodeJS.WriteStream = process.stdout, options: FullscreenAppRendererOptions = {}): AppRenderer {
  return new FullscreenAppRenderer(output, options);
}
