/**
 * `/hooks` 的整屏页面呈现（fullscreen 后端）。
 *
 * 外壳：标题（层级 + 计数）、规则、副标题、空行、栏头、主体、规则、状态行与键位提示。
 * events 与 entries 在宽终端分左右两栏——左栏是可聚焦列表，右栏是焦点项摘要；窄终端退回
 * 单栏，entries 的摘要压在列表下方。entryDetail 单栏，命令正文吃满页面剩余高度。
 *
 * 领域状态全部来自 `HooksCommandSurface`：本层只决定窗口、列宽与本地化文案，
 * 因此整屏页面与 inline 卡片的草稿语义、按键与保存流程完全一致。
 */
import * as ansi from '../../terminal/ansi';
import {resolveFooterTheme, tokenText, type FooterTheme} from '../../render/colors';
import {
  clampCellText,
  composeColumns,
  FIELD_LABEL_GAP,
  normalizeBlockText,
  normalizeSingleLineText,
  projectSingleLineEditor,
  renderFactCell,
  renderFocusableCell,
  renderSelectableCell,
  resolveFieldLabelWidth
} from '../../render/footer/cells';
import {
  hookEntryStateLabel,
  hooksPageDetailLayout,
  hooksTestStatus,
  projectHooksCommandRows
} from '../../render/footer/hooks-surface';
import {calculatePageColumns, isPageTooSmall} from '../../render/footer/page-columns';
import {surfaceHint} from '../../render/footer/surface-hints';
import {clampPlainText, padVisibleText} from '../../render/footer/text';
import {clampIndex} from '../../render/footer/window';
import {collapseToSingleLine, displayWidth, safeRenderWidth, wrapWordsToWidth} from '../../render/layout';
import {
  clipPreviewRows,
  createPageLayout,
  PAGE_PREVIEW_INDENT,
  pageAlignRow,
  pageHeading,
  pageJoinColumns,
  renderPageTitle,
  resolveStackedListLayout,
  ROW_RULE_TOP,
  ROW_TITLE,
  rowHints,
  rowRuleBottom
} from './page';

import type {HooksCommandSurface} from '../../types/command';
import type {LifecycleHookDraftEntry} from '../../types/hooks';
import type {FooterLayout} from '../../types/render';
import type {PagePreviewRow, PageSurfaceRenderOptions, StackedListLayout} from './page';

const ROW_SUBTITLE = 2; // 标题规则下的副标题行：左侧层级事实，右侧诊断计数。
const ROW_HEADS = 4; // 列表层的双栏栏头。
const PAGE_CHROME_ROWS = 7; // 标题、规则、副标题、空行、规则、状态行与提示行。
const LIST_CHROME_ROWS = 9; // 列表层多出栏头与栏头下的空行。
const SPLIT_PAGE_DIVIDER_WIDTH = 3; // 两栏之间的 ` │ ` 固定占 3 列。
const SPLIT_MIN_CONTENT_WIDTH = 75; // 左栏 37 列与右栏 35 列并排所需的最小正文宽度。
const SPLIT_LIST_MIN_WIDTH = 37; // 左栏下限：24 列的 `assistant_turn_cancelled` 加计数仍不被截断。
const SPLIT_LIST_MAX_WIDTH = 48; // 左栏上限：宽终端里列表不该被拉得过长。
const SPLIT_LIST_RATIO = 0.4; // 左栏占正文宽度的比例。
const EMPTY_ENTRY_NOTE = '当前事件没有 Hook 配置。';
const SAVE_NOTE = '保存会写入用户配置并即时 reload';

type HooksPageColumns = {
  leftWidth: number; // 左栏列宽（可聚焦列表）。
  rightWidth: number; // 右栏列宽（焦点项摘要）；分栏分隔列已扣除。
};

type HooksBody = {
  cells: string[]; // 已着色、未加页边距的正文行。
  cursorColumn: number; // 相对正文左边缘的光标列。
  cursorRow: number; // 光标在 cells 内的行号。
  showCursor: boolean; // 行内编辑态才显示真实终端光标。
};

type BodyOptions = {
  budget: number; // 正文可用行数。
  columns?: HooksPageColumns; // 列表层的分栏几何；缺省表示单栏。
  layout?: StackedListLayout; // 列表层的窗口与预览行数；与栏头的可见区间同源。
  scroll: number; // 命令正文的可见行偏移，由视图端口钳制后传入。
  theme: FooterTheme;
  width: number; // 去掉页边距后的正文宽度。
};

