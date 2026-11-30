import { calculateFooterMaxLines, stampFooterRegions } from '../render/footer-layout-utils';
import { renderPendingAssistantLines } from '../render/blocks/pending-preview-renderer';
import * as ansi from '../terminal/ansi';
import { renderFullscreenFooterSurface } from './footer/surface';
import { renderContextPopover } from './overlay/context-popover';
import { renderNoticePopover } from './overlay/notice-popover';
import { renderStatusLinePopover } from './overlay/status-line-popover';
import { renderPageSurface } from './pages';
import { renderPermissionReaderPage } from './footer/choice-surface/permission';
import { isPermissionReaderSurface } from '../render/footer/choice-surface/reader';
import { createTranscriptDimPalette, dimTranscriptLine, type TranscriptDimPalette } from './transcript/dim';
import { truncateStyledLine } from './overlay/line-slice';

import type { FooterLayout, RenderState } from '../types/render';
import type { PointerRegion } from '../types/pointer';
import type { ActiveFullscreenPopover, ContextUsagePopoverSnapshot, ListPopoverSnapshot, NoticePopoverSnapshot } from '../types/fullscreen-popover';

/** 会话窗口在任意终端高度下至少保留的行数；footer 与面板预算都用它推导。 */
export const MIN_TRANSCRIPT_ROWS = 3;

const DEFAULT_TERMINAL_ROWS = 24;

/**
 * 浮层矩形：屏幕内 0-based 起始行与逐行内容；瞬态型另带 1-based 起始列。
 *
 * 遮挡型（菜单）从第 1 列起整行覆盖，接管交互；瞬态型（通知卡片）只占右侧列区间，
 * 左侧会话片段由帧层按显示列截断后保留，且不发布任何指针区域。
 */
export type FullscreenOverlay =
  // 遮挡型：从第 1 列起整行覆盖，接管交互并降焦会话。
  | {kind: 'blocking'; topRow: number; lines: string[]}
  // 瞬态型：只占 columnStart 起的列区间，左侧会话片段保留，不参与交互。
  | {kind: 'floating'; topRow: number; columnStart: number; lines: string[]};

export type FullscreenFrameLayout = {
  footer: FooterLayout; // footer 区域的逐行布局，坐标仍相对 footer 自身。
  rows: number; // 归一化后的终端总行数，帧形状与光标换算都以它为准。
  windowRows: number; // 会话窗口可用行数 = rows - footer 行数。
  overlay?: FullscreenOverlay; // 浮层矩形；无浮层时不提供。
  transcriptDim?: TranscriptDimPalette; // 仅选择面板打开时投影会话前景色，不修改行缓冲。
  overlayRegions: PointerRegion[]; // 浮层区域（遮罩、菜单项、可选滚轮区域）；无浮层时为空。
};

export type FullscreenFrameLayoutOptions = {
  scrollBack?: boolean; // 视口是否处于回看态；true 时 footer 首行显示「回到底部」控件。
  popover?: ActiveFullscreenPopover | null; // 组合根选定的唯一浮层（菜单优先，其次通知），供整帧布局与命中投影共用。
};

/** 本帧要绘制的浮层种类：遮挡型菜单接管交互，瞬态型通知只覆盖显示。 */
type FramePopover =
  | {kind: 'menu'; owner: string; snapshot: ListPopoverSnapshot} // 需要 owner 标记它的点击与遮罩区域。
  | {kind: 'context'; owner: string; snapshot: ContextUsagePopoverSnapshot} // 只读卡片：遮挡型但只有遮罩区域。
  | {kind: 'notice'; snapshot: NoticePopoverSnapshot}; // 不发布任何指针区域，因此不需要 owner。

/** 浮层的渲染结果：矩形供帧合成，区域供指针命中（通知没有区域）。 */
type FramePopoverRender = {
  overlay: FullscreenOverlay; // 本帧要合成的浮层矩形。
  regions: PointerRegion[]; // 菜单的遮罩与选项、用量卡的遮罩；通知恒为空。
};

