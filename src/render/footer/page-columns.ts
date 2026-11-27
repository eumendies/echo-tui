/**
 * 整屏页面的通用列宽与尺寸下限：页边距随宽度收紧，宽终端分双栏。
 *
 * 页面渲染器与滚动上界推导共用这一份，避免两边对「预览列有多宽」给出不同答案。
 */
import { safeRenderWidth } from '../layout';

export const PAGE_MIN_COLUMNS = 30; // 窄于此值只能显示一行尺寸提示。
export const PAGE_MIN_ROWS = 14; // 矮于此值放不下页面外壳与一行主体。

export type PageColumns = {
  margin: number; // 左右页边距列数。
  contentWidth: number; // 去掉页边距后的可用宽度。
  split: boolean; // 是否左右分栏。
  leftWidth: number; // 左栏列宽。
  rightWidth: number; // 右栏列宽（含分栏分隔的 3 列间距）。
};

/** 按终端列数推导页面列宽预算。 */
export function calculatePageColumns(columns: number): PageColumns {
  const safeWidth = safeRenderWidth(columns);
  const margin = safeWidth >= 70 ? 3 : safeWidth >= 45 ? 2 : 1;
  const contentWidth = Math.max(1, safeWidth - margin * 2);
  const split = contentWidth >= 82;
  const leftWidth = split
    ? Math.min(39, Math.max(25, Math.floor(contentWidth * 0.32)), Math.max(1, contentWidth - 15))
    : contentWidth;

  return {margin, contentWidth, split, leftWidth, rightWidth: Math.max(1, contentWidth - leftWidth - (split ? 3 : 0))};
}

/** 页面是否窄或矮到只能显示一行尺寸提示。 */
export function isPageTooSmall(columns: number, rows: number): boolean {
  return safeRenderWidth(columns) < PAGE_MIN_COLUMNS || rows < PAGE_MIN_ROWS;
}
