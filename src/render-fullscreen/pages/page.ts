/**
 * 整屏页面的共享外壳常量：标题、分隔线、栏头、主体与键位行的固定行号。
 *
 * 页面外壳不渲染页眉：产品名与「当前在哪个界面」都由标题行表达，省下的行还给主体。
 * 页面渲染器只按这些行号填内容；行数不足时由各自渲染器退化为尺寸提示。
 */
import * as ansi from '../../terminal/ansi';
import { renderFocusBar, tokenText, type FooterTheme } from '../../render/colors';
import { budgetRows, clampCellText, normalizeSingleLineText, remainingRowsMarker } from '../../render/footer/cells';
import { clampPlainText, padVisibleText } from '../../render/footer/text';
import { calculateSelectedWindowStart } from '../../render/footer/window';
import { displayWidth } from '../../render/layout';
import { truncateStyledLine } from '../overlay/line-slice';

import type { TuiTheme } from '../../config/theme-config';
import type { SurfaceContentView } from '../../types/command';
import type { FooterLayout } from '../../types/render';

export type PageSurfaceRenderOptions = {
  width: number; // 终端列数。
  rows: number; // 终端行数，页面恒占满。
  theme: TuiTheme; // 完整主题，渲染器自行解析 footer 部分。
  view: SurfaceContentView; // 当前焦点区域与内容偏移。
  owner?: string | null; // 页面指针区域的归属身份；缺省表示本帧不产出可交互区域，也就不会有 hover。
  hoveredRegionId?: string; // 当前帧被悬停的区域身份；列表行据此加高亮。
};

export const ROW_TITLE = 0; // 页面标题行；页面首行即标题。
export const ROW_RULE_TOP = 1; // 上分隔线。
export const ROW_COLUMN_HEAD = 3; // 双栏栏头。
export const ROW_BODY = 5; // 双栏主体首行。
export const ROW_PREVIEW_META = 6; // 预览列的次要信息行。
export const ROW_PREVIEW_BODY = 8; // 预览正文首行。

const STACKED_PREVIEW_MIN_ROWS = 3; // 主体过矮时预览只留的行数。
const STACKED_PREVIEW_MAX_ROWS = 5; // 单栏堆叠预览的上限。
const STACKED_PREVIEW_SWITCH_ROWS = 11; // 主体高度低于此值时收缩预览，把行数让给列表。
const STACKED_LIST_MIN_ROWS = 3; // 堆叠时列表至少保留的行数，预览不得把列表挤成一行。

/** 预览列内容与栏头同一起点；单栏堆叠与分栏右栏共用。 */
export const PAGE_PREVIEW_INDENT = '  ';

export type StackedListLayout = {
  capacity: number; // 列表一屏可见行数。
  previewRows: number; // 单栏堆叠预览行数；分栏或不需要预览时为 0。
  start: number; // 列表窗口起点。
};

/** 预览行：文本、语气与加粗；折行与裁剪由调用方按栏宽决定。 */
export type PagePreviewRow = {
  bold: boolean; // 是否加粗。
  text: string; // 未着色文本；超宽时按可见列截断。
  token: keyof FooterTheme['colors']; // 主题前景色；用哪一种由各页面按自己的语义决定。
};

/** 页面最后一行的键位提示行号；其余行由各渲染器自行安排。 */
export function rowHints(rows: number): number {
  return Math.max(0, rows - 1);
}

/** 页面最后一条分隔线的行号。 */
export function rowRuleBottom(rows: number): number {
  return Math.max(0, rows - 2);
}

/** 主体内容的最后一行（不含下方分隔线与键位提示）。 */
export function rowBodyBottom(rows: number): number {
  return Math.max(0, rows - 3);
}

/**
 * 页面标题行：层级标题加粗，右侧附加弱化后缀。
 *
 * 后缀（范围统计、未保存提示）放不下时整块让位给标题，避免标题被压成省略号；
 * 后缀自身可再受比例上限约束，调用方给不出的上限按整行宽度处理。
 */
export function renderPageTitle(theme: FooterTheme, width: number, title: string, suffix = '', maxSuffixWidth = width): string {
  const text = normalizeSingleLineText(suffix);
  const right = text === '' ? '' : tokenText(theme, 'muted', clampPlainText(text, Math.max(0, Math.floor(maxSuffixWidth))));
  const rightWidth = displayWidth(right);
  const reserve = rightWidth > 0 && width - rightWidth - 2 >= 1 ? rightWidth + 2 : 0;
  const heading = tokenText(theme, 'white', ansi.bold(clampPlainText(normalizeSingleLineText(title), Math.max(1, width - reserve))));

  if (reserve === 0) {
    return heading;
  }

  return `${heading}${' '.repeat(Math.max(0, width - displayWidth(heading) - rightWidth))}${right}`;
}

/** 组装页面布局：页面恒不显示光标，行数由调用方保证等于终端行数。 */
export function createPageLayout(lines: string[], extra: Omit<FooterLayout, 'lines' | 'cursorRow' | 'cursorColumn' | 'showCursor'> = {}): FooterLayout {
  return {
    lines,
    cursorRow: Math.max(0, lines.length - 1),
    cursorColumn: 0,
    showCursor: false,
    // 页面列表行的 hover 只做视觉：选中项与预览由点击改变。
    hover: 'highlight',
    ...extra
  };
}

