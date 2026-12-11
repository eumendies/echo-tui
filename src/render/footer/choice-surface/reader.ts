/**
 * 审批全文阅读模式的共享投影与 inline 呈现。
 *
 * 阅读模式只读：正文按固定外壳行数窗口化，滚动偏移由视图态提供。
 * 外壳行数、折行宽度与投影行必须与 fullscreen 阅读页及滚动上界共用同一份推导，
 * 否则会出现"末行滚不到"或页面行数越界。
 */
import {displayWidth, safeRenderWidth, wrapTextToWidth} from '../../layout';
import {clampPlainText} from '../text';
import {resolveFooterTheme, tokenText, type FooterTheme} from '../../colors';
import {formatChoiceSurfaceTitle} from './text';
import {
  renderChoiceCardBorderBottom,
  renderChoiceCardBorderTop,
  renderChoiceCardBoxLine,
  renderChoiceCardSectionRule
} from './renderer';

import type {TuiTheme} from '../../../config/theme-config';
import type {ChoiceCommandSurface, CommandSurface} from '../../../types/command';
import type {FooterLayout} from '../../../types/render';

// 标题/分区头/提示/边框：整屏阅读页与 inline 阅读卡片共用同一外壳行数。
export const PERMISSION_READER_CHROME_ROWS = 4;
// inline 阅读卡片沿用 choice card 的最大宽度，避免长命令行在宽终端里过度拉伸。
const READER_CARD_MAX_WIDTH = 88;
const READER_CARD_MIN_WIDTH = 30;
const READER_MIN_ROWS = PERMISSION_READER_CHROME_ROWS + 1;
const READER_INDENT = '  ';

/** 是否处于审批全文阅读模式；渲染分派、滚动上界与指标推导共用同一判定。 */
export function isPermissionReaderSurface(surface: CommandSurface): surface is ChoiceCommandSurface {
  return surface.kind === 'choice' && surface.variant === 'permission-surface' && surface.messageExpanded === true;
}

/** 归一化行数/列数：非有限值按 1 处理，避免 NaN 传进后续宽高计算。 */
export function normalizeDimension(value: number): number {
  return Math.max(1, Math.floor(Number.isFinite(value) ? value : 1));
}

/**
 * 阅读模式的正文窗口高度：容器行数减去标题、分区头、提示与边框。
 *
 * 调用方只负责给出容器基数（fullscreen 是整帧行数，inline 是 footer surface 预算），
 * 外壳行数的减法留在渲染层，`SurfacePolicy`、metrics 与两个渲染器因此不会各减一次。
 */
export function permissionReaderBodyHeight(containerRows: number): number {
  return Math.max(1, normalizeDimension(containerRows) - PERMISSION_READER_CHROME_ROWS);
}

/**
 * 阅读模式正文折行宽度：page 走页边距，surface 走卡片内区；
 * 两者都预留 `READER_INDENT` 的悬挂缩进。
 */
export function permissionReaderBodyWidth(columns: number, presentation: 'page' | 'surface'): number {
  const safeWidth = safeRenderWidth(columns);

  if (presentation === 'page') {
    const margin = safeWidth >= 70 ? 3 : 1;
    return Math.max(1, safeWidth - margin * 2 - displayWidth(READER_INDENT));
  }

  const boxWidth = Math.min(safeWidth, READER_CARD_MAX_WIDTH);
  // 边框 2 列 + 盒内左右各 1 列 + 悬挂缩进。
  return Math.max(1, boxWidth - 2 - 2 - displayWidth(READER_INDENT));
}

/** 投影阅读模式正文：保留命令自身的换行，续行使用悬挂缩进。 */
export function projectPermissionReaderRows(
  surface: ChoiceCommandSurface,
  columns: number,
  presentation: 'page' | 'surface'
): string[] {
  const width = permissionReaderBodyWidth(columns, presentation);

  return (surface.message ?? '')
    .split('\n')
    .flatMap((line) => wrapTextToWidth(line, width, READER_INDENT));
}

