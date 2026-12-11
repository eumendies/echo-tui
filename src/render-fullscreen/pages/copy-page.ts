/**
 * `/copy` 的整屏页面呈现（fullscreen 后端）。
 *
 * 外壳沿用 `page.ts` 的行号：标题、上规则、汇总、栏头、栏头下空行与主体；宽终端左右两栏，
 * 窄终端只画焦点栏。列表窗口复用面板的 `createSelectedWindowRows`，预览折行、页面列宽与
 * 主体高度来自 `copy-surface/preview.ts`，视图端口用同一份推导钳制偏移，因此页面只做切片。
 *
 * 预览显示源文本：不解析 Markdown、不应用语法高亮，复制结果必须等于用户核对的内容。
 */
import * as ansi from '../../terminal/ansi';
import { activeBackground, renderFocusBar, resolveFooterTheme, tokenText, type FooterTheme } from '../../render/colors';
import { copyPageBodyHeight, copyPageHasNotice, copyPagePreviewWidth, projectCopyPreviewRows } from '../../render/footer/copy-surface/preview';
import { calculatePageColumns, isPageTooSmall } from '../../render/footer/page-columns';
import { clampPlainText, padVisibleText } from '../../render/footer/text';
import { createSelectedWindowRows } from '../../render/footer/window';
import { displayWidth, safeRenderWidth } from '../../render/layout';
import { resolveSelectionIndex } from '../../types/command';
import { isRowHovered, paintHoverRow } from '../../render/footer/hover';
import {
  createPageLayout,
  pageAlignRow,
  pageHeading,
  pageJoinColumns,
  pageKeyHint,
  ROW_BODY,
  ROW_COLUMN_HEAD,
  ROW_PREVIEW_BODY,
  ROW_PREVIEW_META,
  ROW_RULE_TOP,
  ROW_TITLE,
  rowBodyBottom,
  rowHints,
  rowRuleBottom
} from './page';

import type { CopyCommandSurface, CopySurfaceMessage, SurfacePane } from '../../types/command';
import type { FooterClickCandidate, FooterLayout, FooterWheelCandidate } from '../../types/render';
import type { PageSurfaceRenderOptions } from './page';

const ROW_SUMMARY = 2; // 汇总行：已选择数量与可复制消息总数。

/** 列表投影结果：`rows` 与 `entries` 逐行对齐，溢出提示与空态说明为 null。 */
type ListPane = {
  rows: string[]; // 已渲染的可见行。
  entries: Array<CopySurfaceMessage | null>; // 该行对应的可勾选消息。
};

/** 预览列片段：标题与元信息固定，正文已按偏移切好。 */
type PreviewPane = {
  title: string; // 当前消息的角色与勾选状态。
  meta: string; // 序号与原文行数。
  range: string; // 可见行区间；不溢出时为空。
  body: string[]; // 已切片的正文行。
};

