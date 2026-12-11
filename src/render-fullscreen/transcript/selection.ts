/**
 * 全屏会话窗口的文本选区模型。
 *
 * 选区身份是「行缓冲绝对行 + 显示列」，不是屏幕行：屏幕行每帧都会因滚动、
 * 流式追加和头部裁剪而变化，只有缓冲行稳定。本模块只做纯计算，
 * 不持有状态也不写终端，列切片与样式恢复因此可以单独单测。
 */
import * as ansi from '../../terminal/ansi';
import {charWidth, splitGraphemes, stripAnsi} from '../../render/layout';

/** 选区端点。 */
export type SelectionPoint = {
  line: number; // 行缓冲绝对行下标（0-based）；只对应已提交行，流式尾部不可选。
  column: number; // 显示列（1-based，含端点）；宽字符按起始列归属，不会切出半个字。
};

/** 一次拖拽选区：方向取决于用户从哪里开始拖。 */
export type TranscriptSelection = {
  anchor: SelectionPoint; // 拖拽起点（按下位置）。
  head: SelectionPoint; // 拖拽终点（当前或松开位置）。
};

/** 归一化后的选区：`start` 在文档顺序上不晚于 `end`。 */
export type OrderedSelection = {
  start: SelectionPoint; // 文档顺序靠前的端点。
  end: SelectionPoint; // 文档顺序靠后的端点。
};

/** 按文档顺序排列两个端点；同一行按列比较。 */
export function orderSelection(selection: TranscriptSelection): OrderedSelection {
  const {anchor, head} = selection;
  const anchorFirst = anchor.line < head.line || (anchor.line === head.line && anchor.column <= head.column);

  return anchorFirst ? {start: anchor, end: head} : {start: head, end: anchor};
}

/** 起点与终点重合（单击）时没有可复制内容。 */
export function isEmptySelection(selection: TranscriptSelection): boolean {
  return selection.anchor.line === selection.head.line && selection.anchor.column === selection.head.column;
}

/**
 * 指定缓冲行在选区内的列区间（含两端）。
 *
 * 中间行取满列宽：多行选区在视觉上必须是一整块，`maxColumn` 由调用方按终端列宽给出；
 * 复制时传 `Infinity`，取到行尾即可。
 */
export function selectionColumnRange(
  ordered: OrderedSelection,
  line: number,
  maxColumn: number
): {start: number; end: number} | null {
  const {start, end} = ordered;
  if (line < start.line || line > end.line) {
    return null;
  }

  if (start.line === end.line) {
    return {start: start.column, end: end.column};
  }

  if (line === start.line) {
    return {start: start.column, end: maxColumn};
  }

  return line === end.line ? {start: 1, end: end.column} : {start: 1, end: maxColumn};
}

/**
 * 取选区纯文本：按显示列切片、去掉 ANSI、裁掉行尾空白，多行以 LF 连接。
 *
 * 传入的必须是**原始缓冲行**（未叠加选区背景）：高亮会补齐行尾空格，
 * 那些空格属于视觉矩形，不属于用户选中的文本。
 */
export function extractSelectionText(lines: readonly string[], selection: TranscriptSelection): string {
  if (isEmptySelection(selection)) {
    return '';
  }

  const ordered = orderSelection(selection);
  const firstLine = Math.max(0, ordered.start.line);
  const lastLine = Math.min(ordered.end.line, lines.length - 1);
  const collected: string[] = [];

  for (let line = firstLine; line <= lastLine; line += 1) {
    const columns = selectionColumnRange(ordered, line, Number.POSITIVE_INFINITY);
    if (!columns) continue;
    collected.push(sliceByColumns(stripAnsi(lines[line]), columns.start, columns.end).replace(/[ \t]+$/u, ''));
  }

  return collected.join('\n');
}

/**
 * 缓冲头部裁剪后平移选区行号。
 *
 * 两端同向平移、**不归一化方向**：拖拽中被裁剪后还要继续拖，
 * 移动的必须是原来那一端（head），归一化会让后续 move 把锚点当成终点。
 * 整段被裁掉才返回 null，只有一端越界时把它钳到新首行。
 */
