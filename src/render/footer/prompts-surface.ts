/**
 * `/prompts` 的 inline 卡片呈现。
 *
 * 三层共用同一张卡片：列表（含末尾新增入口与空态）、表单（标签列 + 值列 + 动作行）、
 * 删除确认。字段行内编辑与正文多行编辑需要真实终端光标，因此这一层同时给出光标行与列。
 * 领域状态全部来自 `PromptsCommandSurface`，本层只决定窗口、列宽与行原语。
 */
import * as ansi from '../../terminal/ansi';
import { sanitizeTerminalText } from '../../terminal/control-chars';
import { wrapTextToWidth } from '../layout';
import { tokenText, type FooterTheme } from '../colors';
import {
  clampCellText,
  projectSingleLineEditor,
  renderFocusableCell,
  resolveCursorWindow,
  splitEditorText,
  splitLogicalRows
} from './cells';
import { bottom, boxWidth, contentWidth, line, top } from './config-panel-rows';
import { surfaceHint } from './surface-hints';
import { clampPlainText, padVisibleText } from './text';
import { createSelectedWindowRows } from './window';

import type { PromptsCommandDraft, PromptsCommandSurface } from '../../types/command';
import type { FooterLayout } from '../../types/render';

const LIST_MAX_VISIBLE = 8; // 列表一屏最多显示的行数，超出后按焦点窗口滚动。
const FIELD_LABEL_WIDTH = 14; // 表单标签列宽度；与行首缩进一起决定值列起点。
const CARD_PADDING = 2; // 卡片 `│ ` 边框占用的列数，所有行内偏移都从它算起。
const FOCUS_BAR_WIDTH = 1; // 焦点竖条宽度：可聚焦行在 active 时会多占一列。
const ROW_PREFIX = 2; // 行首留白，留给焦点竖条的位置。
const ACTIVE_ROW_PREFIX = 1; // 焦点行在竖条之后实际只有一列空格；光标列必须按这一列算。
const BODY_INDENT = 4; // 正文行的悬挂缩进。
const BODY_EDITOR_MAX_ROWS = 4; // inline 卡片里多行正文最多占用的行数。
const EMPTY_LABEL = '  还没有预设。';
const FIELD_LABELS = ['调用命令 *', '描述', '正文 *'];
const FIELD_PLACEHOLDERS = ['release-notes', '选填 · 用于补全', '输入要发送的正文…'];

type BodyRenderResult = {
  cursorColumn: number; // 真实光标的终端列。
  cursorRow: number; // 真实光标在卡片正文行中的相对行号。
  rows: string[]; // 卡片正文行，已含边框列。
  showCursor: boolean; // 当前层级是否需要展示终端光标。
};

type Caret = {
  column: number; // 光标所在终端列。
  row: number; // 光标所在正文行下标。
};

/**
 * 渲染预设管理面板。
 *
 * 只有表单层可能返回真实光标；列表与删除确认把光标停在末行，避免终端在面板内闪烁。
 */
function renderPromptsSurface(surface: PromptsCommandSurface, width: number, theme: FooterTheme): FooterLayout {
  const box = boxWidth(width);
  const inner = contentWidth(box);
  const body = renderBody(surface, inner, theme);
  // 字段级错误由各自字段行承载；这里只兜住「整次保存失败」这类没有字段归属的错误。
  const showGlobalError = surface.error !== undefined && surface.errorField === undefined;
  const lines = [
    top(box, ` ${surface.title} `, 'accentStrong', theme, createSuffix(surface)),
    line(box, '', theme),
    // 正文行是裸内容：边框与内宽补齐只在这里做一次，光标列因此只需要加上 2 列边框偏移。
    ...body.rows.map((row) => line(box, row, theme)),
    ...(showGlobalError ? [line(box, tokenText(theme, 'danger', clampCellText(surface.error ?? '', Math.max(1, inner - 1))), theme)] : []),
    // 错误与提示互斥：失败后不该继续显示上一次的成功反馈。
    ...(surface.notice && !surface.error ? [line(box, tokenText(theme, 'success', clampCellText(surface.notice, Math.max(1, inner - 1))), theme)] : []),
    line(box, ansi.dim(clampPlainText(surfaceHint(surface), Math.max(1, inner))), theme),
    bottom(box, theme)
  ];

  return body.showCursor
    ? {lines, cursorRow: 2 + body.cursorRow, cursorColumn: body.cursorColumn, showCursor: true}
    : {lines, cursorRow: lines.length - 1, cursorColumn: 0, showCursor: false};
}

