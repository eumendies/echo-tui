/**
 * `/prompts` 的整屏页面呈现（fullscreen 后端）。
 *
 * 外壳：标题（右对齐条目数）、规则、副标题、空行、栏头（列表层）、主体、下规则、
 * 状态行与末行键位提示。列表层在宽终端分左右两栏（列表 + 焦点预设的正文预览），
 * 窄终端退回单栏并把预览压到列表下方；表单层用定宽标签列与真实终端光标。
 *
 * 领域状态全部来自 `PromptsCommandSurface`，本层只决定窗口、列宽、栏头与光标位置。
 */
import * as ansi from '../../terminal/ansi';
import { sanitizeTerminalText } from '../../terminal/control-chars';
import { resolveFooterTheme, tokenText } from '../../render/colors';
import {
  clampCellText,
  projectSingleLineEditor,
  renderFocusableCell,
  resolveCursorWindow,
  splitEditorText,
  splitLogicalRows
} from '../../render/footer/cells';
import { calculatePageColumns, isPageTooSmall, resolvePageMasterColumns } from '../../render/footer/page-columns';
import { surfaceHint } from '../../render/footer/surface-hints';
import { clampPlainText, padVisibleText } from '../../render/footer/text';
import { clampIndex, createSelectedWindowRows } from '../../render/footer/window';
import { safeRenderWidth, wrapTextToWidth } from '../../render/layout';
import {
  clipPreviewRows,
  createPageLayout,
  pageAlignRow,
  pageHeading,
  pageJoinColumns,
  renderPageTitle,
  resolveStackedListLayout,
  ROW_TITLE,
  ROW_RULE_TOP,
  rowHints,
  rowRuleBottom
} from './page';

import type { CommandPromptEntry, PromptsCommandDraft, PromptsCommandSurface } from '../../types/command';
import type { FooterLayout } from '../../types/render';
import type { FooterTheme } from '../../render/colors';
import type { PageSurfaceRenderOptions } from './page';

const ROW_SUBTITLE = 2; // 标题规则下的副标题行。
const ROW_HEADS = 4; // 列表层的双栏栏头。
const PAGE_CHROME_ROWS = 7; // 标题、规则、副标题、空行、下规则、状态行与提示行。
const LIST_CHROME_ROWS = 9; // 列表层多出栏头与栏头下的空行。
const FIELD_LABEL_WIDTH = 14; // 表单标签列宽度：与 inline 卡片保持同一视觉口径。
const ROW_PREFIX = 2; // 行首留白，留给焦点竖条。
const ACTIVE_ROW_PREFIX = 1; // 焦点行在竖条之后实际只有一列空格；光标列必须按这一列算。
const FOCUS_BAR_WIDTH = 1; // 焦点竖条宽度。
const BODY_INDENT = 4; // 正文行的悬挂缩进。
const FIELD_LABELS = ['调用命令 *', '描述', '正文 *'];
const FIELD_PLACEHOLDERS = ['release-notes', '选填 · 用于补全', '输入要发送的正文…'];
const NEW_ENTRY_HINT = '新增后可通过自定义命令发送正文。';
const EMPTY_LABEL = '还没有预设。';

type BodyOptions = {
  capacity: number; // 主体可用行数。
  columns?: {leftWidth: number; rightWidth: number}; // 列表层的分栏几何；缺省表示单栏。
  theme: FooterTheme;
  width: number; // 去掉页边距后的正文宽度。
};

type PageBody = {
  caret?: {column: number; row: number}; // 真实光标相对正文左边缘的位置。
  rows: string[]; // 已着色、未加页边距的正文行。
};

/** 页面主体高度：终端行数减去页面固定外壳行数；列表层多让出栏头与空行两行。 */
function promptsPageBodyHeight(surface: PromptsCommandSurface, rows: number): number {
  const chromeRows = surface.mode === 'list' ? LIST_CHROME_ROWS : PAGE_CHROME_ROWS;
  return Math.max(1, Math.floor(rows) - chromeRows);
}

