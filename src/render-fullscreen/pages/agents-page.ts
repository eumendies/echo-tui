/**
 * `/agents` 的整屏页面呈现（fullscreen 后端）。
 *
 * 页面外壳：标题、来源 Tab strip（仅列表层级）、上分隔线、空行、栏头、主体、下分隔线与
 * 末行键位提示，行号与 `/config` 同构；主体交由共享的 `projectAgentsBody` 投影，
 * 本层只决定列宽、栏头与消息位置，因此管理语义与 inline 卡片完全一致。
 *
 * 标题直接使用 surface 提供的层级标题（例如 `AGENTS · 项目`），列表层级额外右对齐范围统计；
 * 页面不解析标题字符串，因此新增层级不需要改这里。
 */
import * as ansi from '../../terminal/ansi';
import { activeBackground, resolveFooterTheme, tokenText, type FooterTheme } from '../../render/colors';
import { projectAgentsBody, resolveAgentsListColumns, resolveRowIndex } from '../../render/footer/agents-surface/body';
import { collectAgentsMessages, formatStats } from '../../render/footer/agents-surface/status';
import { clampStyledParts, normalizeSingleLineText } from '../../render/footer/agents-surface/text';
import { calculatePageColumns, isPageTooSmall } from '../../render/footer/page-columns';
import { surfaceHint } from '../../render/footer/surface-hints';
import { clampPlainText } from '../../render/footer/text';
import { displayWidth, safeRenderWidth } from '../../render/layout';
import { createPageLayout, pageAlignRow, pageHeading, pageJoinColumns, ROW_TITLE, rowBodyBottom, rowHints, rowRuleBottom } from './page';

import type { AgentsCommandSurface } from '../../types/command';
import type { FooterLayout } from '../../types/render';
import type { PageSurfaceRenderOptions } from './page';

const ROW_TABS = 1; // 列表层级的来源 Tab strip；其他层级留空。
const ROW_RULE = 2; // 标题区与主体之间的上分隔线。
const ROW_HEADS = 4; // 列表层级的双栏栏头。
const ROW_HEADS_SPACER = 5; // 栏头与主体之间的空行，只存在于列表层级。
const PAGE_CHROME_ROWS = 7; // 标题、次要行、规则、空行、栏头、下规则与提示行。
const LIST_CHROME_ROWS = 8; // 列表层级多一行栏头下的空行。
const SUMMARY_STATS_MAX_RATIO = 0.45; // 标题右侧统计最多占用的宽度比例，余下列给标题。

type PageHeadsGeometry = {
  columns?: {leftWidth: number; rightWidth: number}; // 左右栏宽；缺省表示窄屏只显示列表。
  contentWidth: number; // 去掉页边距后的可用宽度。
};

/** 页面主体高度：终端行数减去页面固定外壳行数；列表层级多让一行栏头下的空行。 */
export function agentsPageBodyHeight(surface: AgentsCommandSurface, rows: number): number {
  const chromeRows = surface.mode === 'list' ? LIST_CHROME_ROWS : PAGE_CHROME_ROWS;
  return Math.max(1, Math.floor(rows) - chromeRows);
}