/** 页面主体高度：终端行数减去页面固定外壳行数；列表层多让出栏头与空行两行。 */
export function hooksPageBodyHeight(surface: HooksCommandSurface, rows: number): number {
  const chromeRows = hasHeads(surface) ? LIST_CHROME_ROWS : PAGE_CHROME_ROWS;
  return Math.max(1, Math.floor(rows) - chromeRows);
}

/** 渲染 hooks 管理页面。 */
export function renderHooksPage(surface: HooksCommandSurface, options: PageSurfaceRenderOptions): FooterLayout {
  const theme = resolveFooterTheme(options.theme);
  const rows = Math.max(1, options.rows);
  const lines = Array.from({length: rows}, () => '');

  if (isPageTooSmall(options.width, rows)) {
    lines[0] = clampPlainText('Resize terminal · Esc', Math.max(1, safeRenderWidth(options.width)));
    return createPageLayout(lines);
  }

  const {margin, contentWidth} = calculatePageColumns(options.width);
  const indent = ' '.repeat(margin);
  const capacity = hooksPageBodyHeight(surface, rows);
  const statusRow = rowRuleBottom(rows);
  const ruleRow = statusRow - 1;
  const bodyBottom = ruleRow - 1;
  const bodyTop = bodyBottom - capacity + 1;
  const columns = resolveListColumns(surface, contentWidth);
  // 列表窗口在栏头与正文之间共享：栏头要报可见区间，正文要按同一个起点切片。
  const layout = hasHeads(surface) ? resolveSurfaceListLayout(surface, capacity, columns !== undefined) : undefined;

  lines[ROW_TITLE] = indent + renderPageTitle(theme, contentWidth, pageTitle(surface), titleSuffix(surface));
  lines[ROW_RULE_TOP] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));

  const subtitle = subtitleText(surface);

  if (subtitle !== '') {
    lines[ROW_SUBTITLE] = indent + renderSubtitle(surface, subtitle, contentWidth, theme);
  }

  if (hasHeads(surface)) {
    lines[ROW_HEADS] = indent + renderHeads(surface, layout, columns, theme, contentWidth);
  }

  lines[ruleRow] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));

  const body = projectBody(surface, {budget: capacity, ...(columns ? {columns} : {}), ...(layout ? {layout} : {}), scroll: options.view.scroll, theme, width: contentWidth});
  const status = renderStatus(surface, theme, contentWidth);

  if (status !== '') {
    lines[statusRow] = indent + status;
  }

  lines[rowHints(rows)] = indent + ansi.dim(clampCellText(surfaceHint(surface, {width: contentWidth}), contentWidth));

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

/** 只有列表层才有栏头：entryDetail 是单栏表单，栏头与栏头下的空行只会挤掉命令正文。 */
function hasHeads(surface: HooksCommandSurface): boolean {
  return surface.mode !== 'entryDetail';
}

/** 标题后缀：列表层给 Hook 数量，详情层给当前位置；events 的位置由栏头承担。 */
function titleSuffix(surface: HooksCommandSurface): string {
  if (surface.mode === 'entries') {
    return `${surface.entries.length} 个 Hook`;
  }

  if (surface.mode === 'entryDetail') {
    return `#${clampIndex(surface.entryIndex, surface.entries.length) + 1} / ${Math.max(1, surface.entries.length)}`;
  }

  return '';
}

/** 标题：events 直接用 surface 标题，其余层级补上当前事件；页面不解析 surface 标题字符串。 */
function pageTitle(surface: HooksCommandSurface): string {
  return surface.mode === 'events' ? surface.title : `${surface.title} · ${surface.selectedEvent}`;
}

/** 副标题：events 给事件与 Hook 总量，其余层级提示保存边界。 */
function subtitleText(surface: HooksCommandSurface): string {
  if (surface.mode === 'events') {
    return `${surface.events.length} 个生命周期事件 · 共 ${countHooks(surface)} 个 Hook`;
  }

  return SAVE_NOTE;
}

