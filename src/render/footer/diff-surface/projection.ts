/**
 * `/diff` 的共享投影：文件 → 详情物理行、布局解析与滚动上界。
 *
 * 面板、fullscreen 页面与视图端口共用这一份实现：同一份 diff 数据在 unified / split 下的
 * 行数与折行只算一次，任何一处改分栏阈值或折行口径都不会让另两处落后。
 * 本模块只做文本投影与列宽推导，不写终端；颜色通过 footer theme 注入。
 */
import * as ansi from '../../../terminal/ansi';
import {DEFAULT_TUI_THEME} from '../../../config/theme-config';
import {charWidth, displayWidth, safeRenderWidth, splitGraphemes, stripAnsi} from '../../layout';
import {colorBackground, colorText, tokenText, type FooterTheme} from '../../colors';
import {calculatePageColumns} from '../page-columns';
import {clampPlainText, padVisibleText} from '../text';
import {normalizeLineLimit} from '../window';
import {resolveSelectionIndex} from '../../../types/command';

import type {DiffCommandSurface, DiffViewMode} from '../../../types/command';
import type {DiffFile, DiffHunk, DiffLine} from '../../../types/diff';

const MIN_SPLIT_CELL_WIDTH = 56; // 自动并排时单侧正文的最小可读列宽。
const MIN_MANUAL_SPLIT_WIDTH = 68; // 详情列宽达到此值才允许用户手动切到并排。
const BODY_OUTER_DECORATION_WIDTH = 7; // 面板外框与两栏分隔占用的列数。
const DEFAULT_DIFF_SURFACE_MAX_LINES = 22;

/** 页面详情正文之外占用的行数：标题、上规则、汇总、栏头、空行，详情的标题、目录与空行，以及底部两行。 */
export const DIFF_PAGE_DETAIL_CHROME_ROWS = 10;

export type DiffLayout = {
  canSwitch: boolean; // 详情宽度是否允许用户切换并排。
  cellWidth: number; // 并排时单侧正文可用列宽。
  numberWidth: number; // 行号 gutter 列宽。
  split: boolean; // 本帧是否使用并排布局。
};

export type DiffPanelMetrics = {
  bodyHeight: number; // 双栏主体可用行数，已扣除面板外壳固定行。
  boxWidth: number; // 面板外框宽度。
  canSwitch: boolean; // 当前详情宽度是否允许切换视图。
  detailRows: string[]; // 当前文件在当前视图模式下的完整详情行。
  detailWidth: number; // 详情列宽。
  hasNotice: boolean; // 是否存在需要让行的 notice 行。
  listWidth: number; // 文件列表列宽；0 表示窄屏不显示列表。
  selectedIndex: number; // 当前文件在候选集合中的可见下标。
  splitWidth: number; // 两栏主体总宽度（不含外框装饰）。
};

/**
 * 解析详情布局：auto 沿用面板的并排阈值，显式 split 只在列宽足够时生效。
 * 宽度不足时 canSwitch 为 false，用户按键与提示都按「不可切换」处理。
 */
export function resolveDiffLayout(file: DiffFile | undefined, detailWidth: number, mode: DiffViewMode = 'auto'): DiffLayout {
  const numberWidth = resolveNumberWidth(file);
  const cellWidth = splitCellWidth(detailWidth, numberWidth);
  const canSwitch = detailWidth >= MIN_MANUAL_SPLIT_WIDTH;
  const split = mode === 'unified'
    ? false
    : mode === 'split'
      ? canSwitch
      : cellWidth >= MIN_SPLIT_CELL_WIDTH;

  return {canSwitch, cellWidth, numberWidth, split};
}

/**
 * 把当前文件投影为 diff 详情物理行；面板与页面共用同一份实现。
 * 页面自带文件名与目录行，因此传 `includeHeader = false` 时不再重复文件头。
 */
