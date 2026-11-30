/**
 * fullscreen 工具审批（PERMISSION）的全宽贴底 footer surface。
 *
 * 审批的选项集合、默认焦点、键盘与鼠标语义仍完全由 `ToolApprovalPrompt` 持有；
 * 本模块只消费 choice surface 的可见字段，把正文、选项与提示排成无边框面板；
 * 阅读模式（`messageExpanded`）另提供整屏只读页，正文窗口与滚动上界共用共享投影。
 */
import * as ansi from '../../../terminal/ansi';
import {renderFocusBar, resolveFooterTheme, tokenText, type FooterTheme} from '../../../render/colors';
import {clampPlainText, padVisibleText} from '../../../render/footer/text';
import {displayWidth, safeRenderWidth, wrapTextToWidth} from '../../../render/layout';
import {
  formatReaderPositionText,
  normalizeDimension,
  PERMISSION_READER_CHROME_ROWS,
  projectPermissionReaderRows,
  renderReaderHint,
  resolveReaderWindowStart
} from '../../../render/footer/choice-surface/reader';
import {sanitizeChoiceSurface} from '../../../render/footer/choice-surface/text';
import {surfaceHint} from '../../../render/footer/surface-hints';
import {calculateSelectedWindowStart, clampIndex} from '../../../render/footer/window';
import {formatInlineInputViewport} from './inline-input';
import {paintSurfaceRow, type SurfaceRow} from './row';
import {createPageLayout, pageAlignRow} from '../../pages/page';

import type {TuiTheme} from '../../../config/theme-config';
import type {ChoiceCommandSurface, ChoiceCommandSurfaceOption} from '../../../types/command';
import type {FooterClickCandidate, FooterLayout} from '../../../types/render';

export const PERMISSION_SURFACE_MIN_COLUMNS = 28;
export const PERMISSION_SURFACE_MIN_ROWS = 6;

// 行内输入至少需要这么宽才与 label 同行，否则换到选项下一行。
const PERMISSION_INLINE_INPUT_MIN_WIDTH = 16;
const PERMISSION_BODY_INDENT = '  ';
const PERMISSION_SHELL_PROMPT = '$ ';
const PERMISSION_BODY_LABEL = '命令';
const PERMISSION_FEEDBACK_COMPACT_LABEL = 'Tell model';
const PERMISSION_TRUNCATED_MARK = '…';
type PermissionProjection = {
  body: SurfaceRow[]; // 已按内区宽度折行并着色的正文行。
  feedbackIndex: number; // 带内联输入的选项下标；没有时为 -1。
  inlineFeedback: boolean; // 反馈输入是否与选项同行。
};

/**
 * 渲染 permission surface；面板行数恒不超过 `maxRows`。
 *
 * `maxRows` 由 fullscreen footer 预算传入，调用方已经为 transcript 保留最小可见行。
 */
