/**
 * `/resume` 整屏页面：标题、双栏主体与键位提示。
 *
 * 列表按 command 层给出的分组标签分组；预览按记录折行并显示可见行区间。
 * 滚动偏移已由视图端口按页面主体高度钳制，这里只做切片。
 */
import * as ansi from '../../terminal/ansi';
import { activeBackground, renderFocusBar, resolveFooterTheme, tokenText, type FooterTheme } from '../../render/colors';
import { clampPlainText, padVisibleText } from '../../render/footer/text';
import { displayWidth, safeRenderWidth } from '../../render/layout';
import { calculatePageColumns, isPageTooSmall } from '../../render/footer/page-columns';
import {
  projectResumePreviewWindow,
  RESUME_PAGE_PREVIEW_INDENT,
  resumePreviewRoleToken,
  resumePagePreviewWidth,
  resumePageBodyHeight,
  type ResumePreviewRow
} from '../../render/footer/resume-surface/preview';
import { resolveSelectionIndex } from '../../types/command';
import { isRowHovered, paintHoverRow } from '../../render/footer/hover';
import {
  createPageLayout,
  pageAlignRow,
  pageHeading,
  pageJoinColumns,
  ROW_BODY,
  ROW_COLUMN_HEAD,
  ROW_PREVIEW_BODY,
  ROW_PREVIEW_META,
  ROW_RULE_TOP,
  ROW_TITLE,
  pageKeyHint,
  rowBodyBottom,
  rowHints,
  rowRuleBottom
} from './page';

import type { ResumeCommandSurface, ResumeCommandSurfaceSession } from '../../types/command';
import type { FooterClickCandidate, FooterLayout, FooterWheelCandidate } from '../../types/render';
import type { PageSurfaceRenderOptions } from './page';

/** 列表项：分组标题、分隔空行或可选择的会话行。 */
type ListEntry =
  | {kind: 'group'; label: string}
  | {kind: 'blank'}
  | {kind: 'session'; id: string; label: string; selected: boolean};

/** 预览列的渲染片段：标题与说明固定在主体首两行，正文从 ROW_PREVIEW_BODY 起。 */
type PreviewPane = {
  title: string; // 选中会话标题。
  meta: string; // 更新时间与消息数。
  body: string[]; // 已按偏移切好的正文行。
};

