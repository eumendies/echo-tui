/**
 * `/agents` 的正文投影：列表主从/堆叠、详情与表单的焦点窗口、空范围提示。
 *
 * 这里只决定「哪些条目可见、摘要放哪一栏、光标落在第几行」，产出不含外框的单元格；
 * 外框、列宽与预算分配由各自的外壳（inline 卡片 / 整屏页面）负责，
 * 因此两种呈现共享同一份窗口与分区逻辑，只在几何上不同。
 */
import * as ansi from '../../../terminal/ansi';
import { createSelectedWindowRows } from '../window';
import { resolveSelectionIndex } from '../../../types/command';
import { composeColumns, entryLabel, normalizeEntry, renderEmptyCell, renderListWindowCells, renderRowCell, renderSectionTitle, sectionLabelOf } from './rows';
import { renderSummaryBodyCells, renderSummaryCells, renderSummaryCellsWrapped } from './summary';
import { renderEditingFieldCell, renderInstructionsEditorCells } from './editor';
import { normalizeEditorText } from './text';

import type { AgentsCommandSurface } from '../../../types/command';
import type { FooterTheme } from '../../colors';

export type AgentsBodyProjection = {
  cells: string[]; // 已着色、未加外框的正文行。
  cursorColumn: number; // 相对正文左边缘的光标列；无编辑焦点时为 0。
  cursorRow: number; // 光标在 cells 内的行号；无编辑焦点时指向末行。
  showCursor: boolean; // 文本编辑态才显示真实终端光标。
};

// 列表改为主从双栏所需的最小正文宽度：卡片与整屏页面同源，避免页面在更窄处提前分栏。
const AGENTS_WIDE_CONTENT_MIN_WIDTH = 87;
const LIST_DIVIDER_WIDTH = 3; // 两栏之间的 ` │ ` 固定占 3 列。
const LIST_LEFT_MAX_WIDTH = 42; // 左栏上限，避免宽终端里列表被拉得过长。
const LIST_LEFT_MIN_WIDTH = 28; // 左栏下限，保证名称与状态至少不被压成省略号。
const LIST_LEFT_RATIO = 0.38; // 左栏占正文宽度的比例，其余交给摘要。
const SUMMARY_BODY_MIN_ROWS = 4; // 正文块存在时优先保留的行数（含标签行），避免被长摘要挤没。

/** 左右分栏的几何：右侧宽度为 0 表示该呈现方式不分栏。 */
export type AgentsListColumns = {
  divider: string; // 两栏之间的分隔串，已含两侧空格与着色。
  leftWidth: number; // 列表栏列宽。
  rightWidth: number; // 摘要栏列宽；0 表示上下堆叠。
};

/**
 * 列表层级的左右栏宽：卡片与整屏页面共用同一组断点与比例。
 *
 * 呈现方式只换页边距与分隔符着色，不改变「多宽才分栏」；否则同一终端尺寸下
 * 卡片堆叠、页面却分栏，两边的截断表现会打架。只有列表层级且存在摘要时才可能分栏，
 * 因此调用方不必重复判断。
 */
export function resolveAgentsListColumns(surface: AgentsCommandSurface, contentWidth: number): {leftWidth: number; rightWidth: number} | undefined {
  if (surface.mode !== 'list' || !surface.summary || contentWidth < AGENTS_WIDE_CONTENT_MIN_WIDTH) {
    return undefined;
  }

  const leftWidth = Math.min(LIST_LEFT_MAX_WIDTH, Math.max(LIST_LEFT_MIN_WIDTH, Math.floor((contentWidth - LIST_DIVIDER_WIDTH) * LIST_LEFT_RATIO)));
  return {leftWidth, rightWidth: Math.max(1, contentWidth - leftWidth - LIST_DIVIDER_WIDTH)};
}

