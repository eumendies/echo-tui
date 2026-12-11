/**
 * fullscreen 默认 choice surface：不带变体的 choice 在整屏后端的全宽贴底呈现。
 *
 * 服务启动更新提示、MCP prompt 参数收集等调用方；surface 数据与 inline card 完全相同，
 * 只是把标题、正文分区、选项与提示排成无边框的整行面板，不再绘制圆角卡片。
 * 几何、标题、tab、正文投影与收尾由 `chrome` 提供，这里只负责默认排版与预算分配。
 */
import {sanitizeTerminalText} from '../../../terminal/control-chars';
import {tokenText, type FooterTheme, type TuiTheme} from '../../../render/colors';
import {displayWidth, stripAnsi, wrapTextToWidth} from '../../../render/layout';
import {clampPlainText} from '../../../render/footer/text';
import {sanitizeChoiceSurface} from '../../../render/footer/choice-surface/text';
import {surfaceHint} from '../../../render/footer/surface-hints';
import {
  CHOICE_SURFACE_MIN_COLUMNS,
  CHOICE_SURFACE_MIN_ROWS,
  choiceOptionPrefixWidth,
  createChoiceOptionRow,
  createChoiceSurfaceFrame,
  finishChoiceSurfaceLayout,
  projectChoiceBodyRows,
  renderChoiceBodyHeader,
  renderChoiceHeading,
  renderChoiceHintRow,
  renderChoiceTabs,
  renderChoiceTinySurface,
  resolveChoiceInlinePlaceholder,
  selectVisibleChoiceUnits,
  sharesInlineInputRow,
  type ChoiceSurfaceFrame,
  type ChoiceSurfaceUnit
} from './chrome';
import {formatInlineInputViewport} from './inline-input';

import type {SurfaceRow} from './row';
import type {ChoiceCommandSurface, ChoiceCommandSurfaceOption} from '../../../types/command';
import type {HoverContext} from '../../../render/footer/hover';
import type {FooterClickCandidate, FooterLayout} from '../../../types/render';

const DESCRIPTION_INDENT = '    ';
const STACKED_INPUT_PREFIX = '    › ';

/**
 * 渲染默认全宽 surface；面板行数恒不超过 `maxRows`。
 */
