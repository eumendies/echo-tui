/**
 * `/agents` 渲染的文本清洗与列宽工具。
 *
 * 清洗保证外部文本（Agent 名称、描述、诊断、路径）压成单行且不注入 ANSI；
 * 列宽工具为卡片与整屏页面共用同一套「左标签 + 右值」对齐规则，
 * 两个呈现方式因此不会对同一个字段给出不同的截断位置。
 */
import { displayWidth } from '../../layout';

const LEFT_COLUMN_MAX_RATIO = 0.45; // 左列最多占可用宽度的比例，其余留给右值。
const SPLIT_COLUMN_GAP = 2; // 左右列之间的固定间隔列数。

/** 将外部文本中的终端控制字符替换为空格，业务行保持单行且不允许注入 ANSI/OSC。 */
export function normalizeSingleLineText(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ');
}

/** 编辑器只保留换行语义，其余终端控制字符按单个空格投影以维持光标索引。 */
export function normalizeEditorText(value: string): string {
  return value.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/gu, ' ');
}

/** 多行正文保留换行与制表符，其余终端控制字符按空格投影。 */
export function normalizeBlockText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/gu, ' ');
}

/** 按 grapheme 切分文本：光标与截断都必须以用户可见字符为单位。 */
export function splitEditorText(text: string): string[] {
  return Array.from(new Intl.Segmenter(undefined, {granularity: 'grapheme'}).segment(text), (entry) => entry.segment);
}

/** 在卡片内部单元格按精确列宽裁剪；不同于终端整行裁剪，不额外扣除最后一列。 */
export function clampCellText(text: string, width: number): string {
  const safeWidth = Math.max(0, Math.floor(width));
  if (safeWidth === 0) {
    return '';
  }
  if (displayWidth(text) <= safeWidth) {
    return text;
  }
  const chars = splitEditorText(text);
  let result = '';
  for (const char of chars) {
    if (displayWidth(`${result}${char}…`) > safeWidth) {
      break;
    }
    result += char;
  }
  return `${result}…`;
}

/** 在固定右列内左侧补空格，让宽字符截断后不足一列的内容仍贴齐右边。 */
export function padLeftVisibleText(text: string, width: number): string {
  const padding = Math.max(0, width - displayWidth(text));
  return `${' '.repeat(padding)}${text}`;
}

/** 按顺序拼接已着色的片段，放不下时整段丢弃，避免在 ANSI 序列中间截断。 */
export function clampStyledParts(parts: string[], separator: string, width: number): string {
  const result: string[] = [];
  let used = 0;
  for (const part of parts) {
    const prefix = result.length > 0 ? separator : '';
    const nextWidth = displayWidth(prefix) + displayWidth(part);
    if (used + nextWidth > width) break;
    result.push(`${prefix}${part}`);
    used += nextWidth;
  }
  return result.join('');
}

/**
 * 计算贴右内容列宽；优先保留完整短标签，长标签最多占可用正文的一定比例，其余空间全部交给右列。
 */
export function calculateRightColumnWidth(naturalWidth: number, labelNaturalWidth: number, rowWidth: number, prefixWidth: number): number {
  if (naturalWidth <= 0) return 0;
  const available = Math.max(0, rowWidth - prefixWidth - SPLIT_COLUMN_GAP);
  const labelLimit = Math.max(1, Math.floor(available * LEFT_COLUMN_MAX_RATIO));
  const reservedLabelWidth = Math.min(Math.max(1, labelNaturalWidth), labelLimit);
  return Math.min(naturalWidth, Math.max(0, available - reservedLabelWidth));
}

/** 右列存在时从左列预算中保留固定间隔；极窄布局按实际剩余列收缩。 */
export function calculateColumnGap(leftWidth: number, prefixWidth: number, rightWidth: number): number {
  if (rightWidth <= 0) return 0;
  return Math.min(SPLIT_COLUMN_GAP, Math.max(0, leftWidth - prefixWidth));
}
