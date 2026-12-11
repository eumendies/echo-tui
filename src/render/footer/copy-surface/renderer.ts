/**
 * `/copy` 命令面板的渲染模块（inline 后端的 boxed 卡片）。
 *
 * 面板在框内画左右两栏：左侧可复制消息与勾选标记，右侧当前消息原文预览。
 * 折行投影与页面口径的列宽、主体高度、滚动上界在 `preview.ts`，与 fullscreen 整屏页面共用。
 */
import * as ansi from '../../../terminal/ansi';
import {DEFAULT_TUI_THEME, type TuiTheme} from '../../../config/theme-config';
import {displayWidth, safeRenderWidth} from '../../layout';
import {activeBackground, renderFocusBar, resolveFooterTheme, tokenText, type FooterTheme} from '../../colors';
import {clampPlainText} from '../text';
import {createSelectedWindowRows, normalizeLineLimit} from '../window';
import {resolveSelectionIndex} from '../../../types/command';
import {surfaceHint} from '../surface-hints';
import {isRowHovered, paintHoverRow, type HoverContext} from '../hover';
import {copyPreviewMaxScroll, fitCell, projectCopyPreviewRows} from './preview';

import type {CopyCommandSurface, CopySurfaceMessage, SurfaceContentView} from '../../../types/command';
import type {FooterClickCandidate, FooterLayout} from '../../../types/render';

const BODY_OUTER_DECORATION_WIDTH = 7;
const BODY_INNER_DECORATION_WIDTH = 5;
const DEFAULT_COPY_MAX_LINES = 24;
const WIDE_BOX_HORIZONTAL_MARGIN = 4;
const LIST_WIDTH_RATIO = 0.38;
const MIN_LIST_WIDTH = 18;
const MIN_PREVIEW_WIDTH = 12;

/**
 * 渲染 /copy 消息复制面板，两栏分别展示消息列表与当前消息原文预览。
 */
function renderCopySurface(
  surface: CopyCommandSurface,
  width: number,
  maxLines = Number.POSITIVE_INFINITY,
  tuiTheme: TuiTheme = DEFAULT_TUI_THEME,
  view: SurfaceContentView = {focusedPane: 'list', scroll: 0},
  hover?: HoverContext
): FooterLayout {
  const theme = resolveFooterTheme(tuiTheme);
  const safeWidth = Math.max(1, safeRenderWidth(width));
  const boxWidth = calculateBoxWidth(safeWidth);
  const innerWidth = contentWidth(boxWidth);
  const {bodyHeight, leftWidth, rightWidth} = createCopyPanelMetrics(surface.messages, safeWidth, maxLines);
  // 渲染层把领域选中标识投影为可见下标；标识失效时回落到首个候选。
  const selectedIndex = resolveSelectionIndex(surface.messages, (message) => message.id, surface.selectedId);
  const rows = createSelectedWindowRows(surface.messages, selectedIndex, bodyHeight);
  // 预览与提示共用同一份投影：先折行，再按偏移切片。
  const previewTextRows = projectCopyPreviewRows(surface.messages[selectedIndex]?.text || '', rightWidth);
  const previewRows = createPreviewRows(previewTextRows, bodyHeight, rightWidth, view.scroll);
  // 分页提示只在某一栏真的溢出时出现，与按键的实际效果一致。
  const pannable = surface.messages.length > bodyHeight || previewTextRows.length > bodyHeight;
  // clampPlainText 会保留末端一列，提示选择要用同一份预算，否则最后会多一个省略号。
  const hintWidth = Math.max(1, innerWidth - 1);
  const focus = view.focusedPane === 'list' ? 'list' : 'preview';
  const bodyRows = rows.map((row) => row.kind === 'more'
    ? {entry: null, index: -1, more: `${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`}
    : {entry: row.item, index: row.index, more: ''});

  while (bodyRows.length < bodyHeight) {
    bodyRows.push({entry: null, index: -1, more: ''});
  }

  const leftPrefix = `${frame('│', theme)} `;
  const lines = [
    renderTop(boxWidth, surface.title, theme),
    renderLine(renderSummaryLine(surface, innerWidth, theme), boxWidth, theme),
    renderDivider(leftWidth, rightWidth, theme)
  ];
  const bodyStart = lines.length;
  lines.push(...bodyRows.slice(0, bodyHeight).map((row, visualIndex) => renderBodyLine(
    row.entry,
    row.entry !== null && row.entry.id === surface.selectedId,
    row.more,
    previewRows[visualIndex] || '',
    leftWidth,
    rightWidth,
    focus,
    visualIndex === 0,
    row.entry !== null && isRowHovered(hover, {kind: 'command_copy_message', id: row.entry.id}),
    theme,
    leftPrefix
  )));
  lines.push(renderDivider(leftWidth, rightWidth, theme));
  lines.push(renderLine(ansi.dim(clampPlainText(surface.notice || surfaceHint(surface, {pannable, width: hintWidth}), innerWidth)), boxWidth, theme));
  lines.push(renderBottom(boxWidth, theme));
  const leftColumnStart = displayWidth(leftPrefix) + 1;
  const clickCandidates: FooterClickCandidate[] = bodyRows.flatMap((row, visualIndex) => row.entry ? [{
    // 未选中的消息行点击只切换当前消息；勾选仍要求点在同一行上第二次。
    target: {kind: 'command_copy_message' as const, id: row.entry.id},
    rowStart: bodyStart + visualIndex,
    rowEnd: bodyStart + visualIndex,
    columnStart: leftColumnStart,
    columnEnd: leftColumnStart + leftWidth - 1
  }] : []);

  return {
    lines,
    cursorRow: lines.length - 1,
    cursorColumn: 0,
    showCursor: false,
    clickCandidates,
    // 左栏逐项移动当前消息，右栏只滚预览主体（含空白行）。
    wheelCandidates: [
      ...(surface.messages.length > 0 ? [{ pane: 'list' as const, rowStart: bodyStart, rowEnd: bodyStart + bodyHeight - 1, columnStart: leftColumnStart, columnEnd: leftColumnStart + leftWidth - 1}] : []),
      { pane: 'secondary' as const, rowStart: bodyStart, rowEnd: bodyStart + bodyHeight - 1, columnStart: leftColumnStart + leftWidth + 3, columnEnd: leftColumnStart + leftWidth + 2 + rightWidth}
    ].filter((region) => region.columnEnd <= safeWidth),
    hover: 'highlight'
  };
}

