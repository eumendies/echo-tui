/**
 * fullscreen 全宽 surface 的单行底色绘制。
 *
 * question / permission 两个贴底 surface 共用同一套行外观：左右 gutter 与正文同色铺满，
 * 焦点行改用 selectionBackground；内容超出内区时先剥样式再截断，避免半截 ANSI 串进下一行。
 */
import {colorBackground, type FooterTheme} from '../../../render/colors';
import type {ThemeColor} from '../../../config/theme-config';
import {clampPlainText, padVisibleText} from '../../../render/footer/text';
import {displayWidth, stripAnsi} from '../../../render/layout';
import * as ansi from '../../../terminal/ansi';

export type SurfaceRow = {
  content: string; // 已着色的 surface 内容，行首不含 gutter。
  selected?: boolean; // 是否使用 selectionBackground 铺满整行。
};

/**
 * 用主题底色铺满一行；选中行改用 selectionBackground，保留焦点条与前景色。
 *
 * `safeWidth` 供整屏页使用：组装后的物理行若超出安全宽度，按显示宽度整体截断。
 */
export function paintSurfaceRow(
  row: SurfaceRow,
  gutter: number,
  innerWidth: number,
  theme: FooterTheme,
  safeWidth?: number
): string {
  const clipped = displayWidth(row.content) > innerWidth ? clampPlainText(stripAnsi(row.content), innerWidth) : row.content;
  const gutterCell = colorBackground(theme.colors.codeBackground, ' '.repeat(gutter));
  const background = row.selected ? theme.colors.selectionBackground : theme.colors.codeBackground;
  const inner = paintBackgroundSegments(background, padVisibleText(clipped, innerWidth));
  const line = `${gutterCell}${inner}${gutterCell}`;

  return safeWidth === undefined || displayWidth(line) <= safeWidth
    ? line
    : clampPlainText(stripAnsi(line), safeWidth);
}

/**
 * 按样式复位点切段重压行底色。
 *
 * 行内片段会自己结束配色（整段复位 `\x1b[0m`，或只复位背景的 `\x1b[49m`），
 * 整段包一层会让片段之后的列失去行底色，因此每个复位点之后都要重新压一次。
 */
function paintBackgroundSegments(background: ThemeColor, text: string): string {
  return text
    .split(RESET_BACKGROUND_PATTERN)
    .map((segment) => segment === '' ? '' : colorBackground(background, segment))
    .join(ansi.reset());
}

const RESET_BACKGROUND_PATTERN = /\x1b\[(?:0|49)m/;
