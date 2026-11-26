import { colorToRgb, mixRgb, resolveFooterTheme, type RgbColor, type TuiTheme } from '../../render/colors';

const SGR_PATTERN = /\x1b\[([0-9;]*)m/g;
const DIM_RATIO = 0.30;

export type TranscriptDimPalette = {
  foreground: RgbColor; // 未指定前景时，用主题正文色估算终端默认前景。
  background: RgbColor; // 未指定背景时，用主题局部底色估算，不实际重绘终端底色。
};

/**
 * 按主题生成退焦投影端点：正文色与局部代码底色，都不新增主题字段。
 * 由本模块拥有这份取值策略，帧布局只决定何时投影。
 */
export function createTranscriptDimPalette(theme: TuiTheme): TranscriptDimPalette {
  const colors = resolveFooterTheme(theme).colors;
  return {foreground: colorToRgb(colors.text), background: colorToRgb(colors.codeBackground)};
}

/**
 * 在选择器背后降低文字对比度：按当前 SGR 颜色混合，而不是用色块覆盖行。
 * 保留原始控制序列，在颜色或反显状态改变后补上投影色，供按列切片重放。
 */
export function dimTranscriptLine(line: string, palette: TranscriptDimPalette): string {
  if (!line.trim()) return line;

  let foreground: RgbColor | undefined;
  let background: RgbColor | undefined;
  let backgroundSgr = '49';
  let reverse = false;
  const projected = () => mixRgb(foreground ?? palette.foreground, background ?? palette.background, reverse ? 1 - DIM_RATIO : DIM_RATIO).join(';');
  const prefix = `\x1b[38;2;${projected()}m`;

  return prefix + line.replace(SGR_PATTERN, (sequence, params: string) => {
    let changed = false;
    const wasReverse = reverse;
    const codes = params.split(';').map(Number);
    for (let index = 0; index < codes.length; index++) {
      const code = codes[index];
      if (code === 0) {
        foreground = background = undefined;
        backgroundSgr = '49';
        reverse = false;
      } else if (code === 7 || code === 27) {
        reverse = code === 7;
      } else if (code === 39) {
        foreground = undefined;
      } else if (code === 49) {
        background = undefined;
        backgroundSgr = '49';
      } else if (code === 38 || code === 48 || code === 58) {
        // 扩展色的数字是参数，不是独立 SGR；例如 RGB 通道 0 不代表 reset。
        const mode = codes[index + 1];
        const count = mode === 2 ? 4 : mode === 5 ? 2 : 0;
        if (!count || index + count >= codes.length) break;
        const color = mode === 2
          ? [codes[index + 2], codes[index + 3], codes[index + 4]] as const
          : paletteColor(codes[index + 2]);
        if (code === 38) foreground = color;
        if (code === 48) {
          background = color;
          backgroundSgr = codes.slice(index, index + count + 1).join(';');
        }
        index += count;
        if (code === 58) continue;
      } else if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97)) {
        // 16 色前景仍在生产输出里：apply-patch 增删行用 97 亮白压在 256 色背景上。
        foreground = paletteColor(code < 90 ? code - 30 : code - 82);
      } else {
        // 16 色背景（40-47 / 100-107）没有生产者：主题走 256 色，diff 走 48;5。
        continue;
      }
      changed = true;
    }

    if (!changed) return sequence;
    if (reverse) {
      // 反显下终端交换前、背景；只投影视觉前景，原前景作为视觉底色不压暗。
      const fill = foreground ? `38;2;${foreground.join(';')}` : '39';
      return `${sequence}\x1b[${fill};48;2;${projected()}m`;
    }
    const restore = wasReverse ? `${backgroundSgr};` : '';
    return `${sequence}\x1b[${restore}38;2;${projected()}m`;
  });
}

/** 使用现有 ANSI 调色板估算索引颜色的 RGB。 */
function paletteColor(ansi256: number): RgbColor {
  return colorToRgb({kind: 'ansi256', ansi256});
}
