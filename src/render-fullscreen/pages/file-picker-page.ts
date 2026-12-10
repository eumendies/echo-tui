/**
 * `@` 文件选择器的整屏页面呈现（fullscreen 后端）。
 *
 * 页面行号在本模块定义：比 `/resume` 页多了当前目录行与过滤查询行（固定行整体下移），
 * 底部还在规则与键位行之间多出一行已选路径托盘，因此不能复用 `page.ts` 里按
 * 「标题 → 规则 → 栏头 → 主体」且底部只有规则与键位两行推导的常量。
 *
 * 页面内容全部取自现有 `FilePickerCommandSurface` 字段，本层不读文件系统、不维护
 * 选择状态；滚动偏移已由视图端口按页面主体高度钳制，这里只做切片。
 */
import * as ansi from '../../terminal/ansi';
import { activeBackground, renderFocusBar, resolveFooterTheme, tokenText, type FooterTheme } from '../../render/colors';
import { clampPlainText, clampPlainTextKeepEnd, padVisibleText } from '../../render/footer/text';
import { calculatePageColumns, isPageTooSmall } from '../../render/footer/page-columns';
import {
  createPreviewBodyRows,
  filePickerPageHasNotice,
  filePickerPagePreviewHeight,
  filePickerPagePreviewWidth
} from '../../render/footer/file-picker-surface';
import { displayWidth, safeRenderWidth } from '../../render/layout';
import { resolveSelectionIndex } from '../../types/command';
import { isRowHovered, paintHoverRow } from '../../render/footer/hover';
import {
  createPageLayout,
  pageAlignRow,
  pageHeading,
  pageJoinColumns,
  pageKeyHint,
  rowHints
} from './page';

import type { TuiTheme } from '../../config/theme-config';
import type { FilePickerCommandSurface, FilePickerSurfaceEntry, SurfacePane } from '../../types/command';
import type { FooterClickCandidate, FooterLayout, FooterWheelCandidate } from '../../types/render';
import type { PageSurfaceRenderOptions } from './page';

const PICKER_ROW_TITLE = 0; // 页面标题就是首行：没有页眉与前置空行。
const PICKER_ROW_PATH = 1; // 当前目录路径行。
const PICKER_ROW_RULE_TOP = 2; // 上分隔线。
const PICKER_ROW_QUERY = 3; // `@` 过滤查询行。
const PICKER_ROW_COLUMN_HEAD = 5; // 双栏栏头。
const PICKER_ROW_BODY = 7; // 列表首行，同时也是预览标题行。
const PICKER_ROW_PREVIEW_META = 8; // 预览元信息行；列表继续铺同一行。
const PICKER_ROW_PREVIEW_BODY = 10; // 预览正文首行；中间第 9 行留空。
const BOTTOM_ROWS = 4; // bodyBottom = rows - BOTTOM_ROWS；其下是下分隔线、托盘与键位行。
const MIN_PAGE_ROWS = 15; // 低于此高度放不下外壳与两行预览正文。

/** 页面正文末行距终端底部的行数；有 notice 时再让一行。 */
export const FILE_PICKER_PAGE_BOTTOM_ROWS = BOTTOM_ROWS;
/** 预览正文首行的 0-based 行号；页面预算推导与测试据此校验外壳行数自洽。 */
export const FILE_PICKER_PAGE_PREVIEW_BODY_ROW = PICKER_ROW_PREVIEW_BODY;

const ENTRY_KIND_LABEL: Record<FilePickerSurfaceEntry['kind'], string> = {
  directory: '目录',
  image: '图片',
  pdf: 'PDF',
  text: '文本',
  unsupported: '不支持'
};

/** 左栏投影结果：`entries` 与 `rows` 逐行对齐，提示行与空态行为 null。 */
type ListPane = {
  rows: string[]; // 已渲染的可见行。
  entries: Array<FilePickerSurfaceEntry | null>; // 该行对应的可选条目。
};

