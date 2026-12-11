import * as ansi from '../../terminal/ansi';
import {displayWidth, safeRenderWidth, splitGraphemes} from '../layout';
import {activeBackground, renderFocusBar, resolveFooterTheme, tokenText, type FooterTheme} from '../colors';
import {wrapTextToWidth} from '../layout';
import {normalizeBlockText} from './cells';
import {clampPlainText, padVisibleText} from './text';
import {clampIndex, createSelectedWindowRows} from './window';
import {surfaceHint} from './surface-hints';

import type {HooksCommandSurface} from '../../types/command';
import type {LifecycleHookDraftEntry} from '../../types/hooks';
import type {FooterLayout} from '../../types/render';

const HOOKS_SURFACE_MIN_WIDTH = 56;
const HOOKS_SURFACE_MAX_WIDTH = 110;
const HOOKS_MAX_VISIBLE = 8;
const HOOKS_BODY_INDENT = '  ';
/** entryDetail 中除命令正文外的固定行：标题、#N、命令标签、超时、启用、分隔线与三个动作。 */
const HOOKS_DETAIL_FIXED_ROWS = 9;
/** 页面 entryDetail 里属于命令正文之外的固定行：命令标签、超时、启用与三个动作。 */
const HOOKS_PAGE_DETAIL_FIELD_ROWS = 7;
const HOOKS_PAGE_COMMAND_INDENT = '  ';
const HOOKS_PAGE_COMMAND_INDENT_WIDTH = 2;

type HooksPageDetailLayout = {
  commandRows: number; // 命令正文可见行数。
  separatorVisible: boolean; // 是否还有余量画字段区与动作区之间的分隔线。
};

/**
 * 渲染 lifecycle hooks 管理面板；renderer 只展示 command session 快照，不读写配置或执行命令。
 */
export function renderHooksSurface(
  commandSurface: HooksCommandSurface,
  width: number,
  theme: FooterTheme = resolveFooterTheme(undefined),
  maxLines?: number,
  contentScroll = 0
): FooterLayout {
  const boxWidth = calculateHooksBoxWidth(width);
  const contentWidth = Math.max(1, boxWidth - 4);
  // 正文预算由 resolveHooksBodyLayout 统一给出：滚动上界计算读的是同一份预算，
  // 否则滚动到末尾会露出空白或提前截断。
  const {bodyBudget, bottomMessages, tight} = resolveHooksBodyLayout(commandSurface, contentWidth, theme, maxLines);
  const content = renderHooksContent(commandSurface, contentWidth, theme, bodyBudget, contentScroll);
  const showHint = !tight;
  const lines = [
    renderTop(boxWidth, commandSurface.title, theme),
    renderLine('', contentWidth, theme),
    ...content,
    // 紧凑模式先让出正文后的空行，保证焦点所在的固定行完整可见。
    ...(showHint ? [renderLine('', contentWidth, theme)] : []),
    ...bottomMessages,
    ...(bottomMessages.length > 0 ? [renderLine('', contentWidth, theme)] : []),
    ...(showHint
      ? [renderIndentedLine(ansi.dim(clampPlainText(surfaceHint(commandSurface), getIndentedContentWidth(contentWidth))), contentWidth, theme)]
      : []),
    renderBottom(boxWidth, theme)
  ];

  return {
    lines,
    cursorRow: lines.length - 1,
    cursorColumn: 0,
    showCursor: false
  };
}

function calculateHooksBoxWidth(width: number): number {
  const safeWidth = safeRenderWidth(width);
  const targetWidth = Math.max(HOOKS_SURFACE_MIN_WIDTH, Math.min(HOOKS_SURFACE_MAX_WIDTH, safeWidth - 4));
  return Math.max(1, Math.min(safeWidth, targetWidth));
}

/**
 * 解析正文可用行数、底部消息与紧凑模式。
 * 渲染与滚动上界共用这一份预算：正文预算 = 总预算 - 顶底边框、两处空行、提示与消息区；
 * 预算极小时先让出提示行，保证焦点所在的固定行完整可见（与 /agents 的低预算策略一致）。
 */