export function shiftSelection(selection: TranscriptSelection | null, delta: number): TranscriptSelection | null {
  if (!selection || delta === 0) {
    return selection;
  }

  const anchorLine = selection.anchor.line + delta;
  const headLine = selection.head.line + delta;
  if (Math.max(anchorLine, headLine) < 0) {
    return null;
  }

  return {
    anchor: anchorLine < 0 ? {line: 0, column: 1} : {...selection.anchor, line: anchorLine},
    head: headLine < 0 ? {line: 0, column: 1} : {...selection.head, line: headLine}
  };
}

/**
 * 给单行叠加选区背景，列区间外的内容与样式原样保留。
 *
 * 选区背景只是压在行内样式上的一层：区间内每遇到一个 SGR 都要重新压一次
 * （SGR 可能把背景改掉），离开区间时恢复该位置本应有的背景，
 * 因此 diff 增删行与代码块底色不会被选区块冲掉。
 */
export function highlightSelectionLine(line: string, startColumn: number, endColumn: number, background: string): string {
  if (endColumn < startColumn) {
    return line;
  }

  let output = '';
  let column = 1;
  let inside = false;
  let lineBackground = '49';
  let hyperlinkOpen = false;

  for (const part of ansi.splitAnsiTokens(line)) {
    if (part.startsWith('\x1b[')) {
      lineBackground = parseBackground(part) ?? lineBackground;
      output += inside ? part + sgr(background) : part;
      continue;
    }

    if (ansi.isAnsiToken(part)) {
      hyperlinkOpen = ansi.isHyperlinkOpenToken(part)
        ? true
        : ansi.isHyperlinkCloseToken(part) ? false : hyperlinkOpen;
      output += part;
      continue;
    }

    for (const grapheme of splitGraphemes(part)) {
      const selected = column >= startColumn && column <= endColumn;
      // 只在跨越选区边界时切换背景，避免每个字符都写一次 SGR。
      if (selected !== inside) {
        output += sgr(selected ? background : lineBackground);
        inside = selected;
      }
      output += grapheme;
      column += charWidth(grapheme);
    }
  }

  // 行内容短于选区时补空格：多行选区在视觉上必须是连续的一段，空行也要有底色。
  // 行尾到选区起点之间的空白沿用行内背景，不能用选中底色填。
  const padFrom = Math.max(column, startColumn);
  const padCount = padFrom <= endColumn ? endColumn - padFrom + 1 : 0;

  if (hyperlinkOpen && (padFrom > column || padCount > 0)) {
    output += ansi.closeHyperlink();
    hyperlinkOpen = false;
  }

  if (padFrom > column) {
    output += ' '.repeat(padFrom - column);
  }

  if (padCount > 0) {
    output += inside ? '' : sgr(background);
    output += ' '.repeat(padCount);
    inside = true;
  }

  if (inside) {
    output += sgr(lineBackground);
  }

  return output;
}

/** 按显示列取子串；端点落在宽字符中间时取整个字，绝不输出半个字符。 */
function sliceByColumns(text: string, startColumn: number, endColumn: number): string {
  let column = 1;
  let sliced = '';

  for (const grapheme of splitGraphemes(text)) {
    if (column > endColumn) break;
    if (column >= startColumn) sliced += grapheme;
    column += charWidth(grapheme);
  }

  return sliced;
}

/** 解析 SGR 序列里最后一次设置的背景；没有背景变更时返回 null。 */
function parseBackground(sequence: string): string | null {
  const params = sequence.slice(2, -1).split(';');
  let background: string | null = null;

  for (let index = 0; index < params.length; index += 1) {
    const code = Number(params[index]);

    if (code === 0 || code === 49) {
      background = '49';
      continue;
    }

    // 扩展色的数字是参数，不是独立 SGR：`38;2;0;170;170` 里的 0 绝不是 reset，
    // 用户消息行正是「整行 48;5;235 底色 + RGB 前缀色」的组合。
    if (code === 38 || code === 48 || code === 58) {
      const mode = Number(params[index + 1]);
      const extra = mode === 2 ? 4 : mode === 5 ? 2 : 0;
      // 越界说明序列被截断，后面的数字不再可信。
      if (extra === 0 || index + extra >= params.length) break;
      if (code === 48) {
        background = params.slice(index, index + extra + 1).join(';');
      }
      index += extra;
      continue;
    }

    if ((code >= 40 && code <= 47) || (code >= 100 && code <= 107)) {
      background = params[index];
    }
  }

  return background;
}

function sgr(params: string): string {
  return `\x1b[${params}m`;
}
