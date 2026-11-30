/**
 * 已应用样式渲染行的按列截断。
 *
 * fullscreen 的瞬态浮层只覆盖某几行的右侧列区间，左侧必须原样保留会话内容。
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