/** 诊断只在副标题报总数，正文只留首条，避免同一份原因占据两行正文。 */
function renderSubtitle(surface: HooksCommandSurface, text: string, width: number, theme: FooterTheme): string {
  const count = surface.diagnostics?.length ?? 0;
  const left = tokenText(theme, 'muted', clampPlainText(text, width));

  if (count === 0) {
    return left;
  }

  return pageAlignRow(left, tokenText(theme, 'warning', `诊断 ${count} 项`), width);
}

/** 状态行：错误优先，其次 synthetic test，最后落到首条配置诊断。 */
function renderStatus(surface: HooksCommandSurface, theme: FooterTheme, width: number): string {
  if (surface.error) {
    return tokenText(theme, 'danger', clampPlainText(normalizeSingleLineText(surface.error), width));
  }

  const test = hooksTestStatus(surface);

  if (test) {
    return tokenText(theme, test.token, clampPlainText(test.text, width));
  }

  const diagnostic = surface.diagnostics?.[0];

  if (diagnostic) {
    return tokenText(theme, 'warning', clampPlainText(normalizeSingleLineText(diagnostic), width));
  }

  return '';
}

/** 分栏几何：左栏至少要放得下最长事件名与它的计数，因此不复用主从双栏的固定比例。 */
function resolveListColumns(surface: HooksCommandSurface, contentWidth: number): HooksPageColumns | undefined {
  if (!hasHeads(surface) || contentWidth < SPLIT_MIN_CONTENT_WIDTH) {
    return undefined;
  }

  const leftWidth = Math.min(
    SPLIT_LIST_MAX_WIDTH,
    Math.max(SPLIT_LIST_MIN_WIDTH, Math.floor(contentWidth * SPLIT_LIST_RATIO))
  );

  // 断点已经保证右栏宽度：75 列时右栏仍有 35 列，不需要再判一次下限。
  return {leftWidth, rightWidth: contentWidth - leftWidth - SPLIT_PAGE_DIVIDER_WIDTH};
}

/** 栏头：左侧列表标签与位置/可见区间，分栏时右栏补摘要栏头。 */
function renderHeads(
  surface: HooksCommandSurface,
  layout: StackedListLayout | undefined,
  columns: HooksPageColumns | undefined,
  theme: FooterTheme,
  contentWidth: number
): string {
  const events = surface.mode === 'events';
  const count = hooksListRowCount(surface);
  const selected = events ? surface.eventIndex : surface.entryIndex;
  const leftLabel = events ? '事件' : 'Hook';
  const position = positionLabel(layout, selected, events ? surface.events.length : surface.entries.length, count);
  const meta = position === '' ? '' : tokenText(theme, 'muted', position);
  const rightLabel = events ? '事件摘要' : 'Hook 摘要';

  if (!columns) {
    return pageAlignRow(pageHeading(theme, leftLabel, true, contentWidth), meta, contentWidth);
  }

  const left = pageAlignRow(pageHeading(theme, leftLabel, true, columns.leftWidth), meta, columns.leftWidth);
  return pageJoinColumns(left, pageHeading(theme, rightLabel, false, columns.rightWidth), columns.leftWidth, columns.rightWidth, theme);
}

/**
 * 栏头位置：窗口溢出时给出可见区间，否则给出焦点行的位置。
 *
 * 分母是**窗口内的行数**而不是实体数量：`/hooks` 的列表把「添加」「保存」也算作可聚焦行，
 * 与 `/memory`、`/mcp` 的位置口径一致；溢出时若只给焦点位置，被窗口挡住的保存行会无声消失。
 */
function positionLabel(layout: StackedListLayout | undefined, selectedIndex: number, rows: number, count: number): string {
  if (!layout || count <= 0) {
    return '';
  }

  if (count > layout.capacity) {
    return `${layout.start + 1}–${layout.start + layout.capacity} / ${count}`;
  }

  const selected = clampIndex(selectedIndex, count);
  return selected < rows ? `${selected + 1} / ${count}` : '';
}

/** 列表可聚焦行数：events 是事件本身，entries 是条目加「添加」「保存」两个动作行。 */
function hooksListRowCount(surface: HooksCommandSurface): number {
  return surface.mode === 'events' ? surface.events.length : surface.entries.length + 2;
}

