/** 两种后端可独立组合的 composer 绘制部件，不负责 footer 堆叠或输入路由。 */
import * as ansi from '../../terminal/ansi';
import {sanitizeTerminalText} from '../../terminal/control-chars';
import {displayWidth, renderComposer, safeRenderWidth} from '../layout';
import {activeBackground, renderFocusBar, resolveFooterTheme, tokenText, type FooterTheme} from '../colors';
import {clampPlainText, formatSelectOptionText, padVisibleText} from './text';
import {calculateSelectedWindowStart, clampIndex, normalizeLineLimit} from './window';

import type {ComposerState} from '../../types/composer';
import type {FooterClickCandidate, FooterLayout, RenderState, SlashSuggestionState, StatusLineState} from '../../types/render';

const COMPOSER_PLACEHOLDER = '/ 命令 · @ 路径 · TAB mode · Ctrl+T 模型 · Shift+Tab 授权 · Ctrl+J 换行';
const PLAN_COMPOSER_PLACEHOLDER = '计划问题 · @ 路径 · TAB 切换 mode · Ctrl+T 模型 · Ctrl+J 换行';
const SHELL_CONTEXT_COMPOSER_PLACEHOLDER = 'bash 命令 · TAB 切换 mode · 结果进上下文 · Enter 执行';
const SHELL_LOCAL_COMPOSER_PLACEHOLDER = 'bash 命令 · TAB 切换 mode · 仅本地显示 · Enter 执行';
const BTW_COMPOSER_PLACEHOLDER = '临时只读旁路问题 · Ctrl+J 换行 · Esc 返回主会话';
const COMPOSER_BOX_SIDE_BORDER = '│';
const COMPOSER_BOX_SIDE_PADDING = ' ';
const COMPOSER_BOX_CONTENT_OFFSET = displayWidth(`${COMPOSER_BOX_SIDE_BORDER}${COMPOSER_BOX_SIDE_PADDING}`);

type ComposerTheme = {
  border: (text: string) => string;
  placeholder: string;
  prefix: string;
};

type SlashSuggestionRow =
  | {kind: 'item'; index: number; item: SlashSuggestionState['options'][number]}
  | {count: number; direction: 'up' | 'down'; kind: 'more'};

/**
 * 渲染固定高度的排队或引导卡片；引导仅保留准备提示，净化文本并预留 Esc 列宽，紧张空间退化为单行。
 */
export function renderPendingMessageLines(message: RenderState['pendingMessage'], width: number, theme: FooterTheme, maxLines: number): string[] {
  if (!message || maxLines <= 0) {
    return [];
  }

  const safeWidth = safeRenderWidth(width);
  const preview = sanitizeTerminalText(message.preview).replace(/\s+/gu, ' ').trim();
  const errorText = sanitizeTerminalText(message.error || '素材读取失败').replace(/\s+/gu, ' ').trim();
  const label = message.status ? '引导' : '待发送';
  const statusText = message.status === 'preparing' ? '准备引导消息'
    : message.status === 'failed' ? `引导准备失败：${errorText}`
    : message.status === 'ready' ? ''
    : '当前回答结束后发送';
  const removalHint = ' · Esc 移除';
  const previewText = maxLines === 1 ? `↳ ${message.status && statusText ? statusText : label} · ${preview}` : `  ${preview}`;
  // clampPlainText 自行预留终端末列；只扣提示的实际宽度，单行与双行共用同一规则。
  const previewLine = displayWidth(removalHint) < safeWidth
    ? `${clampPlainText(previewText, width - displayWidth(removalHint))}${removalHint}`
    : clampPlainText('Esc 移除', width);
  if (maxLines === 1) {
    return [tokenText(theme, 'accentStrong', ansi.bold(previewLine))];
  }

  return [
    tokenText(theme, 'accentStrong', ansi.bold(clampPlainText(`↳ ${label}消息${statusText ? ` · ${statusText}` : ''}`, width))),
    tokenText(theme, 'muted', previewLine)
  ];
}

/**
 * 在 composer 上方渲染轻量引用卡片，只展示标题和投影模式，不泄露内部 session metadata。
 */
export function renderConversationReferenceLines(reference: RenderState['conversationReference'], width: number, theme: FooterTheme): string[] {
  if (!reference) {
    return [];
  }

  const safeWidth = safeRenderWidth(width);
  const mode = reference.projectionMode === 'summary' ? '总结' : '全文';
  const hint = reference.preparing ? 'Esc 取消总结' : 'Esc 移除';
  const title = clampPlainText(`${reference.title} · ${hint}`, Math.max(1, safeWidth - 2));

  return [
    tokenText(theme, 'accentStrong', ansi.bold(clampPlainText(`↳ 引用对话 · ${mode}`, safeWidth))),
    tokenText(theme, 'muted', clampPlainText(`  ${title}`, safeWidth))
  ];
}

