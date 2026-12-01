/**
 * `/mcp` 的整屏页面呈现（fullscreen 后端）。
 *
 * 外壳：标题、规则、副标题、空行、正文、规则、状态行与键位提示；总览与运行清单在宽终端
 * 分左右两栏，窄终端退回单栏列表。领域状态全部来自 `McpCommandSurface`，本层只决定窗口、
 * 列宽、栏头、消息位置与真实光标，因此 inline 卡片与整屏页面的管理语义完全一致。
 *
 * 标题直接使用 surface 提供的层级标题，页面不解析标题字符串；副标题与状态行都由
 * surface 的 canonical 取值本地化生成，handler 不携带界面文案。
 */
import * as ansi from '../../terminal/ansi';
import { resolveFooterTheme, tokenText, type FooterTheme } from '../../render/colors';
import {
  budgetRows,
  clampCellText,
  composeColumns,
  normalizeFocusEntry,
  normalizeSingleLineText,
  padLeftVisibleText,
  renderFocusableCell,
  renderSelectableCell,
  splitEditorText
} from '../../render/footer/cells';
import { calculatePageColumns, isPageTooSmall, resolvePageMasterColumns } from '../../render/footer/page-columns';
import { surfaceHint } from '../../render/footer/surface-hints';
import { clampPlainText, padVisibleText } from '../../render/footer/text';
import { createSelectedWindowRows } from '../../render/footer/window';
import { charWidth, displayWidth, safeRenderWidth, wrapWordsToWidth } from '../../render/layout';
import { resolveSelectionIndex } from '../../types/command';
import { createPageLayout, pageAlignRow, pageHeading, pageJoinColumns, renderPageTitle, ROW_RULE_TOP, ROW_TITLE, rowHints, rowRuleBottom } from './page';

import type { McpCommandServerSummary, McpCommandSurface, McpSurfaceView, SurfaceFact, SurfaceFocusEntry } from '../../types/command';
import type { FooterLayout } from '../../types/render';
import type { PageSurfaceRenderOptions } from './page';

const ROW_SUBTITLE = 2; // 标题规则下的副标题行；内容为空时整行留白。
const ROW_HEADS = 4; // 两栏栏头；与正文之间再留一行空白。
const PAGE_CHROME_ROWS = 7; // 标题、规则、副标题、空行、规则、状态行与提示行。
const LIST_CHROME_ROWS = 9; // 分栏视图多出栏头与栏头下的空行。
const FIELD_LABEL_RATIO = 0.36; // 表单字段标签列占行宽的比例。
const FIELD_LABEL_MIN_WIDTH = 9; // 标签列下限。
const FIELD_LABEL_MAX_WIDTH = 22; // 标签列上限，超出后交给值列。
const FIELD_LABEL_GAP = 2; // 标签列与值列之间的固定间隔。
const CAPABILITY_LABELS = {prompts: 'Prompts', resources: 'Resources', tools: 'Tools'} as const;

type McpPageColumns = {
  leftWidth: number; // 左栏列宽。
  rightWidth: number; // 右栏列宽。
};

type McpBodyProjection = {
  cells: string[]; // 已着色、未加页边距的正文行。
  cursorColumn: number; // 相对正文左边缘的光标列；无编辑焦点时为 0。
  cursorRow: number; // 光标在 cells 内的行号；无编辑焦点时指向末行。
  firstDiagnosticVisible: boolean; // 首条诊断是否已出现在正文里；false 时状态行补首条。
  showCursor: boolean; // 行内编辑态才显示真实终端光标。
};

type BodyOptions = {
  budget: number; // 正文可用行数。
  columns?: McpPageColumns; // 分层视图的分栏几何；缺省表示单栏。
  theme: FooterTheme;
  width: number; // 去掉页边距后的正文宽度。
};

/** 页面主体高度：终端行数减去页面固定外壳行数；分栏视图多让出栏头与空行两行。 */
export function mcpPageBodyHeight(surface: McpCommandSurface, rows: number): number {
  const chromeRows = hasHeading(surface.view) ? LIST_CHROME_ROWS : PAGE_CHROME_ROWS;
  return Math.max(1, Math.floor(rows) - chromeRows);
}

