/** 会话选区只借用当前窗口。跨屏复制保留选中行的身份和纯文本，不回读历史。 */
import {stripAnsi} from '../../render/layout';
import {type VisibleLine, type ContentPosition, positionKey} from './record';
import {
  extractSelectionText,
  highlightSelectionLine,
  isEmptySelection,
  orderSelection,
  selectionColumnRange
} from './selection';

import type {TranscriptSelection} from './selection';
import type {TranscriptSelectionEdge, TranscriptSelectionPort} from '../../types/render';

type SelectionGeometry = {
  lines: readonly VisibleLine[]; // 本帧可选行，未稳定的尾部不在其中。
  columns: number; // 安全渲染宽度，列坐标的上界。
  rows: number; // 窗口高度，包含不可选尾部，用于判定越界。
  topRow: number; // 窗口首行的屏幕行号，从 1 开始。
};

type DragPointer = {
  row: number; // 最近一次鼠标事件的屏幕行，滚动后按此行重新命中。
  column: number; // 原始指针列，越界期间临时改用行首或行尾。
  maxRow: number; // 本次拖选到过的最下方，用于区分首行选字和向上越界。
};

type SelectedRow = {
  position: ContentPosition; // 只保留内容身份，不引用窗口行或排版结果。
  text: string; // 去掉样式的原文，用于核验和按显示列复制。
  offset: number; // 相对锚点的展示顺序，向上为负，不是全局行号。
};

type Selection = {
  path: SelectedRow[]; // 从按下到当前终点，首尾两行的内容位置即选区端点。
  anchorColumn: number; // 起点显示列，反向拖动时不变。
  headColumn: number; // 终点显示列，含该列。
  byKey: Map<string, SelectedRow>; // 按值匹配重读的行，使每帧仅需核验窗口内的交集。
};

class TranscriptSelectionController implements TranscriptSelectionPort {
  private selection: Selection | null = null;
  private pointer: DragPointer | null = null;
  private geometry: SelectionGeometry = {lines: [], columns: 0, rows: 0, topRow: 1};
  private windowOffset: number | undefined;

  /** 用任一重合行对齐，再核验整个交集，包括首个命中之前本应仍在选区内的行。 */
  syncGeometry(geometry: SelectionGeometry): void {
    this.geometry = geometry;
    this.windowOffset = undefined;
    const selection = this.selection;
    if (!selection) return;

    const matches = geometry.lines.map(line => selection.byKey.get(positionKey(line)));
    const first = matches.findIndex(Boolean);
    const head = selection.path.at(-1)!.offset;
    const low = Math.min(0, head);
    const high = Math.max(0, head);
    if (first < 0) {
      // 单行窗口滚动一步就没有交集；只有同一来源内相邻的行仍能证明连续。
      const {lines} = geometry;
      if (!this.pointer || !lines.length) return;
      const {source, row} = lines[0];
      const last = lines[lines.length - 1];
      if (row > 0 && selection.byKey.get(positionKey({source, row: row - 1}))?.offset === high) {
        this.windowOffset = high + 1;
      } else if (selection.byKey.get(positionKey({source: last.source, row: last.row + 1}))?.offset === low) {
        this.windowOffset = low - lines.length;
      }
      return;
    }

    const start = matches[first]!.offset - first;
    for (const [index, match] of matches.entries()) {
      const offset = start + index;
      if (!match && (offset < low || offset > high)) continue;
      if (match?.offset !== offset || match.text !== stripAnsi(geometry.lines[index].text)) {
        this.clearSelection();
        return;
      }
    }
    this.windowOffset = start;
  }

  /** 流式交接或折叠变化时由调用方逐行确认，包括离屏的中间行。 */
  remap(map: (p: ContentPosition, text: string) => ContentPosition | undefined): void {
    const selection = this.selection;
    if (!selection) return;

    selection.byKey.clear();
    for (const row of selection.path) {
      const next = map(row.position, row.text);
      if (!next || selection.byKey.has(positionKey(next))) {
        this.clearSelection();
        return;
      }
      row.position = {source: next.source, row: next.row};
      selection.byKey.set(positionKey(next), row);
    }
  }

  /** 只有可选行能成为新锚点；点击标签栏、空白区或未稳定尾部仅取消旧选区。 */
  beginSelection(row: number, column: number): void {
    this.clearSelection();
    const index = Math.floor(row) - this.geometry.topRow;
    const line = this.geometry.lines[index];
    if (!line) return;

    const anchor = selectedRow(line, 0);
    const anchorColumn = this.clampColumn(column);
    this.selection = {
      path: [anchor], anchorColumn, headColumn: anchorColumn,
      byKey: new Map([[positionKey(anchor.position), anchor]])
    };
    this.windowOffset = -index;
    this.pointer = {row, column, maxRow: row};
  }