export function projectDiffDetailRows(
  file: DiffFile | undefined,
  width: number,
  theme: FooterTheme,
  mode: DiffViewMode = 'auto',
  includeHeader = true
): string[] {
  if (!file) {
    return [ansi.dim(fitCell('没有可展示差异', width))];
  }

  const layout = resolveDiffLayout(file, width, mode);
  const rows = [
    ...(includeHeader ? [renderFileHeader(file, width, theme)] : []),
    ...file.hunks.flatMap((hunk) => [
      renderHunkHeader(hunk, width, theme),
      ...(layout.split ? renderSplitHunk(hunk, width, layout.numberWidth, theme) : renderUnifiedHunk(hunk, width, layout.numberWidth, theme))
    ])
  ];

  return rows.length > 0 ? rows : [ansi.dim(fitCell('没有文本差异', width))];
}

/** 面板口径的详情列宽：宽屏时右侧扣除文件列表，窄屏占满框内宽度。 */
export function diffPanelDetailWidth(surface: DiffCommandSurface, columns: number): number {
  return panelWidths(surface.files, columns).detailWidth;
}

/** 页面口径的详情列宽：分栏时取右栏，单栏时占满内容宽度。 */
export function diffPageDetailWidth(columns: number): number {
  const {split, rightWidth, contentWidth} = calculatePageColumns(columns);
  return Math.max(1, split ? rightWidth : contentWidth);
}

/** 页面是否让 notice 独占下分隔线上方一行。 */
export function diffPageHasNotice(surface: DiffCommandSurface): boolean {
  return Boolean(surface.notices && surface.notices.length > 0);
}

/** 页面详情主体高度：整屏行数减去固定外壳；有 notice 时再让一行。 */
export function diffPageBodyHeight(rows: number, hasNotice = false): number {
  return Math.max(1, Math.floor(rows) - DIFF_PAGE_DETAIL_CHROME_ROWS - (hasNotice ? 1 : 0));
}

/**
 * 汇总面板渲染与滚轮上限共用的尺寸派生值。
 * 详情行按当前视图模式投影，因此模式切换后行数与上界天然一致。
 */
export function createDiffPanelMetrics(
  surface: DiffCommandSurface,
  columns: number,
  maxLines: number,
  theme: FooterTheme,
  mode: DiffViewMode = 'auto'
): DiffPanelMetrics {
  const max = Number.isFinite(maxLines) ? normalizeLineLimit(maxLines) : DEFAULT_DIFF_SURFACE_MAX_LINES;
  const hasNotice = Boolean(surface.notices && surface.notices.length > 0);
  const bodyHeight = Math.max(1, max - (hasNotice ? 7 : 6));
  const {boxWidth, detailWidth, listWidth, splitWidth} = panelWidths(surface.files, columns);
  const selectedIndex = resolveSelectionIndex(surface.files, (file) => file.path, surface.selectedId);
  const selectedFile = surface.files[selectedIndex];
  const layout = resolveDiffLayout(selectedFile, detailWidth, mode);

  return {
    bodyHeight,
    boxWidth,
    canSwitch: surface.files.length > 0 && layout.canSwitch,
    detailRows: projectDiffDetailRows(selectedFile, detailWidth, theme, mode),
    detailWidth,
    hasNotice,
    listWidth,
    selectedIndex,
    splitWidth
  };
}

/** 面板口径的详情滚动上界；与渲染共用同一份详情投影。 */
export function calculateDiffPanelDetailMaxScroll(surface: DiffCommandSurface, columns: number, maxLines: number, mode: DiffViewMode = 'auto'): number {
  const metrics = createDiffPanelMetrics(surface, columns, maxLines, DEFAULT_TUI_THEME.footer, mode);
  return Math.max(0, metrics.detailRows.length - metrics.bodyHeight);
}

/** 页面口径的详情滚动上界；列宽与主体高度都取页面排版。 */
export function calculateDiffPageDetailMaxScroll(surface: DiffCommandSurface, columns: number, bodyHeight: number, mode: DiffViewMode = 'auto'): number {
  const file = surface.files[resolveSelectionIndex(surface.files, (candidate) => candidate.path, surface.selectedId)];
  const rows = projectDiffDetailRows(file, diffPageDetailWidth(columns), DEFAULT_TUI_THEME.footer, mode, false);
  return Math.max(0, rows.length - Math.max(1, Math.floor(bodyHeight)));
}

