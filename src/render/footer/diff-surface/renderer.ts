/**
 * `/diff` 命令面板的渲染模块（inline 后端的 boxed 卡片）。
 *
 * 面板在框内画左右两栏：左侧文件列表，右侧当前文件详情。详情行投影、布局解析与
 * 滚动上界在 `projection.ts`，与 fullscreen 整屏页面和视图端口共用。
 */
import * as ansi from '../../../terminal/ansi';
import {DEFAULT_TUI_THEME} from '../../../config/theme-config';
import {displayWidth, safeRenderWidth, stripAnsi} from '../../layout';
import {activeBackground, renderFocusBar, tokenText, type FooterTheme} from '../../colors';
import {clampPlainText, padVisibleText} from '../text';
import {createSelectedWindowRows} from '../window';
import {surfaceHint} from '../surface-hints';
import {isRowHovered, paintHoverRow, type HoverContext} from '../hover';
import {calculateDiffPanelDetailMaxScroll, createDiffPanelMetrics} from './projection';

import type {DiffCommandSurface, DiffViewMode, SurfaceContentView} from '../../../types/command';
import type {DiffFile} from '../../../types/diff';
import type {FooterClickCandidate, FooterLayout} from '../../../types/render';

const NOTICE_SEPARATOR = ' · ';

type DetailRow = string;
type FileListRow =
  | {kind: 'file'; file: DiffFile; index: number; line: string}
  | {kind: 'more'; line: string};

/**
 * 渲染 `/diff` 查看面板；左侧文件列表，右侧当前文件 diff 详情。
 */
function renderDiffSurface(surface: DiffCommandSurface, width: number, maxLines = Number.POSITIVE_INFINITY, theme: FooterTheme = DEFAULT_TUI_THEME.footer, view: SurfaceContentView = {focusedPane: 'list', scroll: 0}, hover?: HoverContext): FooterLayout {
  const metrics = createDiffPanelMetrics(surface, width, maxLines, theme, view.diffView);
  const detailWindow = createDetailWindow(metrics.detailRows, view.scroll, metrics.bodyHeight, metrics.detailWidth);
  const listRows = metrics.listWidth > 0 ? createFileListRows(surface, metrics.selectedIndex, metrics.listWidth, metrics.bodyHeight, theme, view.focusedPane === 'list', hover) : [];
  const leftPrefix = `${frame('│', theme)} `;
  const hintWidth = Math.max(1, metrics.boxWidth - 4 - 1);
  const hint = surfaceHint(surface, {diffViewSwitch: metrics.canSwitch, width: hintWidth});
  const lines = [
    renderTop(metrics.boxWidth, surface, theme),
    renderLine(renderSummary(surface, metrics.selectedIndex, metrics.boxWidth - 4, theme, view.focusedPane === 'list'), metrics.boxWidth, theme),
    renderDivider(metrics.splitWidth, theme)
  ];
  const bodyStart = lines.length;
  lines.push(...Array.from({length: metrics.bodyHeight}, (_value, index) => renderBodyLine(listRows[index]?.line || '', detailWindow[index] || '', metrics.listWidth, metrics.detailWidth, theme, leftPrefix)));
  lines.push(renderDivider(metrics.splitWidth, theme));
  if (metrics.hasNotice) {
    lines.push(renderLine(ansi.dim(clampPlainText((surface.notices || []).join(NOTICE_SEPARATOR), metrics.boxWidth - 4)), metrics.boxWidth, theme));
  }
  lines.push(renderLine(ansi.dim(clampPlainText(hint, metrics.boxWidth - 4)), metrics.boxWidth, theme));
  lines.push(renderBottom(metrics.boxWidth, theme));
  const leftColumnStart = displayWidth(leftPrefix) + 1;
  const clickCandidates: FooterClickCandidate[] = listRows.flatMap((row, visualIndex) => row.kind === 'file' ? [{
    // 未选中的文件行点击只切换当前文件；焦点转移仍要求点在同一行上第二次。
    target: {kind: 'command_diff_file' as const, id: row.file.path},
    rowStart: bodyStart + visualIndex,
    rowEnd: bodyStart + visualIndex,
    columnStart: leftColumnStart,
    columnEnd: leftColumnStart + metrics.listWidth - 1
  }] : []);

  return {
    lines,
    cursorRow: lines.length - 1,
    cursorColumn: 0,
    showCursor: false,
    clickCandidates,
    // 左栏逐项移动当前文件；窄屏无左栏时详情从主体首列开始。
    wheelCandidates: [
      ...(metrics.listWidth > 0 && surface.files.length > 0 ? [{pane: 'list' as const, rowStart: bodyStart, rowEnd: bodyStart + metrics.bodyHeight - 1, columnStart: leftColumnStart, columnEnd: leftColumnStart + metrics.listWidth - 1}] : []),
      { pane: 'secondary' as const, rowStart: bodyStart, rowEnd: bodyStart + metrics.bodyHeight - 1, columnStart: leftColumnStart + (metrics.listWidth > 0 ? metrics.listWidth + 3 : 0), columnEnd: leftColumnStart + (metrics.listWidth > 0 ? metrics.listWidth + 3 : 0) + metrics.detailWidth - 1}
    ].filter((region) => region.columnEnd <= safeRenderWidth(width)),
    hover: 'highlight'
  };
}

