/**
 * `/agents` 的 inline 卡片呈现：外框、`[标签]` Tab、消息行、正文预算与提示行。
 *
 * 主体投影来自 `body.ts`，本文件只负责把单元格包进 `│ … │` 并决定 chrome 的取舍，
 * 因此同一份状态在 fullscreen 整屏页面上会因为外壳不同而改变版式，但不会改变内容。
 */
import * as ansi from '../../../terminal/ansi';
import { displayWidth, safeRenderWidth } from '../../layout';
import { resolveFooterTheme, tokenText, type FooterTheme } from '../../colors';
import { clampPlainText, padVisibleText } from '../text';
import { normalizeLineLimit } from '../window';
import { surfaceHint } from '../surface-hints';
import { projectAgentsBody, resolveAgentsListColumns } from './body';
import { clampStyledParts, normalizeSingleLineText } from '../cells';
import { collectAgentsMessages, formatStats } from './status';

import type { AgentsCommandSurface } from '../../../types/command';
import type { FooterLayout } from '../../../types/render';

const AGENTS_SURFACE_HORIZONTAL_MARGIN = 4; // 宽终端左右各留的列数，避免管理表单被压窄。
const AGENTS_DEFAULT_BODY_ROWS = 9; // 无预算约束（测试或测量）时的正文行数。
const CARD_CONTENT_OFFSET = 2; // `│ ` 两列，光标列换算需要它。
const CARD_DIVIDER = ' │ ';
const CARD_SUMMARY_LIMIT = 4; // 卡片高度有限，堆叠时摘要最多占 4 行。

/**
 * 渲染 `/agents` 管理卡片；所有业务状态来自 command session，renderer 只负责窗口、样式和真实光标投影。
 */
export function renderAgentsSurface(
  surface: AgentsCommandSurface,
  width: number,
  maxLines?: number,
  theme: FooterTheme = resolveFooterTheme(undefined)
): FooterLayout {
  const boxWidth = calculateBoxWidth(width);
  const contentWidth = Math.max(1, boxWidth - 4);
  const lineLimit = normalizeLineLimit(maxLines, 1);
  // 预算过小时优先保留正文：不渲染边框、标签页与提示，避免 chrome 挤掉全部内容。
  const showChrome = !Number.isFinite(lineLimit) || lineLimit >= 5;
  let showTabs = showChrome && surface.mode === 'list';
  let showHint = showChrome;
  const minimumBodyRows = surface.mode === 'confirm' && showChrome ? 2 : 1;
  const messages = collectAgentsMessages(surface);
  // 极低高度先让出提示与标签页，再裁剪消息；始终给当前焦点（确认页两个动作）保留预算。
  if (Number.isFinite(lineLimit)) {
    if (2 + Number(showTabs) + 1 + messages.length + minimumBodyRows > lineLimit) showHint = false;
    if (2 + Number(showTabs) + Number(showHint) + messages.length + minimumBodyRows > lineLimit) showTabs = false;
  }
  const visibleMessages = showChrome
    ? messages.slice(0, Math.max(0, lineLimit - 2 - Number(showTabs) - Number(showHint) - minimumBodyRows))
    : [];
  const fixedRows = showChrome ? 2 + Number(showHint) + Number(showTabs) + visibleMessages.length : 0;
  const bodyBudget = Number.isFinite(lineLimit)
    ? Math.max(minimumBodyRows, lineLimit - fixedRows)
    : AGENTS_DEFAULT_BODY_ROWS;
  const columns = resolveAgentsListColumns(surface, contentWidth);
  const body = projectAgentsBody(surface, {
    budget: bodyBudget,
    ...(columns ? {columns: {divider: ansi.dim(CARD_DIVIDER), ...columns}} : {}),
    summaryLimit: CARD_SUMMARY_LIMIT,
    theme,
    width: contentWidth
  });
  const lines = [
    ...(showChrome ? [renderTop(boxWidth, normalizeSingleLineText(surface.title), theme, surface.mode === 'list' ? formatStats(surface) : '')] : []),
    ...(showTabs ? [renderTabs(surface, contentWidth, theme)] : []),
    ...visibleMessages.filter((message) => message.token === 'warning').map((message) => renderMessage(normalizeSingleLineText(message.text), message.token, contentWidth, theme)),
    ...body.cells.map((cell) => renderLine(cell, contentWidth, theme)),
    ...visibleMessages.filter((message) => message.token !== 'warning').map((message) => renderMessage(normalizeSingleLineText(message.text), message.token, contentWidth, theme)),
    ...(showHint ? [renderLine(ansi.dim(clampPlainText(normalizeSingleLineText(surfaceHint(surface)), contentWidth)), contentWidth, theme)] : []),
    ...(showChrome ? [renderBottom(boxWidth, theme)] : [])
  ];

  if (!body.showCursor) {
    return {lines, cursorRow: lines.length - 1, cursorColumn: 0, showCursor: false};
  }

  return {
    lines,
    cursorColumn: CARD_CONTENT_OFFSET + body.cursorColumn,
    cursorRow: Number(showChrome) + Number(showTabs) + visibleMessages.filter((message) => message.token === 'warning').length + body.cursorRow,
    showCursor: true
  };
}

