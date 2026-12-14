/**
 * 全屏（alternate screen）输出后端。
 *
 * 本渲染器既持有会话窗口的视图状态（行缓冲、视口、运行期进度、选区），也负责把它推进到
 * 唯一的整帧绘制器上；是否真的写终端由注入的 `shouldPaint` 决定。这些状态是本渲染器的
 * 内部字段，没有跨层传递的对象身份：每进程只有一份的是绘制器，不是它。
 */
import { isCompactionSummaryNotice } from '../agent/context/context-compaction';
import { resolveFooterTheme } from '../render/colors';
import { safeRenderWidth } from '../render/layout';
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
import { renderFullscreenFrameLayout, renderPendingConversationLines } from './frame-layout';
import { createFullscreenFramePainter } from './frame-painter';
import {
  createFullscreenProjectionState,
  getActiveSubagentRunIds,
  getSubagentAppendState,
  syncMainBaseRecordIndex
} from './transcript/projection';
import {
  appendContent,
  appendLines,
  createLineBuffer,
  getBufferWindowWithIndex,
  replaceBuffer,
  resolveLineBufferLimit,
  setBufferLimit,
  takeConversationTailWithIndex
} from './transcript/line-buffer';
import { TurnFoldingController } from './transcript/turn-folding';
import { TranscriptSelectionController } from './transcript/selection-controller';
import {
  applyAppendDelta,
  clampViewport,
  createTranscriptViewport,
  isFollowing as isViewportFollowing,
  resetViewport,
  scrollViewport as moveViewport,
  VIEWPORT_SCROLL_STEP
} from './transcript/viewport';

import type { BufferAppendResult } from './transcript/line-buffer';
import type { FullscreenProjectionState } from './transcript/projection';
import type { TranscriptViewport } from './transcript/viewport';
import type { ThemeColor } from '../render/colors';
import type { FullscreenFramePainter } from './frame-painter';
import type {
  FullscreenRenderDestructiveOptions,
  FullscreenRenderInitialOptions,
  FullscreenRenderRecordsOptions,
  FullscreenRenderState,
  PendingState,
  TranscriptSelectionPort
} from '../types/render';
import type { FullscreenOverlay } from './frame-layout';
import type { PointerFrame } from '../types/pointer';
import type { TranscriptRecord } from '../types/transcript';
import type { ActiveFullscreenPopover } from '../types/fullscreen-popover';

type FullscreenAppRendererOptions = {
  getActivePopover?: () => ActiveFullscreenPopover | null; // 在整帧合成前读取唯一生效的浮层；不经过共享 FullscreenRenderState。
  onPopoverPainted?: (popover: ActiveFullscreenPopover | null, frame: PointerFrame) => void; // 成功绘制后回报本帧实际合成的会话浮层和帧版本。
  painter?: FullscreenFramePainter; // 复用进程级绘制器；缺省为本实例新建（多会话外壳注入同一个）。
  shouldPaint?: () => boolean; // 本帧是否真的要写出去；为 false 时状态照常推进，但不写终端也不发布指针帧。
};

/** 一次窗口合成需要的整帧几何；由布局与浮层状态算出，只在本帧有效。 */
type WindowComposition = {
  overlay?: FullscreenOverlay; // 与合成帧相同的遮挡范围，用于裁剪可点击文字。
  windowRows: number; // 本帧会话窗口高度，取自整帧布局。
  topRow: number; // 窗口首行的屏幕 1-based 行号；标签栏占首行时为 2。
  selectionBackground: string | null; // 选区底色 SGR；null 表示本帧不画选区（接管焦点的浮层打开）。
  resyncSelection: boolean; // 视口滚动后按新窗口重算拖拽中的选区头。
};

/**
 * fullscreen 绘制入口。
 *
 * 与 inline 的差别是结构性的：整帧写入是否发生由调用方注入的 `shouldPaint` 决定，因此每个入口
 * 都可能返回 null（状态已推进，但没有写终端、也没有发布命中帧）；视口滚动与文本选区只在这里存在。
 */