/**
 * 按 renderer 的实际宽高约束计算详情区域最大滚动位置，供命令状态提前截断。
 */
function calculateDiffDetailMaxScroll(surface: DiffCommandSurface, width: number, maxLines = Number.POSITIVE_INFINITY, diffView: DiffViewMode = 'auto'): number {
  return calculateDiffPanelDetailMaxScroll(surface, width, maxLines, diffView);
}

function renderTop(width: number, surface: DiffCommandSurface, theme: FooterTheme): string {
  const title = ` ${surface.title} `;
  const stats = ` ${surface.source.kind === 'git' ? 'Git' : 'History'} ${surface.files.length} files +${totalAdded(surface.files)} -${totalRemoved(surface.files)} `;
  const titleText = tokenText(theme, 'accentStrong', ansi.bold(clampPlainText(title, Math.max(1, width - 2))));
  const statsText = tokenText(theme, surface.source.kind === 'git' ? 'success' : 'warning', clampPlainText(stats, Math.max(1, width - 2 - displayWidth(title))));
  const railWidth = Math.max(0, width - 2 - displayWidth(titleText) - displayWidth(statsText));

  return `${frame('╭', theme)}${titleText}${frame('─'.repeat(railWidth), theme)}${statsText}${frame('╮', theme)}`;
}

function renderSummary(surface: DiffCommandSurface, selectedIndex: number, width: number, theme: FooterTheme, listFocused: boolean): string {
  const file = surface.files[selectedIndex];
  const focus = listFocused ? '文件' : '详情';
  const source = `${surface.source.label}${surface.source.reason ? `：${surface.source.reason}` : ''}`;
  const selected = file ? `${file.path} +${file.added} -${file.removed}` : '无文件';
  const left = `${tokenText(theme, 'accent', `焦点 ${focus}`)}  ${ansi.dim(source)}`;
  const right = tokenText(theme, 'accentStrong', ansi.bold(selected));
  const gap = Math.max(1, width - displayWidth(left) - displayWidth(right));

  if (gap <= 1) {
    return clampPlainText(stripAnsi(`${focus} ${selected}`), width);
  }

  return `${left}${' '.repeat(gap)}${right}`;
}