/** 渲染 MCP 管理页面。 */
export function renderMcpPage(surface: McpCommandSurface, options: PageSurfaceRenderOptions): FooterLayout {
  const theme = resolveFooterTheme(options.theme);
  const rows = Math.max(1, options.rows);
  const lines = Array.from({length: rows}, () => '');

  if (isPageTooSmall(options.width, rows)) {
    lines[0] = clampPlainText('Resize terminal · Esc', Math.max(1, safeRenderWidth(options.width)));
    return createPageLayout(lines);
  }

  const {margin, contentWidth} = calculatePageColumns(options.width);
  const indent = ' '.repeat(margin);
  const capacity = mcpPageBodyHeight(surface, rows);
  const statusRow = rowRuleBottom(rows);
  const ruleRow = statusRow - 1;
  const bodyBottom = ruleRow - 1;
  const bodyTop = bodyBottom - capacity + 1;
  const columns = resolveListColumns(surface, contentWidth);

  lines[ROW_TITLE] = indent + renderPageTitle(theme, contentWidth, surface.title, surface.dirty ? '未保存' : '');
  lines[ROW_RULE_TOP] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));

  const serverCount = countServerRows(surface.content.entries);
  const subtitle = subtitleText(surface, serverCount);

  if (subtitle !== '') {
    lines[ROW_SUBTITLE] = indent + tokenText(theme, 'muted', clampPlainText(normalizeSingleLineText(subtitle), contentWidth));
  }

  if (hasHeading(surface.view)) {
    lines[ROW_HEADS] = indent + renderHeads(surface, columns, theme, contentWidth, serverCount);
  }

  lines[ruleRow] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));

  const body = projectBody(surface, serverCount, {budget: capacity, ...(columns ? {columns} : {}), theme, width: contentWidth});
  const status = renderStatus(surface, theme, contentWidth, body.firstDiagnosticVisible);

  if (status !== '') {
    lines[statusRow] = indent + status;
  }

  lines[rowHints(rows)] = indent + ansi.dim(clampPlainText(normalizeSingleLineText(surfaceHint(surface)), contentWidth));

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
    // 光标可以落在正文右边线之后一列（该列仍不是终端末列）：贴右编辑的缓冲末尾就在这里。
    cursorColumn: margin + Math.min(body.cursorColumn, contentWidth),
    cursorRow: bodyTop + body.cursorRow,
    showCursor: true
  };
}

/** 分栏只发生在总览与清单：其余层级是单栏表单或消息列表。 */
function hasHeading(view: McpSurfaceView): boolean {
  return view === 'overview' || view === 'inventory';
}

/** 副标题：只投影 surface 已有的事实，不重复标题里的层级名称。 */
function subtitleText(surface: McpCommandSurface, serverCount: number): string {
  switch (surface.view) {
    case 'overview': {
      const toggle = surface.content.entries.find((focus) => focus.kind === 'toggle' && focus.entry.id === 'global');
      const enabled = toggle?.kind === 'toggle' && toggle.entry.status === 'enabled';
      return `${serverCount} 个 server · MCP 总开关${enabled ? '已启用' : '已停用'}`;
    }
    case 'server':
      return surface.summary ? `草稿 ${surface.summary.transport} · 当前运行：${runtimeLabel(surface.summary)}` : '';
    case 'entries':
      return surface.entriesSection === 'args' ? '参数按声明顺序排列' : '密钥值始终掩码';
    case 'entryDetail':
      return surface.entriesSection === 'args' ? '编辑参数' : '留空不改动 · 清空走独立操作';
    case 'inventory':
      return '运行清单 · 只读 · 不执行、不调用';
    case 'discardConfirm':
    case 'deleteConfirm':
      return '仅作用于草稿，保存前不变更运行状态';
    case 'error':
      return `${surface.content.entries.length} 项问题 · 草稿已保留`;
  }
}

/** 运行态文案由渲染层生成：停用优先于未初始化，初始化成功才叫已初始化。 */
function runtimeLabel(summary: McpCommandServerSummary): string {
  if (!summary.enabled) return '已停用';
  return summary.initialized ? '已初始化' : '未初始化';
}

/**
 * 状态行：错误优先于成功反馈，其次是诊断。
 *
 * 诊断通常已经出现在概览右栏里；只有首条诊断没进正文（右栏被预算裁掉，或该视图
 * 根本没有右栏）时才在这里补，避免「唯一诊断随布局消失」，同时也不重复同一行。
 */
function renderStatus(surface: McpCommandSurface, theme: FooterTheme, width: number, firstDiagnosticVisible: boolean): string {
  const message = surface.error
    ? {text: surface.error, token: 'danger' as const}
    : surface.feedback
      ? {text: surface.feedback, token: 'success' as const}
      : !firstDiagnosticVisible && surface.summary?.diagnostics[0]
        ? {text: surface.summary.diagnostics[0], token: 'warning' as const}
        : undefined;

  if (!message) {
    return '';
  }

  return tokenText(theme, message.token, clampPlainText(normalizeSingleLineText(message.text), width));
}