function resolveHooksBodyLayout(
  commandSurface: HooksCommandSurface,
  contentWidth: number,
  theme: FooterTheme,
  maxLines?: number
): {bodyBudget?: number; bottomMessages: string[]; tight: boolean} {
  const bottomMessages = renderBottomMessageRows(commandSurface, contentWidth, theme);
  const fixedRows = 4 + bottomMessages.length + (bottomMessages.length > 0 ? 1 : 0);
  const tight = maxLines !== undefined && maxLines - fixedRows - 1 < HOOKS_DETAIL_FIXED_ROWS;
  const chromeRows = fixedRows + (tight ? 0 : 1);
  const bodyBudget = maxLines === undefined ? undefined : Math.max(1, maxLines - chromeRows);
  return {bodyBudget, bottomMessages, tight};
}

/**
 * 命令正文按内容宽度折行后的总行数；折行参数与渲染保持一致。
 * 供滚动上界与渲染共用，避免两处对同一命令算出不同行数。
 */
function countCommandBodyLines(command: string, contentWidth: number): number {
  const bodyWidth = Math.max(1, contentWidth - 4);
  return wrapTextToWidth(projectCommandText(command), bodyWidth, '  ').length;
}

/**
 * 页面 entryDetail 的命令正文投影：按正文宽度折行并保留原始换行。
 *
 * 页面渲染与滚动上界共用这一份，行数、缩进与折行位置因此只有一个出处；
 * inline 卡片仍走 {@link projectCommandText} 的单行投影，两处输出各按各的宽度生成。
 */
export function projectHooksCommandRows(command: string, contentWidth: number): string[] {
  const width = Math.max(1, Math.floor(contentWidth) - HOOKS_PAGE_COMMAND_INDENT_WIDTH);
  return wrapTextToWidth(normalizeBlockText(command) || '<空命令>', width, HOOKS_PAGE_COMMAND_INDENT);
}

/**
 * 页面 entryDetail 的命令正文行数与分隔线可见性。
 *
 * 剩余行先让出分隔线，但只在还能留下正文时才让：矮屏宁可少一行分隔线，
 * 也不把正文挤成零行（inline 的 tight 策略同理）。两个值必须同时给出——
 * 页面若自己再算一遍「余量是否够画分隔线」，两处迟早会分叉。
 */
export function hooksPageDetailLayout(bodyHeight: number): HooksPageDetailLayout {
  const free = Math.max(0, Math.floor(bodyHeight) - HOOKS_PAGE_DETAIL_FIELD_ROWS);
  return {commandRows: free >= 2 ? free - 1 : free, separatorVisible: free >= 2};
}

/**
 * 返回 entryDetail 命令正文的最大滚动偏移。
 * 编辑态使用单行光标窗口，不参与内容滚动；其余模式没有可滚动正文。
 * 预算行数只与消息条数有关，与主题无关，因此内部按默认主题取同一份行数。
 */
export function calculateHooksDetailMaxScroll(
  commandSurface: HooksCommandSurface,
  width: number,
  maxLines?: number
): number {
  if (commandSurface.mode !== 'entryDetail' || commandSurface.editTarget === 'command') {
    return 0;
  }

  const entries = commandSurface.entries || [];
  const entry = entries[clampIndex(commandSurface.entryIndex, entries.length)];
  if (!entry) {
    return 0;
  }

  const contentWidth = Math.max(1, calculateHooksBoxWidth(width) - 4);
  const {bodyBudget} = resolveHooksBodyLayout(commandSurface, contentWidth, resolveFooterTheme(undefined), maxLines);
  if (bodyBudget === undefined) {
    return 0;
  }

  const commandBodyBudget = Math.max(0, bodyBudget - HOOKS_DETAIL_FIXED_ROWS);
  const total = countCommandBodyLines(entry.command || '<空命令>', contentWidth);
  return Math.max(0, total - commandBodyBudget);
}

