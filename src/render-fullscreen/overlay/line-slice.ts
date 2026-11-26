/**
 * 已应用样式渲染行的按列截断。
 *
 * fullscreen 的瞬态浮层只覆盖某几行的右侧列区间，左侧必须原样保留会话内容。
 * 与 `render-fullscreen/transcript/selection.ts` 的 `sliceByColumns` 不同，本函数输入
 * **未去样式**，因此必须整段跳过 SGR 参数——`38;2;0;170;170` 里的 0 不是 reset。
 */
import * as ansi from '../../terminal/ansi';
import {charWidth, splitGraphemes} from '../../render/layout';

// 行内只可能出现 SGR：本项目不产出 OSC 8 超链接，也没有光标类 CSI 混进渲染行。
const SGR_TOKEN = /(\x1b\[[0-9;]*m)/;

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

  for (const part of line.split(SGR_TOKEN)) {
    if (part.startsWith('\x1b[')) {
      output += part;
      continue;
    }

    for (const grapheme of splitGraphemes(part)) {
      const width = charWidth(grapheme);

      if (column + width - 1 > target) {
        return `${output}${ansi.reset()}${' '.repeat(target - column + 1)}`;
      }

      output += grapheme;
      column += width;
    }
  }

  return column <= target
    ? `${output}${ansi.reset()}${' '.repeat(target - column + 1)}`
    : output;
}