/** 分栏几何：只有分栏视图需要；断点与比例来自与 `/agents` 页面共用的推导。 */
function resolveListColumns(surface: McpCommandSurface, contentWidth: number): McpPageColumns | undefined {
  return hasHeading(surface.view) ? resolvePageMasterColumns(contentWidth) : undefined;
}

/** 栏头：焦点栏用粗竖条标记并给出位置，分栏时右栏补自己的栏头。 */
function renderHeads(surface: McpCommandSurface, columns: McpPageColumns | undefined, theme: FooterTheme, contentWidth: number, serverCount: number): string {
  const entries = surface.content.entries;
  const index = resolveSelectionIndex(entries, (focus) => focus.entry.id, surface.selectedId);
  // 总览的位置只在焦点落在 server 行时给出，其余焦点行的一个「分母」是开关与动作，没有参考价值。
  const focused = entries[index];
  const serverIndex = entries.slice(0, index).filter((focus) => focus.kind === 'item' && focus.entry.id.startsWith('server:')).length;
  const position = entries.length === 0
    ? ''
    : surface.view === 'inventory'
    ? `${index + 1} / ${entries.length}`
    : focused?.kind === 'item' && focused.entry.id.startsWith('server:')
      ? `${serverIndex + 1} / ${serverCount}`
      : '';
  const count = position === '' ? '' : tokenText(theme, 'muted', position);
  const leftLabel = surface.view === 'inventory' ? '清单' : 'Servers';
  const rightLabel = surface.view === 'inventory' ? '详情' : '概览';

  if (!columns) {
    return pageAlignRow(pageHeading(theme, leftLabel, true, contentWidth), count, contentWidth);
  }

  const left = pageAlignRow(pageHeading(theme, leftLabel, true, columns.leftWidth), count, columns.leftWidth);
  return pageJoinColumns(left, pageHeading(theme, rightLabel, false, columns.rightWidth), columns.leftWidth, columns.rightWidth, theme);
}

/** 正文投影：错误视图是整段只读列表，其余视图是焦点窗口；分栏时右栏按主体高度铺满。 */
function projectBody(surface: McpCommandSurface, serverCount: number, options: BodyOptions): McpBodyProjection {
  const {budget, columns, theme, width} = options;

  if (surface.view === 'error') {
    return withoutCursor(projectErrorCells(surface, width, budget, theme));
  }

  const entries = surface.content.entries;
  const selectedIndex = resolveSelectionIndex(entries, (focus) => focus.entry.id, surface.selectedId);
  const leftWidth = columns ? columns.leftWidth : width;
  const rows: string[] = [];
  let cursorColumn = 0;
  let cursorRow = 0;
  let showCursor = false;

  if (entries.length === 0) {
    // 空集合没有可窗口化的行，说明行必须自己占位，否则正文一片空白。
    rows.push(ansi.dim(clampCellText(`  ${surface.emptyLines?.[0] ?? '（空）'}`, leftWidth)));
  } else {
    // 总览没有 server 时说明行插在全局开关之后；只剩一行预算时让位给列表本身。
    const emptyNote = surface.view === 'overview' && serverCount === 0 && budget > 1
      ? (surface.emptyLines?.[0] ?? '当前没有配置 MCP server。')
      : undefined;

    for (const row of createSelectedWindowRows(entries, selectedIndex, Math.max(1, budget - (emptyNote ? 1 : 0)))) {
      if (emptyNote && row.kind === 'item' && row.index === 1) {
        rows.push(ansi.dim(clampCellText(`  ${emptyNote}`, leftWidth)));
      }

      if (row.kind === 'more') {
        rows.push(ansi.dim(clampCellText(`  ${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`, leftWidth)));
        continue;
      }

      const focus = normalizeFocusEntry(row.item);
      const active = row.index === selectedIndex;

      if (active && !columns && surface.editing === true && surface.editingId === focus.entry.id) {
        const projected = projectEditingCell(surface, focus, leftWidth, theme);
        cursorRow = rows.length;
        cursorColumn = projected.cursorColumn;
        showCursor = true;
        rows.push(projected.cell);
        continue;
      }

      rows.push(renderFocusCell(surface, focus, active, leftWidth, theme, columns === undefined));
    }
  }

  if (!columns) {
    return showCursor
      ? {cells: rows, cursorColumn, cursorRow, showCursor: true, firstDiagnosticVisible: false}
      : withoutCursor(rows);
  }

  // 右栏按主体高度铺满，不被左列表的行数截断：两条 server 也应该看到计数与诊断。
  const side = projectSideCells(surface, columns.rightWidth, budget, theme);
  const columnDivider = divider(theme);
  const rowCount = Math.min(budget, Math.max(rows.length, side.cells.length));
  const cells = Array.from({length: rowCount}, (_unused, index) => composeColumns(
    rows[index] ?? '',
    side.cells[index] ?? '',
    columns.leftWidth,
    columns.rightWidth,
    columnDivider
  ));

  return {cells, cursorColumn: 0, cursorRow: Math.max(0, cells.length - 1), showCursor: false, firstDiagnosticVisible: side.firstDiagnosticVisible};
}