/** 宽终端沿用 File Picker 的四列外边距，避免管理表单被不必要地压缩。 */
function calculateBoxWidth(width: number): number {
  const safeWidth = Math.max(1, safeRenderWidth(width));
  if (safeWidth >= 64) {
    return Math.max(4, safeWidth - AGENTS_SURFACE_HORIZONTAL_MARGIN);
  }
  return Math.max(4, safeWidth);
}

function renderTabs(surface: AgentsCommandSurface, contentWidth: number, theme: FooterTheme): string {
  const labels = surface.tabs.map((tab) => {
    const label = normalizeSingleLineText(tab.label);
    const text = tab.id === surface.activeTab ? `[${label}]` : label;
    return tab.id === surface.activeTab
      ? tokenText(theme, 'accentStrong', ansi.bold(text))
      : tokenText(theme, 'muted', text);
  });
  return renderLine(clampStyledParts(labels, '  ', contentWidth), contentWidth, theme);
}

/** 渲染单行结果或全局委派诊断，先清理并裁剪文本以保持卡片宽度。 */
function renderMessage(message: string, token: 'danger' | 'success' | 'warning', contentWidth: number, theme: FooterTheme): string {
  return renderLine(tokenText(theme, token, clampPlainText(message, contentWidth)), contentWidth, theme);
}

function renderTop(width: number, title: string, theme: FooterTheme, right = ''): string {
  const suffixText = normalizeSingleLineText(right);
  // 后缀只在标题至少还能保留 1 列时显示：tag 与两侧边框固定占用 5 列，否则整行会超出卡片宽度。
  const suffix = suffixText && displayWidth(` ${suffixText} `) <= width - 5 ? ansi.dim(` ${suffixText} `) : '';
  const titleText = clampPlainText(title, Math.max(1, width - 4 - displayWidth(suffix)));
  const tag = tokenText(theme, 'accentStrong', ansi.bold(` ${titleText} `));
  const rail = tokenText(theme, 'accentDeep', '─'.repeat(Math.max(0, width - 2 - displayWidth(tag) - displayWidth(suffix))));
  return `${tokenText(theme, 'accentDeep', '╭')}${tag}${rail}${suffix}${tokenText(theme, 'accentDeep', '╮')}`;
}

function renderBottom(width: number, theme: FooterTheme): string {
  return `${tokenText(theme, 'accentDeep', '╰')}${tokenText(theme, 'accentDeep', '─'.repeat(Math.max(0, width - 2)))}${tokenText(theme, 'accentDeep', '╯')}`;
}

function renderLine(content: string, contentWidth: number, theme: FooterTheme): string {
  return `${tokenText(theme, 'accentDeep', '│')} ${padVisibleText(content, contentWidth)} ${tokenText(theme, 'accentDeep', '│')}`;
}
