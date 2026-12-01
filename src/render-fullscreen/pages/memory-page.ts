/**
 * `/memory` 的整屏页面呈现（fullscreen 后端）。
 *
 * 外壳：标题、规则、副标题、空行、栏头、主体、规则、状态行与键位提示。列表层在宽终端
 * 分左右两栏（列表 + 焦点条目全文），详情层把正文、可见行区间与底部动作分开，
 * 编辑层用真实终端光标维护草稿。领域状态全部来自 `MemoryCommandSurface`，
 * 本层只决定窗口、列宽、栏头与光标位置。
 */
import * as ansi from '../../terminal/ansi';
import { resolveFooterTheme, tokenText, type FooterTheme } from '../../render/colors';
import {
  budgetRows,
  clampCellText,
  composeColumns,
  FIELD_LABEL_GAP,
  normalizeFocusEntry,
  normalizeBlockText,
  padLeftVisibleText,
  projectSingleLineEditor,
  remainingRowsMarker,
  resolveCursorWindow,
  renderFactCell,
  renderFocusableCell,
  renderSelectableCell,
  resolveFieldLabelWidth,
  splitEditorText,
  splitLogicalRows
} from '../../render/footer/cells';
import {
  memoryDetailActionRows,
  memoryPageDetailWindowSize,
  projectMemoryDetailRows
} from '../../render/footer/memory-surface';
import { calculatePageColumns, isPageTooSmall, resolvePageMasterColumns } from '../../render/footer/page-columns';
import { surfaceHint } from '../../render/footer/surface-hints';
import { clampPlainText, padVisibleText } from '../../render/footer/text';
import { createSelectedWindowRows } from '../../render/footer/window';
import { displayWidth, safeRenderWidth, wrapWordsToWidth } from '../../render/layout';
import { resolveSelectionIndex } from '../../types/command';
import { createPageLayout, pageAlignRow, pageHeading, pageJoinColumns, renderPageTitle, ROW_RULE_TOP, ROW_TITLE, rowHints, rowRuleBottom } from './page';

import type {
  MemoryCommandPreview,
  MemoryCommandSection,
  MemoryCommandSurface,
  MemoryItemCounts,
  SurfaceStatus,
  SurfaceFocusEntry
} from '../../types/command';
import type { FooterLayout } from '../../types/render';
import type { PageSurfaceRenderOptions } from './page';

const ROW_SUBTITLE = 2; // 标题规则下的副标题行。
const ROW_HEADS = 4; // 列表层的双栏栏头。
const PAGE_CHROME_ROWS = 7; // 标题、规则、副标题、空行、规则、状态行与提示行。
const LIST_CHROME_ROWS = 9; // 列表层多出栏头与栏头下的空行。
const SCOPE_LABELS = {global: '全局 Agent 记忆', project: '项目 Agent 记忆', user: '用户记忆'} as const;
const TYPE_COUNTS: Record<string, keyof MemoryItemCounts> = {'type:global': 'global', 'type:project': 'project', 'type:user': 'user'};

type MemoryPageColumns = {
  leftWidth: number; // 左栏列宽。
  rightWidth: number; // 右栏列宽。
};

type MemoryBody = {
  cells: string[]; // 已着色、未加页边距的正文行。
  cursorColumn: number; // 相对正文左边缘的光标列。
  cursorRow: number; // 光标在 cells 内的行号。
  pannable: boolean; // 正文是否超出可见行数，供键位提示补翻页键。
  showCursor: boolean; // 编辑层才显示真实终端光标。
};

type BodyOptions = {
  budget: number; // 正文可用行数。
  columns?: MemoryPageColumns; // 列表层的分栏几何；缺省表示单栏。
  scroll: number; // 详情正文的视觉行偏移，由视图端口钳制后传入。
  theme: FooterTheme;
  width: number; // 去掉页边距后的正文宽度。
};

/** 页面主体高度：终端行数减去页面固定外壳行数；列表层多让出栏头与空行两行。 */
export function memoryPageBodyHeight(surface: MemoryCommandSurface, rows: number): number {
  const chromeRows = hasHeading(surface) ? LIST_CHROME_ROWS : PAGE_CHROME_ROWS;
  return Math.max(1, Math.floor(rows) - chromeRows);
}