export function renderPermissionSurface(
  surface: ChoiceCommandSurface,
  width: number,
  maxRows: number,
  tuiTheme: TuiTheme
): FooterLayout {
  const columns = normalizeDimension(width);
  const safeWidth = Math.max(1, safeRenderWidth(columns));
  const theme = resolveFooterTheme(tuiTheme);
  const budget = normalizeDimension(maxRows);
  const clean = sanitizeChoiceSurface(surface);

  if (columns < PERMISSION_SURFACE_MIN_COLUMNS || budget < PERMISSION_SURFACE_MIN_ROWS || clean.options.length === 0) {
    return tinyPermissionSurface(safeWidth, theme);
  }

  const gutter = safeWidth >= 40 ? 2 : 1;
  const innerWidth = Math.max(1, safeWidth - gutter * 2);
  const options = clean.options;
  const focusedIndex = clampIndex(clean.focusedIndex, options.length);
  const feedbackIndex = options.findIndex((option) => option.inlineInput !== undefined);
  const projection: PermissionProjection = {
    body: projectBodyRows(clean, innerWidth, theme),
    feedbackIndex,
    inlineFeedback: feedbackIndex < 0
      || innerWidth >= 4 + displayWidth(options[feedbackIndex].label) + 2 + PERMISSION_INLINE_INPUT_MIN_WIDTH
  };
  const stackedFeedback = projection.feedbackIndex >= 0 && !projection.inlineFeedback;
  // demo 的预算口径：固定行 = 标题 + 命令头 + 提示行（+ 堆叠的反馈输入行）。
  const base = 3 + (stackedFeedback ? 1 : 0);
  // 选项窗口额外让出一行给正文：审批时命令本身也是必看信息，先保证至少一行可见。
  const choiceRows = Math.max(1, Math.min(options.length, budget - base - 1));
  const spare = Math.max(0, budget - base - choiceRows - 1);
  const topPadding = spare >= 3 ? 1 : 0;
  const gap = spare >= 1 ? 1 : 0;
  const hintPadding = spare >= 5 ? 1 : 0;
  const fixed = base + choiceRows + gap + topPadding + hintPadding;
  // 正文使用结清固定行后的全部剩余预算：审批时命令是决策依据，不应被固定行数提前截断。
  const bodyCapacity = Math.max(0, budget - fixed);
  const visibleBody = projection.body.slice(0, bodyCapacity);
  const hiddenBodyRows = projection.body.length - visibleBody.length;
  const rows: SurfaceRow[] = [];
  const clickCandidates: FooterClickCandidate[] = [];

  if (topPadding > 0) rows.push({content: ''});
  rows.push({content: renderHeading(clean.title, clean.source, innerWidth, theme)});
  if (clean.message) rows.push({content: renderBodyHeader(clean.messageMeta, innerWidth, theme)});
  visibleBody.forEach((row, index) => {
    const truncated = index === visibleBody.length - 1 && hiddenBodyRows > 0;
    rows.push({
      content: truncated
        ? `${row.content}${tokenText(theme, 'muted', ` ${PERMISSION_TRUNCATED_MARK} 还有 ${hiddenBodyRows} 行`)}`
        : row.content
    });
  });
  if (gap > 0) rows.push({content: ''});

  const first = calculateSelectedWindowStart(options.length, focusedIndex, choiceRows);
  let cursorRow = -1;
  let cursorColumn = 0;

  for (let offset = 0; offset < choiceRows; offset += 1) {
    const index = first + offset;
    const option = options[index];
    const active = index === focusedIndex;
    const selected = option.selected ?? active;
    const row = rows.length;
    const count = active && choiceRows < options.length ? ` ${index + 1}/${options.length}` : '';
    const countWidth = displayWidth(count);
    const labelBudget = Math.max(1, innerWidth - 4 - countWidth);
    const labelText = option.inlineInput && displayWidth(option.label) > labelBudget
      ? PERMISSION_FEEDBACK_COMPACT_LABEL
      : option.label;
    const label = clampPlainText(labelText, labelBudget);
    const lead = active ? `${renderFocusBar(theme)} ` : '  ';
    const parts = [
      tokenText(theme, 'accent', lead),
      tokenText(theme, selected ? 'success' : 'muted', `${selected ? '●' : '○'} `),
      active ? tokenText(theme, 'accentStrong', label) : tokenText(theme, 'text', label)
    ];
    let used = 4 + displayWidth(label);

    if (option.inlineInput && projection.inlineFeedback) {
      const inputBudget = Math.max(1, innerWidth - used - 2 - countWidth);
      const viewport = formatInlineInputViewport(
        option.inlineInput.text,
        option.inlineInput.cursor,
        inputBudget,
        feedbackPlaceholder(option)
      );

      if (active) {
        cursorRow = row;
        cursorColumn = gutter + used + 2 + viewport.cursorOffset;
      }

      parts.push('  ', tokenText(theme, active && option.inlineInput.text !== '' ? 'white' : 'muted', viewport.text));
      used += 2 + displayWidth(viewport.text);
    }

    const tail = Math.max(0, innerWidth - used - countWidth);
    parts.push(`${' '.repeat(tail)}${tokenText(theme, 'muted', count)}`);
    rows.push({content: parts.join(''), selected: active});
    clickCandidates.push(createOptionCandidate(index, option, row, safeWidth));

    if (option.inlineInput && !projection.inlineFeedback) {
      const inputBudget = Math.max(1, innerWidth - 6);
      const viewport = formatInlineInputViewport(
        option.inlineInput.text,
        option.inlineInput.cursor,
        inputBudget,
        feedbackPlaceholder(option)
      );

      if (active) {
        cursorRow = rows.length;
        cursorColumn = gutter + 6 + viewport.cursorOffset;
      }

      rows.push({
        content: `${tokenText(theme, active ? 'accent' : 'muted', '    › ')}${tokenText(theme, active && option.inlineInput.text !== '' ? 'white' : 'muted', viewport.text)}`,
        selected: active
      });
      clickCandidates.push(createOptionCandidate(index, option, rows.length - 1, safeWidth));
    }
  }

  if (stackedFeedback && first + choiceRows <= projection.feedbackIndex) {
    // 反馈项不在可见窗口内时补一行空白，保持面板总行数与预算推导一致。
    rows.push({content: ''});
  }

  if (hintPadding > 0) rows.push({content: ''});
  rows.push({content: tokenText(theme, 'muted', clampPlainText(surfaceHint(clean), innerWidth))});

  return {
    lines: rows.map((row) => paintSurfaceRow(row, gutter, innerWidth, theme)),
    cursorRow: cursorRow >= 0 ? cursorRow : rows.length - 1,
    cursorColumn: cursorRow >= 0 ? Math.min(cursorColumn, Math.max(0, safeWidth - 1)) : 0,
    showCursor: cursorRow >= 0,
    clickCandidates
  };
}

