/**
 * 列表行的 hover 判定与底色：footer 命令面板与整屏页面的列表行共用一份口径。
 *
 * 区域身份沿用路由层的派生（`owner` + 语义目标），因此这里不需要知道键格式；
 * 没有归属身份（鼠标交互关闭或未接管）时恒为 false。
 */
import { colorBackground, hoverSurfaceBackground, type FooterTheme } from '../colors';
import { createPointerRegionKey } from '../pointer-frame';
import { padVisibleText } from './text';
import * as ansi from '../../terminal/ansi';

import type { FooterMouseTarget } from '../../types/render';

/** 一帧的 hover 上下文：归属身份与当前被悬停的区域身份。 */
export type HoverContext = {
  owner?: string | null; // 区域归属身份；缺省表示本帧不产出可交互区域。
  hoveredRegionId?: string; // 当前帧被悬停的区域身份。
};

/** 该语义目标是否正被指针悬停。 */
export function isRowHovered(context: HoverContext | undefined, target: FooterMouseTarget): boolean {
  if (!context?.owner || !context.hoveredRegionId) {
    return false;
  }

  return createPointerRegionKey({owner: context.owner, kind: 'click', target: {kind: 'command', target}}) === context.hoveredRegionId;
}

/**
 * 悬停行的轻微底色：补满行宽后铺一层，与 status line 浮层共用同一档对比度。
 * 传入行已带自身缩进与样式，这里只负责补齐尾部空列并包底色。
 */
export function paintHoverRow(theme: FooterTheme, row: string, width: number): string {
  const padded = padVisibleText(row, Math.max(0, width));

  return applyHoverBackground(theme, padded);
}

/**
 * 行内片段的悬停底色：只包住传入片段，不补齐行宽。
 *
 * 用于 tab 这类嵌在边框或整行底色里的片段——整行铺底会连边框一起染色。
 */
export function paintHoverSegment(theme: FooterTheme, segment: string): string {
  return applyHoverBackground(theme, segment);
}

/** 逐段重压悬停底色：片段内可能带 reset，整段包一层会让后半段失去背景。 */
function applyHoverBackground(theme: FooterTheme, text: string): string {
  const background = hoverSurfaceBackground(theme);

  return text
    .split(ansi.reset())
    .map((segment) => segment === '' ? '' : colorBackground(background, segment))
    .join(ansi.reset());
}