/** 非编辑态的投影：光标指向末行，外壳据此隐藏真实光标。 */
function withoutCursor(cells: string[]): McpBodyProjection {
  return {cells, cursorColumn: 0, cursorRow: Math.max(0, cells.length - 1), showCursor: false, firstDiagnosticVisible: false};
}

/** 保存失败的逐条问题：先折行再着色，超出预算时末行给出剩余行数。 */
function projectErrorCells(surface: McpCommandSurface, width: number, budget: number, theme: FooterTheme): string[] {
  const rows = surface.content.entries.flatMap((focus, index) => {
    const label = focus.kind === 'fact' || focus.kind === 'toggle' ? focus.entry.label : focus.entry.title;
    const value = focus.kind === 'fact' ? focus.entry.value : '';
    const text = value === '' ? `${index + 1}. ${label}` : `${index + 1}. ${label}：${value}`;
    return wrapWordsToWidth(normalizeSingleLineText(text), width).map((line) => tokenText(theme, 'warning', clampCellText(line, width)));
  });
  const {hidden, visible} = budgetRows(rows, budget);
  return hidden > 0 ? [...visible, ansi.dim(clampCellText(`… 还有 ${hidden} 行`, width))] : visible;
}

/**
 * 右栏：总览展示选中 server 的运行事实，清单展示选中条目的只读明细。
 * `firstDiagnosticVisible` 表示首条诊断是否已进入正文，供状态行决定是否补。
 */
function projectSideCells(surface: McpCommandSurface, width: number, budget: number, theme: FooterTheme): {cells: string[]; firstDiagnosticVisible: boolean} {
  if (surface.view === 'overview') {
    return projectServerFacts(surface.summary, width, budget, theme);
  }

  const focus = surface.content.entries.find((candidate) => candidate.entry.id === surface.selectedId);

  if (!focus || focus.kind !== 'item') {
    return {cells: [], firstDiagnosticVisible: true};
  }

  const rows = [
    {text: focus.entry.title, token: 'white' as const, bold: true},
    ...(focus.entry.note ? [{text: focus.entry.note, token: 'muted' as const, bold: false}] : [])
  ].flatMap((row) => wrapWordsToWidth(normalizeSingleLineText(row.text), width).map((text) => ({text, token: row.token, bold: row.bold})));

  return {cells: clipSideRows(rows, width, budget, theme), firstDiagnosticVisible: true};
}

/** 总览右栏的 server 运行事实：初始化才展开清单计数与能力，诊断单独成行。 */
function projectServerFacts(summary: McpCommandServerSummary | undefined, width: number, budget: number, theme: FooterTheme): {cells: string[]; firstDiagnosticVisible: boolean} {
  if (!summary) {
    return {cells: [], firstDiagnosticVisible: true};
  }

  const facts = summary.counts
    ? [
      {text: `Tools ${summary.counts.tools} · Resources ${summary.counts.resources} · Prompts ${summary.counts.prompts}`, token: 'text' as const, bold: false},
      {text: `只读工具 ${summary.readOnlyToolCount ?? 0}`, token: 'muted' as const, bold: false},
      {text: `Capabilities · ${summary.capabilities.map((key) => CAPABILITY_LABELS[key]).join(' / ') || '未声明'}`, token: 'muted' as const, bold: false}
    ]
    : [];
  const rows = [
    {text: summary.name, token: 'white' as const, bold: true},
    {text: `${runtimeLabel(summary)} · ${summary.transport}`, token: 'muted' as const, bold: false},
    ...facts,
    ...summary.diagnostics.map((diagnostic) => ({text: diagnostic, token: 'warning' as const, bold: false}))
  ].flatMap((row) => wrapWordsToWidth(normalizeSingleLineText(row.text), width).map((text) => ({text, token: row.token, bold: row.bold})));

  const {hidden, visible} = budgetRows(rows, budget);
  const cells = visible.map((row) => {
    const text = clampCellText(row.text, width);
    return tokenText(theme, row.token, row.bold ? ansi.bold(text) : text);
  });

  if (hidden > 0) {
    cells.push(ansi.dim(clampCellText(`… 还有 ${hidden} 行`, width)));
  }

  // 只有首条诊断也进了正文才算「已有诊断可读」：后续诊断被裁时不必在状态行重复首条。
  const factRows = rows.length - summary.diagnostics.length;
  return {cells, firstDiagnosticVisible: summary.diagnostics.length === 0 || visible.length > factRows};
}