type FullscreenAppRenderer = {
  syncMainTranscript: (snapshot: { records: TranscriptRecord[]; baseRecordIndex: number }, pending: PendingState | null) => void; // 驻留边界变化时清理主投影缓存，不写终端。
  renderInitial: (options: FullscreenRenderInitialOptions) => PointerFrame | null; // 启动先绘制 banner：整帧重建并重写每一行。
  clearFooter: () => void; // 退出前丢弃帧状态，由 alternate screen 整体交还终端。
  render: (options: FullscreenRenderState, finalizeRecord?: Extract<TranscriptRecord, {role: 'assistant' | 'reasoning_summary'}>) => PointerFrame | null; // 提交本轮新增稳定投影并重绘整帧。
  renderRecords: (options: FullscreenRenderRecordsOptions) => PointerFrame | null; // 成组新增记录时一次性追加已提交块。
  renderDestructive: (options: FullscreenRenderDestructiveOptions) => PointerFrame | null; // 破坏性重绘：视图重建整个缓冲，本帧强制重写每一行。
  toggleTurn: (key: string) => PointerFrame | null; // 仅接受本帧窗口内的运行过程入口。
  scrollViewport: (direction: 'up' | 'down', step?: number) => PointerFrame | null; // 移动会话视口并返回重绘后的新帧；已到边界时返回 null。`step` 只给拖拽边界自动滚动用（单行），滚轮走默认步长。
  scrollViewportToBottom: () => PointerFrame | null; // 回到跟随态并返回重绘后的新帧；已跟随时返回 null。
  selection: TranscriptSelectionPort; // 会话窗口鼠标拖选与复制出口。
};

/**
 * 全屏应用 renderer。
 *
 * 状态字段按缓冲 → 视口 → 投影缓存 → 运行期通道 → 选区排列，公开方法都是完整实现：
 * 先推进本帧内容状态，再交给 `paint` 拼整帧。
 */
class FullscreenRenderer implements FullscreenAppRenderer {
  private readonly painter: FullscreenFramePainter;
  private readonly getActivePopover?: () => ActiveFullscreenPopover | null;
  private readonly onPopoverPainted?: (popover: ActiveFullscreenPopover | null, frame: PointerFrame) => void;
  private readonly shouldPaint: () => boolean;
  private readonly buffer = createLineBuffer();
  private readonly folding = new TurnFoldingController(this.buffer);
  private readonly viewport: TranscriptViewport;
  private readonly projection: FullscreenProjectionState;
  private readonly streamingLive = new StreamingLiveRenderer();
  private readonly shellLive = new ShellLiveRenderer();
  private readonly selectionController = new TranscriptSelectionController();
  private lastPreparedState: FullscreenRenderState | null = null;
  private lastWindowRows = 0;

  constructor(options: FullscreenAppRendererOptions & {painter: FullscreenFramePainter}) {
    this.painter = options.painter;
    this.getActivePopover = options.getActivePopover;
    this.onPopoverPainted = options.onPopoverPainted;
    this.shouldPaint = options.shouldPaint ?? (() => true);
    this.viewport = createTranscriptViewport();
    this.projection = createFullscreenProjectionState();
  }

  /** 在点击行展开或收起，末尾入口以标题为新锚点；视口不越过可达的首尾。 */
  toggleTurn(key: string): PointerFrame | null {
    const state = this.lastPreparedState;
    if (!state || !this.shouldPaint() || this.selectionController.isDragging()) return null;
    const anchor = this.folding.toggle(key, state);
    if (!anchor) return null;
    this.selectionController.clearSelection();
    const lineCount = this.folding.visibleLines.length;
    this.viewport.offset = lineCount - this.lastWindowRows - anchor.titleRow + anchor.row;
    clampViewport(this.viewport, lineCount, this.lastWindowRows);
    return this.paint(state, false);
  }