/** 列表层在标题右侧给出条目数；其它层级没有可计数的事实。 */
function createSuffix(surface: PromptsCommandSurface): string {
  return surface.mode === 'list' ? `${surface.prompts.length} 条预设` : '';
}

function renderBody(surface: PromptsCommandSurface, inner: number, theme: FooterTheme): BodyRenderResult {
  if (surface.mode === 'edit') {
    return renderForm(surface, inner, theme);
  }

  if (surface.mode === 'deleteConfirm') {
    return {rows: renderDeleteConfirm(surface, inner, theme), cursorRow: 0, cursorColumn: 0, showCursor: false};
  }

  return {rows: renderList(surface, inner, theme), cursorRow: 0, cursorColumn: 0, showCursor: false};
}

/**
 * 列表层：每条预设一行，末尾常驻新增入口；空列表先给一行空态说明。
 *
 * 空态说明占一行预算，因此窗口容量相应减一，避免末行被卡片底部裁掉。
 */
function renderList(surface: PromptsCommandSurface, inner: number, theme: FooterTheme): string[] {
  const entries: Array<PromptsCommandSurface['prompts'][number] | null> = [...surface.prompts, null];
  const rows: string[] = [];
  const empty = surface.prompts.length === 0;
  const capacity = Math.max(1, LIST_MAX_VISIBLE - Number(empty));

  if (empty) {
    rows.push(tokenText(theme, 'muted', clampCellText(EMPTY_LABEL, inner)));
  }

  for (const windowRow of createSelectedWindowRows(entries, surface.selectedIndex, capacity)) {
    if (windowRow.kind === 'more') {
      const marker = `  ${windowRow.direction === 'up' ? '↑' : '↓'} ${windowRow.count} 更多`;
      rows.push(tokenText(theme, 'muted', clampCellText(marker, inner)));
      continue;
    }

    rows.push(renderListRow(windowRow.item, windowRow.index === surface.selectedIndex, inner, theme));
  }

  return rows;
}

function renderListRow(entry: PromptsCommandSurface['prompts'][number] | null, active: boolean, inner: number, theme: FooterTheme): string {
  // 预设文件允许手工编辑：说明文本可能混入 ESC/OSC，进入终端投影前一律剥掉。
  const description = entry?.description ? sanitizeTerminalText(entry.description) : '';
  const label = entry
    ? `/${entry.name}${description ? `  ${description}` : ''}`
    : '+ 新增预设';
  const bodyWidth = active ? inner - FOCUS_BAR_WIDTH : inner;
  const prefix = active ? ' ' : '  ';
  const text = clampCellText(label, Math.max(1, bodyWidth - ROW_PREFIX));
  const tone = entry ? (active ? 'accentStrong' : 'text') : 'accent';

  return renderFocusableCell(`${prefix}${tokenText(theme, tone, text)}`, active, inner, theme);
}

/**
 * 表单层：三个字段行 + 保存/删除动作行；字段行内编辑时给出真实光标。
 *
 * 正文只在编辑时展开为多行窗口；未编辑时按只读预览截断，避免撑高卡片。
 */