/**
 * 按 renderer 的实际宽高约束计算消息预览最大滚动位置，供滚轮 handler 提前钳制。
 */
function calculateCopyPreviewMaxScroll(surface: CopyCommandSurface, width: number, maxLines = Number.POSITIVE_INFINITY): number {
  const {bodyHeight, rightWidth} = createCopyPanelMetrics(surface.messages, Math.max(1, safeRenderWidth(width)), maxLines);
  const selectedIndex = resolveSelectionIndex(surface.messages, (message) => message.id, surface.selectedId);
  return copyPreviewMaxScroll(surface.messages[selectedIndex]?.text || '', rightWidth, bodyHeight);
}

function calculateBoxWidth(safeWidth: number): number {
  if (safeWidth >= 64) {
    return Math.max(4, safeWidth - WIDE_BOX_HORIZONTAL_MARGIN);
  }

  return Math.max(4, safeWidth);
}

function calculateBodyHeight(maxLines: number): number {
  const max = Number.isFinite(maxLines) ? normalizeLineLimit(maxLines) : DEFAULT_COPY_MAX_LINES;
  return Math.max(1, max - 6);
}

function calculateListWidth(messages: CopySurfaceMessage[], splitWidth: number): number {
  const contentWidth = messages.reduce((max, message) => Math.max(max, displayWidth(`  ● ${formatPlainMessageLabel(message)}`)), MIN_LIST_WIDTH);
  const proportionalWidth = Math.max(MIN_LIST_WIDTH, Math.floor(splitWidth * LIST_WIDTH_RATIO));
  return Math.min(Math.max(MIN_LIST_WIDTH, contentWidth), proportionalWidth, Math.max(1, splitWidth - MIN_PREVIEW_WIDTH));
}

type CopyPanelMetrics = {
  bodyHeight: number; // 双栏主体可用行数，已扣除面板外壳固定行。
  leftWidth: number; // 左栏消息列表列宽。
  rightWidth: number; // 右栏消息预览列宽。
};

/**
 * 汇总 /copy 双栏布局派生值；渲染与滚轮滚动上限共用同一套列宽和行预算。
 */
function createCopyPanelMetrics(messages: CopySurfaceMessage[], safeWidth: number, maxLines: number): CopyPanelMetrics {
  const splitWidth = Math.max(2, calculateBoxWidth(safeWidth) - BODY_OUTER_DECORATION_WIDTH);
  const leftWidth = calculateListWidth(messages, splitWidth);
  return {
    bodyHeight: calculateBodyHeight(maxLines),
    leftWidth,
    rightWidth: Math.max(1, splitWidth - leftWidth)
  };
}

function renderSummaryLine(surface: CopyCommandSurface, width: number, theme: FooterTheme): string {
  const selected = surface.selectedIds.length === 0 ? ansi.dim('○ 未选择') : tokenText(theme, 'accent', `● 已选择 ${surface.selectedIds.length}`);
  const total = ansi.dim(`${surface.messages.length} 条可复制消息`);
  const gap = ' '.repeat(Math.max(1, width - displayWidth(selected) - displayWidth(total)));
  return `${selected}${gap}${total}`;
}