  /** 会话窗口选区的对外端口；状态与几何都在选区控制器里，本类不转发。 */
  get selection(): TranscriptSelectionPort {
    return this.selectionController;
  }

  /** 驻留起点变化时清理主投影缓存；由 coordinator 每帧统一同步，不写终端。 */
  syncMainTranscript(snapshot: { records: TranscriptRecord[]; baseRecordIndex: number }, pending: PendingState | null): void {
    syncMainBaseRecordIndex(this.projection, snapshot, pending);
  }

  /** 启动先绘制 banner：全屏下 banner 进入行缓冲头部，随后随提交内容一起上移。 */
  renderInitial({ bannerContext, ...options }: FullscreenRenderInitialOptions): PointerFrame | null {
    const prepared = this.prepareRenderState(options);
    this.folding.reset();
    this.rebuildBuffer(prepared, splitRenderedBlock(renderBanner(bannerContext, prepared.theme)));
    return this.paint(this.remember(prepared), true);
  }

  /** 全屏没有独立的临时 footer 帧，退出时由 alternate screen 整体交还终端。 */
  clearFooter(): void {
    this.painter.clear();
  }

  /**
   * 提交本轮新增的稳定投影。
   * finalizeRecord 的尾部补写由 live renderer 负责，这里只消费其返回内容。
   */
  render(rawState: FullscreenRenderState, finalizeRecord?: Extract<TranscriptRecord, { role: 'assistant' | 'reasoning_summary' }>): PointerFrame | null {
    // 与 inline 同序：先按投影身份取状态，再净化 pending，最后提交新增文本。
    getSubagentAppendState(this.projection, rawState);
    const state = this.withSanitizedPending(rawState);
    const appended = this.streamingLive.commitDeltas(state, finalizeRecord) + this.shellLive.commitDeltas(state);
    const delta = this.appendCommitted(state, appended);
    const prepared = this.prepareRenderState(state);
    this.folding.trackStream(prepared, delta, this.lastPreparedState?.pending, finalizeRecord);
    return this.paint(this.remember(prepared), false, delta);
  }

  /** 成组新增记录时一次性追加已提交块，语义与 inline 的 append 路径一致。 */
  renderRecords({ records, ...rawState }: FullscreenRenderRecordsOptions): PointerFrame | null {
    const options = this.withSanitizedPending(rawState);
    const subagentAppendState = getSubagentAppendState(this.projection, options);

    const shellCompletionContent = this.shellLive.takeCompletion(records, options);

    if (shellCompletionContent !== null) {
      this.shellLive.reset();
      const delta = this.appendCommitted(options, shellCompletionContent);
      return this.paint(this.remember(this.prepareRenderState(options)), false, delta);
    }

    if (records.some((record) => record.role === 'shell' || record.role === 'error')) {
      this.shellLive.reset();
    }

    trackParallelSubagentRecords(subagentAppendState, records);
    const visibleRecords = filterParallelSubagentRecords(records, subagentAppendState.parallelRunIds);
    // 按实际排版的块标记行号，整批只追加、裁剪一次，避免满缓冲时逐块重建折叠视图。
    const batch: string[] = [];
    renderTranscriptBlocks(visibleRecords, options.width, options.theme, options.renderPreferences, false, subagentAppendState,
      undefined, (record, lines) => {
        if (options.mainTranscript) this.folding.trackBlock(record, lines.length, batch.length);
        for (const line of lines) batch.push(line);
      });
    const delta = this.appendCommitted(options, batch);
    return this.paint(this.remember(this.prepareRenderState(options)), false, delta);
  }

