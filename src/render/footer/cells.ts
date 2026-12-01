/**
 * command surface 的单元格原语：文本清洗、按列裁剪、左右列推导、焦点行底色与分栏拼接。
 *
 * `/agents` 卡片、`/agents` 页面与 `/mcp` 页面共用这一份实现，同一个「左标签 + 右值」
 * 公式因此只有一个出处。所有宽度都在纯文本上计算，着色必须发生在裁剪之后，
 * 否则 ANSI 序列会被逐字符截断逻辑误算。
 */
import * as ansi from '../../terminal/ansi';
import { displayWidth } from '../layout';
import { activeBackground, renderFocusBar, tokenText, type FooterTheme } from '../colors';
import { padVisibleText } from './text';

import type { SurfaceFocusEntry } from '../../types/command';

const LEFT_COLUMN_MAX_RATIO = 0.45; // 左列最多占可用宽度的比例，其余留给右值。
const SPLIT_COLUMN_GAP = 2; // 左右列之间的固定间隔列数。

export type RowColumns = {
  detailWidth: number; // 右列（状态、值或备注）可用列宽。
  gapWidth: number; // 左右列之间的保留间隔。
  labelWidth: number; // 左列（标签或名称）列宽。
  prefix: string; // 焦点行留出焦点竖条后的行首缩进。
  rowWidth: number; // 扣除焦点竖条后的整行宽度。
};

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

/**
 * 左右两列的公共列宽推导：列表单元格、工具多选行与字段行只有样式不同，列宽算法一致。
 *
 * `naturalLabelWidth` 由调用方给出，因为工具行要在标签前额外算上 `● ` 标记的宽度。
 */
export function splitRowColumns(contentWidth: number, active: boolean, naturalLabelWidth: number, detailText: string): RowColumns {
  const rowWidth = Math.max(1, contentWidth - (active ? 1 : 0));
  const prefix = active ? ' ' : '  ';
  const detailWidth = calculateRightColumnWidth(displayWidth(detailText), naturalLabelWidth, rowWidth, displayWidth(prefix));
  const labelWidth = Math.max(0, rowWidth - detailWidth);
  return {detailWidth, gapWidth: calculateColumnGap(labelWidth, displayWidth(prefix), detailWidth), labelWidth, prefix, rowWidth};
}

/** 焦点行加 `▌` 与整行底色；非焦点行只补到列宽。 */
export function renderFocusableCell(body: string, active: boolean, width: number, theme: FooterTheme): string {
  if (!active) return padVisibleText(body, width);
  const rowWidth = Math.max(1, width - 1);
  return `${renderFocusBar(theme)}${activeBackground(theme, padVisibleText(body, rowWidth))}`;
}

/** 返回未加外框的可聚焦单元格，供全宽行与宽屏左栏共享。 */
export function renderSelectableCell(
  label: string,
  description: string | undefined,
  active: boolean,
  width: number,
  theme: FooterTheme,
  token: 'accent' | 'danger' | 'warning' | 'success' | 'muted'
): string {
  const detail = description || '';
  const {detailWidth, gapWidth, labelWidth, prefix} = splitRowColumns(width, active, displayWidth(label), detail);
  const visibleLabel = clampCellText(label, Math.max(0, labelWidth - displayWidth(prefix) - gapWidth));
  const labelText = tokenText(theme, active ? 'accentStrong' : token, active ? ansi.bold(visibleLabel) : visibleLabel);
  const detailText = detailWidth > 0 ? ansi.dim(clampCellText(detail, detailWidth)) : '';
  const body = `${padVisibleText(`${prefix}${labelText}`, labelWidth)}${padLeftVisibleText(detailText, detailWidth)}`;
  return renderFocusableCell(body, active, width, theme);
}

/** 左右两栏逐行拼接：两侧各自补到列宽，中间放调用方提供的分隔串。 */
export function composeColumns(left: string, right: string, leftWidth: number, rightWidth: number, divider: string): string {
  return `${padVisibleText(left, leftWidth)}${divider}${padVisibleText(right, rightWidth)}`;
}

/**
 * 外部文本可能带终端控制字符：主次文本只在投影前压成单行，业务字段本身不改。
 *
 * 值、备注与诊断同样来自配置文件或外部进程，必须一起清洗，否则内嵌换行会让实际
 * 终端行数超出外壳的预算计算。
 */
export function normalizeFocusEntry(focus: SurfaceFocusEntry): SurfaceFocusEntry {
  if (focus.kind === 'fact') {
    return {
      ...focus,
      entry: {
        ...focus.entry,
        label: normalizeSingleLineText(focus.entry.label),
        value: normalizeSingleLineText(focus.entry.value),
        ...(focus.entry.note === undefined ? {} : {note: normalizeSingleLineText(focus.entry.note)})
      }
    };
  }

  if (focus.kind === 'toggle') {
    return {...focus, entry: {...focus.entry, label: normalizeSingleLineText(focus.entry.label)}};
  }

  if (focus.kind === 'action') {
    return {
      ...focus,
      entry: {
        ...focus.entry,
        title: normalizeSingleLineText(focus.entry.title),
        ...(focus.entry.detail === undefined ? {} : {detail: normalizeSingleLineText(focus.entry.detail)})
      }
    };
  }

  return {
    ...focus,
    entry: {
      ...focus.entry,
      title: normalizeSingleLineText(focus.entry.title),
      ...(focus.entry.detail === undefined ? {} : {detail: normalizeSingleLineText(focus.entry.detail)}),
      ...(focus.entry.note === undefined ? {} : {note: normalizeSingleLineText(focus.entry.note)})
    }
  };
}

/**
 * 行数超出预算时保留前 `budget - 1` 行，末行位置留给调用方拼自己的提示文案。
 *
 * 返回被隐藏的行数而不是提示本身：卡片与页面的「更多」文案不同，拼装留给调用方。
 */
export function budgetRows<T>(rows: readonly T[], budget: number): {hidden: number; visible: T[]} {
  if (budget <= 0) {
    return {hidden: 0, visible: []};
  }

  const visible = rows.length > budget ? rows.slice(0, Math.max(0, budget - 1)) : [...rows];
  return {hidden: rows.length - visible.length, visible};
}