/** 渲染 memory 管理页面。 */
export function renderMemoryPage(surface: MemoryCommandSurface, options: PageSurfaceRenderOptions): FooterLayout {
  const theme = resolveFooterTheme(options.theme);
  const rows = Math.max(1, options.rows);
  const lines = Array.from({length: rows}, () => '');

  if (isPageTooSmall(options.width, rows)) {
    lines[0] = clampPlainText('Resize terminal · Esc', Math.max(1, safeRenderWidth(options.width)));
    return createPageLayout(lines);
  }

  const {margin, contentWidth} = calculatePageColumns(options.width);
  const indent = ' '.repeat(margin);
  const capacity = memoryPageBodyHeight(surface, rows);
  const statusRow = rowRuleBottom(rows);
  const ruleRow = statusRow - 1;
  const bodyBottom = ruleRow - 1;
  const bodyTop = bodyBottom - capacity + 1;
  const columns = resolveListColumns(surface, contentWidth);

  lines[ROW_TITLE] = indent + renderPageTitle(theme, contentWidth, surface.title);
  lines[ROW_RULE_TOP] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));

  const subtitle = subtitleText(surface);

  if (subtitle !== '') {
    lines[ROW_SUBTITLE] = indent + tokenText(theme, 'muted', clampPlainText(subtitle, contentWidth));
  }

  if (hasHeading(surface)) {
    lines[ROW_HEADS] = indent + renderHeads(surface, columns, theme, contentWidth);
  }

  lines[ruleRow] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));

  const body = projectBody(surface, {budget: capacity, ...(columns ? {columns} : {}), scroll: options.view.scroll, theme, width: contentWidth});
  const status = surface.error ? tokenText(theme, 'danger', clampPlainText(surface.error, contentWidth)) : '';

  if (status !== '') {
    lines[statusRow] = indent + status;
  }

  lines[rowHints(rows)] = indent + ansi.dim(clampPlainText(surfaceHint(surface, {pannable: body.pannable}), contentWidth));

  body.cells.forEach((cell, index) => {
    const row = bodyTop + index;

    if (row <= bodyBottom && cell !== '') {
      lines[row] = indent + cell;
    }
  });

  if (!body.showCursor) {
    return createPageLayout(lines);
  }

  return {
    lines,
    cursorColumn: margin + Math.min(body.cursorColumn, contentWidth),
    cursorRow: bodyTop + body.cursorRow,
    showCursor: true
  };
}

/**
 * 只有行列表才分栏：编辑层与 catalog 详情（字段 + 条目的混合表单）单栏读起来更清楚，
 * 也不该为不存在的列表栏头占用两行。
 */
function hasHeading(surface: MemoryCommandSurface): boolean {
  return surface.mode === 'list' && (surface.section === 'user-list' || surface.section === 'catalog-list');
}

/** 副标题：只投影 surface 已有的事实，不重复标题里的层级名称。 */
function subtitleText(surface: MemoryCommandSurface): string {
  if (surface.mode === 'edit') {
    return editSubtitle(surface);
  }

  if (surface.mode === 'deleteConfirm') {
    return '删除会立即写盘，不进入草稿';
  }

  const items = surface.content.entries.filter((focus) => focus.kind === 'item');
  const enabled = items.filter((focus) => focus.entry.status === 'enabled').length;

  switch (surface.section) {
    case 'types':
      return '选择要管理的记忆范围';
    case 'user-list':
      return `${items.length} 条 · ${enabled} 条启用`;
    case 'catalog-list':
      return `${items.length} 个目录 · ${enabled} 个启用`;
    case 'catalog-detail':
      return `${scopeLabel(surface.scope) || SCOPE_LABELS.project} · ${detailState(surface)} · ${items.length} 条`;
    case 'user-detail':
      return `${SCOPE_LABELS.user} · ${detailState(surface)}`;
    case 'item-detail':
      return `${scopeLabel(surface.scope) || SCOPE_LABELS.project} · ${detailState(surface)}`;
  }
}

function editSubtitle(surface: MemoryCommandSurface): string {
  const action = surface.editingId ? '编辑' : '新增';

  if (surface.catalogForm) {
    return `${action}目录 · ${scopeLabel(surface.scope) || SCOPE_LABELS.project}`;
  }

  return `${action}${surface.section === 'user-list' || surface.section === 'user-detail' ? SCOPE_LABELS.user : '记忆条目'}`;
}

/** 详情层启停状态来自内容集合里的开关行，渲染层不另读数据。 */
function detailState(surface: MemoryCommandSurface): string {
  const toggle = surface.content.entries.find((focus) => focus.kind === 'toggle');
  return toggle?.kind === 'toggle' ? stateText(toggle.entry.status) : '';
}

function scopeLabel(scope: MemoryCommandPreview['scope']): string {
  return scope ? SCOPE_LABELS[scope] : '';
}