type PanelWidths = {
  boxWidth: number; // 面板外框宽度。
  detailWidth: number; // 详情列宽。
  listWidth: number; // 文件列表列宽；0 表示不显示列表。
  splitWidth: number; // 两栏主体总宽度。
};

/** 面板列宽推导；渲染、滚动上限与视图端口的可切换判定共用。 */
function panelWidths(files: DiffFile[], columns: number): PanelWidths {
  const safeWidth = Math.max(1, safeRenderWidth(columns));
  const boxWidth = Math.max(4, safeWidth);
  const splitWidth = Math.max(1, boxWidth - BODY_OUTER_DECORATION_WIDTH);
  const listWidth = calculateListWidth(files, splitWidth);
  const detailWidth = Math.max(1, listWidth > 0 ? splitWidth - listWidth : boxWidth - 4);

  return {boxWidth, detailWidth, listWidth, splitWidth};
}

function calculateListWidth(files: DiffFile[], splitWidth: number): number {
  if (files.length === 0 || splitWidth < 40) {
    return 0;
  }

  const longest = files.reduce((max, file) => Math.max(max, displayWidth(file.path)), 0);
  return Math.min(36, Math.max(16, longest + 8), Math.max(0, splitWidth - 24));
}

function renderFileHeader(file: DiffFile, width: number, theme: FooterTheme): string {
  const kind = file.kind === 'modified' ? '' : `[${file.kind}] `;
  return fitCell(`${tokenText(theme, 'accentStrong', ansi.bold(`${kind}${file.path}`))}  ${tokenText(theme, 'success', `+${file.added}`)} ${tokenText(theme, 'danger', `-${file.removed}`)}`, width);
}

function renderHunkHeader(hunk: DiffHunk, width: number, theme: FooterTheme): string {
  const label = hunk.header ? `@@ ${hunk.header}` : `@@ -${hunk.oldStart} +${hunk.newStart}`;
  return tokenText(theme, 'accentDeep', ansi.dim(fitCell(label, width)));
}

function renderUnifiedHunk(hunk: DiffHunk, width: number, numberWidth: number, theme: FooterTheme): string[] {
  return hunk.lines.flatMap((line) => {
    const lineNo = formatNumber(resolveUnifiedLineNumber(line), numberWidth, theme);
    const gutter = `${lineNo} │ `;
    const continuationGutter = `${formatNumber(null, numberWidth, theme)} │ `;
    const bodyWidth = Math.max(1, width - displayWidth(gutter));
    const marker = line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' ';
    const wrapped = wrapPlainText(`${marker} ${line.text}`, bodyWidth);

    return wrapped.map((part, index) => {
      const physicalGutter = index === 0 ? gutter : continuationGutter;
      const row = `${physicalGutter}${padVisibleText(part, bodyWidth)}`;

      if (line.kind === 'added') {
        return diffBackground(theme, 'added', fitCell(row, width));
      }

      if (line.kind === 'removed') {
        return diffBackground(theme, 'removed', fitCell(row, width));
      }

      return tokenText(theme, 'muted', fitCell(row, width));
    });
  });
}

function resolveUnifiedLineNumber(line: DiffLine): number | null {
  if (line.kind === 'removed') {
    return line.oldLine;
  }

  return line.newLine ?? line.oldLine;
}

function renderSplitHunk(hunk: DiffHunk, width: number, numberWidth: number, theme: FooterTheme): string[] {
  const rows: string[] = [];
  const cellWidth = splitCellWidth(width, numberWidth);
  let index = 0;

  while (index < hunk.lines.length) {
    const line = hunk.lines[index];

    if (line.kind === 'context') {
      rows.push(renderSplitRow(line, line, width, numberWidth, cellWidth, theme));
      index += 1;
      continue;
    }

    const removed: DiffLine[] = [];
    const added: DiffLine[] = [];

    while (index < hunk.lines.length && hunk.lines[index].kind !== 'context') {
      const current = hunk.lines[index];

      if (current.kind === 'removed') {
        removed.push(current);
      } else {
        added.push(current);
      }
      index += 1;
    }

    for (let offset = 0; offset < Math.max(removed.length, added.length); offset += 1) {
      rows.push(renderSplitRow(removed[offset] || null, added[offset] || null, width, numberWidth, cellWidth, theme));
    }
  }

  return rows;
}