/** 渲染消息复制页面。 */
export function renderCopyPage(surface: CopyCommandSurface, options: PageSurfaceRenderOptions): FooterLayout {
  const theme = resolveFooterTheme(options.theme);
  const rows = Math.max(1, options.rows);
  const lines = Array.from({length: rows}, () => '');

  if (isPageTooSmall(options.width, rows)) {
    lines[0] = clampPlainText('Resize terminal · Esc', Math.max(1, safeRenderWidth(options.width)));
    return createPageLayout(lines);
  }

  const {margin, contentWidth, split, leftWidth, rightWidth} = calculatePageColumns(options.width);
  const indent = ' '.repeat(margin);
  const focus = options.view.focusedPane;
  const messages = surface.messages;
  const selectedIndex = resolveSelectionIndex(messages, (message) => message.id, surface.selectedId);
  const checked = new Set(surface.selectedIds);
  // 判据与视图端口的预算推导同源：有 notice 时主体与预览各让一行。
  const hasNotice = copyPageHasNotice(surface);
  const bodyBottom = rowBodyBottom(rows) - (hasNotice ? 1 : 0);
  const listHeight = Math.max(1, bodyBottom - ROW_BODY + 1);
  const previewHeight = copyPageBodyHeight(rows, hasNotice);
  const previewWidth = copyPagePreviewWidth(options.width);
  const previewRows = messages.length > 0 ? projectCopyPreviewRows(messages[selectedIndex]?.text || '', previewWidth) : [];
  const listColumnWidth = split ? leftWidth : contentWidth;
  const previewColumnWidth = split ? rightWidth : contentWidth;
  const list = split || focus === 'list'
    ? renderListPane(messages, selectedIndex, checked, {width: listColumnWidth, height: listHeight, focused: focus === 'list'}, theme, options)
    : null;
  const preview = split || focus === 'content'
    ? renderPreviewPane(messages[selectedIndex], selectedIndex, checked, {
      width: previewWidth,
      columnWidth: previewColumnWidth,
      height: previewHeight,
      scroll: options.view.scroll
    }, theme)
    : null;
  const count = messages.length === 0 ? '0 条' : `${selectedIndex + 1} / ${messages.length}`;

  lines[ROW_TITLE] = indent + tokenText(theme, 'white', ansi.bold(clampPlainText(surface.title, contentWidth)));
  lines[ROW_RULE_TOP] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  lines[ROW_SUMMARY] = indent + renderSummaryLine(surface, checked, contentWidth, theme);
  lines[rowRuleBottom(rows)] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  // 分页提示只描述当前焦点区域：预览与列表各自是否溢出互不影响。
  const pannable = focus === 'content' ? previewRows.length > previewHeight : messages.length > listHeight;
  lines[rowHints(rows)] = indent + renderHints(focus, pannable, contentWidth, theme);

  if (hasNotice) {
    lines[rowRuleBottom(rows) - 1] = indent + tokenText(theme, 'warning', clampPlainText(surface.notice ?? '', contentWidth));
  }

  if (split && list && preview) {
    lines[ROW_COLUMN_HEAD] = indent + pageJoinColumns(
      pageAlignRow(pageHeading(theme, '会话消息', focus === 'list', leftWidth), tokenText(theme, 'muted', count), leftWidth),
      pageAlignRow(pageHeading(theme, '原文预览', focus === 'content', rightWidth), preview.range, rightWidth),
      leftWidth,
      rightWidth,
      theme
    );

    for (let offset = 0; offset < listHeight; offset += 1) {
      const row = ROW_BODY + offset;
      if (row > bodyBottom) break;
      lines[row] = indent + pageJoinColumns(list.rows[offset] ?? '', previewColumnRow(preview, row), leftWidth, rightWidth, theme);
    }
  } else if (list) {
    lines[ROW_COLUMN_HEAD] = indent + pageAlignRow(pageHeading(theme, '会话消息', true, contentWidth), tokenText(theme, 'muted', count), contentWidth);
    list.rows.forEach((row, offset) => {
      const target = ROW_BODY + offset;
      if (target <= bodyBottom) lines[target] = row === '' ? '' : indent + row;
    });
  } else if (preview) {
    lines[ROW_COLUMN_HEAD] = indent + pageAlignRow(pageHeading(theme, '原文预览', true, contentWidth), preview.range, contentWidth);
    lines[ROW_BODY] = indent + preview.title;
    lines[ROW_PREVIEW_META] = indent + preview.meta;
    preview.body.forEach((row, offset) => {
      const target = ROW_PREVIEW_BODY + offset;
      if (target <= bodyBottom) lines[target] = indent + row;
    });
  }

  const wheelCandidates: FooterWheelCandidate[] = [];

  // 列表列整体可滚：滚轮逐项移动当前消息，与键盘上下键同一条路径。
  if (list && messages.length > 0) {
    wheelCandidates.push({
      pane: 'list',
      rowStart: ROW_BODY,
      rowEnd: bodyBottom,
      columnStart: margin + 1,
      columnEnd: margin + listColumnWidth
    });
  }

  if (preview) {
    wheelCandidates.push({
      pane: 'secondary',
      rowStart: ROW_PREVIEW_BODY,
      rowEnd: bodyBottom,
      columnStart: split ? margin + leftWidth + 4 : margin + 1,
      columnEnd: margin + (split ? leftWidth + 3 + rightWidth : contentWidth)
    });
  }

  return createPageLayout(lines, {
    // 只发布可见消息行；溢出提示与空态说明不对应任何消息。
    clickCandidates: list ? list.rows.flatMap((_row, offset): FooterClickCandidate[] => {
      const entry = list.entries[offset];

      return entry
        ? [{
          // 未选中的消息行点击只切换当前消息；勾选仍要求点在同一行上第二次。
          target: {kind: 'command_copy_message', id: entry.id},
          rowStart: ROW_BODY + offset,
          rowEnd: ROW_BODY + offset,
          columnStart: margin + 1,
          columnEnd: margin + listColumnWidth
        }]
        : [];
    }) : [],
    wheelCandidates
  });
}

/** 预览列在主体某一行上的内容：标题、元信息、空行与正文按固定行号落位。 */
function previewColumnRow(preview: PreviewPane, row: number): string {
  if (row === ROW_BODY) {
    return preview.title;
  }

  if (row === ROW_PREVIEW_META) {
    return preview.meta;
  }

  const index = row - ROW_PREVIEW_BODY;
  return index >= 0 ? (preview.body[index] ?? '') : '';
}

/** 汇总行：已选择数量与可复制消息总数；两者同屏时中间补足空隙。 */
function renderSummaryLine(surface: CopyCommandSurface, checked: Set<string>, width: number, theme: FooterTheme): string {
  const selected = checked.size === 0
    ? tokenText(theme, 'muted', '○ 未选择')
    : tokenText(theme, 'accent', `● 已选择 ${checked.size}`);
  const total = tokenText(theme, 'muted', `${surface.messages.length} 条可复制消息`);
  const gap = ' '.repeat(Math.max(1, width - displayWidth(selected) - displayWidth(total)));

  const full = `${selected}${gap}${total}`;

  return displayWidth(full) <= width ? full : clampPlainText(selected, width);
}