  /**
   * 破坏性重绘：按当前宽度与记录集合重建行缓冲。
   * 不输出清理 scrollback 的序列，也不沿用旧视口偏移。
   */
  renderDestructive({ bannerContext, records, mainTurnStartIndex, ...rawState }: FullscreenRenderDestructiveOptions): PointerFrame | null {
    const options = this.withSanitizedPending(rawState);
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

    const onBlock = this.folding.beginReplay(prepared, records, mainTurnStartIndex);
    let historyLines: string[];

    if (options.mainTranscript) {
      const projection = renderBudgetedTranscriptLines(projectedRecords, prepared.width, prepared.theme,
        prepared.renderPreferences, activeSubagentRunId, onBlock);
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
    this.rebuildBuffer(prepared, [...bannerLines, ...historyHintLines, ...historyLines, ...streamingLines, ...shellLines]);
    this.folding.endReplay(prepared, historyLines.length, streamingLines.length + shellLines.length);
    return this.paint(this.remember(prepared), true);
  }

  /**
   * 移动会话视口；回看期间新内容不会移动窗口，回到偏移 0 后恢复跟随。
   * 返回重绘后的新帧，供路由层同步命中区域；已在边界时不重绘并返回 null。
   */
  scrollViewport(direction: 'up' | 'down', step = VIEWPORT_SCROLL_STEP): PointerFrame | null {
    if (!moveViewport(this.viewport, direction, this.folding.visibleLines.length, this.painter.windowRows(), step)) {
      return null;
    }

    const state = this.lastPreparedState;
    // 拖拽到边界外时指针不会移动，但窗口变了：本帧重建窗口后必须把选区头贴到新边界，
    // 否则选区会永远落后滚动一行。
    return state ? this.paint(state, false, undefined, true) : null;
  }

  /** 回到跟随态并重绘；已在跟随时不产生写入，因此也不发布新帧。 */
  scrollViewportToBottom(): PointerFrame | null {
    if (isViewportFollowing(this.viewport)) {
      return null;
    }

    resetViewport(this.viewport);
    const state = this.lastPreparedState;
    return state ? this.paint(state, false) : null;
  }

  /** 每帧统一同步行变动和折叠，再按可见行平移选区、按实际追加量补偿回看位置。 */
  private paint(state: FullscreenRenderState, full: boolean, delta?: BufferAppendResult, resyncSelection = false): PointerFrame | null {
    const reading = this.selectionController.isDragging() || !isViewportFollowing(this.viewport);
    const shift = this.folding.sync(state, reading, delta);
    if (shift === null) this.selectionController.clearSelection();
    else if (shift) this.selectionController.shift(shift);
    if (delta) applyAppendDelta(this.viewport, delta.added, this.folding.visibleLines.length, this.lastWindowRows);
    // 后台也推进状态，但不能写终端或覆盖活动标签的热区。
    if (!this.shouldPaint()) {
      return null;
    }

    const layout = renderFullscreenFrameLayout(state, {
      scrollBack: !isViewportFollowing(this.viewport),
      popover: this.getActivePopover?.()
    });
    // 接管焦点的浮层抑制选区高亮；瞬态通知卡片只是显示层叠加，选区照常绘制。
    const selectionBackground = layout.overlay?.takesFocus
      ? null
      : backgroundSgrParam(resolveFooterTheme(state.theme).colors.selectionBackground);
    const {windowLines, foldHitRegions} = this.buildWindow(state, {
      overlay: layout.overlay,
      windowRows: layout.windowRows,
      topRow: layout.tabBarLines.length + 1,
      resyncSelection,
      selectionBackground
    });

    const frame = this.painter.paint({layout, state, windowLines, foldHitRegions, full});
    this.onPopoverPainted?.(layout.paintedPopover, frame);
    return frame;
  }

  /**
   * 组装会话窗口内容。
   * 跟随态把未提交尾部接在已提交投影之后；回看态只从已提交行取窗口，
   * 因此流式内容既不会钉在 composer 上方，也不会在阅读历史时突然出现。
   */
  private buildWindow(state: FullscreenRenderState, input: WindowComposition) {
    const {visibleLines} = this.folding;
    this.lastWindowRows = input.windowRows;

    if (input.windowRows === 0) {
      // 整屏页面没有会话窗口：偏移归零，否则 clampViewport 会按最小 1 行推出非零上界。
      resetViewport(this.viewport);
    } else {
      clampViewport(this.viewport, visibleLines.length, input.windowRows);
    }

    const hideReasoning = state.mainTranscript && state.pending?.kind === 'reasoning_streaming' &&
      !state.renderPreferences.showReasoningSummary;
    const window = isViewportFollowing(this.viewport)
      ? takeConversationTailWithIndex(visibleLines, hideReasoning ? [] : renderPendingConversationLines(state, input.windowRows), input.windowRows)
      : getBufferWindowWithIndex({...this.buffer, lines: visibleLines}, input.windowRows, this.viewport.offset);
    // 拖拽事件发生在两帧之间：先同步本帧几何，选区换算才会跟着窗口走。
    this.selectionController.syncGeometry({
      bufferLines: visibleLines,
      window,
      columns: safeRenderWidth(state.width),
      rows: input.windowRows,
      topRow: input.topRow
    });
    if (input.resyncSelection) {
      this.selectionController.resyncDragged();
    }

    const foldHitRegions = this.folding.renderFoldControls(window, input.topRow, state, input.overlay);
    const windowLines = input.selectionBackground === null
      ? window.lines
      : this.selectionController.highlight(window.lines, input.selectionBackground);
    return {windowLines, foldHitRegions};
  }

  /** 按 owner 注入已提交内容边界，避免 footer pending 重复展示已进入缓冲的文本。 */
  private prepareRenderState(options: FullscreenRenderState): FullscreenRenderState {
    const {pending} = this.shellLive.injectHistory(this.streamingLive.injectHistory(options));
    return pending === options.pending ? options : {...options, pending};
  }

  /** pending 的可见文本要先净化：流式片段可能停在半个 Markdown 结构上。 */
  private withSanitizedPending<T extends FullscreenRenderState>(state: T): T {
    return state.pending ? {...state, pending: sanitizePendingDisplayText(state.pending)} : state;
  }

  /** 记录本帧呈现状态；滚动与后续绘制都基于它。 */
  private remember(state: FullscreenRenderState): FullscreenRenderState {
    this.lastPreparedState = state;
    return state;
  }

  /** 重建使用新上限；旧缓冲的裁剪量不能平移已经按新宽度标记的过程范围。 */
  private rebuildBuffer(state: FullscreenRenderState, lines: string[]): void {
    setBufferLimit(this.buffer, resolveLineBufferLimit(state.renderPreferences.historyRenderLineLimit));
    replaceBuffer(this.buffer, lines);
    resetViewport(this.viewport);
    this.selectionController.clearSelection();
  }

  /** 统一返回本帧的追加量和头部裁剪总量，包括调低缓冲上限时丢弃的旧行。 */
  private appendCommitted(state: FullscreenRenderState, content: string | string[]): BufferAppendResult {
    const before = this.buffer.lines.length;
    setBufferLimit(this.buffer, resolveLineBufferLimit(state.renderPreferences.historyRenderLineLimit));
    const clipped = before - this.buffer.lines.length;
    const delta = typeof content === 'string' ? appendContent(this.buffer, content) : appendLines(this.buffer, content);
    delta.trimmed += clipped;
    return delta;
  }
}

/** 把主题色转成可直接拼进 SGR 的背景参数；选区高亮只改背景，不动前景。 */
function backgroundSgrParam(color: ThemeColor): string {
  return color.kind === 'ansi256' ? `48;5;${color.ansi256}` : `48;2;${color.value.join(';')}`;
}

/** 创建全屏后端实例；模式由组合根在启动时固定。 */
export function createFullscreenAppRenderer(output: NodeJS.WriteStream = process.stdout, options: FullscreenAppRendererOptions = {}): FullscreenAppRenderer {
  return new FullscreenRenderer({
    painter: options.painter ?? createFullscreenFramePainter(output),
    getActivePopover: options.getActivePopover,
    onPopoverPainted: options.onPopoverPainted,
    shouldPaint: options.shouldPaint
  });
}

export type { FullscreenAppRenderer, FullscreenAppRendererOptions };
