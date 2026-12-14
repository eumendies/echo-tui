/**
 * 会话窗口文本选区的状态机。
 *
 * 拥有选区、拖拽锚点与拖拽轨迹，以及「最近一帧的窗口几何」：
 * 所有「屏幕坐标 → 缓冲行」的换算都在这里完成，renderer 只负责在绘帧前同步几何、
 * 再把 `highlight` 的结果合进整帧。端口方法直接暴露给路由层派发的 handler，
 * 因此 fullscreen renderer 的 `selection` 就是本实例，中间没有转发层。
 */
import {
  extractSelectionText,
  highlightSelectionLine,
  isEmptySelection,
  orderSelection,
  selectionColumnRange,
  shiftSelection
} from './selection';

import type { IndexedWindow } from './line-buffer';
import type { TranscriptSelection } from './selection';
import type { TranscriptSelectionEdge, TranscriptSelectionPort } from '../../types/render';

/** 一帧的换算上下文：行号读窗口切片，复制读整个缓冲。 */
type SelectionGeometry = {
  bufferLines: readonly string[]; // 整个行缓冲；选区可能延伸到窗口之外，复制不能只看窗口。
  window: IndexedWindow; // 最近一帧的窗口切片与它在缓冲中的位置。
  columns: number; // 安全渲染宽度，列坐标的上界。
  rows: number; // 窗口行数，用于判定指针是否越出窗口边界。
  topRow: number; // 窗口首行的屏幕 1-based 行号；标签栏占首行时为 2。
};

/**
 * 选区控制器：持有跨帧的选区状态，并实现渲染层对外的选区端口。
 *
 * 拖拽事件发生在两次绘制之间，因此换算一律使用最近一次同步的窗口几何；
 * 视口滚动、缓冲裁剪、破坏性重建这些会移动坐标的事情都必须显式通知本控制器。
 */
class TranscriptSelectionController implements TranscriptSelectionPort {
  private selection: TranscriptSelection | null = null;
  private dragPointer: {row: number; column: number} | null = null;
  private dragMaxRow = 0;
  private geometry: SelectionGeometry = {
    bufferLines: [],
    window: {lines: [], firstIndex: 0, committedCount: 0},
    columns: 0,
    rows: 0,
    topRow: 1
  };

  /** 同步本帧窗口几何；必须在合成整帧之前调用，否则拖拽会换算到旧窗口上。 */
  syncGeometry(geometry: SelectionGeometry): void {
    this.geometry = geometry;
  }

  /** 开始拖拽：落点不在已提交行内时只清除旧选区，不建立新的锚点。 */
  beginSelection(row: number, column: number): void {
    const line = this.bufferLineAt(row);

    if (line === null) {
      this.clearSelection();
      return;
    }

    const point = {line, column: this.clampColumn(column)};
    this.selection = {anchor: point, head: point};
    this.dragPointer = {row, column};
    this.dragMaxRow = row;
  }

  /**
   * 更新拖拽终点；拖出窗口时钳制到最近的可选行，让选区继续跟随手指。
   * 同时回报指针是否越界，调用方据此决定是否启动边界自动滚动。
   */
  updateSelection(row: number, column: number): TranscriptSelectionEdge {
    const line = this.clampBufferLine(row);

    if (!this.selection || line === null) {
      return null;
    }

    // 窗口首行之上只有标签栏，指针无法真的越过去；只有「本次拖拽到过更下方又停在首行」
    // 才能确定用户是在向上拖，否则在第一行横向选字也会被误判成向上越界。
    this.dragMaxRow = Math.max(this.dragMaxRow, row);
    const edge = resolveSelectionEdge(row, this.geometry.rows, this.geometry.topRow, this.dragMaxRow);
    this.dragPointer = {row, column};
    this.selection = {
      anchor: this.selection.anchor,
      // 越界意味着「整行都要」：拖到窗口上方从头选，拖到下方选到行尾。
      head: {
        line,
        column: edge === 'up' ? 1 : edge === 'down' ? Math.max(1, this.geometry.columns) : this.clampColumn(column)
      }
    };

    return edge;
  }

  /** 按释放坐标更新终点，再结束拖拽并返回选中文本；空选区返回 null。 */
  endSelection(row: number, column: number): string | null {
    this.updateSelection(row, column);
    return this.finishSelection();
  }