/**
 * 选出本帧唯一的浮层，只做门控、不碰几何。
 *
 * 菜单绑定输入消费者，命令面板打开时 footer 自带提示行，不再叠加菜单；
 * 通知只覆盖会话窗口，因此不受命令面板影响。`rows` 为 1 时窗口行数为 0，两类浮层都无处安放。
 */
function selectFramePopover(
  popover: ActiveFullscreenPopover | null,
  context: {rows: number; hasCommandSurface: boolean}
): FramePopover | null {
  if (popover === null || context.rows <= 1) {
    return null;
  }

  const {snapshot} = popover;

  if (snapshot.kind === 'list-picker') {
    // 空列表没有可选项，画出来只会挡住会话。
    return snapshot.items.length > 0 && !context.hasCommandSurface
      ? {kind: 'menu', owner: popover.owner, snapshot}
      : null;
  }

  // 只读用量卡没有选项，command surface 接管 footer 时 status line 已不存在，同样不画。
  if (snapshot.kind === 'context-usage') {
    return context.hasCommandSurface ? null : {kind: 'context', owner: popover.owner, snapshot};
  }

  return {kind: 'notice', snapshot};
}

/** 按种类把浮层渲染成矩形与区域；渲染器自身判空（例如没有会话窗口行）时返回 null。 */
function renderFramePopover(
  popover: FramePopover,
  geometry: {state: RenderState; rows: number; windowRows: number; anchorRow: number}
): FramePopoverRender | null {
  if (popover.kind === 'menu') {
    const menu = renderStatusLinePopover({
      state: geometry.state,
      snapshot: popover.snapshot,
      owner: popover.owner,
      rows: geometry.rows,
      windowRows: geometry.windowRows,
      anchorRow: geometry.anchorRow
    });
    return menu === null ? null : {overlay: menu.overlay, regions: menu.regions};
  }

  if (popover.kind === 'context') {
    const card = renderContextPopover({
      state: geometry.state,
      snapshot: popover.snapshot,
      owner: popover.owner,
      rows: geometry.rows,
      windowRows: geometry.windowRows,
      anchorRow: geometry.anchorRow
    });
    return card === null ? null : {overlay: card.overlay, regions: card.regions};
  }

  const card = renderNoticePopover({state: geometry.state, snapshot: popover.snapshot, windowRows: geometry.windowRows});
  return card === null ? null : {overlay: card.overlay, regions: []};
}

/**
 * 全屏整帧布局：页面分支、footer surface、浮层与窗口行数。
 *
 * footer 的首行槽位、command surface 预算与 composer fallback 由
 * `renderFullscreenFooterSurface` 统一组装；本函数保留页面、浮层和整帧职责。
 */
export function renderFullscreenFrameLayout(state: RenderState, options: FullscreenFrameLayoutOptions = {}): FullscreenFrameLayout {
  const rows = resolveRows(state.rows);
  // 整屏接管：审批阅读页（只读全文）与 command 页面共用同一套整帧语义，
  // 没有会话窗口、没有 footer 首行槽位，也不投影浮层。
  const takeover = state.commandSurface && isPermissionReaderSurface(state.commandSurface)
    ? renderPermissionReaderPage(state.commandSurface, {
      width: state.width || 80,
      rows,
      theme: state.theme,
      scroll: state.commandView?.scroll.preview ?? 0
    })
    : state.commandSurface
      ? renderPageSurface(state.commandSurface, {
        width: state.width || 80,
        rows,
        theme: state.theme,
        view: state.commandView
      })
      : null;

  if (takeover !== null) {
    return {
      footer: {
        ...takeover,
        regions: stampFooterRegions(takeover, state.footerInteractionId || null)
      },
      rows,
      windowRows: 0,
      overlayRegions: []
    };
  }

  // 与 view-command-port 共用同一份预算推导，避免面板滚动上界与实际可见高度差一行。
  const footerBudget = calculateFooterMaxLines(rows, MIN_TRANSCRIPT_ROWS);
  const framePopover = selectFramePopover(options.popover ?? null, {
    rows,
    hasCommandSurface: Boolean(state.commandSurface)
  });
  const footerSurface = renderFullscreenFooterSurface(state, {
    footerBudget,
    scrollBack: options.scrollBack === true,
    // 菜单与用量卡都会让可选段退焦；瞬态通知只是显示层叠加，不改变 status line 配色。
    deemphasizeComposer: framePopover !== null && framePopover.kind !== 'notice'
  });
  const footerLayout = footerSurface.layout;
  const windowRows = Math.max(0, rows - footerLayout.lines.length);
  // 覆盖 spacer 及输入框上方的附属提示，而不改变窗口高度或压住输入框。
  const composerAnchorRow = footerSurface.composerTopRow === undefined
    ? windowRows
    : windowRows + Math.max(0, 1 + footerSurface.composerTopRow - footerSurface.droppedHeadRows);
  const popoverRender = framePopover === null || !footerSurface.allowOverlay
    ? null
    : renderFramePopover(framePopover, {state, rows, windowRows, anchorRow: composerAnchorRow});
  // 只有遮挡型接管焦点与指针；瞬态通知不改变光标可见性，也不降焦会话。
  const blocking = popoverRender?.overlay.kind === 'blocking';

  return {
    footer: {
      ...footerLayout,
      regions: [...stampFooterRegions(footerLayout, state.footerInteractionId || null), ...(footerLayout.regions ?? [])],
      showCursor: footerLayout.showCursor && !blocking
    },
    rows,
    windowRows,
    ...(popoverRender ? {overlay: popoverRender.overlay} : {}),
    ...(blocking ? {transcriptDim: createTranscriptDimPalette(state.theme)} : {}),
    overlayRegions: popoverRender?.regions ?? []
  };
}