/** 渲染预设管理页面。 */
function renderPromptsPage(surface: PromptsCommandSurface, options: PageSurfaceRenderOptions): FooterLayout {
  const theme = resolveFooterTheme(options.theme);
  const rows = Math.max(1, options.rows);
  const lines = Array.from({length: rows}, () => '');

  if (isPageTooSmall(options.width, rows)) {
    lines[0] = clampPlainText('Resize terminal · Esc', Math.max(1, safeRenderWidth(options.width)));
    return createPageLayout(lines);
  }

  const {margin, contentWidth} = calculatePageColumns(options.width);
  const indent = ' '.repeat(margin);
  const capacity = promptsPageBodyHeight(surface, rows);
  const statusRow = rowRuleBottom(rows);
  const ruleRow = statusRow - 1;
  const bodyBottom = ruleRow - 1;
  const bodyTop = bodyBottom - capacity + 1;
  const columns = surface.mode === 'list' ? resolvePageMasterColumns(contentWidth) : undefined;

  lines[ROW_TITLE] = indent + renderPageTitle(theme, contentWidth, surface.title, createSuffix(surface));
  lines[ROW_RULE_TOP] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  lines[ROW_SUBTITLE] = indent + tokenText(theme, 'muted', clampPlainText(createSubtitle(surface), contentWidth));
  lines[ruleRow] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  lines[statusRow] = indent + createStatusLine(surface, contentWidth, theme);
  lines[rowHints(rows)] = indent + createHintLine(surface, contentWidth, theme);

  if (surface.mode === 'list' && columns) {
    lines[ROW_HEADS] = indent + pageAlignRow(
      pageHeading(theme, '预设列表', true, columns.leftWidth),
      pageHeading(theme, '正文预览', false, columns.rightWidth),
      contentWidth
    );
  }

  const body = projectBody(surface, {capacity, ...(columns ? {columns} : {}), theme, width: contentWidth});

  for (let index = 0; index < body.rows.length; index += 1) {
    lines[bodyTop + index] = indent + body.rows[index];
  }

  // 页面渲染器自己给出光标：createPageLayout 只接受额外区域，光标必须在调用点构造。
  return body.caret
    ? {lines, cursorRow: bodyTop + body.caret.row, cursorColumn: margin + body.caret.column, showCursor: true}
    : createPageLayout(lines);
}

/** 列表层在标题右侧给出条目数；其它层级没有可计数的事实。 */
function createSuffix(surface: PromptsCommandSurface): string {
  return surface.mode === 'list' ? `${surface.prompts.length} 条预设` : '';
}

/** 副标题说明当前层级在做什么，不重复标题已经给出的信息。 */
function createSubtitle(surface: PromptsCommandSurface): string {
  if (surface.mode === 'list') {
    return '预设正文会作为一条普通用户消息发送';
  }

  if (surface.mode === 'deleteConfirm') {
    return '删除立即写入预设文件';
  }

  return surface.editingName === undefined
    ? '新建预设 · 保存后可在 / 补全中搜到'
    : `编辑 /${surface.editingName} · 改名后旧命令不再可用`;
}

/** 状态行只表达一件事：优先错误，其次成功反馈，都没有时留白。 */
function createStatusLine(surface: PromptsCommandSurface, width: number, theme: FooterTheme): string {
  // 字段级错误在主体里紧跟出错字段显示，状态行只兜没有字段归属的失败。
  if (surface.error && surface.errorField === undefined) {
    return tokenText(theme, 'danger', clampPlainText(surface.error, Math.max(1, width - 1)));
  }

  if (surface.notice && !surface.error) {
    return tokenText(theme, 'success', clampPlainText(surface.notice, Math.max(1, width - 1)));
  }

  return '';
}

/** 键位提示来自统一来源，本层只负责按宽度降级与着色。 */
function createHintLine(surface: PromptsCommandSurface, width: number, theme: FooterTheme): string {
  return tokenText(theme, 'muted', clampPlainText(surfaceHint(surface, {width}), Math.max(1, width - 1)));
}

function projectBody(surface: PromptsCommandSurface, options: BodyOptions): PageBody {
  if (surface.mode === 'edit') {
    return renderFormBody(surface, options);
  }

  if (surface.mode === 'deleteConfirm') {
    return {rows: renderDeleteBody(surface, options.width, options.theme)};
  }

  return {rows: renderListBody(surface, options)};
}

