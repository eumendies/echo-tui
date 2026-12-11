import * as ansi from '../terminal/ansi';

/**
 * 帧差分与写入序列生成：比对上一帧，只对变化的行产出写入字节，并配对光标可见性。
 *
 * 本模块不持有 stdout、不组装整帧：整帧组装在 `frame-layout.ts`，真正写终端在
 * `frame-painter.ts`。因此这里的每个函数都是纯函数——传入状态与目标行，返回控制序列，
 * 测试不需要伪造终端。
 *
 * 帧形状恒等于终端行数，因此没有「帧高变化」分支：相同行跳过，
 * 变化行用绝对定位写入并清理行尾。绝对定位让绘制不依赖光标列状态，
 * 即使某行实际宽度超出屏幕也不会把后续行整体推下去。
 * 上一帧内容与光标可见性保存在 state 中，使内容完全一致的 activity tick 不产生任何写入。
 */

export type FrameDiffState = {
  lines: string[]; // 上一帧逐行内容，长度恒等于 rows。
  cursorRow: number; // 光标所在的 0-based 帧内行。
  cursorColumn: number; // 光标所在的 0-based 列，与 composer 布局同口径。
  cursorVisible: boolean; // 终端当前是否显示光标，用于最小化 hide/show 序列。
};

export type FrameCursor = {
  row: number; // 0-based 帧内行。
  column: number; // 0-based 列。
  visible: boolean; // 是否需要显示可编辑光标。
};

export type FrameDiffOptions = {
  full?: boolean; // 破坏性重建时强制重写每一行，避免残留旧帧内容。
};

/** 创建与终端尺寸对应的空白帧状态；首帧必然全量绘制。 */
export function createFrameDiffState(rows: number): FrameDiffState {
  return {
    lines: new Array(Math.max(1, Math.floor(rows))).fill(''),
    cursorRow: 0,
    cursorColumn: 0,
    cursorVisible: false
  };
}

/**
 * 比对上一帧，算出把 state 推进到 nextLines 所需的写入序列并推进 state。
 * 返回单次写入的控制序列；内容、光标位置与可见性都未变时返回空串。
 */
export function diffFrame(state: FrameDiffState, nextLines: string[], cursor: FrameCursor, options: FrameDiffOptions = {}): string {
  const rows = state.lines.length;
  const cursorRow = Math.min(Math.max(0, Math.floor(cursor.row)), Math.max(0, rows - 1));
  const cursorColumn = Math.max(0, Math.floor(cursor.column));
  const changedRows: number[] = [];
  const full = Boolean(options.full);

  for (let index = 0; index < rows; index += 1) {
    if (full || nextLines[index] !== state.lines[index]) {
      changedRows.push(index);
    }
  }

  const cursorUnchanged = state.cursorRow === cursorRow
    && state.cursorColumn === cursorColumn
    && state.cursorVisible === cursor.visible;

  if (changedRows.length === 0 && cursorUnchanged) {
    return '';
  }

  let sequence = '';

  if (changedRows.length > 0) {
    // 整帧语义：先隐藏光标，避免逐行覆写时看到跳动。
    sequence += ansi.hideCursor();

    for (const index of changedRows) {
      // 每行都从绝对列首开始：不依赖上一行的收尾列，也不依赖终端是否折行。
      // 复位 SGR 后再写，避免继承上一行遗留的背景导致行尾清理出现色块。
      sequence += ansi.cursorTo(index + 1, 1) + ansi.reset() + (nextLines[index] ?? '') + ansi.clearEndOfLine();
      state.lines[index] = nextLines[index] ?? '';
    }
  }

  // 光标同样绝对定位，避免任何一次折行或列漂移影响可见光标。
  sequence += ansi.cursorTo(cursorRow + 1, cursorColumn + 1);

  if (cursor.visible !== state.cursorVisible) {
    sequence += cursor.visible ? ansi.showCursor() : ansi.hideCursor();
  } else if (changedRows.length > 0 && cursor.visible) {
    // 整帧绘制前的 hide 需要在这里配对恢复；光标本应可见时才补 show。
    sequence += ansi.showCursor();
  }

  state.cursorRow = cursorRow;
  state.cursorColumn = cursorColumn;
  state.cursorVisible = cursor.visible;

  return sequence;
}

/** 退出或离开 alternate screen 后丢弃上一帧记忆，避免下一次绘制增量错位。 */
export function resetFrameDiffState(state: FrameDiffState): void {
  state.lines = state.lines.map(() => '');
  state.cursorRow = 0;
  state.cursorColumn = 0;
  state.cursorVisible = false;
}