/** 渲染恢复 / 引用页面。 */
export function renderResumePage(surface: ResumeCommandSurface, options: PageSurfaceRenderOptions): FooterLayout {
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
  const selectedIndex = resolveSelectionIndex(surface.sessions, (session) => session.id, surface.selectedId);
  // 提示行占用底部规则之上的一行，主体随之收缩一行，避免盖住最后一屏内容。
  const hasNotice = Boolean(surface.notice);
  const bodyBottom = rowBodyBottom(rows) - (hasNotice ? 1 : 0);
  const listHeight = Math.max(1, bodyBottom - ROW_BODY + 1);
  // 预览正文高度直接取视图端口用的同一份推导，避免两处各自从行常量再算一遍。
  const previewHeight = resumePageBodyHeight(rows, hasNotice);
  const previewWidth = resumePagePreviewWidth(options.width);
  const count = tokenText(theme, 'muted', `${selectedIndex + 1} / ${surface.sessions.length}`);

  lines[ROW_TITLE] = indent + tokenText(theme, 'white', ansi.bold(clampPlainText(surface.title, contentWidth)));
  lines[ROW_RULE_TOP] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  lines[rowRuleBottom(rows)] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  lines[rowHints(rows)] = indent + renderHints(surface, focus, contentWidth, theme);

  const notice = surface.notice ?? '';

  if (notice !== '') {
    lines[rowRuleBottom(rows) - 1] = indent + tokenText(theme, 'warning', clampPlainText(notice, contentWidth));
  }

  const list = split || focus === 'list'
    ? renderListPane(surface, selectedIndex, {width: split ? leftWidth : contentWidth, height: listHeight, focused: focus === 'list'}, theme, options)
    : null;
  const preview = split || focus === 'content'
    ? renderPreviewPane(surface, selectedIndex, {
      width: previewWidth,
      columnWidth: split ? rightWidth : contentWidth,
      height: previewHeight,
      scroll: options.view.scroll
    }, theme)
    : null;

  if (split) {
    lines[ROW_COLUMN_HEAD] = indent + pageJoinColumns(
      pageAlignRow(pageHeading(theme, '会话', focus === 'list', leftWidth), count, leftWidth),
      pageHeading(theme, '预览', focus === 'content', rightWidth),
      leftWidth,
      rightWidth,
      theme
    );
    // 主体首两行：左栏列表项，右栏预览标题与次要信息。
    lines[ROW_BODY] = indent + pageJoinColumns(list?.rows[0] ?? '', preview?.title ?? '', leftWidth, rightWidth, theme);
    lines[ROW_PREVIEW_META] = indent + pageJoinColumns(list?.rows[1] ?? '', preview?.meta ?? '', leftWidth, rightWidth, theme);
    for (let offset = 2; offset < listHeight; offset += 1) {
      const row = ROW_BODY + offset;
      if (row > bodyBottom) break;
      // ROW_PREVIEW_META 与 ROW_PREVIEW_BODY 之间留一行空白，正文不贴说明行。
      const previewIndex = row - ROW_PREVIEW_BODY;
      lines[row] = indent + pageJoinColumns(list?.rows[offset] ?? '', previewIndex >= 0 ? (preview?.body[previewIndex] ?? '') : '', leftWidth, rightWidth, theme);
    }
  } else if (list) {
    lines[ROW_COLUMN_HEAD] = indent + pageAlignRow(pageHeading(theme, '会话', true, contentWidth), count, contentWidth);
    list.rows.forEach((row, offset) => {
      const target = ROW_BODY + offset;
      if (target <= bodyBottom) lines[target] = row === '' ? '' : indent + row;
    });
  } else if (preview) {
    lines[ROW_COLUMN_HEAD] = indent + pageHeading(theme, '预览', true, contentWidth);
    lines[ROW_BODY] = indent + preview.title;
    lines[ROW_PREVIEW_META] = indent + preview.meta;
    preview.body.forEach((row, offset) => {
      const target = ROW_PREVIEW_BODY + offset;
      if (target <= bodyBottom) lines[target] = indent + row;
    });
  }

  const wheelCandidates: FooterWheelCandidate[] = [];

  // 列表列整体可滚：页面列表没有独立偏移，滚轮与方向键走同一条路径逐项移动当前会话。
  if (list && surface.sessions.length > 0) {
    wheelCandidates.push({
      pane: 'list',
      rowStart: ROW_BODY,
      rowEnd: bodyBottom,
      columnStart: margin + 1,
      columnEnd: margin + (split ? leftWidth : contentWidth)
    });
  }

  if (preview) {
    wheelCandidates.push({
      pane: 'secondary',
      rowStart: ROW_PREVIEW_BODY,
      rowEnd: bodyBottom,
      columnStart: split ? margin + leftWidth + 4 : margin + 1,
      columnEnd: margin + (split ? leftWidth + 2 + rightWidth : contentWidth)
    });
  }

  return createPageLayout(lines, {
    clickCandidates: list ? list.entries.flatMap((entry, offset): FooterClickCandidate[] => entry.kind !== 'session' ? [] : [{
      // 未选中的会话行点击只切换选中与预览；恢复仍要求点在同一行上第二次。
      target: {kind: 'command_resume_session', id: entry.id},
      rowStart: ROW_BODY + offset,
      rowEnd: ROW_BODY + offset,
      columnStart: margin + 1,
      columnEnd: margin + (split ? leftWidth : contentWidth)
    }]) : [],
    wheelCandidates
  });
}