/** 把消息投影成可见行；窗口以选中项为中心，溢出时首/末行换成「更多」提示。 */
function renderListPane(
  messages: CopySurfaceMessage[],
  selectedIndex: number,
  checked: Set<string>,
  options: {width: number; height: number; focused: boolean},
  theme: FooterTheme,
  page: PageSurfaceRenderOptions
): ListPane {
  if (messages.length === 0) {
    return {rows: [tokenText(theme, 'muted', clampPlainText('暂无可复制消息', options.width))], entries: [null]};
  }

  const window = createSelectedWindowRows(messages, selectedIndex, options.height);
  const rows = window.map((row) => row.kind === 'more'
    ? ansi.dim(clampPlainText(`${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`, options.width))
    : renderListRow(row.item, row.index, selectedIndex, checked, {
      width: options.width,
      focused: options.focused,
      hovered: isRowHovered(page, {kind: 'command_copy_message', id: row.item.id})
    }, theme));
  const entries = window.map((row) => row.kind === 'more' ? null : row.item);

  return {rows, entries};
}

/**
 * 单行消息：`▌` 表达焦点，`●/○` 表达勾选，角色配色与面板一致。
 *
 * 焦点行的 active 背景只铺在竖条之后的列上，与 `/resume`、`@` 的焦点语言一致。
 */
function renderListRow(
  message: CopySurfaceMessage,
  index: number,
  selectedIndex: number,
  checked: Set<string>,
  options: {width: number; focused: boolean; hovered: boolean},
  theme: FooterTheme
): string {
  const current = index === selectedIndex;
  const on = checked.has(message.id);
  const role = message.role === 'user' ? 'User' : 'Assistant';
  const label = clampPlainText(normalizeMessageText(message.text), Math.max(1, options.width - 5 - displayWidth(role)));
  const content = `${tokenText(theme, on || current ? 'accentStrong' : 'muted', on ? '●' : '○')} `
    + `${tokenText(theme, message.role === 'user' ? 'accent' : 'success', role)} `
    + tokenText(theme, current ? 'accentStrong' : 'text', current ? ansi.bold(label) : label);

  if (!current) {
    const row = `  ${content}`;
    // 悬停只铺一档底色；当前消息行的焦点配色优先。
    return options.hovered ? paintHoverRow(theme, row, options.width) : row;
  }

  const bar = renderFocusBar(theme);

  if (!options.focused) {
    return `${bar} ${content}`;
  }

  return `${bar}${activeBackground(theme, padVisibleText(` ${content}`, options.width - 1))}`;
}

/** 预览列片段：标题、元信息与按偏移切片的正文。 */
function renderPreviewPane(
  message: CopySurfaceMessage | undefined,
  index: number,
  checked: Set<string>,
  options: {width: number; columnWidth: number; height: number; scroll: number},
  theme: FooterTheme
): PreviewPane {
  const title = message
    ? tokenText(theme, 'white', ansi.bold(clampPlainText(`${message.role === 'user' ? 'User' : 'Assistant'} · ${checked.has(message.id) ? '已勾选' : '未勾选'}`, options.columnWidth)))
    : '';
  const metaText = message ? `第 ${index + 1} 条 · ${message.text.split('\n').length} 行` : '';
  const meta = metaText ? tokenText(theme, 'muted', clampPlainText(metaText, options.columnWidth)) : '';
  const rows = message ? projectCopyPreviewRows(message.text, options.width) : [];
  const scroll = Math.min(Math.max(0, Math.floor(options.scroll) || 0), Math.max(0, rows.length - options.height));
  const range = rows.length > options.height
    ? tokenText(theme, 'muted', `${scroll + 1}–${Math.min(scroll + options.height, rows.length)} / ${rows.length} 行`)
    : '';

  return {title, meta, range, body: rows.slice(scroll, scroll + options.height)};
}

/** 单行摘要：把换行、制表与连续空白压成一个空格；空消息给出可读占位。 */
function normalizeMessageText(text: string): string {
  return text.replace(/\s+/gu, ' ').trim() || '空消息';
}

/** 键位提示：按可用宽度依次收起次要动作，主操作与退出始终保留。 */
function renderHints(focus: SurfacePane, pannable: boolean, width: number, theme: FooterTheme): string {
  const key = (name: string, label: string, token?: keyof FooterTheme['colors']): string => pageKeyHint(theme, name, label, token);
  const enter = key('Enter', '复制', 'accentStrong');
  const pick = key('Space', '勾选');
  const move = key('↑↓', focus === 'content' ? '滚动' : '选择');
  const paging = pannable ? key('PgUp/PgDn', '翻页') : '';
  const pane = focus === 'content' ? key('←/Tab', '列表') : key('Tab', '预览');
  const exit = key('Esc', '取消');
  const candidates = [
    [enter, pick, move, paging, pane, exit],
    [enter, pick, move, pane, exit],
    [enter, pick, pane, exit],
    [enter, pane, exit]
  ];

  for (const parts of candidates) {
    const hint = parts.filter((part) => part !== '').join('  ');

    if (displayWidth(hint) <= width) {
      return hint;
    }
  }

  return exit;
}