/** 列表窗口：栏头与正文共用同一份「起点 + 可见行数 + 预览行数」。 */
function resolveSurfaceListLayout(surface: HooksCommandSurface, bodyHeight: number, split: boolean): StackedListLayout {
  const events = surface.mode === 'events';
  const count = hooksListRowCount(surface);
  const selected = clampIndex(events ? surface.eventIndex : surface.entryIndex, count);

  return resolveStackedListLayout(count, selected, bodyHeight, split, !events);
}

/** 正文投影：entryDetail 是单栏表单，其余两层是「列表 + 摘要」。 */
function projectBody(surface: HooksCommandSurface, options: BodyOptions): HooksBody {
  return surface.mode === 'entryDetail' ? projectDetailBody(surface, options) : projectListBody(surface, options);
}

/** 列表层：焦点窗口 + 可选的右侧摘要，窄终端的 entries 把摘要堆叠到列表下方。 */
function projectListBody(surface: HooksCommandSurface, options: BodyOptions): HooksBody {
  const {budget, columns, layout: provided, theme, width} = options;
  const events = surface.mode === 'events';
  const leftWidth = columns ? columns.leftWidth : width;
  const count = events ? surface.events.length : surface.entries.length + 2;
  const selected = clampIndex(events ? surface.eventIndex : surface.entryIndex, count);
  const layout = provided ?? resolveStackedListLayout(count, selected, budget, columns !== undefined, !events);
  const rows: string[] = [];

  for (let offset = 0; offset < layout.capacity; offset += 1) {
    const index = layout.start + offset;

    if (index >= count) {
      break;
    }

    const active = index === selected;
    rows.push(events
      ? renderEventCell(surface.events[index], active, leftWidth, theme)
      : renderEntryCell(surface, index, active, leftWidth, theme));
  }

  if (!columns) {
    if (layout.previewRows === 0) {
      return withoutCursor(rows);
    }

    const preview = clipPreviewRows(projectPreviewRows(surface, width), width, layout.previewRows, theme);
    return withoutCursor([...rows, '', ...preview]);
  }

  // 右栏按主体高度铺满：列表只有两条 Hook 时摘要也不该被截断。
  const side = clipPreviewRows(projectPreviewRows(surface, columns.rightWidth), columns.rightWidth, layout.capacity, theme);
  const divider = ` ${tokenText(theme, 'frame', '│')} `;
  const rowCount = Math.min(budget, Math.max(rows.length, side.length));
  const cells = Array.from({length: rowCount}, (_unused, index) => composeColumns(
    rows[index] ?? '',
    side[index] ?? '',
    columns.leftWidth,
    columns.rightWidth,
    divider
  ));

  return withoutCursor(cells);
}

/**
 * entryDetail 表单：字段行、可选分隔线与三个动作。
 *
 * 命令正文占用扣除固定行后的全部余量；余量不足两行时先把分隔线让出去，
 * 与 `hooksPageDetailLayout()` 共用同一份口径，因此滚动上界不会与渲染错位。
 */
