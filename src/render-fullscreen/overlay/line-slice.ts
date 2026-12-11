/**
 * 已应用样式渲染行的按列截断。
 *
 * fullscreen 的浮层只覆盖某几行的一个列区间，区间之外的会话内容必须原样保留。
 * 与 `render-fullscreen/transcript/selection.ts` 的 `sliceByColumns` 不同，本函数输入
 * **未去样式**，因此必须整段跳过 CSI/OSC token——`38;2;0;170;170` 里的 0 不是 reset，
 * OSC 8 的 URI 也不能按可见字符计数。
 */
import * as ansi from '../../terminal/ansi';
import {charWidth, splitGraphemes} from '../../render/layout';

/**
 * 取渲染行前 `columns` 个显示列，并补齐到精确列宽。
 *
 * 宽字符跨界时整字丢弃并用空格补齐，绝不输出半个字符；补齐前复位样式，
 * 使空白保持终端默认底色而不是继承行内背景。
 */
export function truncateStyledLine(line: string, columns: number): string {
  const target = Math.max(0, Math.floor(columns));

  if (target === 0) {
    return '';
  }

  let output = '';
  let column = 1;
  let hyperlinkOpen = false;

  for (const part of ansi.splitAnsiTokens(line)) {
    if (ansi.isAnsiToken(part)) {
      hyperlinkOpen = ansi.isHyperlinkOpenToken(part)
        ? true
        : ansi.isHyperlinkCloseToken(part) ? false : hyperlinkOpen;
      output += part;
      continue;
    }

    for (const grapheme of splitGraphemes(part)) {
      const width = charWidth(grapheme);

      if (column + width - 1 > target) {
        return `${output}${hyperlinkOpen ? ansi.closeHyperlink() : ''}${ansi.reset()}${' '.repeat(target - column + 1)}`;
      }

      output += grapheme;
      column += width;
    }
  }

  return column <= target
    ? `${output}${hyperlinkOpen ? ansi.closeHyperlink() : ''}${ansi.reset()}${' '.repeat(target - column + 1)}`
    : `${output}${hyperlinkOpen ? ansi.closeHyperlink() : ''}`;
}

/**
 * 取行内一段列区间（1-based，含端点），保留行内样式。
 *
 * 与 `truncateStyledLine` 相反，这里丢弃区间**之外**的可见字符，但仍按原顺序回放所有
 * 控制序列：区间起点之前的 SGR 决定该处的颜色与背景，跳过它们会把样式换成默认值。
 * 因此控制序列只跟随输出内容，不做状态重放推演。
 */
export function sliceStyledLine(line: string, fromColumn: number, toColumn: number): string {
  const from = Math.max(1, Math.floor(fromColumn));
  const to = Math.floor(toColumn);

  if (to < from) {
    return '';
  }

  let output = '';
  let column = 1;
  let visible = false;

  for (const part of ansi.splitAnsiTokens(line)) {
    if (ansi.isAnsiToken(part)) {
      output += part;
      continue;
    }

    for (const grapheme of splitGraphemes(part)) {
      const width = charWidth(grapheme);
      const start = column;
      column += width;

      // 跨边界的宽字符整字丢弃，绝不输出半个字符。
      if (start < from || start + width - 1 > to) {
        continue;
      }

      output += grapheme;
      visible = true;
    }
  }

  return visible ? output : '';
}
