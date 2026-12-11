import * as ansi from '../../terminal/ansi';
import {sanitizeTerminalText} from '../../terminal/control-chars';
import {displayWidth, wrapTextToWidth} from '../layout';
import {activeBackground, renderFocusBar, tokenText, type FooterTheme} from '../colors';
import {clampPlainText, padVisibleText} from './text';
import {remainingRowsMarker} from './cells';
import {createSelectedWindowRows} from './window';
import {actionRow, bottom, boxWidth, contentWidth, dimHint, enablementText, kvRow, line, moreRow, renderDot, splitRow, top} from './config-panel-rows';
import {surfaceHint} from './surface-hints';
import {resolveSelectionIndex} from '../../types/command';

import type {MemoryCommandSurface, SurfaceContent, SurfaceFocusEntry} from '../../types/command';
import type {FooterLayout} from '../../types/render';

const MEMORY_MAX_VISIBLE = 8;

const MEMORY_DETAIL_MAX_LINES = 10;
const EDIT_CONTENT_COLUMN_OFFSET = 2;
export const MEMORY_PAGE_DETAIL_LABEL_ROWS = 1; // 页面详情层的 `正文` 标签行。

type BodyRenderResult = {
  rows: string[]; // 正文渲染行，已含边框列。
  cursorRow: number; // 真实光标在正文行中的相对行号。
  cursorColumn: number; // 真实光标列号。
  showCursor: boolean; // 当前状态是否需要展示终端光标。
};

type EditProjection = {
  lines: string[]; // 按逻辑换行拆分的编辑行。
  cursorRow: number; // 光标所在逻辑行。
  cursorColumn: number; // 光标在该行的可见列号。
};

/**
 * 渲染 memory 管理卡片；行语义与编辑草稿全部来自 command session，渲染层只做投影。
 * 外框、双列、动作行与开关圆点复用 /config、/mcp 的共享行原语，避免面板间视觉漂移。
 */
function renderMemorySurface(surface: MemoryCommandSurface, width: number, theme: FooterTheme): FooterLayout {
  const box = boxWidth(width);
  const body = renderBody(surface, box, theme);
  const lines = [
    top(box, ` ${surface.title} `, 'accentStrong', theme),
    line(box, '', theme),
    ...body.rows,
    ...(surface.error ? [line(box, ` ${tokenText(theme, 'danger', clampPlainText(surface.error, Math.max(1, contentWidth(box) - 2)))}`, theme)] : []),
    line(box, '', theme),
    line(box, dimHint(box, surfaceHint(surface)), theme),
    bottom(box, theme)
  ];

  return body.showCursor
    ? {lines, cursorRow: 2 + body.cursorRow, cursorColumn: body.cursorColumn, showCursor: true}
    : {lines, cursorRow: lines.length - 1, cursorColumn: 0, showCursor: false};
}

function renderBody(surface: MemoryCommandSurface, box: number, theme: FooterTheme): BodyRenderResult {
  if (surface.mode === 'edit' && surface.catalogForm) {
    return renderCatalogForm(surface.catalogForm, box, theme);
  }

  const rows: string[] = [];

  if (surface.detailContent !== undefined) {
    rows.push(...renderDetailContent(surface.detailContent, box, theme), line(box, '', theme));
  }

  rows.push(...renderRows(surface.content, surface.selectedId, box, theme));

  if (surface.mode !== 'edit') {
    return withoutCursor(rows);
  }

  const edit = renderEditBody(surface, box, theme);
  const editStart = rows.length + 1;
  rows.push(line(box, '', theme), ...edit.rows);

  return {
    rows,
    cursorRow: editStart + edit.cursorRow,
    cursorColumn: edit.cursorColumn,
    showCursor: true
  };
}

/** 详情正文按正文列宽折行并限高，保证尾部动作行始终可见。 */
function renderDetailContent(content: string, box: number, theme: FooterTheme): string[] {
  const lines = projectMemoryDetailRows(content, contentWidth(box));
  const visible = lines.slice(0, MEMORY_DETAIL_MAX_LINES);
  const rows = visible.map((text) => line(box, tokenText(theme, 'accent', text), theme));

  if (lines.length > MEMORY_DETAIL_MAX_LINES) {
    rows.push(line(box, ansi.dim(remainingRowsMarker(lines.length - MEMORY_DETAIL_MAX_LINES)), theme));
  }

  return rows;
}

/**
 * 详情正文按给定列宽折行：卡片与页面的行数投影、页面滚动上界都读这一份，
 * 否则同一段文本在两处会得到不同的行数。
 */