/** 右栏明细超出预算时保留前几行，末行换成剩余行数提示，避免静默截断。 */
function clipSideRows(
  rows: ReadonlyArray<{text: string; token: 'white' | 'muted' | 'text' | 'warning'; bold: boolean}>,
  width: number,
  budget: number,
  theme: FooterTheme
): string[] {
  const {hidden, visible} = budgetRows(rows, budget);
  const cells = visible.map((row) => {
    const text = clampCellText(row.text, width);
    return tokenText(theme, row.token, row.bold ? ansi.bold(text) : text);
  });

  if (hidden > 0) {
    cells.push(ansi.dim(clampCellText(`… 还有 ${hidden} 行`, width)));
  }

  return cells;
}

/** 单行投影：开关、条目与动作共用双列行，事实与编辑态走定宽标签列的字段行。 */
function renderFocusCell(surface: McpCommandSurface, focus: SurfaceFocusEntry, active: boolean, width: number, theme: FooterTheme, stacked: boolean): string {
  if (focus.kind === 'toggle') {
    const dot = focus.entry.status === 'enabled' ? tokenText(theme, 'success', '●') : tokenText(theme, 'off', '○');
    return renderSelectableCell(`${dot} ${focus.entry.label}`, focus.entry.status === 'enabled' ? '已启用' : '已停用', active, width, theme, 'accent');
  }

  if (focus.kind === 'fact') {
    return renderFieldCell(focus.entry, active, width, theme);
  }

  if (focus.kind === 'item') {
    if (surface.view === 'overview') {
      const dot = focus.entry.status === 'enabled' ? tokenText(theme, 'success', '●') : tokenText(theme, 'off', '○');
      // 分栏时右侧信息在概览栏里，行尾不再重复计数串，避免两栏内容打架。
      return renderSelectableCell(`${dot} ${focus.entry.title}`, stacked ? (focus.entry.detail ?? '') : '', active, width, theme, 'accent');
    }

    if (surface.view === 'inventory') {
      return renderSelectableCell(focus.entry.title, stacked ? (focus.entry.note ?? '') : '', active, width, theme, 'accent');
    }

    return renderSelectableCell(focus.entry.title, focus.entry.detail ?? '', active, width, theme, 'accent');
  }

  const isConfirm = surface.view === 'discardConfirm' || surface.view === 'deleteConfirm';
  const hint = focus.entry.detail ?? (isConfirm && active ? '← 当前选择' : '');
  return renderSelectableCell(focus.entry.title, hint, active, width, theme, focus.entry.tone === 'danger' ? 'danger' : 'accent');
}

/**
 * 字段行：标签列宽度固定，值列在剩余宽度内贴右。
 *
 * 行宽拉到整屏后，若值紧跟标签，一眼看过去像停在页面中间；贴右后与动作行的提示、
 * inline 卡片的右列落在同一条右边线上，长值也只在值列预算内截断。
 */
function renderFieldCell(fact: SurfaceFact, active: boolean, width: number, theme: FooterTheme): string {
  const prefix = active ? ' ' : '  ';
  const rowWidth = Math.max(1, width - (active ? 1 : 0));
  const labelWidth = fieldLabelWidth(rowWidth);
  const valueWidth = Math.max(0, rowWidth - displayWidth(prefix) - labelWidth - FIELD_LABEL_GAP);
  const labelToken = fact.tone === 'warning' ? 'warning' : fact.readonly ? 'muted' : 'accent';
  const labelText = clampCellText(normalizeSingleLineText(fact.label), labelWidth);
  const label = tokenText(theme, active ? 'accentStrong' : labelToken, active ? ansi.bold(labelText) : labelText);
  const value = ansi.dim(padLeftVisibleText(clampCellText(normalizeSingleLineText(fact.value || '未设置'), valueWidth), valueWidth));
  const body = `${padVisibleText(`${prefix}${label}`, displayWidth(prefix) + labelWidth)}${' '.repeat(FIELD_LABEL_GAP)}${value}`;
  return renderFocusableCell(body, active, width, theme);
}