function stateText(status: SurfaceStatus | undefined): string {
  if (status === 'enabled') return '启用';
  if (status === 'disabled') return '停用';
  return status ?? '';
}

/** 分栏几何：断点与比例来自与 `/agents`、`/mcp` 共用的推导。 */
function resolveListColumns(surface: MemoryCommandSurface, contentWidth: number): MemoryPageColumns | undefined {
  return hasHeading(surface) ? resolvePageMasterColumns(contentWidth) : undefined;
}

/** 栏头：焦点栏用粗竖条标记并给出位置，分栏时右栏补预览栏头。 */
function renderHeads(surface: MemoryCommandSurface, columns: MemoryPageColumns | undefined, theme: FooterTheme, contentWidth: number): string {
  const entries = surface.content.entries;
  const index = resolveSelectionIndex(entries, (focus) => focus.entry.id, surface.selectedId);
  const count = tokenText(theme, 'muted', `${index + 1} / ${entries.length}`);
  const leftLabel = surface.section === 'catalog-list' ? '目录列表' : '记忆条目';

  if (!columns) {
    return pageAlignRow(pageHeading(theme, leftLabel, true, contentWidth), count, contentWidth);
  }

  const left = pageAlignRow(pageHeading(theme, leftLabel, true, columns.leftWidth), count, columns.leftWidth);
  return pageJoinColumns(left, pageHeading(theme, '预览', false, columns.rightWidth), columns.leftWidth, columns.rightWidth, theme);
}

/** 正文投影：编辑层、正文详情层与行列表各有自己的几何。 */
function projectBody(surface: MemoryCommandSurface, options: BodyOptions): MemoryBody {
  if (surface.mode === 'edit') {
    return surface.catalogForm
      ? projectCatalogForm(surface.catalogForm, options)
      : projectEditorBody(surface.editText || '', surface.editCursor || 0, options, '内容');
  }

  if (surface.detailContent !== undefined) {
    return projectDetailBody(surface, options);
  }

  return projectListBody(surface, options);
}

/** 行列表：焦点窗口 + 可选的右侧全文预览。 */
function projectListBody(surface: MemoryCommandSurface, options: BodyOptions): MemoryBody {
  const {budget, columns, theme, width} = options;
  const entries = surface.content.entries;
  const selectedIndex = resolveSelectionIndex(entries, (focus) => focus.entry.id, surface.selectedId);
  const leftWidth = columns ? columns.leftWidth : width;
  const rows: string[] = [];
  // 列表层的新增动作常驻，因此「只剩动作行」就是空列表：先给一行说明，再让出动作行。
  const emptyList = entries.every((focus) => focus.kind === 'action');

  if (emptyList) {
    rows.push(ansi.dim(clampCellText(`  ${emptyNote(surface.section)}`, leftWidth)));
  }

  for (const row of createSelectedWindowRows(entries, selectedIndex, Math.max(1, budget - Number(emptyList)))) {
    if (row.kind === 'more') {
      rows.push(ansi.dim(clampCellText(`  ${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`, leftWidth)));
      continue;
    }

    rows.push(renderFocusCell(surface, normalizeFocusEntry(row.item), row.index === selectedIndex, leftWidth, theme));
  }

  if (!columns) {
    return withoutCursor(rows);
  }

  // 右栏按主体高度铺满：焦点在动作行时预览留白，但不缩短右栏。
  const side = projectPreviewCells(surface.preview, columns.rightWidth, budget, theme);
  const columnDivider = ` ${tokenText(theme, 'frame', '│')} `;
  const rowCount = Math.min(budget, Math.max(rows.length, side.length));
  const cells = Array.from({length: rowCount}, (_unused, index) => composeColumns(rows[index] ?? '', side[index] ?? '', columns.leftWidth, columns.rightWidth, columnDivider));

  return {cells, cursorColumn: 0, cursorRow: Math.max(0, cells.length - 1), pannable: false, showCursor: false};
}