export function renderDefaultChoiceSurface(
  commandSurface: ChoiceCommandSurface,
  width: number,
  maxRows: number,
  tuiTheme: TuiTheme,
  hover?: HoverContext
): FooterLayout {
  const frame = createChoiceSurfaceFrame(width, tuiTheme, maxRows);
  const {theme, safeWidth, innerWidth} = frame;
  const hintText = sanitizeTerminalText(surfaceHint(commandSurface));

  if (safeWidth < CHOICE_SURFACE_MIN_COLUMNS || frame.budget < CHOICE_SURFACE_MIN_ROWS) {
    return renderChoiceTinySurface(safeWidth, theme, hintText);
  }

  const surface = sanitizeChoiceSurface(commandSurface);
  const tabs = renderChoiceTabs(surface, innerWidth, theme, frame.gutter, hover);
  const bodyBudget = Math.max(1, frame.budget - 1);
  const units = surface.options.map((option, index) => createOptionUnit(surface, option, index, frame));
  const focusedUnitIndex = Math.max(0, units.findIndex((unit) => unit.optionIndex === surface.focusedIndex));
  const allUnitRows = units.reduce((sum, unit) => sum + unit.lines.length, 0);
  const hasBody = Boolean(surface.message);
  const bodyHeader = Boolean(surface.message && surface.messageTitle);
  const optionsTitle = Boolean(surface.optionsTitle);
  const fixedHeaderRows = 1 + tabs.rows.length;
  // 完整布局：标题、tab、正文分区标签、选项分区标题与全部选项，正文至少保留一行。
  // 放不下时切紧凑布局：省略两个分区标题，把正文标题并入正文首行，优先保住正文与选项。
  const fullHeaderRows = fixedHeaderRows + (bodyHeader ? 1 : 0) + (optionsTitle ? 1 : 0);
  const compactBody = hasBody && bodyBudget - fullHeaderRows - allUnitRows < 1;
  const headerRows = compactBody ? fixedHeaderRows : fullHeaderRows;
  const availableForUnits = Math.max(1, bodyBudget - headerRows - (hasBody ? 1 : 0));
  const visibleUnits = fitUnits(units, focusedUnitIndex, availableForUnits);
  const usedUnitRows = visibleUnits.reduce((sum, unit) => sum + unit.lines.length, 0);
  const promptRows = compactBody
    ? renderCompactBody(surface, innerWidth, theme)
    : projectChoiceBodyRows(surface.message, surface.messageSyntax, innerWidth, theme);
  const visiblePrompt = truncatePromptRows(
    promptRows,
    Math.max(0, bodyBudget - headerRows - usedUnitRows),
    innerWidth,
    theme
  );

  // 空行只在内容放得下时插入：先标题上方，再正文与选项之间，最后提示行上方。
  const contentRows = headerRows + visiblePrompt.length + usedUnitRows + 1;
  const topPadding = frame.budget - contentRows >= 3 ? 1 : 0;
  const spare = frame.budget - contentRows - topPadding;
  const gap = visiblePrompt.length > 0 && visibleUnits.length > 0 && spare >= 2 ? 1 : 0;
  const breathing = spare - gap >= 1 ? 1 : 0;
  const rows: SurfaceRow[] = [];
  const clickCandidates: FooterClickCandidate[] = [];

  if (topPadding > 0) rows.push({content: ''});
  rows.push({content: renderChoiceHeading(surface.title, surface.source, innerWidth, theme)});
  const tabsStart = rows.length;
  rows.push(...tabs.rows);
  tabs.regions.forEach((region) => {
    clickCandidates.push({
      ...region,
      rowStart: region.rowStart + tabsStart,
      rowEnd: region.rowEnd + tabsStart
    });
  });
  if (!compactBody && bodyHeader) {
    rows.push({content: renderChoiceBodyHeader(surface.messageTitle as string, surface.messageMeta, innerWidth, theme)});
  }
  rows.push(...visiblePrompt);
  if (!compactBody && optionsTitle) {
    // 分区标题保留调用方提供的上下文（例如 MCP 剩余参数数量），但不绘制分隔线。
    rows.push({content: tokenText(theme, 'muted', clampPlainText(surface.optionsTitle, innerWidth))});
  }
  if (gap > 0) rows.push({content: ''});

  let cursorRow = -1;
  let cursorColumn = 0;
  let unitRow = rows.length;

  for (const unit of visibleUnits) {
    // 单元已携带语义 target，直接复用，避免按选项下标重新构造。
    clickCandidates.push({
      target: unit.target,
      rowStart: unitRow,
      rowEnd: unitRow + unit.lines.length - 1,
      columnStart: 1,
      columnEnd: safeWidth
    });
    if (unit.cursorColumn !== undefined) {
      cursorRow = unitRow + (unit.cursorRowOffset ?? 0);
      cursorColumn = unit.cursorColumn;
    }
    rows.push(...unit.lines);
    unitRow += unit.lines.length;
  }

  if (breathing > 0) rows.push({content: ''});
  rows.push(renderChoiceHintRow(hintText, innerWidth, theme));

  return finishChoiceSurfaceLayout({
    clickCandidates,
    cursor: cursorRow >= 0 ? {row: cursorRow, column: cursorColumn} : null,
    frame,
    rows
  });
}

/**
 * 生成单个选项单元：label 一行，description 紧随其下；行内输入按宽度同行或堆叠。
 */