/** 渲染 Agent 管理页面。 */
export function renderAgentsPage(surface: AgentsCommandSurface, options: PageSurfaceRenderOptions): FooterLayout {
  const theme = resolveFooterTheme(options.theme);
  const rows = Math.max(1, options.rows);
  const lines = Array.from({length: rows}, () => '');

  if (isPageTooSmall(options.width, rows)) {
    lines[0] = clampPlainText('Resize terminal · Esc', Math.max(1, safeRenderWidth(options.width)));
    return createPageLayout(lines);
  }

  const {margin, contentWidth} = calculatePageColumns(options.width);
  const indent = ' '.repeat(margin);
  const isList = surface.mode === 'list';
  const bodyBottom = rowBodyBottom(rows);
  // 主体高度只由页面预算给出，首行再由它反推，避免同一份外壳行数在渲染器里再算一次。
  const capacity = agentsPageBodyHeight(surface, rows);
  const bodyTop = bodyBottom - capacity + 1;
  // 栏宽与断点来自共享推导：同一终端下页面与卡片必须得到同一个分栏结论。
  const columns = resolveAgentsListColumns(surface, contentWidth);

  lines[ROW_TITLE] = indent + renderTitle(surface, theme, contentWidth);
  if (isList) lines[ROW_TABS] = indent + renderTabs(surface, theme, contentWidth);
  lines[ROW_RULE] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  if (isList) lines[ROW_HEADS] = indent + renderHeads(surface, {columns, contentWidth}, theme);
  // 列表层级的栏头与列表之间留一行空白：行头直接贴主体会让栏头看起来像第一行数据。
  if (isList) lines[ROW_HEADS_SPACER] = '';
  lines[rowRuleBottom(rows)] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  lines[rowHints(rows)] = indent + ansi.dim(clampPlainText(normalizeSingleLineText(surfaceHint(surface)), contentWidth));

  // 消息行占用正文末尾：先给当前焦点（确认页两个动作）留够行数，再决定显示几条消息。
  const minimumBodyRows = surface.mode === 'confirm' ? 2 : 1;
  const messages = collectAgentsMessages(surface).slice(0, Math.max(0, capacity - minimumBodyRows));
  const body = projectAgentsBody(surface, {
    budget: Math.max(minimumBodyRows, capacity - messages.length),
    ...(columns ? {columns: {divider: ` ${tokenText(theme, 'frame', '│')} `, ...columns}} : {}),
    // 两种布局都折行显示正文：堆叠时空间在纵向，没必要因为窄屏丢掉可读内容。
    ...(surface.mode === 'list' && surface.summary?.instructionsPreview ? {summaryBody: surface.summary.instructionsPreview} : {}),
    theme,
    width: contentWidth,
    // 页面高度充裕：摘要里的长描述与长字段值折行，而不是被栏宽截断成一行。
    wrapSummaryText: true
  });

  body.cells.forEach((cell, index) => {
    const row = bodyTop + index;
    if (row <= bodyBottom) lines[row] = cell === '' ? '' : indent + cell;
  });

  const messageTop = bodyTop + body.cells.length;
  messages.forEach((message, index) => {
    const row = messageTop + index;
    if (row > bodyBottom) return;
    lines[row] = indent + tokenText(theme, message.token, clampPlainText(normalizeSingleLineText(message.text), contentWidth));
  });

  // 页面默认隐藏光标；只有行内字段或 instructions 编辑态才把真实光标定位到主体行。
  if (!body.showCursor) {
    return createPageLayout(lines);
  }

  return {
    lines,
    cursorColumn: margin + body.cursorColumn,
    cursorRow: bodyTop + body.cursorRow,
    showCursor: true
  };
}

/** 标题行：层级标题加粗，列表层级右对齐范围统计；统计放不下时整块让位给标题。 */
function renderTitle(surface: AgentsCommandSurface, theme: FooterTheme, width: number): string {
  const stats = surface.mode === 'list' ? normalizeSingleLineText(formatStats(surface)) : '';
  const right = stats === ''
    ? ''
    : tokenText(theme, 'muted', clampPlainText(stats, Math.max(0, Math.floor(width * SUMMARY_STATS_MAX_RATIO))));
  const rightWidth = displayWidth(right);
  const reserve = rightWidth > 0 && width - rightWidth - 2 >= 1 ? rightWidth + 2 : 0;
  const title = tokenText(theme, 'white', ansi.bold(clampPlainText(normalizeSingleLineText(surface.title), Math.max(1, width - reserve))));
  if (reserve === 0) return title;
  return `${title}${' '.repeat(Math.max(0, width - displayWidth(title) - rightWidth))}${right}`;
}

/** 来源 Tab strip：当前范围整块底色高亮，其余范围弱化；放不下的范围整段丢弃。 */
function renderTabs(surface: AgentsCommandSurface, theme: FooterTheme, width: number): string {
  const parts = surface.tabs.map((tab) => {
    const label = ` ${normalizeSingleLineText(tab.label)} `;
    return tab.id === surface.activeTab
      ? activeBackground(theme, tokenText(theme, 'accentStrong', ansi.bold(label)))
      : tokenText(theme, 'muted', label);
  });
  return clampStyledParts(parts, ' ', width);
}

/** 列表栏头：焦点栏用粗竖条标记，右侧给出焦点项位置；分栏时右栏补详情栏头。 */
function renderHeads(surface: AgentsCommandSurface, geometry: PageHeadsGeometry, theme: FooterTheme): string {
  const count = tokenText(theme, 'muted', `${resolveRowIndex(surface) + 1} / ${surface.content.entries.length}`);
  const columns = geometry.columns;

  if (!columns) {
    return pageAlignRow(pageHeading(theme, 'Agent 列表', true, geometry.contentWidth), count, geometry.contentWidth);
  }

  const left = pageAlignRow(pageHeading(theme, 'Agent 列表', true, columns.leftWidth), count, columns.leftWidth);
  return pageJoinColumns(left, pageHeading(theme, '详情', false, columns.rightWidth), columns.leftWidth, columns.rightWidth, theme);
}