export type AgentsBodyOptions = {
  budget: number; // 正文可用行数。
  columns?: AgentsListColumns; // 列表层级的分栏几何；省略时按单栏处理。
  summaryBody?: string; // 选中定义的正文预览；堆叠与分栏都在摘要之后折行显示。
  summaryLimit?: number; // 上下堆叠时摘要最多占用的行数；缺省表示不限制。
  theme: FooterTheme; // footer 主题。
  width: number; // 单栏正文宽度。
  wrapSummaryText?: boolean; // true 时摘要里的长字段与描述折行显示（整屏页面）。
};

/** 把领域选中标识投影为可见下标；标识失效时回落到首行。 */
export function resolveRowIndex(surface: AgentsCommandSurface): number {
  return resolveSelectionIndex(surface.content.entries, (focus) => focus.entry.id, surface.selectedId);
}

/** 按当前层级选择正文投影；所有分支都产出同一份「单元格 + 光标」结构。 */
export function projectAgentsBody(surface: AgentsCommandSurface, options: AgentsBodyOptions): AgentsBodyProjection {
  const editText = surface.editText === undefined ? undefined : normalizeEditorText(surface.editText);
  if (surface.mode === 'instructions' && surface.editText !== undefined) {
    return renderInstructionsEditorCells(surface, editText || '', options.width, options.budget);
  }

  if (surface.content.entries.length === 0) {
    return withoutCursor([renderEmptyCell()]);
  }

  if (surface.mode === 'list') {
    return renderListBody(surface, options);
  }

  return renderRowsBody(surface, editText, options.width, options.budget, options.theme);
}

/** 列表层级：分栏时左右逐行合并，单栏时先列表后摘要；两种布局都把剩余行留给正文块。 */
function renderListBody(surface: AgentsCommandSurface, options: AgentsBodyOptions): AgentsBodyProjection {
  const selectedIndex = resolveRowIndex(surface);
  const summary = surface.summary;
  if (!summary) {
    return withoutCursor(renderListWindowCells(surface.content.entries, selectedIndex, options.budget, options.width, options.theme));
  }

  const summaryCells = (budget: number, width: number): string[] => options.wrapSummaryText
    ? renderSummaryCellsWrapped(summary, width, budget, options.theme)
    : renderSummaryCells(summary, width, budget, options.theme);
  const bodyCells = (budget: number, width: number): string[] => options.summaryBody
    ? renderSummaryBodyCells(options.summaryBody, width, budget, options.theme)
    : [];
  // 正文块存在时先给它保底行数：长摘要只用到「可用行数减保底」，正文因此不会被挤成 0 行。
  const bodyReserve = (available: number): number => options.summaryBody
    ? Math.min(SUMMARY_BODY_MIN_ROWS, Math.max(1, Math.floor(available / 3)))
    : 0;
  const columns = options.columns;

  if (columns && columns.rightWidth > 0) {
    const listRows = renderListWindowCells(surface.content.entries, selectedIndex, options.budget, columns.leftWidth, options.theme);
    const reserve = bodyReserve(options.budget);
    // 有正文时同时预留它与摘要之间的空行，摘要不得吃满整栏。
    const summaryRows = summaryCells(Math.max(1, options.budget - (reserve > 0 ? reserve + 1 : 0)), columns.rightWidth);
    const bodyBudget = Math.max(0, options.budget - summaryRows.length - (summaryRows.length > 0 ? 1 : 0));
    const bodyRows = bodyCells(bodyBudget, columns.rightWidth);
    const rightRows = [...summaryRows, ...(bodyRows.length > 0 && summaryRows.length > 0 ? [''] : []), ...bodyRows];
    const rowCount = Math.min(Math.max(listRows.length, rightRows.length), options.budget);
    const cells: string[] = [];
    for (let index = 0; index < rowCount; index += 1) {
      cells.push(composeColumns(listRows[index] || '', rightRows[index] || '', columns.leftWidth, columns.rightWidth, columns.divider));
    }
    return withoutCursor(cells);
  }

  const width = options.width;
  const listCells = (budget: number): string[] => renderListWindowCells(surface.content.entries, selectedIndex, budget, width, options.theme);
  if (options.budget <= 1) {
    return withoutCursor(listCells(options.budget));
  }

  // 三段预算合计不超过 budget：列表与摘要先各取一半，条目不足时省下的行连同剩余预算一起给正文。
  const dividerRows = options.budget >= 3 ? 1 : 0;
  const room = options.budget - dividerRows;
  const listBudget = Math.max(1, Math.ceil(room / 2));
  const listRows = listCells(listBudget);
  const available = room - listRows.length;
  const reserve = bodyReserve(available);
  // 摘要上限按条目实际占用后的剩余行计算：条目少时把空行让给摘要与正文。
  const summaryBudget = Math.max(1, Math.min(options.summaryLimit ?? Number.POSITIVE_INFINITY, available - reserve));
  const divider = dividerRows > 0 ? [renderSectionTitle('当前项', width, options.theme)] : [];
  const summaryRows = summaryCells(summaryBudget, width);
  const bodyRows = bodyCells(Math.max(0, available - summaryRows.length), width);
  return withoutCursor([...listRows, ...divider, ...summaryRows, ...bodyRows]);
}