/** 计算窗口起点并收敛到合法范围；行数不足一屏时停在首行。 */
export function resolveReaderWindowStart(totalRows: number, bodyHeight: number, scroll: number): number {
  const offset = Number.isFinite(scroll) ? Math.floor(scroll) : 0;
  return Math.max(0, Math.min(Math.max(0, totalRows - bodyHeight), offset));
}

/** 位置指示的纯文本：可滚时给出可见区间与总行数，内容不足一屏时给出总行数。 */
export function formatReaderPositionText(totalRows: number, start: number, bodyHeight: number): string {
  const end = Math.min(totalRows, start + bodyHeight);
  return totalRows > bodyHeight ? `${start + 1}–${end}/${totalRows}` : `共 ${totalRows} 行`;
}

/**
 * 阅读模式的键位提示；位置文本由调用方算一次后传入，避免这里重复计算并再剥一次样式。
 * 宽度不足时只保留返回与滚动的核心键。
 */
export function renderReaderHint(width: number, positionText: string, theme: FooterTheme): string {
  const full = `↑↓ 滚动 · PgUp/PgDn · Esc 返回`;
  const hint = displayWidth(full) + displayWidth(positionText) + 2 <= width ? full : 'Esc 返回';

  return tokenText(theme, 'muted', clampPlainText(hint, Math.max(1, width - displayWidth(positionText) - 2)));
}

/**
 * 渲染 inline 阅读卡片：圆角边框 + `── command` 分区 + 窗口化正文 + 键位/位置行。
 * `maxLines` 是 footer surface 预算，卡片恒占满该预算。
 */
export function renderPermissionReaderCard(
  surface: ChoiceCommandSurface,
  width: number,
  maxLines: number,
  tuiTheme: TuiTheme | undefined,
  scroll: number
): FooterLayout {
  const theme = resolveFooterTheme(tuiTheme);
  const safeWidth = safeRenderWidth(width);
  const rows = projectPermissionReaderRows(surface, width, 'surface');
  // 未给预算（共享表 maxLines 缺省即“不限”）时按内容高度铺满。
  const budget = Number.isFinite(maxLines) ? normalizeDimension(maxLines) : PERMISSION_READER_CHROME_ROWS + rows.length;

  if (safeWidth < READER_CARD_MIN_WIDTH || budget < READER_MIN_ROWS) {
    return {
      lines: [tokenText(theme, 'muted', clampPlainText('窗口太小 · Esc 返回', safeWidth))],
      cursorRow: 0,
      cursorColumn: 0,
      showCursor: false
    };
  }

  const boxWidth = Math.min(safeWidth, READER_CARD_MAX_WIDTH);
  const innerWidth = Math.max(1, boxWidth - 2);
  const contentWidth = Math.max(1, innerWidth - 2);
  const bodyHeight = permissionReaderBodyHeight(budget);
  const start = resolveReaderWindowStart(rows.length, bodyHeight, scroll);
  const visible = rows.slice(start, start + bodyHeight);
  const positionText = formatReaderPositionText(rows.length, start, bodyHeight);
  const hint = renderReaderHint(contentWidth, positionText, theme);
  const position = tokenText(theme, 'muted', positionText);
  const gap = Math.max(1, contentWidth - displayWidth(hint) - displayWidth(positionText));
  const lines = [
    renderChoiceCardBorderTop(formatChoiceSurfaceTitle(surface), innerWidth, theme),
    renderChoiceCardBoxLine(renderChoiceCardSectionRule('command', contentWidth, theme), innerWidth, theme),
    ...visible.map((row) => renderChoiceCardBoxLine(` ${row}`, innerWidth, theme)),
    renderChoiceCardBoxLine(`${hint}${' '.repeat(gap)}${position}`, innerWidth, theme),
    renderChoiceCardBorderBottom(innerWidth, theme)
  ];

  return {
    lines,
    cursorRow: lines.length - 1,
    cursorColumn: 0,
    showCursor: false
  };
}

