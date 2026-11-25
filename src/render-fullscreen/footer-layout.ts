import { calculateFooterMaxLines, renderFooterLayout } from '../render/footer';
import { renderPendingAssistantLines } from '../render/blocks/pending-preview-renderer';

import type { FooterLayout, RenderState } from '../types/render';

/** 会话窗口在任意终端高度下至少保留的行数；footer 与面板预算都用它推导。 */
export const MIN_TRANSCRIPT_ROWS = 3;

const DEFAULT_TERMINAL_ROWS = 24;

export type FullscreenFrameLayout = {
  footer: FooterLayout; // footer 区域的逐行布局，坐标仍相对 footer 自身。
  rows: number; // 归一化后的终端总行数，帧形状与光标换算都以它为准。
  windowRows: number; // 会话窗口可用行数 = rows - footer 行数。
};

/**
 * 全屏垂直预算：先给会话窗口保留保底行数，其余高度交给 footer。
 *
 * 与 inline 的 `rows - 2`（顶部两行安全区）不同，全屏把「footer 可用行数」作为
 * `footerMaxLines` 显式传给既有布局函数，复用它内部的裁剪与窗口化逻辑，不再借用顶部预留换算。
 * 同一份预算也供 `view-command-port` 推导面板可见高度，两处必须来自同一次计算，
 * 否则面板滚动上界会比实际可见高度多一行。
 *
 * 同时抑制 pending 预览行：未提交尾部由会话窗口承担，footer 高度只随输入区变化。
 */
export function renderFullscreenFrameLayout(state: RenderState): FullscreenFrameLayout {
  const rows = resolveRows(state.rows);
  // 与 view-command-port 共用同一份预算推导，避免面板滚动上界与实际可见高度差一行。
  const footerBudget = calculateFooterMaxLines(rows, MIN_TRANSCRIPT_ROWS);
  // 未提交尾部属于会话流，由窗口承担；footer 只保留输入区与状态行，高度因此不随流式内容抖动。
  // pending 仍传给布局函数，让 status line 的 thinking/working 计时与 inline 保持一致。
  const footer = renderFooterLayout(
    state,
    {footerMaxLines: footerBudget, suppressPendingPreview: true}
  );

  return {
    footer,
    rows,
    windowRows: Math.max(0, rows - footer.lines.length)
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
