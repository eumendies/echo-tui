/** 全屏渲染入口：协调每标签的记录窗口与独立视图，复用既有整帧绘制器。 */
import { resolveFooterTheme } from '../render/colors';
import { safeRenderWidth } from '../render/layout';
import { renderBanner } from '../render/blocks/banner-renderer';
import { renderCompactionNoticeBlock } from '../render/blocks/message-renderer';
import { sanitizePendingDisplayText } from '../render/app-renderer';
import { splitRenderedBlock } from '../render/transcript-renderer';
import { renderFullscreenFrameLayout, renderPendingConversationLines } from './frame-layout';
import { createFullscreenFramePainter } from './frame-painter';
import { TranscriptPager, type HistoryPort } from './transcript/pager';
import { TranscriptWindow } from './transcript/window';
import { TranscriptStream } from './transcript/stream';
import { TranscriptSelectionController } from './transcript/selection-controller';

import type { ThemeColor } from '../render/colors';
import type { FullscreenFramePainter } from './frame-painter';
import type {
  FullscreenRenderDestructiveOptions,
  FullscreenRenderInitialOptions,
  FullscreenRenderRecordsOptions,
  FullscreenRenderState,
  MainTranscriptRenderState,
  PendingState,
  TranscriptSelectionPort
} from '../types/render';
import type { FullscreenOverlay } from './frame-layout';
import type { PointerFrame } from '../types/pointer';
import type { TranscriptRecord } from '../types/transcript';
import type { ActiveFullscreenPopover } from '../types/fullscreen-popover';

type FullscreenAppRendererOptions = {
  history: HistoryPort; // 按标签提供主会话只读历史与异步刷新入口。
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
  disposeHistory: () => void; // 停止异步读取并释放标签历史。
  syncMainTranscript: (snapshot: MainTranscriptRenderState, pending: PendingState | null) => void; // 同步主会话和驻留边界，不写终端。
  renderInitial: (options: FullscreenRenderInitialOptions) => PointerFrame | null; // 启动先绘制 banner：整帧重建并重写每一行。
  clearFooter: () => void; // 退出前丢弃帧状态，由 alternate screen 整体交还终端。
  render: (options: FullscreenRenderState, finalizeRecord?: Extract<TranscriptRecord, {role: 'assistant' | 'reasoning_summary'}>) => PointerFrame | null; // 提交本轮新增稳定投影并重绘整帧。
  renderRecords: (options: FullscreenRenderRecordsOptions) => PointerFrame | null; // 成组新增记录时一次性追加已提交块。
  renderDestructive: (options: FullscreenRenderDestructiveOptions) => PointerFrame | null; // 破坏性重绘：按当前视图重建记录窗口，本帧强制重写每一行。
  toggleTurn: (key: string) => PointerFrame | null; // 仅接受本帧窗口内的运行过程入口。
  scrollViewport: (direction: 'up' | 'down', step?: number) => PointerFrame | null; // 移动会话视口并返回重绘后的新帧；已到边界时返回 null。`step` 只给拖拽边界自动滚动用（单行），滚轮走默认步长。
  scrollViewportToBottom: () => PointerFrame | null; // 回到跟随态并返回重绘后的新帧；已跟随时返回 null。
  selection: TranscriptSelectionPort; // 会话窗口鼠标拖选与复制出口。
};

/**
 * 全屏应用 renderer。
 *
 * 各视图的增量提交按批移交记录窗口，`paint` 负责合成整帧。
 */
class FullscreenRenderer implements FullscreenAppRenderer {
  private readonly painter: FullscreenFramePainter;
  private readonly getActivePopover?: () => ActiveFullscreenPopover | null;
  private readonly onPopoverPainted?: (popover: ActiveFullscreenPopover | null, frame: PointerFrame) => void;
  private readonly shouldPaint: () => boolean;
  private readonly pager: TranscriptPager;
  private readonly window: TranscriptWindow;
  private readonly stream = new TranscriptStream();
  private readonly selectionController = new TranscriptSelectionController();

  private lastPreparedState: FullscreenRenderState | null = null;

  constructor(options: FullscreenAppRendererOptions & {painter: FullscreenFramePainter}) {
    this.pager = new TranscriptPager(options.history);
    this.window = new TranscriptWindow(this.pager, this.stream, this.selectionController);

    this.painter = options.painter;
    this.getActivePopover = options.getActivePopover;
    this.onPopoverPainted = options.onPopoverPainted;
    this.shouldPaint = options.shouldPaint ?? (() => true);
  }

