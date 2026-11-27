/**
 * 整屏页面的共享外壳常量：页眉、标题、分隔线、栏头、主体与键位行的固定行号。
 *
 * 页面渲染器只按这些行号填内容；行数不足时由各自渲染器退化为尺寸提示。
 */
import * as ansi from '../../terminal/ansi';
import { tokenText, type FooterTheme } from '../../render/colors';

import type { TuiTheme } from '../../config/theme-config';
import type { SurfaceContentView } from '../../types/command';
import type { FooterLayout } from '../../types/render';

export type PageSurfaceRenderOptions = {
  width: number; // 终端列数。
  rows: number; // 终端行数，页面恒占满。
  theme: TuiTheme; // 完整主题，渲染器自行解析 footer 部分。
  view: SurfaceContentView; // 当前焦点区域与内容偏移。
  projectName?: string; // 页眉右侧展示的项目名；缺失时省略。
};

export const ROW_HEADER = 1; // 页眉行。
export const ROW_TITLE = 3; // 页面标题行。
export const ROW_RULE_TOP = 4; // 上分隔线。
export const ROW_COLUMN_HEAD = 6; // 双栏栏头。
export const ROW_BODY = 8; // 双栏主体首行。
export const ROW_PREVIEW_META = 9; // 预览列的次要信息行。
export const ROW_PREVIEW_BODY = 11; // 预览正文首行。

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