function renderSplitRow(leftLine: DiffLine | null, rightLine: DiffLine | null, width: number, numberWidth: number, cellWidth: number, theme: FooterTheme): string {
  const leftNo = formatNumber(leftLine?.oldLine || null, numberWidth, theme);
  const rightNo = formatNumber(rightLine?.newLine || null, numberWidth, theme);
  const divider = tokenText(theme, 'frame', '│');
  const leftText = formatSplitCell(leftLine, cellWidth, 'left', theme);
  const rightText = formatSplitCell(rightLine, cellWidth, 'right', theme);

  return fitCell(`${leftNo} ${leftText} ${divider} ${rightNo} ${rightText}`, width);
}

function formatSplitCell(line: DiffLine | null, width: number, side: 'left' | 'right', theme: FooterTheme): string {
  if (!line) {
    return ' '.repeat(width);
  }

  const text = fitPlain(line.text, width);

  if (line.kind === 'removed' && side === 'left') {
    return diffBackground(theme, 'removed', text);
  }

  if (line.kind === 'added' && side === 'right') {
    return diffBackground(theme, 'added', text);
  }

  return tokenText(theme, 'muted', text);
}

function splitCellWidth(width: number, numberWidth: number): number {
  return Math.max(1, Math.floor((width - 2 * numberWidth - 5) / 2));
}

function resolveNumberWidth(file: DiffFile | undefined): number {
  const maxLine = (file?.hunks || []).reduce((max, hunk) => Math.max(
    max,
    ...hunk.lines.map((line) => Math.max(line.oldLine || 0, line.newLine || 0))
  ), 0);

  return Math.max(2, String(maxLine).length);
}

function formatNumber(value: number | null, width: number, theme: FooterTheme): string {
  return ansi.dim(tokenText(theme, 'muted', value === null ? ' '.repeat(width) : String(value).padStart(width)));
}

function fitPlain(text: string, width: number): string {
  return padVisibleText(clampPlainText(text.replace(/\t/g, '    '), width), Math.max(0, width));
}

/**
 * 按列宽折行，并把制表符固定展开为 4 个空格。
 *
 * 不复用 `layout.wrapTextToWidth`：后者按 8 列停靠位展开制表符，且带前缀/续行语义，
 * 会改变 diff 行的实际字符与列宽；split 单元格的 `fitPlain` 同样按固定 4 空格展开，
 * 两处必须保持同一口径，否则同一行在 unified 与 split 下缩进会不一致。
 * 折行后的补宽与行背景由调用方逐行叠加，因此这里只返回未补宽的正文片段。
 */
function wrapPlainText(text: string, width: number): string[] {
  const safeWidth = Math.max(1, width);
  const rows: string[] = [];
  let row = '';
  let column = 0;

  for (const char of splitGraphemes(text.replace(/\t/g, '    '))) {
    const nextColumn = column + charWidth(char);

    if (nextColumn > safeWidth && row !== '') {
      rows.push(row);
      row = '';
      column = 0;
    }

    row += char;
    column += charWidth(char);
  }

  rows.push(row);
  return rows;
}

function fitCell(content: string, width: number): string {
  const safeWidth = Math.max(0, width);
  const clipped = displayWidth(content) > safeWidth ? clampPlainText(stripAnsi(content), safeWidth) : content;

  return padVisibleText(clipped, safeWidth);
}

function diffBackground(theme: FooterTheme, kind: 'added' | 'removed', text: string): string {
  const background = kind === 'added' ? theme.colors.diffAddedBackground : theme.colors.diffRemovedBackground;
  return colorText(theme.colors.diffText, colorBackground(background, text));
}