/** 预览列片段：标题与元信息固定，正文已按偏移切好。 */
type PreviewPane = {
  title: string; // 当前项文件名。
  meta: string; // 类型、行数等次要信息。
  range: string; // 可见行区间；不溢出时为空。
  body: string[]; // 已切片的正文行。
};

/** 渲染文件选择器页面。 */
export function renderFilePickerPage(surface: FilePickerCommandSurface, options: PageSurfaceRenderOptions): FooterLayout {
  const theme = resolveFooterTheme(options.theme);
  const rows = Math.max(1, options.rows);
  const lines = Array.from({length: rows}, () => '');

  if (isPageTooSmall(options.width, rows) || rows < MIN_PAGE_ROWS) {
    lines[0] = clampPlainText('Resize terminal · Esc', Math.max(1, safeRenderWidth(options.width)));
    return createPageLayout(lines);
  }

  const {margin, contentWidth, split, leftWidth, rightWidth} = calculatePageColumns(options.width);
  const indent = ' '.repeat(margin);
  const focus = options.view.focusedPane;
  const entries = surface.entries;
  // 判据与视图端口的预算推导同源：空列表时 notice 作为左栏说明，不占正文行。
  const hasNotice = filePickerPageHasNotice(surface);
  const bodyBottom = rows - BOTTOM_ROWS - (hasNotice ? 1 : 0);
  const listHeight = Math.max(1, bodyBottom - PICKER_ROW_BODY + 1);
  const previewHeight = filePickerPagePreviewHeight(rows, hasNotice);
  const previewWidth = filePickerPagePreviewWidth(options.width);
  const selectedIndex = resolveSelectionIndex(entries, (entry) => entry.path, surface.selectedId);
  const current = entries[selectedIndex] ?? null;
  // 空列表没有可计数项，避免出现 `1 / 0`。
  const count = entries.length === 0 ? '0 项' : `${selectedIndex + 1} / ${entries.length}`;

  lines[PICKER_ROW_TITLE] = indent + tokenText(theme, 'white', ansi.bold(clampPlainText(surface.title, contentWidth)));
  lines[PICKER_ROW_PATH] = indent + renderPathRow(surface, contentWidth, theme);
  lines[PICKER_ROW_RULE_TOP] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  lines[PICKER_ROW_QUERY] = indent + renderQueryRow(surface, contentWidth, theme);
  lines[rows - 3] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  lines[rows - 2] = indent + renderTray(surface, contentWidth, theme);
  lines[rowHints(rows)] = indent + renderHints(surface, focus, current, contentWidth, theme);

  if (hasNotice) {
    lines[rows - 4] = indent + tokenText(theme, 'warning', clampPlainText(surface.notice ?? '', contentWidth));
  }

  const list = split || focus === 'list'
    ? renderListPane(surface, selectedIndex, {width: split ? leftWidth : contentWidth, height: listHeight, focused: focus === 'list'}, theme, options)
    : null;
  const preview = split || focus === 'content'
    ? renderPreviewPane(surface, {
      width: previewWidth,
      columnWidth: split ? rightWidth : contentWidth,
      height: previewHeight,
      scroll: options.view.scroll
    }, options.theme, theme)
    : null;

  if (split && list && preview) {
    lines[PICKER_ROW_COLUMN_HEAD] = indent + pageJoinColumns(
      pageAlignRow(pageHeading(theme, '文件', focus === 'list', leftWidth), count, leftWidth),
      pageAlignRow(pageHeading(theme, '预览', focus === 'content', rightWidth), preview.range, rightWidth),
      leftWidth,
      rightWidth,
      theme
    );
  } else if (list) {
    lines[PICKER_ROW_COLUMN_HEAD] = indent + pageAlignRow(pageHeading(theme, '文件', true, contentWidth), count, contentWidth);
  } else if (preview) {
    lines[PICKER_ROW_COLUMN_HEAD] = indent + pageAlignRow(pageHeading(theme, '预览', true, contentWidth), preview.range, contentWidth);
  }

  if (split && list && preview) {
    for (let offset = 0; offset < listHeight; offset += 1) {
      const row = PICKER_ROW_BODY + offset;
      if (row > bodyBottom) break;
      lines[row] = indent + pageJoinColumns(list.rows[offset] ?? '', previewColumnRow(preview, row), leftWidth, rightWidth, theme);
    }
  } else if (list) {
    list.rows.forEach((row, offset) => {
      const target = PICKER_ROW_BODY + offset;
      if (target <= bodyBottom) lines[target] = row === '' ? '' : indent + row;
    });
  } else if (preview) {
    lines[PICKER_ROW_BODY] = indent + preview.title;
    lines[PICKER_ROW_PREVIEW_META] = indent + preview.meta;
    preview.body.forEach((row, offset) => {
      const target = PICKER_ROW_PREVIEW_BODY + offset;
      if (target <= bodyBottom) lines[target] = indent + row;
    });
  }

  const wheelCandidates: FooterWheelCandidate[] = [];

  // 列表列整体可滚：滚轮逐项移动当前条目，与键盘上下键同一条路径。
  if (list && surface.entries.length > 0) {
    wheelCandidates.push({
      pane: 'list',
      rowStart: PICKER_ROW_BODY,
      rowEnd: bodyBottom,
      columnStart: margin + 1,
      columnEnd: margin + (split ? leftWidth : contentWidth)
    });
  }

  if (preview) {
    wheelCandidates.push({
      pane: 'secondary',
      rowStart: PICKER_ROW_PREVIEW_BODY,
      rowEnd: bodyBottom,
      columnStart: split ? margin + leftWidth + 4 : margin + 1,
      columnEnd: margin + (split ? leftWidth + 3 + rightWidth : contentWidth)
    });
  }

  return createPageLayout(lines, {
    // 只发布可见条目；溢出提示行与空态说明不对应任何路径。
    clickCandidates: list ? list.rows.flatMap((_row, offset): FooterClickCandidate[] => {
      const entry = list.entries[offset];

      return entry
        ? [{
          // 未选中的条目点击只切换当前项；进入目录与多选仍要求点在同一行上第二次。
          target: {kind: 'file_picker_entry', id: entry.path},
          rowStart: PICKER_ROW_BODY + offset,
          rowEnd: PICKER_ROW_BODY + offset,
          columnStart: margin + 1,
          columnEnd: margin + (split ? leftWidth : contentWidth)
        }]
        : [];
    }) : [],
    wheelCandidates
  });
}