function createOptionUnit(
  surface: ChoiceCommandSurface,
  option: ChoiceCommandSurfaceOption,
  index: number,
  frame: ChoiceSurfaceFrame
): ChoiceSurfaceUnit {
  const {innerWidth, theme} = frame;
  const focused = index === surface.focusedIndex;
  const multi = surface.selectionMode === 'multiple';
  const selected = multi ? option.checked === true : option.selected ?? focused;
  const marker = multi ? (selected ? '[x]' : '[ ]') : (selected ? '●' : '○');
  // 同行输入才需要给输入区预留宽度；堆叠时 label 可以独占内区。
  const inline = option.inlineInput ? sharesInlineInputRow(displayWidth(option.label), innerWidth, theme) : false;
  const labelBudget = Math.max(1, innerWidth - choiceOptionPrefixWidth(marker, theme) - (inline ? 10 : 0));
  const labelText = clampPlainText(option.label, labelBudget);
  const content = createChoiceOptionRow({focused, label: labelText, marker, selected, theme});
  const lines: SurfaceRow[] = [{content, selected: focused}];
  let cursorColumn: number | undefined;
  let cursorRowOffset: number | undefined;

  if (option.inlineInput) {
    const inputText = option.inlineInput.text || '';
    const placeholder = resolveChoiceInlinePlaceholder(option);
    const prefixWidth = inline ? choiceOptionPrefixWidth(marker, theme) + displayWidth(labelText) + 2 : displayWidth(STACKED_INPUT_PREFIX);
    const viewport = formatInlineInputViewport(
      inputText,
      option.inlineInput.cursor,
      Math.max(1, innerWidth - prefixWidth),
      placeholder
    );

    if (inline) {
      lines[0] = {
        content: `${content}  ${tokenText(theme, inputText === '' ? 'muted' : 'white', viewport.text)}`,
        selected: focused
      };
    } else {
      lines.push({
        content: `${tokenText(theme, focused ? 'accent' : 'muted', STACKED_INPUT_PREFIX)}${tokenText(theme, focused && inputText !== '' ? 'white' : 'muted', viewport.text)}`,
        selected: focused
      });
      cursorRowOffset = lines.length - 1;
    }
    if (focused) {
      cursorColumn = frame.gutter + prefixWidth + viewport.cursorOffset;
    }
  }

  if (option.description) {
    const descriptionRows = wrapTextToWidth(option.description, Math.max(1, innerWidth - displayWidth(DESCRIPTION_INDENT)));
    lines.push(...descriptionRows.map((line) => ({
      content: `${DESCRIPTION_INDENT}${tokenText(theme, 'muted', line)}`
    })));
  }

  return {
    ...(cursorColumn === undefined ? {} : {cursorColumn}),
    ...(cursorRowOffset === undefined ? {} : {cursorRowOffset}),
    lines,
    optionIndex: index,
    target: {kind: 'choice_option', index, inlineInput: Boolean(option.inlineInput)}
  };
}

/**
 * 在预算内保留可见选项；焦点单元始终优先，单个单元超出预算时按其可见行截断。
 */
function fitUnits(units: ChoiceSurfaceUnit[], focusedUnitIndex: number, available: number): ChoiceSurfaceUnit[] {
  const selected = selectVisibleChoiceUnits(units, focusedUnitIndex, available);
  const fitted: ChoiceSurfaceUnit[] = [];
  let remaining = Math.max(1, available);

  for (const unit of selected) {
    if (unit.lines.length <= remaining) {
      fitted.push(unit);
      remaining -= unit.lines.length;
      continue;
    }
    if (remaining > 0) {
      fitted.push({...unit, lines: unit.lines.slice(0, remaining)});
    }
    break;
  }

  return fitted;
}

/**
 * 正文按预算裁剪；被裁剪时在末行标注剩余行数，避免用户误以为正文完整。
 *
 * 标注宽度先于正文末行结清：否则末行接近满宽时，标注会连同省略号一起被行绘制裁掉。
 */
function truncatePromptRows(rows: SurfaceRow[], limit: number, innerWidth: number, theme: FooterTheme): SurfaceRow[] {
  if (rows.length === 0 || limit <= 0) {
    return [];
  }

  if (rows.length <= limit) {
    return rows;
  }

  const visible = rows.slice(0, limit);
  const hidden = rows.length - visible.length;
  // 末行正文由 clampPlainText 补省略号，标注不再重复省略号。
  const mark = ` 还有 ${hidden} 行`;
  const bodyWidth = Math.max(1, innerWidth - displayWidth(mark));
  const last = visible[visible.length - 1];

  return [
    ...visible.slice(0, -1),
    {content: `${tokenText(theme, 'text', clampPlainText(stripAnsi(last.content), bodyWidth))}${tokenText(theme, 'muted', mark)}`}
  ];
}

/**
 * 紧凑正文：预算放不下独立分区标签时，把正文标题并入正文一段。
 */
function renderCompactBody(surface: ChoiceCommandSurface, width: number, theme: FooterTheme): SurfaceRow[] {
  if (!surface.message) {
    return [];
  }

  const text = surface.messageTitle ? `${surface.messageTitle}：${surface.message}` : surface.message;

  return wrapTextToWidth(text, width).map((line) => ({content: tokenText(theme, 'text', line)}));
}
