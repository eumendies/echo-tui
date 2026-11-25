import { calculateFooterMaxLines, offsetCandidates, renderFooterInputSurface, stampFooterRegions } from '../render/footer';
import { constrainLayoutTail } from '../render/footer/window';
import { renderPendingAssistantLines } from '../render/blocks/pending-preview-renderer';
import { renderScrollBottomSlot, SCROLL_BOTTOM_REGION_KEY } from './scroll-bottom-slot';

import type { FooterLayout, RenderState } from '../types/render';

/** 会话窗口在任意终端高度下至少保留的行数；footer 与面板预算都用它推导。 */
export const MIN_TRANSCRIPT_ROWS = 3;

const DEFAULT_TERMINAL_ROWS = 24;

export type FullscreenFrameLayout = {
  footer: FooterLayout; // footer 区域的逐行布局，坐标仍相对 footer 自身。
  rows: number; // 归一化后的终端总行数，帧形状与光标换算都以它为准。
  windowRows: number; // 会话窗口可用行数 = rows - footer 行数。
};

export type FullscreenFrameLayoutOptions = {
  scrollBack?: boolean; // 视口是否处于回看态；true 时 footer 首行显示「回到底部」控件。
};

/**
 * 全屏垂直预算：先给会话窗口保留保底行数，其余高度交给 footer。
 *
 * 与 inline 的 `rows - 2`（顶部两行安全区）不同，全屏把「footer 可用行数」显式算出来，
 * 再交给共享的输入区渲染；同一份预算也供 `view-command-port` 推导面板可见高度，
 * 两处必须来自同一次计算，否则面板滚动上界会比实际可见高度多一行。
 *
 * footer 的首行与堆叠由本函数自己拥有：inline 的「pending 预览 + 固定空行」结构在这里
 * 换成单个槽位行（跟随态空行、回看态「回到底部」），未提交尾部由会话窗口承担。
 */
export function renderFullscreenFrameLayout(state: RenderState, options: FullscreenFrameLayoutOptions = {}): FullscreenFrameLayout {
  const rows = resolveRows(state.rows);
  // 与 view-command-port 共用同一份预算推导，避免面板滚动上界与实际可见高度差一行。
  const footerBudget = calculateFooterMaxLines(rows, MIN_TRANSCRIPT_ROWS);
  const surface = renderFooterInputSurface(state, footerBudget);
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
    wheelCandidates: offsetCandidates(surface.wheelCandidates, 1)
  };
  const clipped = constrainLayoutTail(layout, footerBudget);
  const regions = stampFooterRegions(clipped, state.footerInteractionId || null);
  // 极小终端会从头裁掉槽位行；区域必须跟着消失，否则会命中被顶上来的输入区首行。
  if (slot?.region && clipped.lines.length === layout.lines.length) {
    regions.push(slot.region);
  }

  return {
    footer: {...clipped, regions},
    rows,
    windowRows: Math.max(0, rows - clipped.lines.length)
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

  const frame = [...window, ...layout.footer.lines];

  if (frame.length > layout.rows) {
    // 极端窄屏兜底：保留底部 footer，丢弃溢出的窗口顶部。
    return frame.slice(frame.length - layout.rows);
  }

  while (frame.length < layout.rows) {
    frame.push('');
  }

  return frame;
}