  /** 不重算终点，按已记录的选区结束拖拽并返回纯文本；空选区返回 null。 */
  finishSelection(): string | null {
    // 结束后保留高亮，但不再跟随窗口：之后的滚动或追加只平移已有区间。
    this.dragPointer = null;

    if (!this.selection || isEmptySelection(this.selection)) {
      return null;
    }

    return extractSelectionText(this.geometry.bufferLines, this.selection);
  }

  /** 清除选区；只影响高亮，不触碰缓冲、视口与滚动位置。 */
  clearSelection(): void {
    this.selection = null;
    this.dragPointer = null;
    this.dragMaxRow = 0;
  }

  /** 是否存在可复制的非空选区；单击产生的退化选区不算。 */
  hasSelection(): boolean {
    return this.selection !== null && !isEmptySelection(this.selection);
  }

  /** 拖拽中滚动后按新窗口重算选区头；释放后（无原始指针）不改动已选范围。 */
  resyncDragged(): void {
    const pointer = this.dragPointer;

    if (pointer) {
      this.updateSelection(pointer.row, pointer.column);
    }
  }

  /** 正在拖选时，不接受会改变可见行的过程切换。 */
  isDragging(): boolean {
    return this.dragPointer !== null;
  }

  /** 缓冲头部裁剪后平移选区行号；整段被裁掉才丢弃。 */
  shift(delta: number): void {
    this.selection = shiftSelection(this.selection, delta);
  }

  /** 给本帧窗口行叠加选区背景；无选区时原样返回，未提交尾部不参与。 */
  highlight(lines: string[], background: string): string[] {
    const selection = this.selection;

    if (!selection || isEmptySelection(selection)) {
      return lines;
    }

    const ordered = orderSelection(selection);
    const {committedCount, firstIndex} = this.geometry.window;
    const maxColumn = Math.max(1, this.geometry.columns);

    return lines.map((line, index) => {
      if (index >= committedCount) {
        return line;
      }

      const columns = selectionColumnRange(ordered, firstIndex + index, maxColumn);
      return columns ? highlightSelectionLine(line, columns.start, columns.end, background) : line;
    });
  }

  /** 屏幕行 → 缓冲行；越界返回 null，用于判定「按下是否落在可选区间内」。 */
  private bufferLineAt(row: number): number | null {
    const {committedCount, firstIndex} = this.geometry.window;
    // 屏幕 1-based 行号减去窗口首行行号，得到窗口内的 0-based 行。
    const index = Math.floor(row) - this.geometry.topRow;

    if (index < 0 || index >= committedCount) {
      return null;
    }

    return firstIndex + index;
  }

  /** 屏幕行 → 缓冲行并钳制到可选区间；窗口内没有已提交行时返回 null。 */
  private clampBufferLine(row: number): number | null {
    const {committedCount} = this.geometry.window;
    const topRow = this.geometry.topRow;

    if (committedCount === 0) {
      return null;
    }

    return this.bufferLineAt(Math.min(Math.max(topRow, Math.floor(row)), topRow + committedCount - 1));
  }

  /**
   * 列坐标钳制到安全渲染宽度。
   *
   * 与内容同口径少用最后一列：整行恰好写满时，绘制器的行尾清理会从光标处
   * 开始擦除，最后那一格会被它擦掉，只在选区里留下一个缺口。
   */
  private clampColumn(column: number): number {
    return Math.min(Math.max(1, Math.floor(column)), Math.max(1, this.geometry.columns));
  }
}

/**
 * 指针相对会话窗口的越界意图；窗口高度未知时一律视为仍在窗口内。
 *
 * 上边界只有标签栏，指针无法在那落笔；因此「向上越界」只能由「停在窗口首行 + 到过更下方」推断。
 * 下边界是 footer，可以直接越界。
 */
function resolveSelectionEdge(row: number, windowRows: number, topRow: number, dragMaxRow: number): TranscriptSelectionEdge {
  if (row <= topRow && dragMaxRow > topRow) {
    return 'up';
  }

  return windowRows > 0 && row > topRow + windowRows - 1 ? 'down' : null;
}

export {TranscriptSelectionController};
