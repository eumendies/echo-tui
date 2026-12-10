/**
 * `/diff` 的整屏页面呈现（fullscreen 后端）。
 *
 * 外壳沿用 `page.ts` 的行号：标题、上规则、汇总、栏头、栏头下空行与主体；宽终端左右两栏，
 * 窄终端只画焦点栏。详情行投影、布局解析与滚动上界来自 `diff-surface/projection.ts`，
 * 视图端口用同一份推导钳制偏移，因此页面只做切片。
 */
import * as ansi from '../../terminal/ansi';
import { activeBackground, renderFocusBar, resolveFooterTheme, tokenText, type FooterTheme } from '../../render/colors';
import {
  diffPageBodyHeight,
  diffPageHasNotice,
  projectDiffDetailRows,
  resolveDiffLayout
} from '../../render/footer/diff-surface/projection';
import { calculatePageColumns, isPageTooSmall } from '../../render/footer/page-columns';
import { clampPlainText, clampPlainTextKeepEnd, padVisibleText } from '../../render/footer/text';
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

import type { DiffCommandSurface, SurfacePane } from '../../types/command';
import type { DiffFile } from '../../types/diff';
import type { FooterClickCandidate, FooterLayout, FooterWheelCandidate } from '../../types/render';
import type { PageSurfaceRenderOptions } from './page';

const ROW_SUMMARY = 2; // 汇总行：source 标签与文件/增删统计。
const KIND_LETTER: Record<DiffFile['kind'], string> = {added: 'A', deleted: 'D', modified: 'M', renamed: 'R'};
const KIND_LABEL: Record<DiffFile['kind'], string> = {added: '新增', deleted: '删除', modified: '修改', renamed: '重命名'};
const KIND_TOKEN: Record<DiffFile['kind'], keyof FooterTheme['colors']> = {added: 'success', deleted: 'danger', modified: 'muted', renamed: 'warning'};

/** 列表项：分组标题、分组间空行或可选文件。 */
type ListEntry =
  | {kind: 'group'; label: string}
  | {kind: 'blank'}
  | {kind: 'file'; file: DiffFile; index: number};

/** 列表投影结果：`rows` 与 `owners` 逐行对齐，分组、空行与溢出提示为 null。 */
type ListPane = {
  rows: string[]; // 已渲染的可见行。
  owners: Array<DiffFile | null>; // 该行对应的可选文件。
};

/** 详情列片段：标题、目录信息、可见区间与已切片的 diff 行。 */
type DetailPane = {
  title: string; // 文件名与中文类型。
  meta: string; // 目录，重命名时显示旧路径 → 新路径。
  range: string; // 可见行区间；不溢出时为空。
  body: string[]; // 已切片的 diff 行。
};