function renderHooksContent(commandSurface: HooksCommandSurface, contentWidth: number, theme: FooterTheme, bodyBudget?: number, contentScroll = 0): string[] {
  const rows: string[] = [];

  if (commandSurface.mode === 'events') {
    rows.push(...renderEventRows(commandSurface, contentWidth, theme));
  } else if (commandSurface.mode === 'entryDetail') {
    rows.push(...renderEntryDetailRows(commandSurface, contentWidth, theme, bodyBudget, contentScroll));
  } else {
    rows.push(...renderEntryRows(commandSurface, contentWidth, theme));
  }

  if (commandSurface.diagnostics && commandSurface.diagnostics.length > 0) {
    rows.push(renderLine(tokenText(theme, 'warning', clampPlainText(`诊断 ${commandSurface.diagnostics[0]}`, contentWidth)), contentWidth, theme));

    if (commandSurface.diagnostics.length > 1) {
      rows.push(renderLine(ansi.dim(`  +${commandSurface.diagnostics.length - 1} 条诊断`), contentWidth, theme));
    }
  }

  return rows;
}

/**
 * 渲染底部反馈区；错误和 synthetic test 结果都保持短提示，避免挤占表单主体。
 */
function renderBottomMessageRows(commandSurface: HooksCommandSurface, contentWidth: number, theme: FooterTheme): string[] {
  const rows: string[] = [];

  if (commandSurface.error) {
    rows.push(renderFeedbackLine(commandSurface.error, 'danger', contentWidth, theme));
  }

  const testMessage = hooksTestStatus(commandSurface);
  if (testMessage) {
    rows.push(renderFeedbackLine(testMessage.text, testMessage.token, contentWidth, theme));
  }

  return rows;
}

/**
 * 渲染 event 总览行；右侧只展示配置 entry 总数，避免重新引入 event 级启停汇总。
 */
function renderEventRows(commandSurface: HooksCommandSurface, contentWidth: number, theme: FooterTheme): string[] {
  const selectedIndex = clampIndex(commandSurface.eventIndex, commandSurface.events.length);
  const rows: string[] = [];

  for (const row of createSelectedWindowRows(commandSurface.events, selectedIndex, HOOKS_MAX_VISIBLE)) {
    if (row.kind === 'more') {
      rows.push(renderLine(ansi.dim(`  ${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`), contentWidth, theme));
      continue;
    }

    rows.push(renderSelectableRow(row.item.event, `${row.item.count} 个 Hook`, row.index === selectedIndex, contentWidth, theme));
  }

  return rows;
}

function renderEntryRows(commandSurface: HooksCommandSurface, contentWidth: number, theme: FooterTheme): string[] {
  const rows = [renderLine(tokenText(theme, 'accentStrong', ansi.bold(clampPlainText(commandSurface.selectedEvent, contentWidth))), contentWidth, theme)];
  const entries = commandSurface.entries || [];
  const rowItems = [
    ...entries.map((entry, index) => ({entry, entryIndex: index, kind: 'entry' as const})),
    {kind: 'add' as const},
    {kind: 'save' as const}
  ];
  const selectedIndex = clampIndex(commandSurface.entryIndex, rowItems.length);

  if (entries.length === 0) {
    rows.push(renderLine(ansi.dim('当前事件没有 Hook 配置。'), contentWidth, theme));
  }

  for (const row of createSelectedWindowRows(rowItems, selectedIndex, HOOKS_MAX_VISIBLE)) {
    if (row.kind === 'more') {
      rows.push(renderLine(ansi.dim(`  ${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`), contentWidth, theme));
      continue;
    }

    if (row.item.kind === 'add') {
      rows.push(renderActionRow('添加 Hook', '新建配置草稿', row.index === selectedIndex, false, contentWidth, theme));
    } else if (row.item.kind === 'save') {
      rows.push(renderActionRow('保存更改', '写入 ~/.echo/config.json', row.index === selectedIndex, false, contentWidth, theme));
    } else {
      rows.push(renderEntryRow(row.item.entry, row.item.entryIndex, row.index === selectedIndex, contentWidth, theme));
    }
  }

  return rows;
}

