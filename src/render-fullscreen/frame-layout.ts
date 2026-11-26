import { calculateFooterMaxLines, offsetCandidates, stampFooterRegions } from '../render/footer-layout-utils';
import { renderCommandSurface } from '../render/footer/command-surfaces';
import { constrainLayoutTail } from '../render/footer/window';
import { renderPendingAssistantLines } from '../render/blocks/pending-preview-renderer';
import { colorToRgb, resolveFooterTheme } from '../render/colors';
import * as ansi from '../terminal/ansi';
import { renderFullscreenComposerSurface } from './footer/composer-surface';
import { renderScrollBottomSlot, SCROLL_BOTTOM_REGION_KEY } from './footer/scroll-bottom-slot';
import { renderStatusLinePopover } from './footer/status-line-popover';
import { dimTranscriptLine, type TranscriptDimPalette } from './transcript/dim';

import type { FooterLayout, RenderState } from '../types/render';
import type { PointerRegion } from '../types/pointer';
import type { ActiveFullscreenPopover } from '../types/fullscreen-popover';

/** 会话窗口在任意终端高度下至少保留的行数；footer 与面板预算都用它推导。 */
export const MIN_TRANSCRIPT_ROWS = 3;

const DEFAULT_TERMINAL_ROWS = 24;

/** 通栏浮层：屏幕内 0-based 起始行与逐行内容；每行恰好覆盖安全渲染宽度。 */
export type FullscreenOverlay = {
  topRow: number; // 屏幕内 0-based 起始行。
  lines: string[]; // 每行占满安全渲染宽度，从第 1 列开始。
};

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
  popover?: ActiveFullscreenPopover | null; // 由输入仲裁选定的一份快照，供整帧布局和命中投影共用。
};

/**
 * 全屏垂直预算：先给会话窗口保留保底行数，其余高度交给 footer。
 *
 * 与 inline 的 `rows - 2`（顶部两行安全区）不同，全屏把「footer 可用行数」显式算出来，
 * 再交给全屏输入区或现有命令面板；同一份预算也供 `view-command-port` 推导面板可见高度，
 * 两处必须来自同一次计算，否则面板滚动上界会比实际可见高度多一行。
 *
 * footer 的首行与堆叠由本函数自己拥有：inline 的「pending 预览 + 固定空行」结构在这里
 * 换成单个槽位行（跟随态空行、回看态「回到底部」），未提交尾部由会话窗口承担。
 */
export function renderFullscreenFrameLayout(state: RenderState, options: FullscreenFrameLayoutOptions = {}): FullscreenFrameLayout {
  const rows = resolveRows(state.rows);
  // 与 view-command-port 共用同一份预算推导，避免面板滚动上界与实际可见高度差一行。
  const footerBudget = calculateFooterMaxLines(rows, MIN_TRANSCRIPT_ROWS);
  // 浮层只在普通输入态出现：command surface 自带提示行，其余两种 surface 都有 status line。
  // rows 为 1 时窗口行数为 0，浮层无处安放，提前短路。
  const activePopover = options.popover;
  const picker = activePopover?.snapshot.kind === 'status-line-picker' && activePopover.snapshot.items.length && !state.commandSurface && rows > 1
    ? activePopover
    : null;
  const inputRows = footerBudget - 1;
  const surface: FooterLayout & {composerTopRow?: number} = state.commandSurface
    ? renderCommandSurface(state.commandSurface, state.width || 80, {maxLines: Math.max(1, inputRows), theme: state.theme, view: state.commandView})
    : renderFullscreenComposerSurface(state, inputRows, picker !== null);
  const slot = renderScrollBottomSlot(state.width, {
    scrollBack: options.scrollBack === true,
    hovered: state.hoveredRegionId === SCROLL_BOTTOM_REGION_KEY,
    mouseInteractionEnabled: state.mouseInteractionEnabled === true,
    theme: state.theme
  });
  // 首行是本层自己的槽位：回看态只换文本，不增删行，会话窗口高度与 footer 屏幕首行因此不动。
  const layout = {
    lines: [slot?.line ?? '', ...surface.lines],
    cursorRow: 1 + surface.cursorRow,
    cursorColumn: surface.cursorColumn,
    showCursor: surface.showCursor,
    clickCandidates: offsetCandidates(surface.clickCandidates, 1),
    wheelCandidates: offsetCandidates(surface.wheelCandidates, 1),
    regions: [...(slot?.region ? [slot.region] : []), ...(offsetCandidates(surface.regions, 1) ?? [])]
  };
  const clipped = constrainLayoutTail(layout, footerBudget);
  const clippedHeadRows = layout.lines.length - clipped.lines.length;
  const windowRows = Math.max(0, rows - clipped.lines.length);
  // 覆盖 spacer 及输入框上方的附属提示，而不改变窗口高度或压住输入框。
  const composerTopRow = surface.composerTopRow;
  const anchorRow = composerTopRow === undefined
    ? windowRows
    : windowRows + Math.max(0, 1 + composerTopRow - clippedHeadRows);
  const popover = picker ? renderStatusLinePopover({state, snapshot: picker.snapshot, owner: picker.owner, rows, windowRows, anchorRow}) : null;
  const colors = resolveFooterTheme(state.theme).colors;

  return {
    footer: {
      ...clipped,
      regions: [...stampFooterRegions(clipped, state.footerInteractionId || null), ...(clipped.regions ?? [])],
      showCursor: clipped.showCursor && !popover
    },
    rows,
    windowRows,
    ...(popover ? {
      overlay: popover.overlay,
      transcriptDim: {foreground: colorToRgb(colors.text), background: colorToRgb(colors.codeBackground)}
    } : {}),
    overlayRegions: popover ? popover.regions : []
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
 * 把通栏浮层覆盖到屏幕对应行：每行占满安全渲染宽度，整行替换。
 * 两端复位以隔离底层会话的样式，避免上一行残留的着色串进面板；
 * 矩形容量按 windowRows 推导、锚点取 composer 行，因此始终落在整帧范围内。
 */
function applyOverlay(frame: string[], overlay: FullscreenOverlay): void {
  overlay.lines.forEach((line, index) => {
    frame[overlay.topRow + index] = `${ansi.reset()}${line}${ansi.reset()}`;
  });
}