function createFileListRows(surface: DiffCommandSurface, selectedIndex: number, width: number, height: number, theme: FooterTheme, listFocused: boolean, hover?: HoverContext): FileListRow[] {
  const rows = createSelectedWindowRows(surface.files, selectedIndex, height);

  return rows.map((row) => {
    if (row.kind === 'more') {
      return {kind: 'more', line: fitCell(ansi.dim(`${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`), width)};
    }

    return {
      kind: 'file',
      file: row.item,
      index: row.index,
      line: renderFileRow(row.item, row.index === selectedIndex, listFocused, width, theme, isRowHovered(hover, {kind: 'command_diff_file', id: row.item.path}))
    };
  });
}

function renderFileRow(file: DiffFile, selected: boolean, focused: boolean, width: number, theme: FooterTheme, hovered: boolean): string {
  const stats = `${tokenText(theme, 'success', `+${file.added}`)} ${tokenText(theme, 'danger', `-${file.removed}`)}`;
  const statsWidth = displayWidth(`+${file.added} -${file.removed}`);
  const nameWidth = Math.max(1, width - statsWidth - 3);
  const name = clampPlainText(file.path, nameWidth);
  const row = `${selected ? tokenText(theme, 'accentStrong', ansi.bold(name)) : name} ${stats}`;

  if (selected && focused) {
    return `${renderFocusBar(theme)}${activeBackground(theme, fitCell(` ${row}`, width - 1))}`;
  }

  const line = fitCell(`  ${row}`, width);
  // 悬停只铺一档底色；当前文件行（无论焦点在哪一栏）都保留选中样式。
  return hovered && !selected ? paintHoverRow(theme, line, width) : line;
}

function createDetailWindow(rows: DetailRow[], scroll: number | undefined, height: number, width: number): string[] {
  const maxScroll = Math.max(0, rows.length - height);
  const start = Math.min(Math.max(0, Number.isInteger(scroll) ? Number(scroll) : 0), maxScroll);
  const visible = rows.slice(start, start + height);

  while (visible.length < height) {
    visible.push('');
  }

  if (start > 0) {
    visible[0] = ansi.dim(fitCell(`↑ ${start} 更多`, width));
  }

  if (start + height < rows.length) {
    visible[Math.max(0, height - 1)] = ansi.dim(fitCell(`↓ ${rows.length - start - height} 更多`, width));
  }

  return visible;
}

/** 绘制文件列表与详情，左侧前缀与命中列范围共用同一份布局值。 */
function renderBodyLine(left: string, right: string, leftWidth: number, rightWidth: number, theme: FooterTheme, leftPrefix: string): string {
  if (leftWidth <= 0) {
    return `${leftPrefix}${fitCell(right, rightWidth)} ${frame('│', theme)}`;
  }

  return `${leftPrefix}${fitCell(left, leftWidth)} ${frame('│', theme)} ${fitCell(right, rightWidth)} ${frame('│', theme)}`;
}

function renderLine(content: string, boxWidth: number, theme: FooterTheme): string {
  return `${frame('│', theme)} ${fitCell(content, boxWidth - 4)} ${frame('│', theme)}`;
}

function renderDivider(width: number, theme: FooterTheme): string {
  return `${frame('│', theme)}${frame('─'.repeat(Math.max(0, width + 5)), theme)}${frame('│', theme)}`;
}

function renderBottom(width: number, theme: FooterTheme): string {
  return `${frame('╰', theme)}${frame('─'.repeat(Math.max(0, width - 2)), theme)}${frame('╯', theme)}`;
}

function fitCell(content: string, width: number): string {
  const safeWidth = Math.max(0, width);
  const clipped = displayWidth(content) > safeWidth ? clampPlainText(stripAnsi(content), safeWidth) : content;

  return padVisibleText(clipped, safeWidth);
}

function totalAdded(files: DiffFile[]): number {
  return files.reduce((total, file) => total + file.added, 0);
}

function totalRemoved(files: DiffFile[]): number {
  return files.reduce((total, file) => total + file.removed, 0);
}

function frame(text: string, theme: FooterTheme): string {
  return tokenText(theme, 'frame', text);
}

export {
  calculateDiffDetailMaxScroll,
  renderDiffSurface
};