/** 把会话列表按分组投影为可见行；窗口以选中项为中心，溢出时提示未显示数量。 */
function renderListPane(
  surface: ResumeCommandSurface,
  selectedIndex: number,
  options: {width: number; height: number; focused: boolean},
  theme: FooterTheme,
  page: PageSurfaceRenderOptions
): {rows: string[]; entries: ListEntry[]} {
  const entries = buildListEntries(surface.sessions, selectedIndex);
  const selectedRow = Math.max(0, entries.findIndex((entry) => entry.kind === 'session' && entry.selected));
  const start = Math.min(Math.max(0, selectedRow - Math.floor(options.height / 2)), Math.max(0, entries.length - options.height));
  const visible = entries.slice(start, start + options.height);
  const rows = visible.map((entry) => renderListEntry(entry, {
    width: options.width,
    focused: options.focused,
    hovered: entry.kind === 'session' && isRowHovered(page, {kind: 'command_resume_session', id: entry.id})
  }, theme));

  // 溢出提示顶替的那一行已不可见，不能再作为点击目标，因此把它降级为不可交互行。
  if (start > 0 && rows.length > 0) {
    rows[0] = ansi.dim(clampPlainText(`↑ ${start} 更多`, options.width));
    visible[0] = {kind: 'blank'};
  }

  if (start + options.height < entries.length && rows.length > 0) {
    rows[rows.length - 1] = ansi.dim(clampPlainText(`↓ ${entries.length - start - options.height} 更多`, options.width));
    visible[visible.length - 1] = {kind: 'blank'};
  }

  return {rows, entries: visible};
}

/**
 * 列表项序列：分组变化处插入空行与分组标题。
 *
 * 依赖 command 层按更新时间倒序给出候选，因此同一 group 的会话必然相邻；
 * 若顺序被破坏，会出现同名分组重复出现，而不是静默合并。
 */
function buildListEntries(sessions: ResumeCommandSurfaceSession[], selectedIndex: number): ListEntry[] {
  const entries: ListEntry[] = [];

  sessions.forEach((session, index) => {
    const groupChanged = index === 0 || session.group !== sessions[index - 1].group;

    if (index > 0 && groupChanged) {
      entries.push({kind: 'blank'});
    }

    if (groupChanged) {
      entries.push({kind: 'group', label: session.group});
    }

    entries.push({kind: 'session', id: session.id, label: session.label, selected: index === selectedIndex});
  });

  return entries;
}

/** 单行列表项：分组标题弱化，选中项用竖条 + 焦点态底色表达。 */
function renderListEntry(entry: ListEntry, options: {width: number; focused: boolean; hovered: boolean}, theme: FooterTheme): string {
  if (entry.kind === 'blank') {
    return '';
  }

  if (entry.kind === 'group') {
    return `  ${tokenText(theme, 'muted', clampPlainText(entry.label, Math.max(1, options.width - 2)))}`;
  }

  const text = clampPlainText(entry.label, Math.max(1, options.width - 2));

  if (!entry.selected) {
    const row = `  ${tokenText(theme, 'text', text)}`;
    // 悬停只铺一档底色；选中行的焦点配色优先，因此不在这里覆盖。
    return options.hovered ? paintHoverRow(theme, row, options.width) : row;
  }

  if (!options.focused) {
    return `${renderFocusBar(theme)} ${tokenText(theme, 'white', ansi.bold(text))}`;
  }

  const body = padVisibleText(` ${tokenText(theme, 'accentStrong', ansi.bold(text))}`, Math.max(1, options.width - 1));
  return `${renderFocusBar(theme)}${activeBackground(theme, body)}`;
}

/** 预览列片段：标题、次要信息、溢出指示与已切片的正文行。 */
function renderPreviewPane(
  surface: ResumeCommandSurface,
  selectedIndex: number,
  options: {width: number; columnWidth: number; height: number; scroll: number},
  theme: FooterTheme
): PreviewPane {
  const selected = surface.sessions[selectedIndex];
  const status = surface.previewStatus || 'ready';
  const title = tokenText(theme, 'white', ansi.bold(clampPlainText(selected?.label ?? '', options.columnWidth)));
  const records = status === 'ready' ? surface.previewRecords : [];

  if (status !== 'ready') {
    const hint = status === 'loading'
      ? ansi.dim(clampPlainText('正在加载会话预览…', options.width))
      : tokenText(theme, 'warning', clampPlainText(surface.previewError || '无法读取会话预览', options.width));
    return {title, meta: renderPreviewMeta(surface.selectedMeta, false, false, options.columnWidth, theme), body: [hint]};
  }

  const window = projectResumePreviewWindow(records, {
    width: options.width,
    mode: 'wrapped',
    start: options.scroll,
    height: options.height
  });
  const meta = renderPreviewMeta(surface.selectedMeta, window.hasPrevious, window.hasMore, options.columnWidth, theme);
  const body = window.rows.length === 0
    ? [ansi.dim(clampPlainText(surface.emptyPreviewHint, options.width))]
    : window.rows.map((row) => renderPreviewRow(row, options.columnWidth, theme));

  return {title, meta, body};
}