function renderForm(surface: PromptsCommandSurface, inner: number, theme: FooterTheme): BodyRenderResult {
  const draft = surface.draft;

  if (!draft) {
    return {rows: [], cursorRow: 0, cursorColumn: 0, showCursor: false};
  }

  const rows: string[] = [];
  let caret: Caret | undefined;
  const existing = surface.editingName !== undefined;

  for (let index = 0; index < FIELD_LABELS.length; index += 1) {
    const field = index === 0 ? 'name' : index === 1 ? 'description' : 'body';
    const active = draft.focusIndex === index;
    const editing = active && draft.editField === field;
    // 名称由校验保证是 kebab-case；描述与正文来自文件，投影前清除控制序列（保留换行）。
    const applied = index === 0 ? draft.name : index === 1 ? sanitizeTerminalText(draft.description) : sanitizeTerminalText(draft.body);

    if (index === 2) {
      rows.push(renderBodyLabelRow(active, inner, theme));
      const result = renderBodyFieldRows(draft, editing, applied, inner, rows.length, theme);
      rows.push(...result.rows);
      caret = result.caret ?? caret;
      continue;
    }

    const prefix = index === 0 ? '/' : '';
    const bodyWidth = active ? inner - FOCUS_BAR_WIDTH : inner;
    // 焦点行只有一列行首留白（竖条占掉另一列），值列宽度必须与光标公式同源。
    const valueWidth = Math.max(1, bodyWidth - (active ? ACTIVE_ROW_PREFIX : ROW_PREFIX) - FIELD_LABEL_WIDTH - prefix.length);
    const placeholder = !editing && applied === '';
    let value = applied;

    if (editing) {
      const projection = projectSingleLineEditor(draft.editText ?? '', draft.cursor, valueWidth);
      value = projection.text;
      caret = {row: rows.length, column: CARD_PADDING + FOCUS_BAR_WIDTH + ACTIVE_ROW_PREFIX + FIELD_LABEL_WIDTH + prefix.length + projection.cursorColumn};
    } else if (placeholder) {
      value = FIELD_PLACEHOLDERS[index];
    }

    rows.push(renderFieldRow(index, active, prefix, {
      placeholder,
      value,
      width: valueWidth
    }, inner, theme));

    if (active && surface.error && surface.errorField === field) {
      rows.push(tokenText(theme, 'danger', clampCellText(surface.error, Math.max(1, bodyWidth - ROW_PREFIX))));
    }
  }

  rows.push(renderActionRow(existing ? '保存更改' : '保存预设', draft.focusIndex === 3, inner, theme, 'success'));

  if (existing) {
    rows.push(renderActionRow('删除预设', draft.focusIndex === 4, inner, theme, 'danger'));
  }

  if (surface.error && surface.errorField === 'body') {
    // 正文错误出现在动作行上方：字段行内的错误行只服务于可聚焦的单行字段。
    rows.splice(rows.length - Number(existing) - 1, 0, tokenText(theme, 'danger', clampCellText(`  ${surface.error}`, inner)));
  }

  return caret
    ? {rows, cursorRow: caret.row, cursorColumn: caret.column, showCursor: true}
    : {rows, cursorRow: 0, cursorColumn: 0, showCursor: false};
}

/**
 * 单个字段行：标签定宽，值列在剩余宽度内按可见列裁剪。
 *
 * 占位文案使用弱化色，与真实取值区分；编辑中的字段用强调色，真实光标由调用方另行给出。
 */
function renderFieldRow(
  index: number,
  active: boolean,
  prefix: string,
  value: {placeholder: boolean; value: string; width: number},
  inner: number,
  theme: FooterTheme
): string {
  const label = padVisibleText(FIELD_LABELS[index], FIELD_LABEL_WIDTH);
  const tone = value.placeholder ? 'muted' : active ? 'accentStrong' : 'text';
  const body = `${active ? ' ' : '  '}${tokenText(theme, active ? 'accentStrong' : 'accent', label)}${tokenText(theme, tone, prefix)}${tokenText(theme, tone, clampCellText(value.value, value.width))}`;

  return renderFocusableCell(body, active, inner, theme);
}

/**
 * 正文字段：编辑中按逻辑行窗口展开并给出光标位置，未编辑时按只读预览截断。
 *
 * 光标行号直接从「本字段插入前的行数 + 提示行」推出，避免依赖窗口切片的下标。
 */
/** 正文的标签行：值列留空，正文内容从下一行起以悬挂缩进铺开。 */
function renderBodyLabelRow(active: boolean, inner: number, theme: FooterTheme): string {
  const body = `${active ? ' ' : '  '}${tokenText(theme, active ? 'accentStrong' : 'accent', padVisibleText(FIELD_LABELS[2], FIELD_LABEL_WIDTH))}`;

  return renderFocusableCell(body, active, inner, theme);
}