/**
 * 把 composer 编辑模型投影为 cyan 边框输入框；placeholder 只存在于渲染层。
 */
export function renderBoxedComposer(composer: ComposerState, width: number, maxLines = Number.POSITIVE_INFINITY, theme = resolveComposerTheme(undefined, resolveFooterTheme(undefined))): FooterLayout {
  const boxWidth = Math.max(4, safeRenderWidth(width));
  const contentWidth = Math.max(1, boxWidth - 4);
  const composerLayout = renderComposer(composer, contentWidth + 1, `${theme.prefix} `, {highlightFileMentions: true, startColumn: COMPOSER_BOX_CONTENT_OFFSET});
  const visibleLines = composer.chars.length === 0
    ? [renderEmptyComposerLine(theme, contentWidth)]
    : composerLayout.lines;
  const lines = [
    renderComposerBoxTop(boxWidth, theme.border),
    ...visibleLines.map((line) => renderComposerBoxLine(line, contentWidth, theme.border)),
    renderComposerBoxBottom(boxWidth, theme.border)
  ];
  const fullLayout = {
    lines,
    cursorRow: composerLayout.cursorRow + 1,
    cursorColumn: composerLayout.cursorColumn + 2,
    showCursor: true
  };

  if (lines.length <= maxLines) {
    return fullLayout;
  }

  return cropBoxedComposerToCursor(fullLayout, composerLayout.cursorRow, contentWidth, maxLines, theme.border);
}

/**
 * 空 composer 只在宽度足够时展示 placeholder；空间不足时保留 prompt，避免右框线被挤换行。
 */
function renderEmptyComposerLine(theme: ComposerTheme, contentWidth: number): string {
  const prompt = `${theme.prefix} `;
  const placeholderLine = `${prompt}${ansi.dim(theme.placeholder)}`;

  return displayWidth(placeholderLine) <= contentWidth ? placeholderLine : prompt;
}

/**
 * composer 超高时只显示包含光标的窗口；不增加省略提示，保持输入区像 viewport 一样滚动。
 */
function cropBoxedComposerToCursor(layout: FooterLayout, cursorContentRow: number, contentWidth: number, maxLines: number, styleBorder: (text: string) => string): FooterLayout {
  const normalizedMaxLines = normalizeLineLimit(maxLines);

  if (normalizedMaxLines === 1) {
    return {
      ...layout,
      lines: [layout.lines[layout.cursorRow] || renderComposerBoxLine('', contentWidth, styleBorder)],
      cursorRow: 0
    };
  }

  if (normalizedMaxLines === 2) {
    return {
      ...layout,
      lines: [layout.lines[layout.cursorRow] || renderComposerBoxLine('', contentWidth, styleBorder), renderComposerBoxBottom(contentWidth + 4, styleBorder)],
      cursorRow: 0
    };
  }

  const contentLines = layout.lines.slice(1, -1);
  const visibleContentCount = Math.max(1, normalizedMaxLines - 2);
  const maxStart = Math.max(0, contentLines.length - visibleContentCount);
  const start = Math.min(Math.max(0, cursorContentRow - visibleContentCount + 1), maxStart);
  const visibleContentLines = contentLines.slice(start, start + visibleContentCount);

  return {
    ...layout,
    lines: [layout.lines[0], ...visibleContentLines, layout.lines[layout.lines.length - 1]],
    cursorRow: 1 + cursorContentRow - start
  };
}

export function resolveComposerTheme(statusLine: StatusLineState | undefined, theme: FooterTheme): ComposerTheme {
  if (statusLine?.mode === 'btw') {
    return {border: (text) => tokenText(theme, 'btw', text), placeholder: BTW_COMPOSER_PLACEHOLDER, prefix: 'btw ›'};
  }


  if (statusLine?.mode === 'plan') {
    return {border: (text) => tokenText(theme, 'plan', text), placeholder: PLAN_COMPOSER_PLACEHOLDER, prefix: '?'};
  }

  if (statusLine?.mode === 'shell' || statusLine?.mode === 'shell-local') {
    const placeholder = statusLine.mode === 'shell-local'
      ? SHELL_LOCAL_COMPOSER_PLACEHOLDER
      : SHELL_CONTEXT_COMPOSER_PLACEHOLDER;
    return {border: (text) => tokenText(theme, 'success', text), placeholder, prefix: '$'};
  }

  return {border: (text) => tokenText(theme, 'accent', text), placeholder: COMPOSER_PLACEHOLDER, prefix: '>'};
}