/** 极小终端只保留一行尺寸提示；surface 不输出半截布局。 */
function tinyPermissionSurface(width: number, theme: FooterTheme): FooterLayout {
  return {
    lines: [tokenText(theme, 'muted', clampPlainText('窗口太小 · Esc 取消', width))],
    cursorRow: 0,
    cursorColumn: 0,
    showCursor: false
  };
}

/**
 * 渲染全文阅读页：整屏接管、无审批选项，只在正文可滚时发布滚轮区域。
 *
 * 正文窗口行数与滚动上界都来自 `PERMISSION_READER_CHROME_ROWS` 与共享折行投影，
 * 因此 `surfaceScrollMetrics` 算出的末行必然可见。
 */
export function renderPermissionReaderPage(
  surface: ChoiceCommandSurface,
  options: {width: number; rows: number; theme: TuiTheme; scroll: number}
): FooterLayout {
  const columns = normalizeDimension(options.width);
  const rows = normalizeDimension(options.rows);
  const safeWidth = Math.max(1, safeRenderWidth(columns));
  const theme = resolveFooterTheme(options.theme);
  const margin = safeWidth >= 70 ? 3 : 1;
  const indent = ' '.repeat(margin);
  const contentWidth = Math.max(1, safeWidth - margin * 2);
  const clean = sanitizeChoiceSurface(surface);

  if (rows <= PERMISSION_READER_CHROME_ROWS || contentWidth < 10) {
    return createPageLayout([tokenText(theme, 'muted', clampPlainText('窗口太小 · Esc 返回', safeWidth))]);
  }

  const bodyRows = projectPermissionReaderRows(clean, columns, 'page');
  const bodyHeight = rows - PERMISSION_READER_CHROME_ROWS;
  const start = resolveReaderWindowStart(bodyRows.length, bodyHeight, options.scroll);
  const visible = bodyRows.slice(start, start + bodyHeight);
  const lines = Array.from({length: rows}, () => '');
  const rule = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));

  lines[0] = indent + renderHeading(clean.title, clean.source, contentWidth, theme);
  lines[1] = rule;
  visible.forEach((row, index) => {
    lines[2 + index] = indent + padVisibleText(tokenText(theme, 'text', row), contentWidth);
  });
  lines[rows - 2] = rule;
  const positionText = formatReaderPositionText(bodyRows.length, start, bodyHeight);
  lines[rows - 1] = indent + pageAlignRow(
    renderReaderHint(contentWidth, positionText, theme),
    tokenText(theme, 'muted', positionText),
    contentWidth
  );

  const wheelCandidates = bodyRows.length > bodyHeight
    ? [{
        pane: 'secondary' as const,
        rowStart: 2,
        rowEnd: rows - 3,
        columnStart: 1,
        columnEnd: safeWidth
      }]
    : undefined;

  return createPageLayout(lines, wheelCandidates ? {wheelCandidates} : {});
}