  /** 越界时选到整行边缘；只回报滚动意图，不向窗口以外请求内容。 */
  updateSelection(row: number, column: number): TranscriptSelectionEdge {
    const selection = this.selection;
    const {lines, rows, topRow, columns} = this.geometry;
    if (!selection || !this.pointer || !lines.length) return null;
    const start = this.windowOffset;
    if (start === undefined) {
      this.clearSelection();
      return null;
    }

    const maxRow = Math.max(this.pointer.maxRow, row);
    this.pointer = {row, column, maxRow};
    const edge = resolveSelectionEdge(row, rows, topRow, maxRow);
    const index = Math.min(lines.length - 1, Math.max(0, Math.floor(row) - topRow));
    const target = start + index;
    const {path, byKey} = selection;

    // 路径按拖动方向保存。反向时先弹出不再选中的行，越过锚点也只保留同一条路径。
    const direction = Math.sign(target);
    const keep = Math.sign(path.at(-1)!.offset) === direction ? Math.abs(target) + 1 : 1;
    while (path.length > keep) {
      byKey.delete(positionKey(path.pop()!.position));
    }
    while (path.length <= Math.abs(target)) {
      const offset = direction * path.length;
      const next = selectedRow(lines[offset - start], offset);
      path.push(next);
      byKey.set(positionKey(next.position), next);
    }
    selection.headColumn = edge === 'up' ? 1 : edge === 'down' ? Math.max(1, columns) : this.clampColumn(column);
    return edge;
  }

  /** 正常释放采用最后一次鼠标坐标；丢失释放事件时直接调用 finishSelection。 */
  endSelection(row: number, column: number): string | null {
    this.updateSelection(row, column);
    return this.finishSelection();
  }

  /** 释放后保留可再次核验的选区，但不再跟随指针。复制始终按展示顺序。 */
  finishSelection(): string | null {
    this.pointer = null;
    if (!this.selection || !this.hasSelection()) {
      this.clearSelection();
      return null;
    }
    const range = localRange(this.selection);
    const lines = this.selection.path.map(row => row.text);
    if (range.anchor.line > 0) lines.reverse();
    return extractSelectionText(lines, range);
  }

  clearSelection(): void {
    this.selection = null;
    this.pointer = null;
    this.windowOffset = undefined;
  }

  hasSelection(): boolean {
    return this.selection !== null && !isEmptySelection(localRange(this.selection));
  }

  resyncDragged(): void {
    if (this.pointer) this.updateSelection(this.pointer.row, this.pointer.column);
  }

  isDragging(): boolean {
    return this.pointer !== null;
  }

  /** 仅给本帧身份匹配的行叠加背景；传入的绘制行可能还含未稳定尾部。 */
  highlight(lines: string[], background: string): string[] {
    const selection = this.selection;
    if (!selection || !this.hasSelection()) return lines;

    const range = localRange(selection);
    const ordered = orderSelection(range);
    const maxColumn = Math.max(1, this.geometry.columns);
    return lines.map((line, index) => {
      const visible = this.geometry.lines[index];
      const match = visible && selection.byKey.get(positionKey(visible));
      if (!match) return line;
      const columns = selectionColumnRange(ordered, range.anchor.line + match.offset, maxColumn);
      return columns ? highlightSelectionLine(line, columns.start, columns.end, background) : line;
    });
  }

  private clampColumn(column: number): number {
    return Math.min(Math.max(1, Math.floor(column)), Math.max(1, this.geometry.columns));
  }
}

function selectedRow({source, row, text}: VisibleLine, offset: number): SelectedRow {
  // 排版行可能只是长正文的字符串切片。复制码元，避免一行选区拖住整份原文。
  const plain = Buffer.from(stripAnsi(text), 'utf16le').toString('utf16le');
  return {position: {source, row}, text: plain, offset};
}

/** 仅在调用共享选区算法时，以选区自身首行为零点换算两端。 */
function localRange(selection: Selection): TranscriptSelection {
  const head = selection.path.at(-1)!.offset;
  return {
    anchor: {line: Math.max(0, -head), column: selection.anchorColumn},
    head: {line: Math.max(0, head), column: selection.headColumn}
  };
}

/** 首行上方只有标签栏，需到过更下方才算向上越界；下方的输入区可以直接命中。 */
function resolveSelectionEdge(row: number, windowRows: number, topRow: number, dragMaxRow: number): TranscriptSelectionEdge {
  if (row <= topRow && dragMaxRow > topRow) return 'up';
  return windowRows > 0 && row > topRow + windowRows - 1 ? 'down' : null;
}

export {TranscriptSelectionController};