function projectDetailBody(surface: HooksCommandSurface, options: BodyOptions): HooksBody {
  const {budget, scroll, theme, width} = options;
  const entries = surface.entries;
  const index = clampIndex(surface.entryIndex, entries.length);
  const entry = entries[index];

  if (!entry) {
    return withoutCursor([ansi.dim(clampCellText(`  ${EMPTY_ENTRY_NOTE}`, width))]);
  }

  const detailIndex = clampIndex(surface.detailIndex, 6);
  const {commandRows: commandBudget, separatorVisible} = hooksPageDetailLayout(budget);
  const cells: string[] = [];
  let cursorRow = 0;
  let cursorColumn = 0;
  let showCursor = false;

  if (surface.editTarget === 'command') {
    const projected = projectEditingField('命令', surface.editBuffer || '', surface.editCursor || 0, width, theme);
    cells.push(projected.cell);
    cursorRow = 0;
    cursorColumn = projected.cursorColumn;
    showCursor = true;
  } else {
    const commandRows = projectHooksCommandRows(entry.command, width);
    const maxScroll = Math.max(0, commandRows.length - commandBudget);
    const offset = Math.min(Math.max(0, Math.floor(scroll) || 0), maxScroll);
    const visible = commandRows.slice(offset, offset + commandBudget);
    // 判据是「正文是否多行」：单行命令只在字段行里出现一次，不在下方重复。
    const summary = commandRows.length <= 1
      ? commandRows[0] ?? '<空命令>'
      : visible.length === 0
        ? `共 ${commandRows.length} 行（当前高度放不下）`
        : offset > 0 || offset + visible.length < commandRows.length
          ? `第 ${offset + 1}-${offset + visible.length} 行 / 共 ${commandRows.length} 行`
          : `${commandRows.length} 行`;
    cells.push(renderFactCell({id: 'command', label: '命令', value: summary}, detailIndex === 0, width, theme));

    if (commandRows.length > 1) {
      visible.forEach((row) => cells.push(tokenText(theme, 'muted', clampCellText(row, width))));
    }
  }

  if (surface.editTarget === 'timeoutMs') {
    const projected = projectEditingField('超时时间', surface.editBuffer || '', surface.editCursor || 0, width, theme);
    cells.push(projected.cell);
    cursorRow = cells.length - 1;
    cursorColumn = projected.cursorColumn;
    showCursor = true;
  } else {
    cells.push(renderFactCell({id: 'timeout', label: '超时时间', value: `${entry.timeoutMs}ms`}, detailIndex === 1, width, theme));
  }

  cells.push(renderFactCell({
    id: 'enabled',
    label: '启用状态',
    value: entry.enabled ? `已${hookEntryStateLabel(true)}` : `已${hookEntryStateLabel(false)}`
  }, detailIndex === 2, width, theme));

  if (separatorVisible) {
    cells.push(renderSeparatorRow(width));
  }

  cells.push(renderSelectableCell('运行模拟测试', '仅展示结果', detailIndex === 3, width, theme, 'accent'));
  cells.push(renderSelectableCell('删除 Hook', '从草稿移除', detailIndex === 4, width, theme, 'danger'));
  cells.push(renderSelectableCell('保存更改', SAVE_NOTE, detailIndex === 5, width, theme, 'accent'));

  return {cells, cursorColumn, cursorRow, showCursor};
}

/**
 * 编辑中的字段行：真实终端光标，值从标签列左对齐展示。
 *
 * 光标列返回的是相对整行（含焦点竖条）的位置，外壳再叠加页边距即可定位。
 */
function projectEditingField(label: string, value: string, cursor: number, width: number, theme: FooterTheme): {cell: string; cursorColumn: number} {
  const prefix = ' ';
  const rowWidth = Math.max(1, width - 1);
  const labelWidth = resolveFieldLabelWidth(rowWidth);
  const valueWidth = Math.max(0, rowWidth - displayWidth(prefix) - labelWidth - FIELD_LABEL_GAP);
  const projected = projectSingleLineEditor(value, cursor, valueWidth, 1);
  const labelText = tokenText(theme, 'accentStrong', ansi.bold(clampCellText(label, labelWidth)));
  const body = `${padVisibleText(`${prefix}${labelText}`, displayWidth(prefix) + labelWidth)}${' '.repeat(FIELD_LABEL_GAP)}${padVisibleText(projected.text, valueWidth)}`;

  return {
    cell: renderFocusableCell(body, true, width, theme),
    cursorColumn: 1 + displayWidth(prefix) + labelWidth + FIELD_LABEL_GAP + projected.cursorColumn
  };
}

/** 事件行：事件名与配置数量；数量贴右，与栏头的位置标签同一列。 */
function renderEventCell(item: HooksCommandSurface['events'][number], active: boolean, width: number, theme: FooterTheme): string {
  return renderSelectableCell(item.event, `${item.count} 个 Hook`, active, width, theme, 'accent');
}

/**
 * entry 行：`#N` 与启停圆点固定在行首，命令摘要吃掉余量。
 *
 * 命令来自配置文件，先折叠成单行再裁剪，避免内嵌换行把行数预算算错。
 */
function renderEntryCell(surface: HooksCommandSurface, index: number, active: boolean, width: number, theme: FooterTheme): string {
  const entries = surface.entries;

  if (index >= entries.length) {
    return index === entries.length
      ? renderSelectableCell('添加 Hook', '新建配置草稿', active, width, theme, 'accent')
      : renderSelectableCell('保存更改', '写入配置并 reload', active, width, theme, 'accent');
  }

  return renderHookEntryRow(entries[index], index, active, width, theme);
}