function renderEntryDetailRows(commandSurface: HooksCommandSurface, contentWidth: number, theme: FooterTheme, bodyBudget?: number, contentScroll = 0): string[] {
  const rows = [renderLine(tokenText(theme, 'accentStrong', ansi.bold(clampPlainText(commandSurface.selectedEvent, contentWidth))), contentWidth, theme)];
  const entries = commandSurface.entries || [];
  const selectedIndex = clampIndex(commandSurface.entryIndex, entries.length);
  const entry = entries[selectedIndex];
  const detailIndex = clampIndex(commandSurface.detailIndex, 6);

  if (!entry) {
    rows.push(renderLine(ansi.dim('当前事件没有 Hook 配置。'), contentWidth, theme));
    return rows;
  }

  const commandValue = commandSurface.editTarget === 'command'
    ? createEditingCommandValue(commandSurface.editBuffer || '', commandSurface.editCursor, contentWidth)
    : null;
  const commandBodyBudget = bodyBudget === undefined ? undefined : Math.max(0, bodyBudget - HOOKS_DETAIL_FIXED_ROWS);
  const timeoutValue = commandSurface.editTarget === 'timeoutMs'
    ? `${commandSurface.editBuffer || ''}█`
    : `${entry.timeoutMs}ms`;
  const enabledValue = entry.enabled ? '已启用' : '已禁用';

  rows.push(renderLine(ansi.dim(`#${selectedIndex + 1}`), contentWidth, theme));
  rows.push(...(commandValue === null
    ? renderCommandDetailRows('命令', entry.command || '<空命令>', detailIndex === 0, contentWidth, theme, commandBodyBudget, contentScroll)
    : [renderDetailRow('命令', commandValue, detailIndex === 0, contentWidth, theme)]));
  rows.push(renderDetailRow('超时时间', timeoutValue, detailIndex === 1, contentWidth, theme));
  rows.push(renderDetailRow('启用状态', enabledValue, detailIndex === 2, contentWidth, theme));
  rows.push(renderSeparatorRow(contentWidth, theme));
  rows.push(renderActionRow('运行模拟测试', '仅展示结果', detailIndex === 3, false, contentWidth, theme));
  rows.push(renderActionRow('删除 Hook', '从草稿移除', detailIndex === 4, true, contentWidth, theme));
  rows.push(renderActionRow('保存更改', '写入 ~/.echo/config.json', detailIndex === 5, false, contentWidth, theme));
  return rows;
}

function renderEntryRow(entry: LifecycleHookDraftEntry, index: number, active: boolean, contentWidth: number, theme: FooterTheme): string {
  const pill = entry.enabled ? tokenText(theme, 'success', `● ${hookEntryStateLabel(true)}`) : tokenText(theme, 'off', `○ ${hookEntryStateLabel(false)}`);
  const label = `#${index + 1} ${pill} ${entry.timeoutMs}ms`;
  const commandWidth = Math.max(1, contentWidth - displayWidth(label) - 6);
  const description = clampPlainText(entry.command || '<empty command>', commandWidth);
  return renderSelectableRow(label, description, active, contentWidth, theme);
}

/**
 * entry 启停文案：inline 卡片的 pill 与页面列表共用同一组词，避免「启用 / 已启用」两套说法。
 */
export function hookEntryStateLabel(enabled: boolean): string {
  return enabled ? '启用' : '禁用';
}

/**
 * 生成 synthetic test 的短状态文案；详细 stdout/stderr 只保留在命令结果数据里，不进入主面板。
 *
 * 卡片把它拼进底部消息区，页面把它放进状态行：两份呈现读同一句话，状态机只有一处。
 */