  /** 在点击行展开或收起，末尾入口以标题为新锚点；视口不越过可达的首尾。 */
  toggleTurn(key: string): PointerFrame | null {
    const state = this.lastPreparedState;

    if (!state || !this.shouldPaint() || this.selectionController.isDragging()) {
      return null;
    }

    if (!this.window.toggleProcess(key)) {
      return null;
    }

    return this.paint(state, false);
  }

  /** 会话窗口选区的对外端口；状态与几何都在选区控制器里，本类不转发。 */
  get selection(): TranscriptSelectionPort {
    return this.selectionController;
  }

  /** 压缩只移动驻留边界。分叉不经过整屏重建，即使内容相同也必须隔离旧请求和位置。 */
  syncMainTranscript(snapshot: MainTranscriptRenderState, pending: PendingState | null): void {
    const previous = this.lastPreparedState;
    if (!previous?.mainTranscript) {
      return;
    }
    const {baseRecordIndex, compaction, records} = snapshot;
    if (!this.pager.sessionChanged()) {
      this.pager.baseRecordIndex = baseRecordIndex;
      return;
    }
    const state = {...previous, pending, mainTranscript: {baseRecordIndex, compaction}};
    this.resetTranscript(state, records);
  }

  renderInitial(options: FullscreenRenderInitialOptions): PointerFrame | null {
    if (!options.mainTranscript) return this.renderDestructive({...options, records: []});
    const {bannerContext, ...raw} = options;
    const state = this.withSanitizedPending(raw);
    this.window.reset(splitRenderedBlock(renderBanner(bannerContext, state.theme)));
    this.pager.reset(state, []);
    return this.paint(this.remember(state), true);
  }

  disposeHistory(): void {
    this.window.reset([]);
    this.pager.clear();
    this.pager.history.source.reset();
    this.lastPreparedState = null;
  }

  clearFooter(): void {
    this.disposeHistory();
    this.painter.clear();
  }

  /** 根据前后帧差异更新会话窗口，交接流式内容后绘制当前帧。 */
  private update(state: FullscreenRenderState, records: TranscriptRecord[], full = false): PointerFrame | null {
    const previous = this.lastPreparedState;
    const contentLayoutChanged = previous !== null && (
      previous.width !== state.width ||
      previous.theme !== state.theme ||
      previous.renderPreferences.showReasoningSummary !== state.renderPreferences.showReasoningSummary
    );
    const ownerChanged = previous !== null && previous.streamingOwner !== state.streamingOwner;
    const mouseChanged = previous !== null && previous.mouseInteractionEnabled !== state.mouseInteractionEnabled;

    // 仅切换鼠标控件时需要更新折叠布局，但正文的流式前缀和选区仍可沿用。
    if (contentLayoutChanged || ownerChanged) {
      this.window.cancelScroll();
      this.stream.reset();
      this.selectionController.clearSelection();
    }

    // 回看或拖选时延迟折叠，避免阅读位置在交互过程中跳动。
    const delayFolding = !this.window.following || this.selectionController.isDragging();
    const previousFirst = this.pager.firstRecordIndex;
    const structureChanged = this.pager.syncState(state, delayFolding);
    if (this.pager.firstRecordIndex > previousFirst) this.window.releasePrefix();
    if (state.subagentView && structureChanged) this.window.refreshRun();

    // 先通知新范围，再用更新后的子运行和正式记录核验阅读位置。
    this.pager.commitRecords(records, previous ?? undefined);
    this.window.invalidateWindow(contentLayoutChanged || mouseChanged, records, structureChanged);
    const prepared = this.stream.update(state, records, (part, formal) => this.window.settleStreamSegment(part, formal));
    return this.paint(this.remember(prepared), full);
  }

  render(raw: FullscreenRenderState,
    final?: Extract<TranscriptRecord, {role: 'assistant' | 'reasoning_summary'}>): PointerFrame | null {
    return this.update(this.withSanitizedPending(raw), final ? [final] : []);
  }

  renderRecords({records, ...raw}: FullscreenRenderRecordsOptions): PointerFrame | null {
    return this.update(this.withSanitizedPending(raw), records);
  }

  renderDestructive({bannerContext, records, ...raw}: FullscreenRenderDestructiveOptions): PointerFrame | null {
    const state = this.withSanitizedPending(raw);
    const banner = splitRenderedBlock(renderBanner(bannerContext, state.theme));
    this.resetTranscript(state, records, banner);
    return this.update(state, [], true);
  }