/** 预览列在主体某一行上的内容：标题、元信息、空行与正文按固定行号落位。 */
function previewColumnRow(preview: PreviewPane, row: number): string {
  if (row === PICKER_ROW_BODY) {
    return preview.title;
  }

  if (row === PICKER_ROW_PREVIEW_META) {
    return preview.meta;
  }

  const index = row - PICKER_ROW_PREVIEW_BODY;
  return index >= 0 ? (preview.body[index] ?? '') : '';
}

/** 路径行：绝对当前目录，超出宽度时保留尾部，使最深目录始终可见。 */
function renderPathRow(surface: FilePickerCommandSurface, width: number, theme: FooterTheme): string {
  const label = tokenText(theme, 'muted', '路径');
  const budget = Math.max(1, width - displayWidth(label) - 2);
  return `${label}  ${tokenText(theme, 'text', clampPlainTextKeepEnd(surface.currentDir, budget))}`;
}

/** 过滤查询行：块状光标贴合输入侧，空查询时以占位说明代替文本。 */
function renderQueryRow(surface: FilePickerCommandSurface, width: number, theme: FooterTheme): string {
  const prefix = tokenText(theme, 'accent', '@');
  const budget = Math.max(1, width - displayWidth(prefix) - 2);
  const cursor = tokenText(theme, 'accentStrong', '█');
  const body = surface.query
    ? `${tokenText(theme, 'white', clampPlainTextKeepEnd(surface.query, budget))}${cursor}`
    : `${cursor}${tokenText(theme, 'muted', clampPlainText('按文件名过滤当前目录', budget))}`;

  return `${prefix} ${body}`;
}