/** 渲染差异页面。 */
export function renderDiffPage(surface: DiffCommandSurface, options: PageSurfaceRenderOptions): FooterLayout {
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
  const files = surface.files;
  const selectedIndex = resolveSelectionIndex(files, (file) => file.path, surface.selectedId);
  const selectedFile = files[selectedIndex];
  // 判据与视图端口的预算推导同源：有 notice 时列表与详情各让一行。
  const hasNotice = diffPageHasNotice(surface);
  const bodyBottom = rowBodyBottom(rows) - (hasNotice ? 1 : 0);
  const listHeight = Math.max(1, bodyBottom - ROW_BODY + 1);
  const detailHeight = diffPageBodyHeight(rows, hasNotice);
  const listColumnWidth = split ? leftWidth : contentWidth;
  const detailColumnWidth = split ? rightWidth : contentWidth;
  const layout = resolveDiffLayout(selectedFile, detailColumnWidth, options.view.diffView);
  // 页面已有文件名与目录行，详情行不再重复文件头。
  const detailRows = projectDiffDetailRows(selectedFile, detailColumnWidth, theme, options.view.diffView, false);
  const detailScroll = Math.min(Math.max(0, Math.floor(options.view.scroll) || 0), Math.max(0, detailRows.length - detailHeight));
  const list = split || focus === 'list'
    ? renderListPane(files, selectedIndex, {width: listColumnWidth, height: listHeight, focused: focus === 'list'}, theme, options)
    : null;
  const detail = split || focus === 'content'
    ? buildDetailPane(selectedFile, detailRows, {height: detailHeight, scroll: detailScroll, columnWidth: detailColumnWidth}, theme)
    : null;
  const listMeta = files.length === 0 ? '0 个' : `${selectedIndex + 1} / ${files.length}`;
  const detailMeta = [layout.split ? '并排视图' : '统一视图', detail?.range].filter(Boolean).join(' · ');

  lines[ROW_TITLE] = indent + tokenText(theme, 'white', ansi.bold(clampPlainText(surface.title, contentWidth)));
  lines[ROW_RULE_TOP] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  lines[ROW_SUMMARY] = indent + renderSummary(surface, contentWidth, theme);
  lines[rowRuleBottom(rows)] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  lines[rowHints(rows)] = indent + renderHints(focus, layout.canSwitch, contentWidth, theme);

  if (hasNotice) {
    lines[rowRuleBottom(rows) - 1] = indent + tokenText(theme, 'warning', clampPlainText((surface.notices || []).join(' · '), contentWidth));
  }

  if (split && list && detail) {
    lines[ROW_COLUMN_HEAD] = indent + pageJoinColumns(
      pageAlignRow(pageHeading(theme, '文件', focus === 'list', leftWidth), tokenText(theme, 'muted', listMeta), leftWidth),
      pageAlignRow(pageHeading(theme, '差异', focus === 'content', rightWidth), tokenText(theme, 'muted', detailMeta), rightWidth),
      leftWidth,
      rightWidth,
      theme
    );

    for (let offset = 0; offset < listHeight; offset += 1) {
      const row = ROW_BODY + offset;
      if (row > bodyBottom) break;
      lines[row] = indent + pageJoinColumns(list.rows[offset] ?? '', detailColumnRow(detail, row), leftWidth, rightWidth, theme);
    }
  } else if (list) {
    lines[ROW_COLUMN_HEAD] = indent + pageAlignRow(pageHeading(theme, '文件', true, contentWidth), tokenText(theme, 'muted', listMeta), contentWidth);
    list.rows.forEach((row, offset) => {
      const target = ROW_BODY + offset;
      if (target <= bodyBottom) lines[target] = row === '' ? '' : indent + row;
    });
  } else if (detail) {
    lines[ROW_COLUMN_HEAD] = indent + pageAlignRow(pageHeading(theme, '差异', true, contentWidth), tokenText(theme, 'muted', detailMeta), contentWidth);
    lines[ROW_BODY] = indent + detail.title;
    lines[ROW_PREVIEW_META] = indent + detail.meta;
    detail.body.forEach((row, offset) => {
      const target = ROW_PREVIEW_BODY + offset;
      if (target <= bodyBottom) lines[target] = indent + row;
    });
  }

  const wheelCandidates: FooterWheelCandidate[] = [];

  // 列表列整体可滚：滚轮逐项移动当前文件，与键盘上下键同一条路径。
  if (list && files.length > 0) {
    wheelCandidates.push({
      pane: 'list',
      rowStart: ROW_BODY,
      rowEnd: bodyBottom,
      columnStart: margin + 1,
      columnEnd: margin + listColumnWidth
    });
  }

  if (detail) {
    wheelCandidates.push({
      pane: 'secondary',
      rowStart: ROW_PREVIEW_BODY,
      rowEnd: bodyBottom,
      columnStart: split ? margin + leftWidth + 4 : margin + 1,
      columnEnd: margin + (split ? leftWidth + 3 + rightWidth : contentWidth)
    });
  }

  return createPageLayout(lines, {
    // 只发布可见文件行；分组标题、空行与溢出提示不对应任何文件。
    clickCandidates: list ? list.rows.flatMap((_row, offset): FooterClickCandidate[] => {
      const file = list.owners[offset];

      return file
        ? [{
          // 未选中的文件行点击只切换当前文件；焦点转移仍要求点在同一行上第二次。
          target: {kind: 'command_diff_file', id: file.path},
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

/** 详情列在主体某一行上的内容：标题、目录、空行与 diff 行按固定行号落位。 */
function detailColumnRow(detail: DetailPane, row: number): string {
  if (row === ROW_BODY) {
    return detail.title;
  }

  if (row === ROW_PREVIEW_META) {
    return detail.meta;
  }

  const index = row - ROW_PREVIEW_BODY;
  return index >= 0 ? (detail.body[index] ?? '') : '';
}

/** 汇总行：左侧 source 与降级原因，右侧文件数与总增删。 */
function renderSummary(surface: DiffCommandSurface, width: number, theme: FooterTheme): string {
  const added = surface.files.reduce((total, file) => total + file.added, 0);
  const removed = surface.files.reduce((total, file) => total + file.removed, 0);
  const stats = `${surface.files.length} 个文件  ${tokenText(theme, 'success', `+${added}`)} ${tokenText(theme, 'danger', `−${removed}`)}`;
  const sourceText = `${surface.source.label}${surface.source.reason ? `：${surface.source.reason}` : ''}`;
  const budget = Math.max(1, width - displayWidth(stats) - 2);

  return pageAlignRow(tokenText(theme, 'muted', clampPlainText(sourceText, budget)), stats, width);
}

/** 文件列表：按目录分组，窗口以选中文件居中，溢出时首/末行换成提示。 */
function renderListPane(
  files: DiffFile[],
  selectedIndex: number,
  options: {width: number; height: number; focused: boolean},
  theme: FooterTheme,
  page: PageSurfaceRenderOptions
): ListPane {
  if (files.length === 0) {
    return {rows: [tokenText(theme, 'muted', '没有可展示文件')], owners: [null]};
  }

  const entries = buildListEntries(files);
  const selectedRow = entries.findIndex((entry) => entry.kind === 'file' && entry.index === selectedIndex);
  const start = Math.min(Math.max(0, selectedRow - Math.floor(options.height / 2)), Math.max(0, entries.length - options.height));
  const visible = entries.slice(start, start + options.height);
  const rows = visible.map((entry) => renderListEntry(entry, selectedIndex, {
    width: options.width,
    focused: options.focused,
    hovered: entry.kind === 'file' && isRowHovered(page, {kind: 'command_diff_file', id: entry.file.path})
  }, theme));
  const owners = visible.map((entry) => entry.kind === 'file' ? entry.file : null);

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

  return {rows, owners};
}

/**
 * 列表项序列：目录变化处插入空行与分组标题。
 * 依赖 source 给出的文件顺序，同一目录的文件必然相邻；顺序被破坏时会出现重复分组标题。
 */
function buildListEntries(files: DiffFile[]): ListEntry[] {
  const entries: ListEntry[] = [];

  files.forEach((file, index) => {
    const dir = dirOf(file.path);
    const groupChanged = index === 0 || dir !== dirOf(files[index - 1].path);

    if (index > 0 && groupChanged) {
      entries.push({kind: 'blank'});
    }

    if (groupChanged) {
      entries.push({kind: 'group', label: dir});
    }

    entries.push({kind: 'file', file, index});
  });

  return entries;
}

/** 单行列表项：分组标题弱化，文件行用类型字母 + 名称 + 增删统计。 */
function renderListEntry(entry: ListEntry, selectedIndex: number, options: {width: number; focused: boolean; hovered: boolean}, theme: FooterTheme): string {
  if (entry.kind === 'blank') {
    return '';
  }

  if (entry.kind === 'group') {
    return `  ${tokenText(theme, 'muted', clampPlainTextKeepEnd(entry.label, Math.max(1, options.width - 2)))}`;
  }

  const file = entry.file;
  const current = entry.index === selectedIndex;
  const statsText = `+${file.added} −${file.removed}`;
  const name = clampPlainText(baseName(file.path), Math.max(1, options.width - 5 - displayWidth(statsText)));
  const content = `${tokenText(theme, KIND_TOKEN[file.kind], KIND_LETTER[file.kind])} `
    + `${tokenText(theme, current ? 'accentStrong' : 'text', current ? ansi.bold(name) : name)} `
    + `${tokenText(theme, 'success', `+${file.added}`)} ${tokenText(theme, 'danger', `−${file.removed}`)}`;

  if (!current) {
    const row = `  ${content}`;
    // 悬停只铺一档底色；当前文件行的焦点配色优先。
    return options.hovered ? paintHoverRow(theme, row, options.width) : row;
  }

  const bar = renderFocusBar(theme);

  if (!options.focused) {
    return `${bar} ${content}`;
  }

  return `${bar}${activeBackground(theme, padVisibleText(` ${content}`, options.width - 1))}`;
}

/** 详情片段：文件名 + 中文类型、目录行与按偏移切片的 diff 行。 */
function buildDetailPane(
  file: DiffFile | undefined,
  rows: string[],
  options: {height: number; scroll: number; columnWidth: number},
  theme: FooterTheme
): DetailPane {
  if (!file) {
    return {title: '', meta: '', range: '', body: []};
  }

  const kindLabel = KIND_LABEL[file.kind];
  const name = clampPlainText(baseName(file.path), Math.max(1, options.columnWidth - displayWidth(kindLabel) - 2));
  const title = pageAlignRow(
    tokenText(theme, 'white', ansi.bold(name)),
    tokenText(theme, KIND_TOKEN[file.kind], kindLabel),
    options.columnWidth
  );
  const metaText = file.kind === 'renamed' && file.oldPath ? `${file.oldPath} → ${file.path}` : dirOf(file.path);
  const meta = tokenText(theme, 'muted', clampPlainTextKeepEnd(metaText, options.columnWidth));
  const range = rows.length > options.height
    ? `${options.scroll + 1}–${Math.min(options.scroll + options.height, rows.length)} / ${rows.length} 行`
    : '';

  return {title, meta, range, body: rows.slice(options.scroll, options.scroll + options.height)};
}

/** 键位提示：视图切换只在可并排时出现，窄终端逐级收起次要动作。 */
function renderHints(focus: SurfacePane, canSwitch: boolean, width: number, theme: FooterTheme): string {
  const key = (name: string, label: string, token?: keyof FooterTheme['colors']): string => pageKeyHint(theme, name, label, token);
  const move = key('↑↓', focus === 'content' ? '滚动' : '选择');
  const pane = focus === 'content' ? key('←', '文件') : key('→', '详情');
  const view = canSwitch ? key('v', '视图') : '';
  const exit = key('Enter/Esc', '关闭');
  const candidates = [
    [move, key('←→', '切换焦点'), view, exit],
    [move, pane, view, exit],
    [move, view, exit],
    [move, exit]
  ];

  for (const parts of candidates) {
    const hint = parts.filter((part) => part !== '').join('  ');

    if (displayWidth(hint) <= width) {
      return hint;
    }
  }

  return exit;
}

/** 目录前缀：根目录保留 `/`，当前目录下的相对文件用 `./`。 */
function dirOf(path: string): string {
  const index = path.lastIndexOf('/');

  if (index > 0) {
    return path.slice(0, index + 1);
  }

  return index === 0 ? '/' : './';
}

/** 文件名的最后一段；没有目录时就是 path 本身。 */
function baseName(path: string): string {
  const index = path.lastIndexOf('/');

  return index >= 0 ? path.slice(index + 1) : path;
}