/**
 * 渲染尚未提交的会话尾部（streaming、reasoning、tool 预览、shell 输出等）。
 * 跟随态下它贴在会话窗口底部；回看态不参与窗口，避免历史阅读被流式内容干扰。
 */
export function renderPendingConversationLines(state: RenderState, maxLines: number): string[] {
  return state.pending ? renderPendingAssistantLines(state.pending, state.width, maxLines, state.theme) : [];
}

/** 归一化终端行数；未知或非法尺寸回退到稳定默认值，避免生成非法帧。 */
export function resolveRows(rows: number | undefined): number {
  return Number.isFinite(rows) ? Math.max(1, Math.floor(Number(rows))) : DEFAULT_TERMINAL_ROWS;
}

/**
 * 把会话窗口切片与 footer 行组合成整帧。
 * 窗口不足一屏时在窗口尾部补空行，让 footer 始终贴住屏幕底部；帧长恒为 `rows`。
 */
export function composeFullscreenFrame(windowLines: string[], layout: FullscreenFrameLayout): string[] {
  const window = windowLines.slice(0, layout.windowRows);

  while (window.length < layout.windowRows) {
    window.push('');
  }

  const dim = layout.transcriptDim;
  const transcript = dim ? window.map((line) => dimTranscriptLine(line, dim)) : window;
  const frame = [...transcript, ...layout.footer.lines];

  if (layout.overlay) {
    applyOverlay(frame, layout.overlay);
  }

  if (frame.length > layout.rows) {
    // 极端窄屏兜底：保留底部 footer，丢弃溢出的窗口顶部。
    return frame.slice(frame.length - layout.rows);
  }

  while (frame.length < layout.rows) {
    frame.push('');
  }

  return frame;
}

/**
 * 把浮层覆盖到屏幕对应行。
 *
 * 遮挡型整行替换；瞬态型只替换右侧列区间，左侧会话片段按显示列截断后保留。
 * 两端复位以隔离底层会话的样式，避免上一行残留的着色串进浮层；
 * 矩形容量按 windowRows 推导、锚点取 composer 行，因此始终落在整帧范围内。
 */
function applyOverlay(frame: string[], overlay: FullscreenOverlay): void {
  overlay.lines.forEach((line, index) => {
    const row = overlay.topRow + index;
    frame[row] = overlay.kind === 'blocking'
      ? `${ansi.reset()}${line}${ansi.reset()}`
      // 瞬态型只替换右侧列区间：左侧会话片段按显示列截断并补齐，样式在卡片前复位。
      : `${truncateStyledLine(frame[row], overlay.columnStart - 1)}${ansi.reset()}${line}${ansi.reset()}`;
  });
}