function renderHookEntryRow(entry: LifecycleHookDraftEntry, index: number, active: boolean, width: number, theme: FooterTheme): string {
  const rowWidth = Math.max(1, width - (active ? 1 : 0));
  const prefix = active ? ' ' : '  ';
  const marker = entry.enabled ? '●' : '○';
  const pill = tokenText(theme, entry.enabled ? 'success' : 'off', `${marker} ${hookEntryStateLabel(entry.enabled)}`);
  const label = `#${index + 1} ${pill} ${entry.timeoutMs}ms`;
  const available = Math.max(1, rowWidth - displayWidth(prefix));
  const commandWidth = Math.max(1, available - displayWidth(label) - 2);
  const summary = collapseToSingleLine(entry.command) || '<空命令>';
  const body = `${prefix}${tokenText(theme, active ? 'accentStrong' : 'accent', `#${index + 1}`)} ${pill} ${ansi.dim(`${entry.timeoutMs}ms`)}  ${ansi.dim(clampCellText(summary, commandWidth))}`;

  return renderFocusableCell(body, active, width, theme);
}

/**
 * 右栏与堆叠预览共用同一份摘要：events 展示事件下的 Hook 清单，entries 展示焦点 Hook 的命令。
 *
 * 两种预览都按栏宽折行：分栏下限时右栏只有 35 列，`#1 ● 启用 · 5000ms · 命令` 整行放不下，
 * 直接交给裁剪器会把命令截成省略号，读不出内容。
 */
function projectPreviewRows(surface: HooksCommandSurface, width: number): PagePreviewRow[] {
  const bodyWidth = Math.max(1, width - displayWidth(PAGE_PREVIEW_INDENT));

  if (surface.mode === 'events') {
    const event = surface.events[clampIndex(surface.eventIndex, surface.events.length)];
    const rows: PagePreviewRow[] = [
      {text: event?.event ?? surface.selectedEvent, token: 'white', bold: true},
      // 计数取条目本身而不是 `events[].count`：预览列出的就是这些条目，两者必须自洽。
      {text: `${surface.entries.length} 个 Hook`, token: 'muted', bold: false},
      {text: '', token: 'muted', bold: false}
    ];

    if (surface.entries.length === 0) {
      rows.push({text: EMPTY_ENTRY_NOTE, token: 'muted', bold: false});
      return rows;
    }

    // 条目标题占一行、命令在其下折行：标题只保留 `#N` 与启停/超时，命令才有完整的栏宽。
    surface.entries.forEach((entry, index) => {
      rows.push({
        text: `#${index + 1} ${entry.enabled ? '●' : '○'} ${hookEntryStateLabel(entry.enabled)} · ${entry.timeoutMs}ms`,
        token: 'accent',
        bold: false
      });
      wrapWordsToWidth(normalizeBlockText(entry.command) || '<空命令>', bodyWidth)
        .forEach((text) => rows.push({text, token: 'muted', bold: false}));
    });

    return rows;
  }

  const entries = surface.entries;
  const index = clampIndex(surface.entryIndex, entries.length + 2);
  const entry = entries[index];

  if (!entry) {
    const add = index === entries.length;

    return [
      {text: add ? '添加 Hook' : '保存更改', token: 'white', bold: true},
      {text: add ? '新建一条命令草稿，保存前只改草稿。' : SAVE_NOTE, token: 'muted', bold: false}
    ];
  }

  const rows: PagePreviewRow[] = [
    {text: `Hook #${index + 1}`, token: 'white', bold: true},
    {text: `${hookEntryStateLabel(entry.enabled)} · ${entry.timeoutMs}ms`, token: 'muted', bold: false},
    {text: '', token: 'muted', bold: false}
  ];

  wrapWordsToWidth(normalizeBlockText(entry.command) || '<空命令>', bodyWidth)
    .forEach((text) => rows.push({text, token: 'accent', bold: false}));

  return rows;
}

/** 字段区与动作区之间的轻量分隔线：不参与键盘焦点行计数。 */
function renderSeparatorRow(width: number): string {
  const prefix = width > 2 ? '  ' : '';
  return ansi.dim(`${prefix}${'─'.repeat(Math.max(0, width - displayWidth(prefix)))}`);
}

function countHooks(surface: HooksCommandSurface): number {
  return surface.events.reduce((total, item) => total + item.count, 0);
}

function withoutCursor(cells: string[]): HooksBody {
  return {cells, cursorColumn: 0, cursorRow: Math.max(0, cells.length - 1), showCursor: false};
}