/** 正文详情：`正文` 标签 + 可见行区间、按偏移切窗口的正文，以及贴着正文末行的动作行。 */
function projectDetailBody(surface: MemoryCommandSurface, options: BodyOptions): MemoryBody {
  const {budget, scroll, theme, width} = options;
  const rows = projectMemoryDetailRows(surface.detailContent || '', width);
  const windowSize = memoryPageDetailWindowSize(surface, budget);
  const maxScroll = Math.max(0, rows.length - windowSize);
  const start = Math.min(Math.max(0, scroll), maxScroll);
  const range = maxScroll > 0 ? `${start + 1}–${Math.min(start + windowSize, rows.length)} / ${rows.length} 行` : '';
  const label = tokenText(theme, 'white', ansi.bold('正文'));
  const cells = [range === '' ? label : pageAlignRow(label, tokenText(theme, 'muted', range), width)];

  rows.slice(start, start + windowSize).forEach((row) => cells.push(tokenText(theme, 'accent', clampCellText(row, width))));

  const entries = surface.content.entries;
  const selectedIndex = resolveSelectionIndex(entries, (focus) => focus.entry.id, surface.selectedId);
  // 动作行贴正文底部：内容短时不要把按钮顶在正文下面，长内容时自然不留空行。
  const entrySlots = memoryDetailActionRows(surface, budget);
  const padding = Math.max(0, budget - cells.length - entrySlots);

  for (let index = 0; index < padding; index += 1) {
    cells.push('');
  }

  for (const row of createSelectedWindowRows(entries, selectedIndex, entrySlots)) {
    if (row.kind === 'more') {
      cells.push(ansi.dim(clampCellText(`  ${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`, width)));
      continue;
    }

    cells.push(renderFocusCell(surface, normalizeFocusEntry(row.item), row.index === selectedIndex, width, theme));
  }

  return {cells, cursorColumn: 0, cursorRow: 0, pannable: maxScroll > 0, showCursor: false};
}

/** 单字段编辑器：多行正文按逻辑行开窗，光标行始终可见。 */
function projectEditorBody(text: string, cursor: number, options: BodyOptions, label = ''): MemoryBody {
  const {budget, width} = options;
  const projection = splitLogicalRows(splitEditorText(text), cursor, width);
  const labelRows = label === '' ? 0 : 1;
  const limit = Math.max(1, budget - labelRows);
  const {start, visibleCount, showUpHint} = resolveCursorWindow(projection.rows.length, projection.cursorRow, limit);
  const cells: string[] = [];

  if (label !== '') {
    cells.push(tokenText(options.theme, 'white', ansi.bold(label)));
  }

  if (showUpHint) {
    cells.push(ansi.dim(clampCellText(`↑ ${start} 行`, width)));
  }

  projection.rows.slice(start, start + visibleCount).forEach((row) => {
    cells.push(row.text === '' ? '' : clampCellText(row.text, width));
  });

  if (text === '') {
    cells[labelRows + Number(showUpHint)] = ansi.dim(clampCellText('输入内容…', width));
  }

  return {
    cells,
    cursorColumn: Math.min(projection.cursorColumn, Math.max(0, width - 1)),
    cursorRow: labelRows + Number(showUpHint) + projection.cursorRow - start,
    pannable: false,
    showCursor: true
  };
}

/** catalog 表单：字段行 + 活动字段的值窗口；多行字段在字段行下方另起编辑器。 */
function projectCatalogForm(form: NonNullable<MemoryCommandSurface['catalogForm']>, options: BodyOptions): MemoryBody {
  const {budget, theme, width} = options;
  const active = form.fields[form.selectedIndex];
  const rowWidth = Math.max(1, width - 1);
  const labelWidth = resolveFieldLabelWidth(rowWidth);
  const cells: string[] = [];
  let cursorRow = 0;
  let cursorColumn = 0;

  form.fields.forEach((field, index) => {
    const isActive = index === form.selectedIndex;
    const prefix = isActive ? ' ' : '  ';
    const valueWidth = Math.max(0, rowWidth - displayWidth(prefix) - labelWidth - FIELD_LABEL_GAP);
    const projected = isActive && field.multiline !== true ? projectSingleLineEditor(field.text, field.cursor, valueWidth) : null;
    const firstLine = field.text.split('\n')[0] || '';
    const hint = field.multiline === true && isActive ? 'Ctrl+J 换行' : '';
    const placeholder = !projected && hint === '' && firstLine === '';
    const valueText = projected ? projected.text : hint !== '' ? hint : placeholder ? '待填写' : firstLine;
    const visibleValue = padLeftVisibleText(clampCellText(valueText, valueWidth), valueWidth);
    const value = placeholder || hint !== '' ? ansi.dim(visibleValue) : visibleValue;
    const label = tokenText(theme, isActive ? 'accentStrong' : 'muted', ansi.bold(clampCellText(field.label, labelWidth)));
    const body = `${padVisibleText(`${prefix}${label}`, displayWidth(prefix) + labelWidth)}${' '.repeat(FIELD_LABEL_GAP)}${padVisibleText(value, valueWidth)}`;

    if (projected) {
      cursorRow = index;
      cursorColumn = 1 + displayWidth(prefix) + labelWidth + FIELD_LABEL_GAP + Math.max(0, valueWidth - displayWidth(projected.text)) + projected.cursorColumn;
    }

    cells.push(renderFocusableCell(body, isActive, width, theme));
  });

  if (active?.multiline === true) {
    const editor = projectEditorBody(active.text, active.cursor, {budget: Math.max(1, budget - cells.length), columns: undefined, scroll: 0, theme, width});
    cursorRow = cells.length + editor.cursorRow;
    cursorColumn = editor.cursorColumn;
    cells.push(...editor.cells);
  }

  return {cells, cursorColumn, cursorRow, pannable: false, showCursor: true};
}

