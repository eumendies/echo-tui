/**
 * fullscreen `ask_user_questions` 的全宽底部 surface。
 *
 * surface 只消费 choice surface 的可见字段；题目草稿、tab、提交和取消仍由
 * `UserQuestionPrompt` 负责。这里负责把同一组字段排成贴近会话窗口的 footer surface。
 * 几何、标题、tab、选项前缀与收尾由 `chrome` 提供；问卷只保留焦点说明预览与键位文案。
 */
import {sanitizeTerminalText} from '../../../terminal/control-chars';
import {tokenText, type FooterTheme, type TuiTheme} from '../../../render/colors';
import {displayWidth, wrapTextToWidth} from '../../../render/layout';
import {clampPlainText} from '../../../render/footer/text';
import {sanitizeChoiceSurface} from '../../../render/footer/choice-surface/text';
import {
  CHOICE_SURFACE_MIN_COLUMNS,
  CHOICE_SURFACE_MIN_ROWS,
  choiceOptionPrefixWidth,
  createChoiceOptionRow,
  createChoiceSurfaceFrame,
  finishChoiceSurfaceLayout,
  renderChoiceHintRow,
  renderChoiceTabs,
  renderChoiceTinySurface,
  resolveChoiceInlinePlaceholder,
  selectVisibleChoiceUnits,
  type ChoiceSurfaceUnit
} from './chrome';
import {formatInlineInputViewport} from './inline-input';

import type {SurfaceRow} from './row';
import type {ChoiceCommandSurface} from '../../../types/command';
import type {HoverContext} from '../../../render/footer/hover';
import type {FooterClickCandidate, FooterLayout} from '../../../types/render';

/**
 * 渲染全宽 question surface；超过预算时保留焦点 option、Other 光标和底部提示。
 */
export function renderQuestionSurface(
  commandSurface: ChoiceCommandSurface,
  width: number,
  maxRows: number,
  tuiTheme: TuiTheme,
  hover?: HoverContext
): FooterLayout {
  const frame = createChoiceSurfaceFrame(width, tuiTheme, maxRows);
  const {theme, safeWidth} = frame;

  if (safeWidth < CHOICE_SURFACE_MIN_COLUMNS || frame.budget < CHOICE_SURFACE_MIN_ROWS) {
    return renderChoiceTinySurface(safeWidth, theme, sanitizeTerminalText(questionSurfaceHint(commandSurface)));
  }

  const surface = sanitizeChoiceSurface(commandSurface);
  // 顶部只留一行空白 padding；当前题由 tab strip 表达。
  const header: SurfaceRow[] = [{content: ''}];
  const tabs = renderChoiceTabs(surface, frame.innerWidth, theme, frame.gutter, hover);

  const prompt = renderPrompt(surface, frame.innerWidth, theme);
  const allUnits = renderOptionUnits(surface, frame.innerWidth, theme, frame.gutter);
  const hint = sanitizeTerminalText(questionSurfaceHint(surface));
  const focusedUnitIndex = Math.max(0, allUnits.findIndex((unit) => unit.optionIndex === surface.focusedIndex));
  const bodyBudget = Math.max(1, frame.budget - 1);
  const {prompt: visiblePrompt, units} = fitBody({
    bodyBudget,
    focusedUnitIndex,
    headerRows: header.length + tabs.rows.length,
    prompt,
    units: allUnits
  });
  const bodyRows = [...header, ...tabs.rows, ...visiblePrompt, ...units.flatMap((unit) => unit.lines)];
  const descriptionRows = renderFocusedDescriptionRows(surface, frame.innerWidth, Math.max(0, bodyBudget - bodyRows.length));
  bodyRows.push(...descriptionRows.map((line) => ({content: tokenText(theme, 'accent', line)})));
  const rows: SurfaceRow[] = [...bodyRows];

  // 内容没有顶满时留一行呼吸空间；矮屏优先保留内容。
  if (rows.length + 2 <= frame.budget) {
    rows.push({content: ''});
  }
  rows.push(renderChoiceHintRow(hint, frame.innerWidth, theme));

  const clickCandidates: FooterClickCandidate[] = tabs.regions.map((region) => ({
    ...region,
    rowStart: region.rowStart + header.length,
    rowEnd: region.rowEnd + header.length
  }));
  let cursorRow = -1;
  let cursorColumn = 0;
  let unitRow = header.length + tabs.rows.length + visiblePrompt.length;

  for (const unit of units) {
    clickCandidates.push({
      target: unit.target,
      rowStart: unitRow,
      rowEnd: unitRow + unit.lines.length - 1,
      columnStart: 1,
      columnEnd: safeWidth
    });
    if (unit.cursorColumn !== undefined) {
      cursorRow = unitRow;
      cursorColumn = unit.cursorColumn;
    }
    unitRow += unit.lines.length;
  }

  return finishChoiceSurfaceLayout({
    clickCandidates,
    cursor: cursorRow >= 0 ? {row: cursorRow, column: cursorColumn} : null,
    frame,
    rows
  });
}

/**
 * 列表下方按内区宽度展示焦点项说明；只使用选项之后的剩余行，超预算时在末行加省略号。
 */
