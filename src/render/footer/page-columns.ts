/**
 * 整屏页面的通用列宽与尺寸下限：页边距随宽度收紧，宽终端分双栏。
 *
 * 页面渲染器与滚动上界推导共用这一份，避免两边对「预览列有多宽」给出不同答案。
 */
import { safeRenderWidth } from '../layout';

export const PAGE_MIN_COLUMNS = 30; // 窄于此值只能显示一行尺寸提示。
export const PAGE_MIN_ROWS = 14; // 矮于此值放不下页面外壳与一行主体。
export const PAGE_MASTER_MIN_CONTENT_WIDTH = 87; // 主从双栏所需的最小正文宽度：/agents 与 /mcp 页面共用。
export const PAGE_MASTER_DIVIDER_WIDTH = 3; // 两栏之间的 ` │ ` 固定占 3 列。
export const PAGE_MASTER_LEFT_MIN_WIDTH = 28; // 左栏下限，保证名称与状态不被压成省略号。
export const PAGE_MASTER_LEFT_MAX_WIDTH = 42; // 左栏上限，避免宽终端里列表被拉得过长。
export const PAGE_MASTER_LEFT_RATIO = 0.38; // 左栏占正文宽度的比例，其余交给右栏。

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

export type PageMasterColumns = {
  leftWidth: number; // 左栏列宽。
  rightWidth: number; // 右栏列宽；两栏之间的分隔列已扣除。
};

/**
 * 主从双栏的列宽预算。
 *
 * 管理类页面（列表 + 详情/摘要）共用同一组断点与比例：同一终端下 `/agents` 与 `/mcp`
 * 必须给出同一个分栏结论，否则一个分栏、另一个堆叠，看起来像渲染错误。
 * 调用方仍各自决定「哪些视图才可能分栏」。
 */
export function resolvePageMasterColumns(contentWidth: number): PageMasterColumns | undefined {
  if (contentWidth < PAGE_MASTER_MIN_CONTENT_WIDTH) {
    return undefined;
  }

  const leftWidth = Math.min(
    PAGE_MASTER_LEFT_MAX_WIDTH,
    Math.max(PAGE_MASTER_LEFT_MIN_WIDTH, Math.floor((contentWidth - PAGE_MASTER_DIVIDER_WIDTH) * PAGE_MASTER_LEFT_RATIO))
  );

  return {leftWidth, rightWidth: Math.max(1, contentWidth - leftWidth - PAGE_MASTER_DIVIDER_WIDTH)};
}

// 管理页面为什么各自带左栏几何，而不复用上面这份比例：
// 左栏放什么决定它的下限——`/agents`、`/mcp` 放「名称 + 详情」，28–42 列够用；
// `/skills` 的五列表格固定部分就要 41 列，`/hooks` 的 24 列事件名加计数要 35 列。
// 把比例抽成 `resolveNarrowMasterColumns(min, max, ratio)` 只是把三组常量挪到调用点，
// 分栏断点与行形状的判据仍在各页，因此这里只共享「同一种行形状」的那一份推导。
