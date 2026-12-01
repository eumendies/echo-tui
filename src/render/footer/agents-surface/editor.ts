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
import { calculateColumnGap, calculateRightColumnWidth, clampCellText, splitEditorText } from '../cells';

import type { AgentsCommandSurface } from '../../../types/command';

export type EditorProjection = {
  cursorColumn: number; // 投影文本内的可见光标列。
  text: string; // 围绕光标裁剪后的单行文本。
};

export type AgentsEditorProjection = {
  cells: string[]; // 已着色、未加外框的正文行。
  cursorColumn: number; // 相对正文左边缘的光标列。
  cursorRow: number; // 光标在 cells 内的行号。
  showCursor: boolean; // 编辑态为 true。
};

/** 把单行编辑内容裁剪到光标附近，并保持 grapheme 与终端列宽边界。 */
export function projectSingleLineEditor(text: string, cursor: number, width: number): EditorProjection {
  const chars = splitEditorText(text.replace(/\n/gu, ' '));
  const cursorIndex = Math.min(Math.max(0, cursor), chars.length);
  let start = cursorIndex;
  while (start > 0) {
    const candidate = chars.slice(start - 1, cursorIndex).join('');
    const markerWidth = start - 1 > 0 ? 1 : 0;
    if (displayWidth(candidate) + markerWidth > Math.max(0, width - 1)) break;
    start -= 1;
  }
  const leftMarker = start > 0 ? '…' : '';
  const before = chars.slice(start, cursorIndex).join('');
  let end = cursorIndex;
  while (end < chars.length) {
    const candidate = chars.slice(start, end + 1).join('');
    const rightMarkerWidth = end + 1 < chars.length ? 1 : 0;
    if (displayWidth(leftMarker) + displayWidth(candidate) + rightMarkerWidth > width) break;
    end += 1;
  }
  const rightMarker = end < chars.length ? '…' : '';
  return {
    cursorColumn: displayWidth(leftMarker) + displayWidth(before),
    text: `${leftMarker}${chars.slice(start, end).join('')}${rightMarker}`
  };
}

export function createLogicalLines(chars: string[], cursor: number): {cursorColumn: number; cursorRow: number; lines: string[]} {
  const lines = [''];
  let row = 0;
  let cursorRow = 0;
  let cursorColumn = 0;
  for (let index = 0; index <= chars.length; index += 1) {
    if (index === cursor) {
      cursorRow = row;
      cursorColumn = splitEditorText(lines[row]).length;
    }
    if (index === chars.length) break;
    if (chars[index] === '\n') {
      row += 1;
      lines[row] = '';
    } else {
      lines[row] += chars[index];
    }
  }
  return {cursorColumn, cursorRow, lines};
}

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
  const logical = createLogicalLines(clusters, cursor);
  const fullVisibleCount = bodyBudget;
  const provisionalStart = Math.min(Math.max(0, logical.cursorRow - fullVisibleCount + 1), Math.max(0, logical.lines.length - fullVisibleCount));
  const showUpHint = provisionalStart > 0 && fullVisibleCount > 1;
  const visibleCount = Math.max(1, fullVisibleCount - Number(showUpHint));
  const start = Math.min(Math.max(0, logical.cursorRow - visibleCount + 1), Math.max(0, logical.lines.length - visibleCount));
  const visible = logical.lines.slice(start, start + visibleCount);
  const cells = visible.map((line, index) => {
    const absoluteRow = start + index;
    const projected = absoluteRow === logical.cursorRow
      ? projectSingleLineEditor(line, logical.cursorColumn, contentWidth)
      : {text: clampPlainText(line, contentWidth), cursorColumn: 0};
    return projected.text;
  });
  const activeLine = logical.lines[logical.cursorRow] || '';
  const activeProjection = projectSingleLineEditor(activeLine, logical.cursorColumn, contentWidth);
  if (showUpHint) cells.unshift(ansi.dim(`  ↑ ${start} 行`));
  return {
    cells,
    cursorColumn: activeProjection.cursorColumn,
    cursorRow: Number(showUpHint) + logical.cursorRow - start,
    showCursor: true
  };
}
