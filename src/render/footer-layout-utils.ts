/** 两个后端共用的 footer 预算与区域坐标运算。 */
import type {FooterClickCandidate, FooterLayout, FooterWheelCandidate} from '../types/render';
import type {PointerRect, PointerRegion} from '../types/pointer';

const DEFAULT_TERMINAL_ROWS = 24;
/** Inline 在屏幕顶部保留的安全行数。 */
export const FOOTER_TOP_PADDING_LINES = 2;

/**
 * 给可见候选区域补上归属身份与坐标空间，转成路由层可直接使用的完整区域。
 * 没有 pointer consumer 时不产出可执行区域，使"区域集合 == 可执行集合"保持在布局层。
 *
 * hover 语义由候选或布局自己声明：命令面板与整屏页面的可选中列表行是 `highlight`（只高亮），
 * 其余控件沿用缺省的 `select`（hover 即选中）。同一布局里个别控件的手感不同时（例如
 * choice 卡片的 tab 与选项），由候选自己声明覆盖布局默认。
 */
export function stampFooterRegions(layout: FooterLayout, owner: string | null): PointerRegion[] {
  if (!owner) {
    return [];
  }

  const hover = layout.hover ?? 'select';

  return [
    ...(layout.clickCandidates || []).map((region): PointerRegion => ({
      kind: 'click',
      space: 'footer',
      owner,
      target: {kind: 'command', target: region.target},
      ...boundsOf(region),
      hover: region.hover ?? hover
    })),
    ...(layout.wheelCandidates || []).map((region): PointerRegion => ({
      kind: 'wheel',
      space: 'footer',
      owner,
      target: {pane: region.pane},
      ...boundsOf(region)
    }))
  ];
}

/** 复制区域矩形，确保帧快照与布局对象不共享可写引用。 */
function boundsOf(region: FooterClickCandidate | FooterWheelCandidate): PointerRect {
  return {
    rowStart: region.rowStart,
    rowEnd: region.rowEnd,
    columnStart: region.columnStart,
    columnEnd: region.columnEnd
  };
}

/**
 * 把候选区域平移到目标行坐标系（surface 相对行 → footer 相对行）。
 * 空列表或未提供时保持"未提供"，避免下游为无候选的帧处理空数组。
 */
export function offsetCandidates<T extends PointerRect>(candidates: T[] | undefined, rowOffset: number): T[] | undefined {
  if (!candidates || candidates.length === 0) {
    return undefined;
  }

  return candidates.map((candidate) => ({...candidate, rowStart: candidate.rowStart + rowOffset, rowEnd: candidate.rowEnd + rowOffset}));
}

/**
 * 根据终端总行数与顶部预留计算 footer 可占用高度。
 * inline 预留两行避免局部 footer 写入 scrollback；fullscreen 用「会话窗口保底行数」作为预留。
 */
export function calculateFooterMaxLines(rows: number | undefined, reservedTopRows = FOOTER_TOP_PADDING_LINES): number {
  const terminalRows = Number.isFinite(rows) ? Number(rows) : DEFAULT_TERMINAL_ROWS;
  return Math.max(1, Math.floor(terminalRows) - reservedTopRows);
}