export function projectMemoryDetailRows(content: string, width: number): string[] {
  return wrapTextToWidth(sanitizeTerminalText(content), width);
}

/** 详情底部的焦点动作行数：页面正文窗口与页面合成共用同一份口径。 */
export function memoryDetailActionRows(surface: MemoryCommandSurface, bodyHeight: number): number {
  return Math.max(1, Math.min(surface.content.entries.length, Math.max(0, bodyHeight - MEMORY_PAGE_DETAIL_LABEL_ROWS)));
}

/** 页面详情正文的可见行数：先让出 `正文` 标签行与底部的焦点条目行。 */
export function memoryPageDetailWindowSize(surface: MemoryCommandSurface, bodyHeight: number): number {
  return Math.max(1, bodyHeight - MEMORY_PAGE_DETAIL_LABEL_ROWS - memoryDetailActionRows(surface, bodyHeight));
}

/**
 * 把内容集合铺成可见行：可聚焦顺序由 surfaceFocusEntries 统一给出，
 * 渲染层只决定每一类成员用哪种行原语——这正是 W4 的分工边界。
 */
function renderRows(content: SurfaceContent, selectedId: string, box: number, theme: FooterTheme): string[] {
  const entries = content.entries;
  const selectedIndex = resolveSelectionIndex(entries, (entry) => entry.entry.id, selectedId);
  const rendered: string[] = [];

  for (const windowRow of createSelectedWindowRows(entries, selectedIndex, MEMORY_MAX_VISIBLE)) {
    if (windowRow.kind === 'more') {
      rendered.push(moreRow(box, windowRow.direction, windowRow.count, theme));
      continue;
    }

    rendered.push(renderFocusEntry(windowRow.item, windowRow.index === selectedIndex, box, theme));
  }

  return rendered;
}

/** 只读事实走双列键值行；开关与条目共用状态圆点；动作不参与开关语义。 */
function renderFocusEntry(focus: SurfaceFocusEntry, active: boolean, box: number, theme: FooterTheme): string {
  if (focus.kind === 'fact') {
    return kvRow(box, focus.entry.label, focus.entry.value, active, theme);
  }

  if (focus.kind === 'toggle') {
    const dot = `${renderDot(focus.entry.status === 'enabled', theme)} `;
    return splitRow(box, `${dot}${focus.entry.label}`, enablementText(focus.entry.status === 'enabled'), active, theme);
  }

  if (focus.kind === 'item') {
    const dot = focus.entry.status ? `${renderDot(focus.entry.status === 'enabled', theme)} ` : '';
    return splitRow(box, `${dot}${focus.entry.title}`, focus.entry.detail || '', active, theme);
  }

  return actionRow(box, focus.entry.title, '', active, focus.entry.tone === 'danger', theme);
}

/**
 * catalog 表单以独立 composer 保存每个字段，光标落在当前字段的值区域。
 */
function renderCatalogForm(form: NonNullable<MemoryCommandSurface['catalogForm']>, box: number, theme: FooterTheme): BodyRenderResult {
  const inner = contentWidth(box);
  const rows: string[] = [];
  let cursorRow = 0;
  let cursorColumn = EDIT_CONTENT_COLUMN_OFFSET;
  const maxLabelWidth = Math.max(...form.fields.map((field) => displayWidth(field.label)), 1);
  const labelWidth = Math.min(maxLabelWidth + 2, Math.max(4, Math.floor(inner / 3)));
  const rowPrefixWidth = 2 + labelWidth + 3;
  const valueWidth = Math.max(1, inner - rowPrefixWidth);

  form.fields.forEach((field, index) => {
    const active = index === form.selectedIndex;
    const projected = projectInlineField(field.text, field.cursor, valueWidth);
    const marker = active ? renderFocusBar(theme) : ' ';
    const label = padVisibleText(clampPlainText(field.label, labelWidth), labelWidth);
    const value = padVisibleText(projected.text, valueWidth);
    const body = `${marker} ${tokenText(theme, active ? 'accentStrong' : 'muted', label)} │ ${value}`;
    rows.push(line(box, active ? activeBackground(theme, body) : body, theme));

    if (active) {
      cursorRow = index;
      // 外框和内边距占两列，rowPrefixWidth 包含 focus、标签和分隔符。
      cursorColumn = EDIT_CONTENT_COLUMN_OFFSET + rowPrefixWidth + projected.cursorColumn;
    }
  });

  return {rows, cursorRow, cursorColumn, showCursor: true};
}