export function hooksTestStatus(commandSurface: HooksCommandSurface): {text: string; token: 'success' | 'warning' | 'danger'} | null {
  const test = commandSurface.test;

  if (!test) {
    return null;
  }

  if (test.status === 'running') {
    return {text: '模拟测试：运行中…', token: 'warning'};
  }

  const result = test.result;
  if (result?.ok) {
    return {text: '模拟测试：成功', token: 'success'};
  }

  if (result?.timedOut) {
    return {text: '模拟测试：超时', token: 'danger'};
  }

  return {text: '模拟测试：失败', token: 'danger'};
}

function renderSelectableRow(label: string, description: string, active: boolean, contentWidth: number, theme: FooterTheme): string {
  const rowContentWidth = Math.max(1, contentWidth - 1);
  const labelText = active ? tokenText(theme, 'accentStrong', ansi.bold(label)) : label;
  const prefix = ` ${labelText}  `;
  const descriptionWidth = Math.max(1, rowContentWidth - displayWidth(prefix));
  const body = padVisibleText(`${prefix}${ansi.dim(clampPlainText(description, descriptionWidth))}`, rowContentWidth);

  if (!active) {
    return renderLine(` ${body}`, contentWidth, theme);
  }

  return renderLine(`${renderFocusBar(theme)}${activeBackground(theme, body)}`, contentWidth, theme);
}

function renderDetailRow(label: string, value: string, active: boolean, contentWidth: number, theme: FooterTheme): string {
  const rowContentWidth = Math.max(1, contentWidth - (active ? 1 : 0));
  const prefix = active ? ' ' : '  ';
  const rawValue = value || '未设置';
  const rightWidth = Math.min(displayWidth(rawValue), Math.max(0, Math.floor(rowContentWidth * 0.56)));
  const leftWidth = Math.max(1, rowContentWidth - rightWidth);
  const labelWidth = Math.max(1, leftWidth - displayWidth(prefix));
  const visibleLabel = clampCellText(label, labelWidth);
  const labelText = tokenText(theme, active ? 'accentStrong' : 'accent', active ? ansi.bold(visibleLabel) : visibleLabel);
  const valueText = rightWidth > 0 ? tokenText(theme, active ? 'accentStrong' : 'accent', clampCellText(rawValue, rightWidth)) : '';
  const body = `${padVisibleText(`${prefix}${labelText}`, leftWidth)}${padVisibleText(valueText, rightWidth)}`;

  if (!active) {
    return renderLine(body, contentWidth, theme);
  }

  return renderLine(`${renderFocusBar(theme)}${activeBackground(theme, body)}`, contentWidth, theme);
}

/**
 * 命令字段按可用宽度折行，并按阅读偏移切出可见窗口；正文行数全部可达，不丢内容。
 * 首行保留「标签 + 行号区间」骨架表达字段身份与阅读进度，其后缩进展示窗口内正文。
 */
function renderCommandDetailRows(
  label: string,
  command: string,
  active: boolean,
  contentWidth: number,
  theme: FooterTheme,
  maxBodyLines?: number,
  scroll = 0
): string[] {
  const projected = projectCommandText(command || '<空命令>');
  const bodyWidth = Math.max(1, contentWidth - 4);
  const bodyLines = wrapTextToWidth(projected, bodyWidth, '  ');
  const budget = maxBodyLines === undefined ? bodyLines.length : Math.max(0, maxBodyLines);
  // 偏移按可见窗口收敛，滚动上界由 calculateHooksDetailMaxScroll 给出同一预算，二者必然一致。
  const offset = Math.min(Math.max(0, Math.floor(scroll) || 0), Math.max(0, bodyLines.length - budget));
  const visibleLines = budget >= bodyLines.length ? bodyLines : bodyLines.slice(offset, offset + budget);
  const summary = bodyLines.length <= 1
    ? projected
    : visibleLines.length === 0
      ? `共 ${bodyLines.length} 行（当前高度放不下）`
      : offset > 0 || offset + visibleLines.length < bodyLines.length
        ? `第 ${offset + 1}-${offset + visibleLines.length} 行 / 共 ${bodyLines.length} 行`
        : `${bodyLines.length} 行`;

  return [
    renderDetailRow(label, summary, active, contentWidth, theme),
    // 判据是「正文是否多行」而非「窗口内是否多行」：窗口只剩一行时也必须渲染。
    ...(bodyLines.length > 1 && visibleLines.length > 0
      ? visibleLines.map((line) => renderLine(tokenText(theme, 'muted', line), contentWidth, theme))
      : [])
  ];
}

