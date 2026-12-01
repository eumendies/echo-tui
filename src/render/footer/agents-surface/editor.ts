/**
 * `/agents` 的文本编辑视窗：单行字段与 instructions 多行编辑器。
 *
 * 两个投影都只回答「窗口里显示哪些字符、光标相对正文左边缘在第几列」，
 * 不关心外框：inline 卡片补 `│ ` 前缀，整屏页面补页边距，
 * 因此同一个光标在两种呈现下不会出现一列偏差。
 */
import * as ansi from '../../../terminal/ansi';
import { displayWidth } from '../../layout';
import { activeBackground, renderFocusBar, tokenText, type FooterTheme } from '../../colors';
import { clampPlainText, padVisibleText } from '../text';
import { calculateColumnGap, calculateRightColumnWidth, clampCellText, projectSingleLineEditor, resolveCursorWindow, splitEditorText, splitLogicalRows } from '../cells';

import type { AgentsCommandSurface } from '../../../types/command';

export type AgentsEditorProjection = {
  cells: string[]; // 已着色、未加外框的正文行。
  cursorColumn: number; // 相对正文左边缘的光标列。
  cursorRow: number; // 光标在 cells 内的行号。
  showCursor: boolean; // 编辑态为 true。
};

/**
 * 行内字段编辑态：保持右列对齐，并额外为行尾光标保留一列，防止光标落到外框或页边距上。
 * 返回的 `cursorColumn` 是相对正文左边缘的列，已含焦点竖条占用的 1 列。
 */
export function renderEditingFieldCell(label: string, text: string, cursor: number, contentWidth: number, theme: FooterTheme): {cell: string; cursorColumn: number} {
  const rowWidth = Math.max(1, contentWidth - 1);
  const desiredValueWidth = Math.max(1, displayWidth(text.replace(/\n/gu, ' ')) + 1);
  const calculatedValueWidth = calculateRightColumnWidth(desiredValueWidth, displayWidth(label), rowWidth, 1);
  const valueWidth = Math.max(1, calculatedValueWidth);
  const labelWidth = Math.max(0, rowWidth - valueWidth);
  const prefix = labelWidth > 0 ? ' ' : '';
  const gapWidth = calculateColumnGap(labelWidth, displayWidth(prefix), valueWidth);
  const projected = projectSingleLineEditor(text, cursor, valueWidth);
  const labelText = tokenText(theme, 'accentStrong', ansi.bold(clampCellText(label, Math.max(0, labelWidth - displayWidth(prefix) - gapWidth))));
  const body = `${padVisibleText(`${prefix}${labelText}`, labelWidth)}${padVisibleText(projected.text, valueWidth)}`;
  return {
    cell: `${renderFocusBar(theme)}${activeBackground(theme, body)}`,
    cursorColumn: 1 + labelWidth + projected.cursorColumn
  };
}

/** instructions 多行编辑器：按逻辑行开窗，光标行始终可见。 */
export function renderInstructionsEditorCells(
  surface: AgentsCommandSurface,
  text: string,
  contentWidth: number,
  bodyBudget: number
): AgentsEditorProjection {
  const clusters = splitEditorText(text);
  const cursor = Math.min(Math.max(0, surface.editCursor || 0), clusters.length);
  // 卡片编辑器不折行：长行交给 `projectSingleLineEditor` 横向开窗，光标行内位置用 grapheme 下标。
  const logical = splitLogicalRows(clusters, cursor);
  const lines = logical.rows.map((row) => row.text);
  const {start, visibleCount, showUpHint} = resolveCursorWindow(lines.length, logical.cursorRow, bodyBudget);
  const visible = lines.slice(start, start + visibleCount);
  const cells = visible.map((line, index) => {
    const absoluteRow = start + index;
    const projected = absoluteRow === logical.cursorRow
      ? projectSingleLineEditor(line, logical.cursorIndex, contentWidth)
      : {text: clampPlainText(line, contentWidth), cursorColumn: 0};
    return projected.text;
  });
  const activeLine = lines[logical.cursorRow] || '';
  const activeProjection = projectSingleLineEditor(activeLine, logical.cursorIndex, contentWidth);
  if (showUpHint) cells.unshift(ansi.dim(`  ↑ ${start} 行`));
  return {
    cells,
    cursorColumn: activeProjection.cursorColumn,
    cursorRow: Number(showUpHint) + logical.cursorRow - start,
    showCursor: true
  };
}