function fieldLabelWidth(rowWidth: number): number {
  return Math.min(FIELD_LABEL_MAX_WIDTH, Math.max(FIELD_LABEL_MIN_WIDTH, Math.floor(rowWidth * FIELD_LABEL_RATIO)));
}

/**
 * 编辑态：把缓冲画进值列并给出真实光标列。
 * 密钥缓冲只投影固定掩码，原文与长度都不交给布局；空缓冲显示占位说明而不是掩码。
 */
function projectEditingCell(surface: McpCommandSurface, focus: SurfaceFocusEntry, width: number, theme: FooterTheme): {cell: string; cursorColumn: number} {
  const prefix = ' ';
  const rowWidth = Math.max(1, width - 1);
  const labelWidth = fieldLabelWidth(rowWidth);
  const valueWidth = Math.max(0, rowWidth - displayWidth(prefix) - labelWidth - FIELD_LABEL_GAP);
  const masked = surface.editMasked === true;
  const buffer = normalizeSingleLineText(surface.editText ?? '');
  const placeholder = masked && buffer === '' ? '留空不改动' : '';
  const text = placeholder !== '' ? placeholder : masked ? (buffer === '' ? '' : '••••') : buffer;
  const window = projectEditWindow(text, placeholder !== '' ? 0 : splitEditorText(text).length, valueWidth);
  // 值与只读态一样贴右：输入时缓冲从右边线向左增长，光标始终在文本末尾。
  const leading = ' '.repeat(Math.max(0, valueWidth - displayWidth(window.text)));
  const labelText = focus.kind === 'fact' || focus.kind === 'toggle' ? focus.entry.label : focus.entry.title;
  const label = tokenText(theme, 'accentStrong', ansi.bold(clampCellText(normalizeSingleLineText(labelText), labelWidth)));
  const body = `${padVisibleText(`${prefix}${label}`, displayWidth(prefix) + labelWidth)}${' '.repeat(FIELD_LABEL_GAP)}${leading}${window.text}`;

  return {
    cell: renderFocusableCell(body, true, width, theme),
    // 焦点行在 body 之前还有一列焦点竖条，光标列必须把它算进去。
    cursorColumn: 1 + displayWidth(prefix) + labelWidth + FIELD_LABEL_GAP + leading.length + window.caretColumn
  };
}

/**
 * 单行编辑窗口：从光标向前保留尽量多的字符，超宽时丢弃开头并补省略号。
 * 光标列相对窗口起点，调用方再加上前缀、标签列与间隔即得到整行光标列。
 */
function projectEditWindow(text: string, caretIndex: number, width: number): {text: string; caretColumn: number} {
  const safeWidth = Math.max(0, Math.floor(width));

  if (safeWidth === 0) {
    return {text: '', caretColumn: 0};
  }

  const chars = splitEditorText(text);
  const caret = Math.min(Math.max(0, caretIndex), chars.length);
  let start = caret;
  let used = 0;

  // 循环里始终为「起始处被丢弃，需要补一个省略号」预留一列。
  while (start > 0) {
    const size = charWidth(chars[start - 1]);

    if (used + size + (start > 1 ? 1 : 0) > safeWidth) break;
    used += size;
    start -= 1;
  }

  const head = start > 0 ? '…' : '';
  const left = `${head}${chars.slice(start, caret).join('')}`;
  let tail = '';
  let remaining = safeWidth - displayWidth(left);

  for (const char of chars.slice(caret)) {
    const size = charWidth(char);

    if (size > remaining) {
      if (remaining > 0) tail += '…';
      break;
    }

    tail += char;
    remaining -= size;
  }

  return {text: `${left}${tail}`, caretColumn: displayWidth(left)};
}

function countServerRows(entries: readonly SurfaceFocusEntry[]): number {
  return entries.filter((focus) => focus.kind === 'item' && focus.entry.id.startsWith('server:')).length;
}

function divider(theme: FooterTheme): string {
  return ` ${tokenText(theme, 'frame', '│')} `;
}