function renderBodyFieldRows(
  draft: PromptsCommandDraft,
  editing: boolean,
  applied: string,
  inner: number,
  rowStart: number,
  theme: FooterTheme
): {caret?: Caret; rows: string[]} {
  const textWidth = Math.max(1, inner - BODY_INDENT);

  if (!editing) {
    const lines = applied === ''
      ? [ansi.dim(clampCellText(FIELD_PLACEHOLDERS[2], textWidth))]
      : wrapTextToWidth(applied, textWidth).slice(0, BODY_EDITOR_MAX_ROWS).map((text) => clampCellText(text, textWidth));

    return {rows: lines.map((text) => `${' '.repeat(BODY_INDENT)}${text}`)};
  }

  const wrapWidth = Math.max(1, inner - BODY_INDENT - 1);
  const projection = splitLogicalRows(splitEditorText(draft.editText ?? ''), draft.cursor, wrapWidth);
  const {start, visibleCount, showUpHint} = resolveCursorWindow(projection.rows.length, projection.cursorRow, BODY_EDITOR_MAX_ROWS);
  const rows: string[] = [];

  if (showUpHint) {
    rows.push(ansi.dim(`    ↑ ${start} 行`));
  }

  for (const row of projection.rows.slice(start, start + visibleCount)) {
    rows.push(`${' '.repeat(BODY_INDENT)}${tokenText(theme, 'accentStrong', row.text)}`);
  }

  return {
    rows,
    caret: {
      row: rowStart + Number(showUpHint) + (projection.cursorRow - start),
      column: CARD_PADDING + BODY_INDENT + Math.min(projection.cursorColumn, wrapWidth)
    }
  };
}

/** 动作行：焦点用竖条与底色标记，危险动作用危险语气但焦点态保持中性。 */
function renderActionRow(label: string, active: boolean, inner: number, theme: FooterTheme, tone: 'danger' | 'success'): string {
  const bodyWidth = active ? inner - FOCUS_BAR_WIDTH : inner;
  const text = clampCellText(label, Math.max(1, bodyWidth - ROW_PREFIX));
  const color = active && tone !== 'danger' ? 'accentStrong' : tone;

  return renderFocusableCell(`${active ? ' ' : '  '}${tokenText(theme, color, text)}`, active, inner, theme);
}

/**
 * 删除确认层：说明段 + 取消/确认两个可聚焦选项，默认焦点在取消。
 *
 * 目标名称取自 `editingName`，因此删除中的条目身份不依赖列表下标。
 */
function renderDeleteConfirm(surface: PromptsCommandSurface, inner: number, theme: FooterTheme): string[] {
  const name = surface.editingName ?? '';
  const rows = wrapTextToWidth(`删除后将无法再通过 /${name} 调用此预设。`, Math.max(1, inner - ROW_PREFIX))
    .map((text) => tokenText(theme, 'muted', `${' '.repeat(ROW_PREFIX)}${clampCellText(text, Math.max(1, inner - ROW_PREFIX))}`));

  rows.push(
    '',
    renderChoiceRow('取消', surface.confirmIndex === 0, inner, theme, 'text'),
    renderChoiceRow('确认删除', surface.confirmIndex === 1, inner, theme, 'danger')
  );

  return rows;
}

function renderChoiceRow(label: string, active: boolean, inner: number, theme: FooterTheme, tone: 'danger' | 'text'): string {
  const bodyWidth = active ? inner - FOCUS_BAR_WIDTH : inner;
  const text = clampCellText(label, Math.max(1, bodyWidth - ROW_PREFIX));
  const color = active && tone !== 'danger' ? 'accentStrong' : tone;

  return renderFocusableCell(`${active ? ' ' : '  '}${tokenText(theme, color, text)}`, active, inner, theme);
}

export {
  FIELD_LABELS,
  LIST_MAX_VISIBLE,
  renderPromptsSurface
};