/**
 * 编辑 command 时按光标位置生成可见窗口；左右省略号分别表达窗口两侧仍有隐藏内容。
 */
function createEditingCommandValue(text: string, cursor: number | undefined, contentWidth: number): string {
  const maxValueWidth = calculateCommandValueWidth(contentWidth);
  const cursorMarker = '█';
  const projection = projectCommandTextWithCursor(text, cursor);
  const chars = projection.chars;
  const normalizedCursor = projection.cursor;
  const fullText = `${chars.slice(0, normalizedCursor).join('')}${cursorMarker}${chars.slice(normalizedCursor).join('')}`;

  if (displayWidth(fullText) <= maxValueWidth) {
    return fullText;
  }

  if (maxValueWidth <= displayWidth(cursorMarker)) {
    return cursorMarker;
  }

  let start = normalizedCursor;
  let end = normalizedCursor;
  let leftWidth = 0;
  let rightWidth = 0;

  while (start > 0 || end < chars.length) {
    const canExpandLeft = start > 0 && displayWidth(formatEditingCommandWindow(chars, normalizedCursor, start - 1, end, cursorMarker)) <= maxValueWidth;
    const canExpandRight = end < chars.length && displayWidth(formatEditingCommandWindow(chars, normalizedCursor, start, end + 1, cursorMarker)) <= maxValueWidth;

    if (!canExpandLeft && !canExpandRight) {
      break;
    }

    if (canExpandLeft && (!canExpandRight || leftWidth <= rightWidth)) {
      start -= 1;
      leftWidth += displayWidth(chars[start]);
    } else {
      rightWidth += displayWidth(chars[end]);
      end += 1;
    }
  }

  return formatEditingCommandWindow(chars, normalizedCursor, start, end, cursorMarker);
}

function formatEditingCommandWindow(chars: string[], cursor: number, start: number, end: number, cursorMarker: string): string {
  const leading = start > 0 ? '…' : '';
  const trailing = end < chars.length ? '…' : '';
  return `${leading}${chars.slice(start, cursor).join('')}${cursorMarker}${chars.slice(cursor, end).join('')}${trailing}`;
}

function calculateCommandValueWidth(contentWidth: number): number {
  return Math.max(1, Math.floor(Math.max(1, contentWidth - 1) * 0.56));
}

/** 将命令中的物理空白投影为安全单行文本，不改变实际配置草稿。 */
function projectCommandText(text: string): string {
  return splitGraphemes(text)
    .map((grapheme) => /[\t\r\n]/u.test(grapheme) ? ' ' : grapheme)
    .join('');
}

/** 按编辑模型的 grapheme 光标生成安全单行投影，空白替换不改变 cluster 边界。 */
function projectCommandTextWithCursor(text: string, cursor: number | undefined): {chars: string[]; cursor: number} {
  const graphemes = splitGraphemes(text);
  const chars = graphemes.map((grapheme) => /[\t\r\n]/u.test(grapheme) ? ' ' : grapheme);
  return {
    chars,
    cursor: Math.min(Math.max(0, Number.isInteger(cursor) ? Number(cursor) : chars.length), chars.length)
  };
}