/**
 * 列表层：分栏时左栏列表右栏预览；单栏时列表在上、预览压到下方。
 *
 * 焦点落在新增入口时右栏只给一条提示，不沿用上一条预设的正文。
 */
function renderListBody(surface: PromptsCommandSurface, options: BodyOptions): string[] {
  const {capacity, columns, theme, width} = options;
  const entries: Array<CommandPromptEntry | null> = [...surface.prompts, null];
  const selected = clampIndex(surface.selectedIndex, entries.length);
  const split = columns !== undefined;
  const layout = resolveStackedListLayout(entries.length, selected, capacity, split, true);
  // 空列表先给一行空态说明，并从列表容量里扣掉这一行。
  const empty = surface.prompts.length === 0;
  const listCapacity = Math.max(1, layout.capacity - Number(empty));
  const rows = createSelectedWindowRows(entries, selected, listCapacity).map((windowRow) => {
    if (windowRow.kind === 'more') {
      const columnWidth = split ? columns.leftWidth : width;
      const marker = `  ${windowRow.direction === 'up' ? '↑' : '↓'} ${windowRow.count} 更多`;
      return tokenText(theme, 'muted', clampCellText(marker, columnWidth));
    }

    const columnWidth = split ? columns.leftWidth : width;
    return renderEntryRow(windowRow.item, windowRow.index === selected, columnWidth, theme);
  });

  if (empty) {
    rows.unshift(tokenText(theme, 'muted', clampCellText(`  ${EMPTY_LABEL}`, split ? columns.leftWidth : width)));
  }

  if (!split) {
    if (layout.previewRows === 0) {
      return rows;
    }

    const preview = renderPreviewColumn(entries[selected], width, Math.max(1, layout.previewRows - 1), theme);
    return rows.concat('', pageHeading(theme, '正文预览', false, width), ...preview);
  }

  const preview = renderPreviewColumn(entries[selected], columns.rightWidth, capacity, theme);
  const count = Math.max(layout.capacity, preview.length);
  const joined: string[] = [];

  for (let index = 0; index < count; index += 1) {
    joined.push(pageJoinColumns(rows[index] ?? '', preview[index] ?? '', columns.leftWidth, columns.rightWidth, theme));
  }

  return joined;
}

function renderEntryRow(entry: CommandPromptEntry | null, active: boolean, width: number, theme: FooterTheme): string {
  // 预设文件允许手工编辑：说明文本可能混入 ESC/OSC，进入终端投影前一律剥掉。
  const description = entry?.description ? sanitizeTerminalText(entry.description) : '';
  const label = entry
    ? `/${entry.name}${description ? `  ${description}` : ''}`
    : '+ 新增预设';
  const bodyWidth = active ? width - FOCUS_BAR_WIDTH : width;
  const tone = entry ? (active ? 'accentStrong' : 'text') : 'accent';
  const text = clampCellText(label, Math.max(1, bodyWidth - ROW_PREFIX));

  return renderFocusableCell(`${active ? ' ' : '  '}${tokenText(theme, tone, text)}`, active, width, theme);
}

/**
 * 右栏预览：名称一行、空行、按右栏宽度折行的正文。
 *
 * 新增入口没有正文，只给一条说明；预览溢出时末行换成剩余行数。
 */
function renderPreviewColumn(entry: CommandPromptEntry | null, width: number, budget: number, theme: FooterTheme): string[] {
  if (!entry) {
    return [tokenText(theme, 'muted', clampCellText(`  ${NEW_ENTRY_HINT}`, width))];
  }

  const rows = wrapTextToWidth(sanitizeTerminalText(entry.body), Math.max(1, width - 2))
    .map((text) => ({text, token: 'text' as const, bold: false}));

  return [
    tokenText(theme, 'accentStrong', clampCellText(`  /${entry.name}`, width)),
    '',
    ...clipPreviewRows(rows, width, Math.max(0, budget - 2), theme)
  ];
}

/**
 * 表单层：字段行按顺序铺开，动作行贴在主体底部。
 *
 * 正文编辑窗口吃掉剩余行数，因此字段越多、错误越多时正文越矮，但动作行始终可达。
 */