/** 页面键位提示的一段：按键名高亮，动作说明弱化；两个页面渲染器共用同一口径。 */
export function pageKeyHint(theme: FooterTheme, name: string, label: string, token?: keyof FooterTheme['colors']): string {
  return `${tokenText(theme, token ?? 'white', ansi.bold(name))}${tokenText(theme, 'muted', ` ${label}`)}`;
}

/** 页面栏头：焦点栏用粗竖条标记，非焦点栏用等宽空格占位。 */
export function pageHeading(theme: FooterTheme, label: string, focused: boolean, width: number): string {
  const prefix = focused ? `${renderFocusBar(theme)} ` : '  ';
  const available = Math.max(1, width - displayWidth(prefix));
  const text = `${prefix}${clampPlainText(label, available)}`;

  return tokenText(theme, focused ? 'accentStrong' : 'accent', focused ? ansi.bold(text) : text);
}

/**
 * 页面内分区标题：弱化的强调色标题 + 尾部横线。
 *
 * 比栏头低一档，用于在某一栏内部再分组（Provider 的连接信息 / 模型集合）；
 * 标题超宽时以省略号收尾，横线让位。
 */
export function pageSectionTitle(theme: FooterTheme, label: string, width: number): string {
  const text = tokenText(theme, 'accentDeep', ansi.bold(clampPlainText(label, Math.max(1, width - 1))));
  const rail = tokenText(theme, 'accentDeep', '─'.repeat(Math.max(0, width - displayWidth(text) - 1)));

  return `${text} ${rail}`;
}

/** 左右对齐：右侧放不下时丢弃右侧，避免挤压左侧文本。 */
export function pageAlignRow(left: string, right: string, width: number): string {
  const gap = width - displayWidth(left) - displayWidth(right);
  return gap >= 2 ? `${left}${' '.repeat(gap)}${right}` : left;
}

/**
 * 把单栏内容收敛到精确列宽：超宽时按可见列裁剪，不足时补空格。
 *
 * 分栏拼接不能用 `padVisibleText` 兜底——它只补不裁，任一栏内容超宽都会把 `│` 顶向右，
 * 整行越过终端宽度。裁剪保留 ANSI 序列，宽字符跨界时整字丢弃；空内容直接返回空格，
 * 避免给真正的空行插入样式复位序列。
 */
export function fitColumn(content: string, width: number): string {
  const safeWidth = Math.max(0, Math.floor(width));

  if (safeWidth === 0) {
    return '';
  }

  if (content === '') {
    return ' '.repeat(safeWidth);
  }

  return displayWidth(content) > safeWidth ? truncateStyledLine(content, safeWidth) : padVisibleText(content, safeWidth);
}

/**
 * 双栏拼接：两栏各自收敛到列宽后再放竖线。
 *
 * 分隔线列固定由左栏列宽决定：某一栏内容超宽只会被裁掉，不会推移另一栏与竖线。
 */
export function pageJoinColumns(left: string, right: string, leftWidth: number, rightWidth: number, theme: FooterTheme): string {
  return `${fitColumn(left, leftWidth)} ${tokenText(theme, 'frame', '│')} ${fitColumn(right, rightWidth)}`;
}

/**
 * 列表窗口与堆叠预览行数：分栏时列表吃满主体高度；单栏堆叠时先让出预览块与一行空行，
 * 但列表至少保留 {@link STACKED_LIST_MIN_ROWS} 行，避免窄屏只剩一行可选。
 *
 * `wantsPreview` 表达「该层是否有预览」：没有预览的视图（例如 `/hooks` 的 events 层）
 * 在单栏下不该为预览让出行数。
 */
export function resolveStackedListLayout(
  count: number,
  selectedIndex: number,
  bodyHeight: number,
  split: boolean,
  wantsPreview: boolean
): StackedListLayout {
  const preferred = bodyHeight < STACKED_PREVIEW_SWITCH_ROWS ? STACKED_PREVIEW_MIN_ROWS : STACKED_PREVIEW_MAX_ROWS;
  const previewRows = split || !wantsPreview ? 0 : Math.min(preferred, Math.max(0, bodyHeight - STACKED_LIST_MIN_ROWS - 1));
  const capacity = Math.max(1, bodyHeight - previewRows - (previewRows > 0 ? 1 : 0));

  return {capacity, previewRows, start: calculateSelectedWindowStart(count, selectedIndex, capacity)};
}

/**
 * 预览按预算裁剪：统一补预览列缩进，超出时末行换成剩余行数，避免静默截断。
 *
 * 缩进可关掉（`indent === ''`）：`/memory` 的右栏与正文同起点，不额外缩进。
 */
export function clipPreviewRows(
  rows: PagePreviewRow[],
  width: number,
  budget: number,
  theme: FooterTheme,
  indent = PAGE_PREVIEW_INDENT
): string[] {
  const textWidth = Math.max(1, width - displayWidth(indent));
  const {hidden, visible} = budgetRows(rows, budget);
  const cells = visible.map((row) => {
    if (row.text === '') {
      return '';
    }

    const text = clampCellText(row.text, textWidth);
    return `${indent}${tokenText(theme, row.token, row.bold ? ansi.bold(text) : text)}`;
  });

  if (hidden > 0) {
    cells.push(ansi.dim(`${indent}${clampCellText(remainingRowsMarker(hidden), textWidth)}`));
  }

  return cells;
}