/** 按显示宽度把正文投影成着色行；shell 命令保留首行提示符与续行悬挂缩进。 */
function projectBodyRows(surface: ChoiceCommandSurface, innerWidth: number, theme: FooterTheme): SurfaceRow[] {
  if (!surface.message) {
    return [];
  }

  if (surface.messageSyntax === 'shell') {
    const promptWidth = displayWidth(PERMISSION_SHELL_PROMPT);
    const textWidth = Math.max(1, innerWidth - displayWidth(PERMISSION_BODY_INDENT) - promptWidth);

    return wrapTextToWidth(surface.message, textWidth, '').map((line, index) => ({
      content: `${PERMISSION_BODY_INDENT}${tokenText(theme, 'muted', index === 0 ? PERMISSION_SHELL_PROMPT : ' '.repeat(promptWidth))}${tokenText(theme, 'text', line)}`
    }));
  }

  return wrapTextToWidth(surface.message, Math.max(1, innerWidth - displayWidth(PERMISSION_BODY_INDENT) - 2), '  ').map((line) => ({
    content: `${PERMISSION_BODY_INDENT}${tokenText(theme, 'text', line)}`
  }));
}

/** 标题与来源分开着色：来源由调用方显式提供，渲染层不再解析标题字符串。 */
function renderHeading(title: string, source: string | undefined, width: number, theme: FooterTheme): string {
  const heading = clampPlainText(title, width);

  if (!source) {
    return tokenText(theme, 'text', ansi.bold(heading));
  }

  const sourceBudget = Math.max(1, width - displayWidth(heading) - 3);
  return `${tokenText(theme, 'text', ansi.bold(heading))}${tokenText(theme, 'muted', ` · ${clampPlainText(source, sourceBudget)}`)}`;
}

/** 分区头：左侧固定为命令说明，右侧在宽度允许时右对齐工作目录。 */
function renderBodyHeader(meta: string | undefined, width: number, theme: FooterTheme): string {
  const label = tokenText(theme, 'text', PERMISSION_BODY_LABEL);
  const metaBudget = width - displayWidth(PERMISSION_BODY_LABEL) - 2;
  const metaText = meta && metaBudget >= 8 ? clampPlainText(meta, metaBudget) : '';

  if (metaText === '') {
    return label;
  }

  const gap = Math.max(1, width - displayWidth(PERMISSION_BODY_LABEL) - displayWidth(metaText));
  return `${label}${' '.repeat(gap)}${tokenText(theme, 'muted', metaText)}`;
}

/** 面板优先使用调用方下发的展示占位文案，未提供时回退 surface 的原始 placeholder。 */
function feedbackPlaceholder(option: ChoiceCommandSurfaceOption): string {
  return option.inlineInput?.displayPlaceholder ?? option.inlineInput?.placeholder ?? '';
}

/** 选项整行可点：点击语义与 choice card 一致，内联输入项只聚焦。 */
function createOptionCandidate(
  index: number,
  option: ChoiceCommandSurfaceOption,
  row: number,
  safeWidth: number
): FooterClickCandidate {
  return {
    target: {kind: 'choice_option', index, inlineInput: Boolean(option.inlineInput)},
    rowStart: row,
    rowEnd: row,
    columnStart: 1,
    columnEnd: safeWidth
  };
}
