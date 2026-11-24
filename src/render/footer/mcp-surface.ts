import * as ansi from '../../terminal/ansi';
import {displayWidth, safeRenderWidth} from '../layout';
import {activeBackground, renderFocusBar, resolveFooterTheme, tokenText, type FooterTheme} from '../colors';
import {clampPlainText, padVisibleText} from './text';
import {constrainLayoutTail, createSelectedWindowRows} from './window';
import {actionRow, bottom, contentWidth, dimHint, editingText, enablementText, line, moreRow, renderDot, top} from './config-panel-rows';
import {surfaceHint} from './surface-hints';
import {resolveSelectionIndex} from '../../types/command';

import type {McpCommandSurface, SurfaceFocusEntry} from '../../types/command';
import type {FooterLayout} from '../../types/render';

const MCP_SURFACE_MIN_WIDTH = 44;
const MCP_SURFACE_MAX_WIDTH = 84;
const MCP_MAX_VISIBLE = 8;

/** 确认视图的「当前选择」提示由选中态派生，handler 不把选中状态写进内容。 */
const CONFIRM_VIEWS: ReadonlySet<McpCommandSurface['view']> = new Set(['discardConfirm', 'deleteConfirm']);
const CONFIRM_SELECTION_HINT = '← 当前选择';

/**
 * 渲染 /mcp 面板：与 /config 共用同一套边框、双列与选中态行原语，
 * 状态由 command handler 的行投影提供，渲染层不判断视图语义之外的业务。
 */
function renderMcpSurface(commandSurface: McpCommandSurface, width: number, theme: FooterTheme = resolveFooterTheme(undefined), maxLines?: number): FooterLayout {
  const boxWidth = calculateMcpBoxWidth(width);
  const right = commandSurface.dirty ? '未保存' : '';
  const lines = [
    top(boxWidth, ` ${commandSurface.title} `, 'accentStrong', theme, right),
    line(boxWidth, '', theme)
  ];

  const entries = commandSurface.content.entries;

  if (entries.length === 0) {
    for (const text of commandSurface.emptyLines || ['当前没有配置 MCP server。']) {
      lines.push(line(boxWidth, `  ${ansi.dim(clampPlainText(text, Math.max(1, contentWidth(boxWidth) - 2)))}`, theme));
    }
  } else {
    const selectedIndex = resolveSelectionIndex(entries, (focus) => focus.entry.id, commandSurface.selectedId);
    const visibleRows = createSelectedWindowRows(entries, selectedIndex, MCP_MAX_VISIBLE);

    for (const entry of visibleRows) {
      if (entry.kind === 'more') {
        lines.push(moreRow(boxWidth, entry.direction, entry.count, theme));
        continue;
      }

      lines.push(...renderEntry(entry.item, entry.index === selectedIndex, boxWidth, theme, commandSurface));
    }
  }

  if (commandSurface.feedback) {
    lines.push(line(boxWidth, `  ${tokenText(theme, 'success', clampPlainText(commandSurface.feedback, Math.max(1, contentWidth(boxWidth) - 2)))}`, theme));
  }

  if (commandSurface.error) {
    lines.push(line(boxWidth, `  ${tokenText(theme, 'warning', clampPlainText(commandSurface.error, Math.max(1, contentWidth(boxWidth) - 2)))}`, theme));
  }

  lines.push(line(boxWidth, '', theme));
  lines.push(line(boxWidth, ` ${dimHint(boxWidth, surfaceHint(commandSurface))}`, theme));
  lines.push(bottom(boxWidth, theme));

  return constrainLayoutTail({
    lines,
    cursorRow: Math.max(0, lines.length - 1),
    cursorColumn: 0,
    showCursor: false
  }, maxLines);
}

/**
 * 单条目渲染。
 * 动作走动作行；事实、开关与条目走双列行，其中事实的 note 追加一行缩进备注，
 * 正在内联编辑的事实把右列换成编辑缓冲（掩码与块光标由这里决定，不由 handler 描述）。
 */
function renderEntry(focus: SurfaceFocusEntry, active: boolean, width: number, theme: FooterTheme, surface: McpCommandSurface): string[] {
  if (focus.kind === 'toggle') {
    const dot = renderDot(focus.entry.status === 'enabled', theme);
    return [splitLikeRow(width, `${dot} ${focus.entry.label}`, enablementText(focus.entry.status === 'enabled'), active, theme)];
  }

  if (focus.kind === 'item') {
    const dot = focus.entry.status ? `${renderDot(focus.entry.status === 'enabled', theme)} ` : '';
    const rendered = splitLikeRow(width, `${dot}${focus.entry.title}`, focus.entry.detail || '', active, theme);
    return focus.entry.note ? [rendered, noteLine(width, focus.entry.note, theme)] : [rendered];
  }

  if (focus.kind === 'fact') {
    const editing = surface.editingId === focus.entry.id;
    const right = editing ? editingText(surface.editText || '', surface.editMasked === true) : focus.entry.value;
    const rendered = splitLikeRow(width, focus.entry.label, right, active, theme);
    return focus.entry.note ? [rendered, noteLine(width, focus.entry.note, theme)] : [rendered];
  }

  const detail = focus.entry.detail ?? (active && CONFIRM_VIEWS.has(surface.view) ? CONFIRM_SELECTION_HINT : '');
  return [actionRow(width, focus.entry.title, detail, active, focus.entry.tone === 'danger', theme)];
}

/** 缩进备注行：条目的次级说明保持弱化，不占主列。 */
function noteLine(width: number, note: string, theme: FooterTheme): string {
  return line(width, `    ${ansi.dim(clampPlainText(note, Math.max(1, contentWidth(width) - 4)))}`, theme);
}

/** 复刻双列布局公式，供本文件内部使用（rows.ts 的 kvRow 会把空值替换为"未设置"）。 */
function splitLikeRow(width: number, leftText: string, rightText: string, active: boolean, theme: FooterTheme): string {
  const inner = contentWidth(width);
  const bodyWidth = Math.max(0, inner - (active ? 1 : 0));
  const prefix = active ? ' ' : '  ';
  const leftNaturalWidth = Math.min(displayWidth(prefix) + displayWidth(leftText), bodyWidth);
  const columnGap = Math.min(2, Math.max(0, bodyWidth - leftNaturalWidth));
  const rightWidth = Math.min(displayWidth(rightText), Math.max(0, bodyWidth - leftNaturalWidth - columnGap));
  const leftWidth = Math.max(0, bodyWidth - rightWidth);
  const visibleLeftText = clampPlainText(leftText, Math.max(0, leftWidth - displayWidth(prefix)) + 1);
  const left = `${prefix}${tokenText(theme, active ? 'accentStrong' : 'accent', active ? ansi.bold(visibleLeftText) : visibleLeftText)}`;
  const right = tokenText(theme, active ? 'accentStrong' : 'accent', clampPlainText(rightText, rightWidth + 1));
  const body = `${padVisibleText(left, leftWidth)}${padVisibleText(right, rightWidth)}`;

  return line(width, active ? `${renderFocusBar(theme)}${activeBackground(theme, padVisibleText(body, bodyWidth))}` : body, theme);
}

function calculateMcpBoxWidth(width: number): number {
  const safeWidth = safeRenderWidth(width);
  const targetWidth = Math.max(MCP_SURFACE_MIN_WIDTH, Math.min(MCP_SURFACE_MAX_WIDTH, safeWidth - 4));
  return Math.max(1, Math.min(safeWidth, targetWidth));
}

export {
  calculateMcpBoxWidth,
  renderMcpSurface
};