function renderFormBody(surface: PromptsCommandSurface, options: BodyOptions): PageBody {
  const draft = surface.draft;

  if (!draft) {
    return {rows: []};
  }

  const {capacity, theme, width} = options;
  const existing = surface.editingName !== undefined;
  const actionRows = existing ? 2 : 1;
  const rows: string[] = [];
  let caret: {column: number; row: number} | undefined;

  for (let index = 0; index < 2; index += 1) {
    const field = index === 0 ? 'name' : 'description';
    const active = draft.focusIndex === index;
    const editing = active && draft.editField === field;
    const prefix = index === 0 ? '/' : '';
    const bodyWidth = active ? width - FOCUS_BAR_WIDTH : width;
    // 焦点行只有一列行首留白（竖条占掉另一列），值列宽度必须与光标公式同源。
    const valueWidth = Math.max(1, bodyWidth - (active ? ACTIVE_ROW_PREFIX : ROW_PREFIX) - FIELD_LABEL_WIDTH - prefix.length);
    const applied = index === 0 ? draft.name : sanitizeTerminalText(draft.description);
    const placeholder = !editing && applied === '';
    let value = applied;

    if (editing) {
      const projection = projectSingleLineEditor(draft.editText ?? '', draft.cursor, valueWidth);
      value = projection.text;
      caret = {row: rows.length, column: FOCUS_BAR_WIDTH + ACTIVE_ROW_PREFIX + FIELD_LABEL_WIDTH + prefix.length + projection.cursorColumn};
    } else if (placeholder) {
      value = FIELD_PLACEHOLDERS[index];
    }

    rows.push(renderFormFieldRow({
      active,
      label: FIELD_LABELS[index],
      placeholder,
      prefix,
      value,
      width,
      valueWidth
    }, theme));

    if (active && surface.error && surface.errorField === field) {
      rows.push(tokenText(theme, 'danger', clampCellText(`  ${surface.error}`, width)));
    }
  }

  const bodyActive = draft.focusIndex === 2;
  const bodyEditing = bodyActive && draft.editField === 'body';
  rows.push(renderFormFieldRow({
    active: bodyActive,
    label: FIELD_LABELS[2],
    placeholder: false,
    prefix: '',
    value: '',
    valueWidth: 1,
    width
  }, theme));
  const bodyBudget = Math.max(1, capacity - actionRows - rows.length - 1);
  const bodyResult = renderFormBodyField(draft, bodyEditing, rows.length, bodyBudget, width, theme);
  rows.push(...bodyResult.rows);
  caret = bodyResult.caret ?? caret;

  if (surface.error && surface.errorField === 'body') {
    rows.push(tokenText(theme, 'danger', clampCellText(`  ${surface.error}`, width)));
  }

  // 动作行贴底：字段与错误之后用空行补齐，避免动作行跟着正文长度上下浮动。
  const target = Math.max(rows.length, capacity - actionRows);

  while (rows.length < target) {
    rows.push('');
  }

  rows.push(renderFormActionRow(existing ? '保存更改' : '保存预设', draft.focusIndex === 3, width, theme, 'success'));

  if (existing) {
    rows.push(renderFormActionRow('删除预设', draft.focusIndex === 4, width, theme, 'danger'));
  }

  return {rows, ...(caret ? {caret} : {})};
}

type FormFieldRow = {
  active: boolean; // 当前焦点是否停在该字段。
  label: string; // 已按定宽补齐的标签文本。
  placeholder: boolean; // 值是否为占位文案。
  prefix: string; // 名称字段的 `/` 前缀。
  value: string; // 已按可见宽度投影的值。
  valueWidth: number; // 值列可用列宽。
  width: number; // 行宽。
};

function renderFormFieldRow(field: FormFieldRow, theme: FooterTheme): string {
  const tone = field.placeholder ? 'muted' : field.active ? 'accentStrong' : 'text';
  const body = `${field.active ? ' ' : '  '}${tokenText(theme, field.active ? 'accentStrong' : 'accent', padVisibleText(field.label, FIELD_LABEL_WIDTH))}${tokenText(theme, tone, field.prefix)}${tokenText(theme, tone, clampCellText(field.value, field.valueWidth))}`;

  return renderFocusableCell(body, field.active, field.width, theme);
}