function createPreviewRows(rows: string[], height: number, width: number, scroll: number | undefined): string[] {
  const maxScroll = Math.max(0, rows.length - height);
  const start = Math.min(Math.max(0, Number.isInteger(scroll) ? Number(scroll) : 0), maxScroll);
  const visibleRows = rows.slice(start, start + height);

  if (start > 0 && visibleRows.length > 0) {
    visibleRows[0] = ansi.dim(clampPlainText(`↑ ${start} 更多`, width));
  }

  if (start + height < rows.length && visibleRows.length > 0) {
    visibleRows[visibleRows.length - 1] = ansi.dim(clampPlainText(`↓ ${rows.length - start - height} 更多`, width));
  }

  while (visibleRows.length < height) {
    visibleRows.push('');
  }

  return visibleRows.slice(0, height);
}

/** 绘制双栏主体，左栏前缀与命中列范围共用同一份布局值。 */
function renderBodyLine(entry: CopySurfaceMessage | null, selected: boolean, more: string, preview: string, leftWidth: number, rightWidth: number, focus: 'list' | 'preview', previewActive: boolean, hovered: boolean, theme: FooterTheme, leftPrefix: string): string {
  const active = selected && entry !== null;
  const left = more ? ansi.dim(more) : entry ? renderEntry(entry, active, Math.max(1, leftWidth - 4), theme) : '';
  const plainLeft = fitCell(`  ${left}`, leftWidth);
  const focusedLeft = active && focus === 'list'
    ? `${renderFocusBar(theme)}${activeBackground(theme, fitCell(` ${left}`, leftWidth - 1))}`
    : hovered && !active ? paintHoverRow(theme, plainLeft, leftWidth) : plainLeft;
  const right = focus === 'preview' && previewActive
    ? activeBackground(theme, fitCell(preview, rightWidth))
    : fitCell(preview, rightWidth);

  return `${leftPrefix}${focusedLeft} ${frame('│', theme)} ${right} ${frame('│', theme)}`;
}

function renderEntry(entry: CopySurfaceMessage, active: boolean, labelWidth: number, theme: FooterTheme): string {
  const marker = entry.selected ? '●' : '○';
  const markerColor = entry.selected || active ? (text: string) => tokenText(theme, 'accentStrong', text) : (text: string) => tokenText(theme, 'muted', text);
  const text = formatMessageLabel(entry, labelWidth, active, theme);

  return `${markerColor(marker)} ${text}`;
}

function formatMessageLabel(message: CopySurfaceMessage, width: number, active: boolean, theme: FooterTheme): string {
  const role = message.role === 'user' ? 'User' : 'Assistant';
  const prefix = `${role} `;
  const preview = message.text.replace(/\s+/g, ' ').trim() || '空消息';
  const clippedPreview = clampPlainText(preview, Math.max(1, width - displayWidth(prefix)));
  const roleToken = message.role === 'user' ? 'accent' : 'success';
  const roleText = tokenText(theme, roleToken, active ? ansi.bold(prefix) : prefix);
  const messageText = active
    ? tokenText(theme, 'accentStrong', ansi.bold(clippedPreview))
    : tokenText(theme, 'text', clippedPreview);

  return `${roleText}${messageText}`;
}

function formatPlainMessageLabel(message: CopySurfaceMessage): string {
  const role = message.role === 'user' ? 'User' : 'Assistant';
  const preview = message.text.replace(/\s+/g, ' ').trim() || '空消息';
  return `${role} ${preview}`;
}

function renderTop(width: number, title: string, theme: FooterTheme): string {
  const contentWidth = Math.max(0, width - 2);
  const label = clampPlainText(` ${title} `, contentWidth);
  const rail = Math.max(0, contentWidth - displayWidth(label));
  return `${frame('╭', theme)}${ansi.bold(tokenText(theme, 'accentStrong', label))}${frame('─'.repeat(rail), theme)}${frame('╮', theme)}`;
}

function renderBottom(width: number, theme: FooterTheme): string {
  return `${frame('╰', theme)}${frame('─'.repeat(Math.max(0, width - 2)), theme)}${frame('╯', theme)}`;
}

function renderDivider(leftWidth: number, rightWidth: number, theme: FooterTheme): string {
  return `${frame('│', theme)}${frame('─'.repeat(leftWidth + rightWidth + BODY_INNER_DECORATION_WIDTH), theme)}${frame('│', theme)}`;
}

function renderLine(content: string, boxWidth: number, theme: FooterTheme): string {
  return `${frame('│', theme)} ${fitCell(content, contentWidth(boxWidth))} ${frame('│', theme)}`;
}

function frame(text: string, theme: FooterTheme): string {
  return tokenText(theme, 'accentDeep', text);
}

function contentWidth(boxWidth: number): number {
  return Math.max(0, boxWidth - 4);
}

export {calculateCopyPreviewMaxScroll, renderCopySurface};