/** 把多行字段压成单行窗口，并让真实终端光标始终落在可见值区域。 */
function projectInlineField(text: string, cursor: number, width: number): {text: string; cursorColumn: number} {
  const chars = Array.from(text).map((char) => char === '\n' ? ' ' : char);
  const cursorIndex = Math.min(Math.max(0, cursor), chars.length);
  let start = 0;

  // 光标前至少保留一列；发生左裁剪后还需为省略号预留一列。
  while (start < cursorIndex) {
    const leftMarkerWidth = start > 0 ? 1 : 0;
    const beforeCursorWidth = displayWidth(chars.slice(start, cursorIndex).join(''));
    if (leftMarkerWidth + beforeCursorWidth <= Math.max(0, width - 1)) {
      break;
    }
    start += 1;
  }

  const hasLeftOverflow = start > 0;
  const leftMarkerWidth = hasLeftOverflow ? 1 : 0;
  const availableContentWidth = Math.max(0, width - leftMarkerWidth);
  let end = cursorIndex;
  while (end < chars.length && displayWidth(chars.slice(start, end + 1).join('')) <= availableContentWidth) {
    end += 1;
  }

  const hasRightOverflow = end < chars.length;
  const visibleContentWidth = Math.max(0, availableContentWidth - (hasRightOverflow ? 1 : 0));
  while (end > cursorIndex && displayWidth(chars.slice(start, end).join('')) > visibleContentWidth) {
    end -= 1;
  }

  const leftMarker = hasLeftOverflow ? '…' : '';
  const rightMarker = hasRightOverflow ? '…' : '';

  return {
    text: `${leftMarker}${chars.slice(start, end).join('')}${rightMarker}`,
    cursorColumn: leftMarkerWidth + displayWidth(chars.slice(start, cursorIndex).join(''))
  };
}

/**
 * 渲染编辑区并返回真实终端光标位置；光标不写入文本，避免行尾输入时被假字符状态影响。
 */
function renderEditBody(surface: MemoryCommandSurface, box: number, theme: FooterTheme): BodyRenderResult {
  const inner = contentWidth(box);
  const projection = projectEditText(surface.editText || '', surface.editCursor || 0);
  const window = createCursorLineWindow(projection.lines, projection.cursorRow, MEMORY_MAX_VISIBLE);
  const rows = [line(box, tokenText(theme, 'accentStrong', ansi.bold('输入 memory')), theme)];

  if (window.start > 0) {
    rows.push(line(box, ansi.dim(`↑ ${window.start} 行`), theme));
  }

  for (const value of window.lines) {
    rows.push(line(box, clampPlainText(value, inner), theme));
  }

  return {
    rows,
    cursorRow: 1 + (window.start > 0 ? 1 : 0) + (projection.cursorRow - window.start),
    cursorColumn: EDIT_CONTENT_COLUMN_OFFSET + Math.min(projection.cursorColumn, Math.max(0, inner - 1)),
    showCursor: true
  };
}

/**
 * 从原始编辑文本投影逻辑行和光标行列；行列按终端可见宽度计算，供 footer 重绘后恢复真实光标。
 */
function projectEditText(text: string, cursor: number): EditProjection {
  const chars = Array.from(text);
  const index = Math.min(Math.max(0, cursor), chars.length);
  const lines = [''];
  let row = 0;
  let cursorRow = 0;
  let cursorColumn = 0;

  for (let offset = 0; offset <= chars.length; offset += 1) {
    if (offset === index) {
      cursorRow = row;
      cursorColumn = displayWidth(lines[row] || '');
    }

    if (offset === chars.length) {
      break;
    }

    const char = chars[offset];
    if (char === '\n') {
      row += 1;
      lines[row] = '';
      continue;
    }

    lines[row] += char;
  }

  return {lines, cursorRow, cursorColumn};
}

/**
 * 让编辑区窗口始终包含当前光标行；长内容优先把光标行放在可见窗口底部，保持输入连续性。
 */
function createCursorLineWindow(lines: string[], cursorRow: number, maxLines: number): {lines: string[]; start: number} {
  const limit = Math.max(1, maxLines);
  if (lines.length <= limit) {
    return {lines, start: 0};
  }

  const start = Math.min(Math.max(0, cursorRow - limit + 1), lines.length - limit);
  return {lines: lines.slice(start, start + limit), start};
}

function withoutCursor(rows: string[]): BodyRenderResult {
  return {rows, cursorRow: rows.length - 1, cursorColumn: 0, showCursor: false};
}

export {renderMemorySurface};