function renderFocusedDescriptionRows(surface: ChoiceCommandSurface, width: number, maxRows: number): string[] {
  if (maxRows <= 0) {
    return [];
  }

  const description = surface.options[surface.focusedIndex]?.description;
  if (!description) {
    return [];
  }

  const lines = wrapTextToWidth(description, width);
  if (lines.length <= maxRows) {
    return lines;
  }

  const visible = lines.slice(0, maxRows);
  visible[maxRows - 1] = clampPlainText(`${visible[maxRows - 1]}…`, width);
  return visible;
}

/** 问题正文或提交摘要；保留调用方换行，超宽时折行。 */
function renderPrompt(surface: ChoiceCommandSurface, width: number, theme: FooterTheme): SurfaceRow[] {
  if (!surface.message) {
    return [];
  }

  return wrapTextToWidth(surface.message, width).map((line) => ({
    content: tokenText(theme, 'text', line)
  }));
}

/** 生成选项单元；列表只显示 label，焦点说明由列表下方多行预览承担。 */
function renderOptionUnits(
  surface: ChoiceCommandSurface,
  width: number,
  theme: FooterTheme,
  gutter: number
): ChoiceSurfaceUnit[] {
  const multi = surface.selectionMode === 'multiple';

  return surface.options.map((option, index) => {
    const focused = index === surface.focusedIndex;
    const selected = multi ? option.checked === true : option.selected ?? focused;
    const marker = multi ? (selected ? '[x]' : '[ ]') : (selected ? '●' : '○');
    // 内联输入至少留出 8 列；非内联项按整行可用宽度裁剪 label，避免撑破 surface。
    const labelBudget = Math.max(1, width - choiceOptionPrefixWidth(marker, theme) - (option.inlineInput ? 10 : 0));
    const labelText = clampPlainText(option.label, labelBudget);
    const content = createChoiceOptionRow({focused, label: labelText, marker, selected, theme});
    const lines: SurfaceRow[] = [{content, selected: focused}];
    let cursorColumn: number | undefined;

    if (option.inlineInput) {
      const inputText = option.inlineInput.text || '';
      const inputPrefix = '  ';
      const prefixWidth = choiceOptionPrefixWidth(marker, theme) + displayWidth(labelText) + displayWidth(inputPrefix);
      const inputWidth = Math.max(1, width - prefixWidth);
      const inputViewport = formatInlineInputViewport(
        inputText,
        option.inlineInput.cursor || 0,
        inputWidth,
        resolveChoiceInlinePlaceholder(option)
      );
      lines[0] = {
        content: `${content}${inputPrefix}${tokenText(theme, inputText === '' ? 'muted' : 'white', inputViewport.text)}`,
        selected: focused
      };
      if (focused) {
        cursorColumn = gutter + prefixWidth + inputViewport.cursorOffset;
      }
    }

    return {
      ...(cursorColumn === undefined ? {} : {cursorColumn}),
      lines,
      optionIndex: index,
      target: {kind: 'choice_option', index, inlineInput: Boolean(option.inlineInput)}
    };
  });
}

/**
 * 在固定预算内保留标题/tab/prompt/焦点 option。
 * 先让 prompt 让位，最后只对 option 单元做围绕焦点的窗口化。
 */
function fitBody(options: {
  bodyBudget: number;
  focusedUnitIndex: number;
  headerRows: number;
  prompt: SurfaceRow[];
  units: ChoiceSurfaceUnit[];
}): {prompt: SurfaceRow[]; units: ChoiceSurfaceUnit[]} {
  const budget = Math.max(1, options.bodyBudget);
  let prompt = [...options.prompt];
  const units = options.units.map((unit) => ({...unit, lines: [...unit.lines]}));
  const available = () => Math.max(1, budget - options.headerRows - prompt.length);
  const selected = () => selectVisibleChoiceUnits(units, options.focusedUnitIndex, available());

  if (selected().reduce((sum, unit) => sum + unit.lines.length, 0) > available()) {
    // 极端长单题：先让出问题正文，优先保留选项。
    prompt = [];
  }

  const visible = selectVisibleChoiceUnits(units, options.focusedUnitIndex, available());
  return {prompt, units: visible};
}

/** surface 使用 demo 的短提示；校验信息仍然并入最后一行。 */
function questionSurfaceHint(surface: ChoiceCommandSurface): string {
  const focused = surface.options[surface.focusedIndex];
  const hasTabs = Boolean(surface.tabs && surface.tabs.length > 1);
  const base = surface.keymap === 'submit'
    ? 'Tab 修改 · Enter 提交 · Esc 取消'
    : focused?.inlineInput
      ? '←/→ 光标 · ↑↓ 离开 Other · Enter 确认 · Esc 取消'
      : `↑↓ 选项 · ${hasTabs ? 'Tab 切题 · ' : ''}${surface.selectionMode === 'multiple' ? 'Space 勾选 · ' : ''}Enter ${hasTabs ? '下一步' : '确认'} · Esc 取消`;
  return surface.validationMessage ? `${base} · ${surface.validationMessage}` : base;
}