function renderActionRow(label: string, hint: string, active: boolean, danger: boolean, contentWidth: number, theme: FooterTheme): string {
  const rowContentWidth = Math.max(1, contentWidth - (active ? 1 : 0));
  const prefix = active ? ' ' : '  ';
  const hintWidth = Math.min(displayWidth(hint), Math.max(0, Math.floor(rowContentWidth * 0.44)));
  const labelWidth = Math.max(1, rowContentWidth - hintWidth);
  const token = danger ? 'danger' : active ? 'success' : 'accent';
  const visibleLabel = clampCellText(label, Math.max(1, labelWidth - displayWidth(prefix)));
  const labelText = tokenText(theme, token, active ? ansi.bold(visibleLabel) : visibleLabel);
  const hintText = hintWidth > 0 ? ansi.dim(clampCellText(hint, hintWidth)) : '';
  const body = `${padVisibleText(`${prefix}${labelText}`, labelWidth)}${padVisibleText(hintText, hintWidth)}`;

  if (!active) {
    return renderLine(body, contentWidth, theme);
  }

  return renderLine(`${renderFocusBar(theme)}${activeBackground(theme, body)}`, contentWidth, theme);
}

/**
 * 在 detail 字段和危险/执行动作之间画轻量分隔线；不参与键盘焦点行计数。
 */
function renderSeparatorRow(contentWidth: number, theme: FooterTheme): string {
  const prefix = contentWidth > 2 ? '  ' : '';
  const railWidth = Math.max(0, contentWidth - displayWidth(prefix));
  return renderLine(ansi.dim(`${prefix}${'─'.repeat(railWidth)}`), contentWidth, theme);
}

function clampCellText(text: string, width: number): string {
  return width <= 0 ? '' : clampPlainText(text, width + 1);
}

function renderTop(width: number, title: string, theme: FooterTheme): string {
  const titleText = clampPlainText(title, Math.max(1, width - 4));
  const titleTag = tokenText(theme, 'accentStrong', ansi.bold(` ${titleText} `));
  const railWidth = Math.max(0, width - 2 - displayWidth(titleTag));

  return `${tokenText(theme, 'accentDeep', '╭')}${titleTag}${renderRail(railWidth, theme)}${tokenText(theme, 'accentDeep', '╮')}`;
}

function renderBottom(width: number, theme: FooterTheme): string {
  return `${tokenText(theme, 'accentDeep', '╰')}${renderRail(Math.max(0, width - 2), theme)}${tokenText(theme, 'accentDeep', '╯')}`;
}

function renderLine(content: string, width: number, theme: FooterTheme): string {
  return `${tokenText(theme, 'accentDeep', '│')} ${padVisibleText(content, width)} ${tokenText(theme, 'accentDeep', '│')}`;
}

/**
 * 渲染与表单主体同列起始的底部行；用于反馈文案和快捷键提示，避免视觉上贴边。
 */
function renderIndentedLine(content: string, width: number, theme: FooterTheme): string {
  return renderLine(`${HOOKS_BODY_INDENT}${content}`, width, theme);
}

/**
 * 渲染左侧 gutter 状态线；竖线占用表单焦点条位置，正文与表单 label/hint 同列。
 */
function renderFeedbackLine(content: string, token: 'success' | 'warning' | 'danger', width: number, theme: FooterTheme): string {
  const markerText = Array.from(theme.focusBar)[0] || '▌';
  const markerWidth = displayWidth(markerText);
  const gapWidth = width > markerWidth ? 1 : 0;
  const marker = tokenText(theme, token, markerText);
  const messageWidth = Math.max(0, width - markerWidth - gapWidth);
  const gap = gapWidth > 0 ? ' ' : '';
  const message = messageWidth > 0 ? tokenText(theme, token, clampPlainText(content, messageWidth)) : '';
  return renderLine(`${marker}${gap}${message}`, width, theme);
}

/**
 * 计算缩进后剩余的可见宽度，保证长反馈文案裁剪时不会越过右边框。
 */
function getIndentedContentWidth(width: number): number {
  return Math.max(1, width - HOOKS_BODY_INDENT.length);
}

function renderRail(width: number, theme: FooterTheme): string {
  return tokenText(theme, 'accentDeep', '─'.repeat(Math.max(0, width)));
}
