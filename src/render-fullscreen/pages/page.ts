/**
 * 整屏页面的共享外壳常量：标题、分隔线、栏头、主体与键位行的固定行号。
 *
 * 页面外壳不渲染页眉：产品名与「当前在哪个界面」都由标题行表达，省下的行还给主体。
 * 页面渲染器只按这些行号填内容；行数不足时由各自渲染器退化为尺寸提示。
 */
import * as ansi from '../../terminal/ansi';
import { renderFocusBar, tokenText, type FooterTheme } from '../../render/colors';
import { normalizeSingleLineText } from '../../render/footer/cells';
import { clampPlainText, padVisibleText } from '../../render/footer/text';
import { displayWidth } from '../../render/layout';

import type { TuiTheme } from '../../config/theme-config';
import type { SurfaceContentView } from '../../types/command';
import type { FooterLayout } from '../../types/render';

export type PageSurfaceRenderOptions = {
  width: number; // 终端列数。
  rows: number; // 终端行数，页面恒占满。
  theme: TuiTheme; // 完整主题，渲染器自行解析 footer 部分。
  view: SurfaceContentView; // 当前焦点区域与内容偏移。
};

export const ROW_TITLE = 0; // 页面标题行；页面首行即标题。
export const ROW_RULE_TOP = 1; // 上分隔线。
export const ROW_COLUMN_HEAD = 3; // 双栏栏头。
export const ROW_BODY = 5; // 双栏主体首行。
export const ROW_PREVIEW_META = 6; // 预览列的次要信息行。
export const ROW_PREVIEW_BODY = 8; // 预览正文首行。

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

/** 左右对齐：右侧放不下时丢弃右侧，避免挤压左侧文本。 */
export function pageAlignRow(left: string, right: string, width: number): string {
  const gap = width - displayWidth(left) - displayWidth(right);
  return gap >= 2 ? `${left}${' '.repeat(gap)}${right}` : left;
}

/** 双栏拼接：左栏补到列宽，中间一条竖线，再放右栏。 */
export function pageJoinColumns(left: string, right: string, leftWidth: number, rightWidth: number, theme: FooterTheme): string {
  return `${padVisibleText(left, leftWidth)} ${tokenText(theme, 'frame', '│')} ${padVisibleText(right, rightWidth)}`;
}