/**
 * 预览说明行：左侧次要信息，右侧用无计数的箭头指示两侧是否还有内容。
 *
 * 溢出指示放在说明行而不是正文里：盖住首尾行会让整屏滚动跳过被盖住的那一行。
 */
function renderPreviewMeta(metaText: string | undefined, hasPrevious: boolean, hasMore: boolean, width: number, theme: FooterTheme): string {
  const arrows = `${hasPrevious ? '↑' : ''}${hasMore ? '↓' : ''}`;
  const label = metaText ? tokenText(theme, 'muted', clampPlainText(metaText, width)) : '';

  if (arrows === '') {
    return label;
  }

  const arrowsWidth = displayWidth(arrows);

  if (width - arrowsWidth - 1 < 1) {
    return label;
  }

  const available = width - arrowsWidth - 1;
  const left = metaText ? tokenText(theme, 'muted', clampPlainText(metaText, available)) : '';
  const pad = Math.max(1, width - displayWidth(left) - arrowsWidth);

  return `${left}${' '.repeat(pad)}${tokenText(theme, 'frame', arrows)}`;
}

/** 预览行：角色行用 transcript 词汇的图形前缀，正文行保持悬挂缩进。 */
function renderPreviewRow(row: ResumePreviewRow, width: number, theme: FooterTheme): string {
  if (row.kind === 'blank') {
    return '';
  }

  if (row.kind === 'role') {
    const token = resumePreviewRoleToken(row.role);
    return `${tokenText(theme, token, `${roleGlyph(row.role)} `)}${tokenText(theme, token, ansi.bold(clampPlainText(row.label, Math.max(1, width - 2))))}`;
  }

  return `${' '.repeat(RESUME_PAGE_PREVIEW_INDENT)}${tokenText(theme, 'text', row.text)}`;
}

/** 角色前缀沿用 transcript 词汇：用户 `›`、助手 `◆`，其余用圆点。 */
function roleGlyph(role: string): string {
  if (role === 'USER') {
    return '›';
  }

  return role === 'ASSISTANT' ? '◆' : '·';
}

/** 键位提示：按可用宽度依次收起次要动作，主操作与退出始终保留。 */
function renderHints(surface: ResumeCommandSurface, focus: 'list' | 'content', width: number, theme: FooterTheme): string {
  const key = (name: string, label: string, token?: keyof FooterTheme['colors']): string => pageKeyHint(theme, name, label, token);
  const primary = key('Enter', surface.action === 'reference' ? '引用' : '恢复', 'accentStrong');
  const move = key('↑↓', focus === 'list' ? '选择' : '滚动');
  const pane = focus === 'list' ? key('→/Tab', '预览') : key('←', '列表');
  const exit = key('Esc', '退出');
  // 分页与删除只有 /resume 支持；/reference 复用同一页面时不能列出它没有的按键。
  const extended = surface.action === 'restore'
    ? [key('PgUp/PgDn', '翻页'), key('Home/End', '首尾'), key('d', '删除')]
    : [];
  const full = [primary, move, pane, ...extended, exit].join('  ');

  if (displayWidth(full) <= width) {
    return full;
  }

  const compact = [primary, move, pane, ...(surface.action === 'restore' ? [key('d', '删除')] : []), exit].join('  ');
  return displayWidth(compact) <= width ? compact : [primary, pane, exit].join(' ');
}