/** 详情与表单：先按焦点选择窗口，再插入不参与 selectedIndex 的分区标题；超出预算时收缩条目窗口重试。 */
function renderRowsBody(
  surface: AgentsCommandSurface,
  editText: string | undefined,
  contentWidth: number,
  bodyBudget: number,
  theme: FooterTheme
): AgentsBodyProjection {
  const selectedIndex = resolveRowIndex(surface);
  for (let itemBudget = bodyBudget; itemBudget >= 1; itemBudget -= 1) {
    const projected = projectRowsWindow(surface, selectedIndex, itemBudget, editText, contentWidth, theme, true);
    if (projected.cells.length <= bodyBudget) return projected;
  }
  return projectRowsWindow(surface, selectedIndex, bodyBudget, editText, contentWidth, theme, false);
}

function projectRowsWindow(
  surface: AgentsCommandSurface,
  selectedIndex: number,
  itemBudget: number,
  editText: string | undefined,
  contentWidth: number,
  theme: FooterTheme,
  showSections: boolean
): AgentsBodyProjection {
  const cells: string[] = [];
  let cursorRow = 0;
  let cursorColumn = 0;
  let showCursor = false;
  let previousSection: string | undefined;
  const visibleRows = createSelectedWindowRows(surface.content.entries, selectedIndex, itemBudget);

  for (const windowRow of visibleRows) {
    if (windowRow.kind === 'more') {
      cells.push(ansi.dim(`  ${windowRow.direction === 'up' ? '↑' : '↓'} ${windowRow.count} 更多`));
      continue;
    }

    const active = windowRow.index === selectedIndex;
    const focus = normalizeEntry(windowRow.item);
    if (showSections && focus.group && focus.group !== previousSection) {
      cells.push(renderSectionTitle(sectionLabelOf(focus.group), contentWidth, theme));
    }
    previousSection = focus.group;
    if (active && editText !== undefined && surface.editField && focus.entry.id === surface.editField) {
      const editing = renderEditingFieldCell(entryLabel(focus), editText, surface.editCursor || 0, contentWidth, theme);
      cursorRow = cells.length;
      cursorColumn = editing.cursorColumn;
      showCursor = true;
      cells.push(editing.cell);
      continue;
    }
    cells.push(renderRowCell(focus, active, contentWidth, theme));
  }

  return {cells, cursorColumn, cursorRow, showCursor};
}

/** 非编辑态的投影：光标指向末行，外壳据此隐藏真实光标。 */
function withoutCursor(cells: string[]): AgentsBodyProjection {
  return {cells, cursorColumn: 0, cursorRow: Math.max(0, cells.length - 1), showCursor: false};
}