/** 已选路径托盘：数量 + 能放下的路径 + `+N`，路径按 surface 给出的顺序展示。 */
function renderTray(surface: FilePickerCommandSurface, width: number, theme: FooterTheme): string {
  const total = surface.selectedPaths.length;

  if (total === 0) {
    return tokenText(theme, 'muted', '○ 未多选');
  }

  const label = `● 已选 ${total}`;
  const labelWidth = displayWidth(label);
  const available = width - labelWidth - 3;

  if (available < 2) {
    return tokenText(theme, 'accentStrong', ansi.bold(clampPlainText(label, width)));
  }

  const separator = '  ·  ';
  const shown: string[] = [];
  let used = 0;

  for (const selected of surface.selectedPaths) {
    const cost = (shown.length > 0 ? displayWidth(separator) : 0) + displayWidth(selected);
    const rest = total - shown.length - 1;
    const reserve = rest > 0 ? displayWidth(`  +${rest}`) : 0;

    if (used + cost + reserve > available) break;
    shown.push(selected);
    used += cost;
  }

  // 一条都放不下时用尾部截断保留最深路径，仍然给出隐藏数量。
  const hidden = total - shown.length;
  const more = hidden > 0 ? `  +${hidden}` : '';
  const body = shown.length > 0
    ? shown.join(separator)
    : clampPlainTextKeepEnd(surface.selectedPaths[0], Math.max(1, available - displayWidth(more)));

  return `${tokenText(theme, 'accentStrong', ansi.bold(label))}   ${tokenText(theme, 'text', body)}${tokenText(theme, 'muted', more)}`;
}

/** 把条目投影成可见行；窗口以选中项为中心，溢出时首/末行换成「更多」提示。 */
function renderListPane(
  surface: FilePickerCommandSurface,
  selectedIndex: number,
  options: {width: number; height: number; focused: boolean},
  theme: FooterTheme,
  page: PageSurfaceRenderOptions
): ListPane {
  const entries = surface.entries;

  if (entries.length === 0) {
    const hint = surface.notice ?? (surface.query ? '没有匹配项' : '当前目录没有可显示路径');
    return {rows: [ansi.dim(clampPlainText(hint, options.width))], entries: [null]};
  }

  const start = Math.min(Math.max(0, selectedIndex - Math.floor(options.height / 2)), Math.max(0, entries.length - options.height));
  const visible = entries.slice(start, start + options.height);
  const rows = visible.map((entry, offset) => renderListRow(entry, {
    width: options.width,
    selected: start + offset === selectedIndex,
    focused: options.focused,
    hovered: isRowHovered(page, {kind: 'file_picker_entry', id: entry.path})
  }, theme));
  const owners: Array<FilePickerSurfaceEntry | null> = [...visible];

  // 溢出提示顶替的那一行已经不可见，不能再作为点击目标。
  if (start > 0 && rows.length > 0) {
    rows[0] = ansi.dim(clampPlainText(`↑ ${start} 更多`, options.width));
    owners[0] = null;
  }

  const overflow = entries.length - start - options.height;

  if (overflow > 0 && rows.length > 0) {
    rows[rows.length - 1] = ansi.dim(clampPlainText(`↓ ${overflow} 更多`, options.width));
    owners[owners.length - 1] = null;
  }

  return {rows, entries: owners};
}

/**
 * 单行条目：`▌` 表达焦点，`●/○/-` 表达选择状态，名称后右对齐类型标签。
 *
 * 焦点行的 active 背景只铺在竖条之后的列上，与 `/resume` 的焦点语言一致。
 */