function renderComposerBoxTop(width: number, styleBorder: (text: string) => string): string {
  return styleBorder(`╭${'─'.repeat(Math.max(0, width - 2))}╮`);
}

function renderComposerBoxBottom(width: number, styleBorder: (text: string) => string): string {
  return styleBorder(`╰${'─'.repeat(Math.max(0, width - 2))}╯`);
}

function renderComposerBoxLine(content: string, width: number, styleBorder: (text: string) => string): string {
  return `${styleBorder(COMPOSER_BOX_SIDE_BORDER)}${COMPOSER_BOX_SIDE_PADDING}${padVisibleText(content, width)}${COMPOSER_BOX_SIDE_PADDING}${styleBorder(COMPOSER_BOX_SIDE_BORDER)}`;
}

/**
 * 渲染 composer 编辑态下的 slash 命令提示，不接管 composer 光标。
 */
export function renderSlashSuggestionLines(slashSuggestions: SlashSuggestionState, width: number, maxItems: number, maxRows: number, theme: FooterTheme): {lines: string[]; clickCandidates: FooterClickCandidate[]} {
  const rows = createSlashSuggestionRows(slashSuggestions.options, slashSuggestions.selectedIndex, maxItems, maxRows);
  const clickCandidates: FooterClickCandidate[] = [];
  const lines = rows.map((row, rowIndex) => {
    if (row.kind === 'item') {
      clickCandidates.push({
        target: {kind: 'slash_suggestion', index: row.index},
        rowStart: rowIndex,
        rowEnd: rowIndex,
        columnStart: 1,
        columnEnd: Math.max(1, safeRenderWidth(width))
      });
    }

    if (row.kind === 'more') {
      return ansi.dim(clampPlainText(`${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`, width));
    }

    const option = row.item;
    const optionText = formatSelectOptionText(option.label, option.description);
    if (row.index !== slashSuggestions.selectedIndex) {
      return `  ${clampPlainText(optionText, Math.max(1, width - 2))}`;
    }

    const rowWidth = Math.max(1, width - 1);
    const text = tokenText(theme, 'accentStrong', ansi.bold(clampPlainText(optionText, Math.max(1, rowWidth - 1))));
    return `${renderFocusBar(theme)}${activeBackground(theme, padVisibleText(` ${text}`, rowWidth))}`;
  });

  return {lines, clickCandidates};
}

/**
 * Slash suggestion 的配置值表示最多显示的候选项数量；more 提示是额外状态行，只在高度不足时回收候选项。
 */
function createSlashSuggestionRows(options: SlashSuggestionState['options'], selectedIndex: number, maxItems: number, maxRows: number): SlashSuggestionRow[] {
  const itemLimit = normalizeLineLimit(maxItems, 0);
  const rowLimit = normalizeLineLimit(maxRows, 0);

  if (itemLimit <= 0 || rowLimit <= 0) {
    return [];
  }

  const selected = clampIndex(selectedIndex, options.length);
  let itemSlots = Math.min(options.length, itemLimit);

  if (itemSlots <= 0) {
    return [];
  }

  let start = calculateSelectedWindowStart(options.length, selected, itemSlots);
  let end = Math.min(options.length, start + itemSlots);
  let showTopHint = start > 0;
  let showBottomHint = end < options.length;

  while (itemSlots > 1 && itemSlots + (showTopHint ? 1 : 0) + (showBottomHint ? 1 : 0) > rowLimit) {
    itemSlots -= 1;
    start = calculateSelectedWindowStart(options.length, selected, itemSlots);
    end = Math.min(options.length, start + itemSlots);
    showTopHint = start > 0;
    showBottomHint = end < options.length;
  }

  while (itemSlots + (showTopHint ? 1 : 0) + (showBottomHint ? 1 : 0) > rowLimit) {
    if (showBottomHint) {
      showBottomHint = false;
    } else if (showTopHint) {
      showTopHint = false;
    } else {
      break;
    }
  }

  const rows: SlashSuggestionRow[] = [];

  if (showTopHint) {
    rows.push({kind: 'more', direction: 'up', count: start});
  }

  rows.push(...options.slice(start, end).map((item, offset) => ({kind: 'item' as const, item, index: start + offset})));

  if (showBottomHint) {
    rows.push({kind: 'more', direction: 'down', count: options.length - end});
  }

  return rows;
}