  /** 只重建当前投影，等待下一帧统一绘制。分叉沿用当前终端的启动信息。 */
  private resetTranscript(state: FullscreenRenderState, records: TranscriptRecord[], banner?: string[]): void {
    const base = state.mainTranscript?.baseRecordIndex ?? 0;
    const hint = state.mainTranscript?.compaction ? splitRenderedBlock(renderCompactionNoticeBlock(
      `较早的 ${base} 条历史已压缩；完整记录保存在会话文件中。`, state.width, state.theme)) : [];
    this.window.reset(banner, hint);
    this.lastPreparedState = null;
    this.pager.reset(state, records);
  }

  scrollViewport(direction: 'up' | 'down', step = 3): PointerFrame | null {
    const state = this.lastPreparedState;
    if (!state || !this.shouldPaint()) return null;
    if (!this.window.scroll(direction === 'up', step)) return null;
    this.pager.syncState(state, !this.window.following || this.selectionController.isDragging());
    return this.paint(state, false, true);
  }

  scrollViewportToBottom(): PointerFrame | null {
    const state = this.lastPreparedState;
    if (!state || !this.window.returnToBottom()) return null;
    this.pager.syncState(state, this.selectionController.isDragging());
    return this.paint(state, false);
  }

  /** 只有前台标签可以合成帧、发布指针区域。 */
  private paint(state: FullscreenRenderState, full: boolean, resyncSelection = false): PointerFrame | null {
    if (!this.shouldPaint()) {
      this.window.trimCacheIfFollowing();
      return null;
    }
    const layout = renderFullscreenFrameLayout(state, {
      scrollBack: !this.window.following,
      popover: this.getActivePopover?.()
    });

    // 接管焦点的浮层抑制选区高亮；瞬态通知卡片只是显示层叠加，选区照常绘制。
    const selectionBackground = layout.overlay?.takesFocus
      ? null
      : backgroundSgrParam(resolveFooterTheme(state.theme).colors.selectionBackground);
    const {windowLines, foldHitRegions} = this.buildTranscriptWindow(state, {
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
  private buildTranscriptWindow(state: FullscreenRenderState, input: WindowComposition) {
    const {windowRows, topRow} = input;
    const following = this.window.following;
    const hidden = state.pending?.kind === 'reasoning_streaming' &&
      !state.renderPreferences.showReasoningSummary;
    const pending = following && !hidden && windowRows ? renderPendingConversationLines(state, windowRows).slice(-windowRows) : [];
    const selectable = this.window.getVisibleRows(windowRows, pending.length);
    const lines = selectable.map(line => line.text).concat(pending);
    this.selectionController.syncGeometry({lines: selectable, columns: safeRenderWidth(state.width), rows: windowRows, topRow});

    if (input.resyncSelection) {
      this.selectionController.resyncDragged();
    }

    const foldHitRegions = this.window.buildFoldHitRegions(lines, topRow, state, input.overlay);
    const windowLines = input.selectionBackground === null
      ? lines
      : this.selectionController.highlight(lines, input.selectionBackground);
    return {windowLines, foldHitRegions};
  }

  /** pending 的可见文本要先净化：流式片段可能停在半个 Markdown 结构上。 */
  private withSanitizedPending<T extends FullscreenRenderState>(state: T): T {
    return state.pending ? {...state, pending: sanitizePendingDisplayText(state.pending)} : state;
  }

  /** 记录本帧呈现状态；滚动与后续绘制都基于它。 */
  private remember(state: FullscreenRenderState): FullscreenRenderState {
    this.lastPreparedState = {...state, renderPreferences: {...state.renderPreferences}};
    return state;
  }

}

/** 把主题色转成可直接拼进 SGR 的背景参数；选区高亮只改背景，不动前景。 */
function backgroundSgrParam(color: ThemeColor): string {
  return color.kind === 'ansi256' ? `48;5;${color.ansi256}` : `48;2;${color.value.join(';')}`;
}

/** 创建全屏后端实例；模式由组合根在启动时固定。 */
export function createFullscreenAppRenderer(
  output: NodeJS.WriteStream = process.stdout,
  options: FullscreenAppRendererOptions
): FullscreenAppRenderer {
  return new FullscreenRenderer({
    history: options.history,
    painter: options.painter ?? createFullscreenFramePainter(output),
    getActivePopover: options.getActivePopover,
    onPopoverPainted: options.onPopoverPainted,
    shouldPaint: options.shouldPaint
  });
}

export type { FullscreenAppRenderer, FullscreenAppRendererOptions };