/** 右栏预览：标题、范围与状态、全文；超出预算时末行标注剩余行数。 */
function projectPreviewCells(preview: MemoryCommandPreview | undefined, width: number, budget: number, theme: FooterTheme): string[] {
  if (!preview) {
    return [];
  }

  const rows: Array<{text: string; token: 'white' | 'muted' | 'accent'; bold: boolean}> = [
    // 记忆正文没有名称，用固定标签占标题位；catalog 才显示自己的名字。
    {text: preview.title ?? '记忆正文', token: 'white', bold: true}
  ];
  const meta = [scopeLabel(preview.scope), stateText(preview.status), preview.itemCount === undefined ? '' : `${preview.itemCount} 条`].filter(Boolean).join(' · ');

  if (meta !== '') {
    rows.push({text: meta, token: 'muted', bold: false});
  }

  rows.push({text: '', token: 'muted', bold: false});
  wrapWordsToWidth(normalizeBlockText(preview.text), width).forEach((text) => rows.push({text, token: 'accent', bold: false}));

  const {hidden, visible} = budgetRows(rows, budget);
  const cells = visible.map((row) => {
    const text = clampCellText(row.text, width);

    return row.text === '' ? '' : tokenText(theme, row.token, row.bold ? ansi.bold(text) : text);
  });

  if (hidden > 0) {
    cells.push(ansi.dim(clampCellText(remainingRowsMarker(hidden), width)));
  }

  return cells;
}

/** 单行投影：事实走定宽标签列，开关、条目与动作共用双列行。 */
function renderFocusCell(surface: MemoryCommandSurface, focus: SurfaceFocusEntry, active: boolean, width: number, theme: FooterTheme): string {
  if (focus.kind === 'fact') {
    return renderFactCell(focus.entry, active, width, theme);
  }

  if (focus.kind === 'toggle') {
    const dot = focus.entry.status === 'enabled' ? tokenText(theme, 'success', '●') : tokenText(theme, 'off', '○');
    return renderSelectableCell(`${dot} ${focus.entry.label}`, stateText(focus.entry.status), active, width, theme, 'accent');
  }

  if (focus.kind === 'item') {
    const dot = focus.entry.status === undefined ? '' : `${focus.entry.status === 'enabled' ? tokenText(theme, 'success', '●') : tokenText(theme, 'off', '○')} `;
    return renderSelectableCell(`${dot}${focus.entry.title}`, itemMeta(surface, focus), active, width, theme, 'accent');
  }

  const hint = focus.entry.detail ?? (surface.mode === 'deleteConfirm' && active ? '← 当前选择' : '');
  return renderSelectableCell(focus.entry.title, hint, active, width, theme, focus.entry.tone === 'danger' ? 'danger' : 'accent');
}

/** 条目右侧：一级菜单用 canonical 计数，其余与行状态一致。 */
function itemMeta(surface: MemoryCommandSurface, focus: SurfaceFocusEntry): string {
  if (focus.kind !== 'item') {
    return '';
  }

  const countKey = TYPE_COUNTS[focus.entry.id];

  if (surface.section === 'types' && countKey) {
    const count = surface.itemCounts?.[countKey];
    return count === undefined ? (focus.entry.detail ?? '') : `${count} 条`;
  }

  return stateText(focus.entry.status);
}

function emptyNote(section: MemoryCommandSection): string {
  if (section === 'catalog-list') return '暂无目录';
  if (section === 'catalog-detail') return '暂无记忆条目';
  if (section === 'user-list') return '暂无用户记忆';
  return '暂无记忆';
}

function withoutCursor(cells: string[]): MemoryBody {
  return {cells, cursorColumn: 0, cursorRow: Math.max(0, cells.length - 1), pannable: false, showCursor: false};
}