function renderListRow(entry: FilePickerSurfaceEntry, options: {width: number; selected: boolean; focused: boolean; hovered: boolean}, theme: FooterTheme): string {
  const kind = ENTRY_KIND_LABEL[entry.kind];
  const name = entry.kind === 'directory' ? `${entry.name}/` : entry.name;
  const bullet = entry.selected ? '●' : entry.selectable ? '○' : '-';
  const label = clampPlainText(name, Math.max(1, options.width - 4 - displayWidth(kind)));
  // clampPlainText 的截断上界已保证 label 至多占满预算减一，gap 因此至少为 1；
  // 这里的下限只兜底极窄列宽，避免 repeat 收到负数。
  const gap = ' '.repeat(Math.max(0, options.width - 4 - displayWidth(label) - displayWidth(kind)));
  const bulletToken = entry.selected ? 'accent' : entry.selectable ? 'muted' : 'railOff';
  const nameText = !entry.selectable
    ? ansi.dim(label)
    : options.selected && options.focused
      ? tokenText(theme, 'accentStrong', ansi.bold(label))
      : options.selected
        ? tokenText(theme, 'white', ansi.bold(label))
        : tokenText(theme, 'text', label);
  const body = `${tokenText(theme, bulletToken, bullet)} ${nameText}${gap}${tokenText(theme, 'muted', kind)}`;

  if (!options.selected) {
    const row = `  ${body}`;
    // 悬停只铺一档底色；当前项行的焦点配色优先。
    return options.hovered ? paintHoverRow(theme, row, options.width) : row;
  }

  const bar = renderFocusBar(theme);

  if (!options.focused) {
    return `${bar} ${body}`;
  }

  return `${bar}${activeBackground(theme, padVisibleText(` ${body}`, Math.max(1, options.width - 1)))}`;
}

/** 预览列片段：标题、元信息与按偏移切片的正文。 */
function renderPreviewPane(
  surface: FilePickerCommandSurface,
  options: {width: number; columnWidth: number; height: number; scroll: number},
  tuiTheme: TuiTheme,
  theme: FooterTheme
): PreviewPane {
  const title = tokenText(theme, 'white', ansi.bold(clampPlainText(surface.previewLines[0] ?? '', options.columnWidth)));
  const metaText = surface.previewLines[1] ?? '';
  const meta = metaText ? tokenText(theme, 'muted', clampPlainText(metaText, options.columnWidth)) : '';
  const rows = createPreviewBodyRows(surface.previewLines.slice(2), options.width, surface.previewMode, tuiTheme);
  const maxScroll = Math.max(0, rows.length - options.height);
  const scroll = Math.min(Math.max(0, Math.floor(options.scroll) || 0), maxScroll);
  const range = rows.length > options.height
    ? tokenText(theme, 'muted', `${scroll + 1}–${Math.min(scroll + options.height, rows.length)} / ${rows.length} 行`)
    : '';

  return {title, meta, range, body: rows.slice(scroll, scroll + options.height)};
}

/** 键位提示：按可用宽度逐级收起次要动作，主操作与退出始终保留。 */
function renderHints(surface: FilePickerCommandSurface, focus: SurfacePane, current: FilePickerSurfaceEntry | null, width: number, theme: FooterTheme): string {
  const key = (name: string, label: string, token?: keyof FooterTheme['colors']): string => pageKeyHint(theme, name, label, token);
  const enter = key('Enter', '插入', 'accentStrong');
  const pick = key('Space', '多选');
  const move = key('↑↓', focus === 'content' ? '滚动' : '移动');
  const nav = focus === 'content'
    ? key('←', '列表')
    : key('→/Tab', current?.kind === 'directory' ? '进入' : '预览');
  // 回到上级只在列表焦点下可用；路径浅到根目录时控制器静默忽略该键，提示仍保留入口。
  const parent = focus === 'list' && surface.currentDir !== '' ? key('←', '上级') : '';
  const exit = key('Esc', '取消');
  const candidates = [
    [enter, pick, move, nav, parent, exit],
    [enter, pick, nav, move, exit],
    [enter, pick, nav, exit],
    [enter, nav, exit]
  ];

  for (const parts of candidates) {
    const hint = parts.filter((part) => part !== '').join('  ');

    if (displayWidth(hint) <= width) {
      return hint;
    }
  }

  return exit;
}