/**
 * 正文字段：编辑中按逻辑行窗口展开并给出光标行，未编辑时按宽度折行预览。
 *
 * 预览高度由调用方预算决定；超出时末行换成剩余行数，避免静默截断。
 */
function renderFormBodyField(
  draft: PromptsCommandDraft,
  editing: boolean,
  rowStart: number,
  budget: number,
  width: number,
  theme: FooterTheme
): {caret?: {column: number; row: number}; rows: string[]} {
  const textWidth = Math.max(1, width - BODY_INDENT);

  if (!editing) {
    const body = sanitizeTerminalText(draft.body);
    const source = body === '' ? FIELD_PLACEHOLDERS[2] : body;
    const lines = body === '' ? [source] : wrapTextToWidth(source, textWidth);
    const visible = lines.slice(0, Math.max(1, budget));
    const rows = visible.map((text) => `${' '.repeat(BODY_INDENT)}${clampCellText(text, textWidth)}`);

    if (lines.length > visible.length) {
      rows[rows.length - 1] = ansi.dim(`${' '.repeat(BODY_INDENT)}${clampCellText(`… 还有 ${lines.length - visible.length} 行`, textWidth)}`);
    }

    return {rows};
  }

  const wrapWidth = Math.max(1, width - BODY_INDENT - 1);
  const projection = splitLogicalRows(splitEditorText(draft.editText ?? ''), draft.cursor, wrapWidth);
  const {start, visibleCount, showUpHint} = resolveCursorWindow(projection.rows.length, projection.cursorRow, Math.max(1, budget));
  const rows: string[] = [];

  if (showUpHint) {
    rows.push(ansi.dim(`${' '.repeat(BODY_INDENT)}↑ ${start} 行`));
  }

  for (const row of projection.rows.slice(start, start + visibleCount)) {
    rows.push(`${' '.repeat(BODY_INDENT)}${tokenText(theme, 'accentStrong', row.text)}`);
  }

  return {
    rows,
    caret: {
      row: rowStart + Number(showUpHint) + (projection.cursorRow - start),
      column: BODY_INDENT + Math.min(projection.cursorColumn, wrapWidth)
    }
  };
}

function renderFormActionRow(label: string, active: boolean, width: number, theme: FooterTheme, tone: 'danger' | 'success'): string {
  const bodyWidth = active ? width - FOCUS_BAR_WIDTH : width;
  const color = active && tone !== 'danger' ? 'accentStrong' : tone;

  return renderFocusableCell(
    `${active ? ' ' : '  '}${tokenText(theme, color, clampCellText(label, Math.max(1, bodyWidth - ROW_PREFIX)))}`,
    active,
    width,
    theme
  );
}

/** 删除确认层：说明段 + 空行 + 取消/确认两个可聚焦选项，默认焦点在取消。 */
function renderDeleteBody(surface: PromptsCommandSurface, width: number, theme: FooterTheme): string[] {
  const name = surface.editingName ?? '';
  const textWidth = Math.max(1, width - ROW_PREFIX);
  const rows = wrapTextToWidth(`删除后将无法再通过 /${name} 调用此预设。`, textWidth)
    .map((text) => tokenText(theme, 'muted', `${' '.repeat(ROW_PREFIX)}${clampCellText(text, textWidth)}`));

  rows.push(
    '',
    renderConfirmRow('取消', surface.confirmIndex === 0, width, theme, 'text'),
    renderConfirmRow('确认删除', surface.confirmIndex === 1, width, theme, 'danger')
  );

  return rows;
}

function renderConfirmRow(label: string, active: boolean, width: number, theme: FooterTheme, tone: 'danger' | 'text'): string {
  const bodyWidth = active ? width - FOCUS_BAR_WIDTH : width;
  const color = active && tone !== 'danger' ? 'accentStrong' : tone;

  return renderFocusableCell(
    `${active ? ' ' : '  '}${tokenText(theme, color, clampCellText(label, Math.max(1, bodyWidth - ROW_PREFIX)))}`,
    active,
    width,
    theme
  );
}

export {
  promptsPageBodyHeight,
  renderPromptsPage
};
