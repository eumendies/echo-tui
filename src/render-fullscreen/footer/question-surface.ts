/**
 * fullscreen `ask_user_questions` 的全宽底部 surface。
 *
 * surface 只消费 choice surface 的可见字段；题目草稿、tab、提交和取消仍由
 * `UserQuestionPrompt` 负责。这里负责把同一组字段排成贴近会话窗口的 footer surface。
 */
import {sanitizeTerminalText} from '../../terminal/control-chars';
import {splitGraphemes} from '../../input/graphemes';
import {colorBackground, renderFocusBar, resolveFooterTheme, tokenText, type FooterTheme, type TuiTheme} from '../../render/colors';
import {displayWidth, safeRenderWidth, stripAnsi, wrapTextToWidth} from '../../render/layout';
import {clampPlainText, padVisibleText} from '../../render/footer/text';

import type {ChoiceCommandSurface, ChoiceCommandSurfaceTab} from '../../types/command';
import type {FooterClickCandidate, FooterLayout, FooterMouseTarget} from '../../types/render';

const INLINE_OTHER_PLACEHOLDER = 'Type your answer...';
const SURFACE_OTHER_PLACEHOLDER = '输入自定义答案';
const SURFACE_MIN_COLUMNS = 28;
const SURFACE_MIN_ROWS = 6;

type SurfaceRow = {
  content: string; // 已着色的 surface 内容，行首不含 gutter。
  selected?: boolean; // 是否使用 selectionBackground 铺满整行。
};

type SurfaceUnit = {
  cursorColumn?: number; // 相对 footer 的 0-based 光标列。
  lines: SurfaceRow[]; // 选项行；当前每个 unit 只产出一行，焦点说明在列表下方单独渲染为多行。
  optionIndex: number; // 对应 surface.options 的绝对下标。
  target: FooterMouseTarget; // 点击 option 的语义 target。
};

/**
 * 渲染全宽 question surface；超过预算时保留焦点 option、Other 光标和底部提示。
 */
export function renderQuestionSurface(
  commandSurface: ChoiceCommandSurface,
  width: number,
  maxRows: number,
  tuiTheme: TuiTheme
): FooterLayout {
  const theme = resolveFooterTheme(tuiTheme);
  const safeWidth = Math.max(1, safeRenderWidth(width));
  const normalizedMaxRows = Math.max(1, Math.floor(maxRows));
  const gutter = safeWidth >= 40 ? 2 : 1;
  const innerWidth = Math.max(1, safeWidth - gutter * 2);

  if (safeWidth < SURFACE_MIN_COLUMNS || normalizedMaxRows < SURFACE_MIN_ROWS) {
    return tinySurface(safeWidth, theme, sanitizeTerminalText(questionSurfaceHint(commandSurface)));
  }

  const surface = sanitizeSurface(commandSurface);
  // 顶部只留一行空白 padding；当前题由 tab strip 表达。
  const header: SurfaceRow[] = [{content: ''}];
  const tabs = renderTabs(surface, innerWidth, theme, gutter);

  const prompt = renderPrompt(surface, innerWidth, theme);
  const allUnits = renderOptionUnits(surface, innerWidth, theme, gutter);
  const hint = sanitizeTerminalText(questionSurfaceHint(surface));
  const focusedUnitIndex = Math.max(0, allUnits.findIndex((unit) => unit.optionIndex === surface.focusedIndex));
  const bodyBudget = Math.max(1, normalizedMaxRows - 1);
  const {prompt: visiblePrompt, units} = fitBody({
    bodyBudget,
    focusedUnitIndex,
    headerRows: header.length + tabs.rows.length,
    prompt,
    units: allUnits
  });
  const bodyRows = [...header, ...tabs.rows, ...visiblePrompt, ...units.flatMap((unit) => unit.lines)];
  const descriptionRows = renderFocusedDescriptionRows(surface, innerWidth, Math.max(0, bodyBudget - bodyRows.length));
  bodyRows.push(...descriptionRows.map((line) => ({content: tokenText(theme, 'accent', line)})));
  const rows: SurfaceRow[] = [...bodyRows];

  // 内容没有顶满时留一行呼吸空间；矮屏优先保留内容。
  if (rows.length + 2 <= normalizedMaxRows) {
    rows.push({content: ''});
  }
  rows.push({content: tokenText(theme, 'muted', clampPlainText(hint, innerWidth))});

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

  return {
    lines: rows.map((row) => paintSurfaceRow(row, gutter, innerWidth, theme)),
    cursorRow: cursorRow >= 0 ? cursorRow : rows.length - 1,
    cursorColumn: cursorRow >= 0 ? Math.min(cursorColumn, Math.max(0, safeWidth - 1)) : 0,
    showCursor: cursorRow >= 0,
    clickCandidates
  };
}

/** 极小终端只显示一行提示；surface 不输出半截内容。 */
function tinySurface(width: number, theme: FooterTheme, hint: string): FooterLayout {
  const line = tokenText(theme, 'muted', clampPlainText(`窗口太小 · Esc 取消 · ${hint}`, width));

  return {lines: [line], cursorRow: 0, cursorColumn: 0, showCursor: false};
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

/** 统一清理模型提供的文本，避免控制字符破坏 surface 行。 */
function sanitizeSurface(surface: ChoiceCommandSurface): ChoiceCommandSurface {
  return {
    ...surface,
    title: sanitizeTerminalText(surface.title),
    message: surface.message === undefined ? undefined : sanitizeTerminalText(surface.message),
    options: surface.options.map((option) => ({
      ...option,
      label: sanitizeTerminalText(option.label),
      ...(option.description !== undefined ? {description: sanitizeTerminalText(option.description)} : {}),
      ...(option.inlineInput ? {inlineInput: {...option.inlineInput, placeholder: sanitizeTerminalText(option.inlineInput.placeholder), text: sanitizeTerminalText(option.inlineInput.text)}} : {})
    })),
    tabs: surface.tabs?.map((tab) => ({...tab, label: sanitizeTerminalText(tab.label)})),
    validationMessage: surface.validationMessage === undefined ? undefined : sanitizeTerminalText(surface.validationMessage)
  };
}

/** tab 行同时返回精确列区间，保持和现有 choice tab 点击语义一致。 */
function renderTabs(surface: ChoiceCommandSurface, width: number, theme: FooterTheme, gutter: number): {regions: FooterClickCandidate[]; rows: SurfaceRow[]} {
  if (!surface.tabs || surface.tabs.length === 0) {
    return {regions: [], rows: []};
  }

  const active = Number.isInteger(surface.activeTabIndex) ? Number(surface.activeTabIndex) : 0;
  const parts = surface.tabs.map((tab, index) => {
    const label = tabLabel(tab);
    return index === active
      ? tokenText(theme, 'accentStrong', label)
      : tokenText(theme, tab.status === 'blocked' ? 'warning' : 'muted', label);
  });
  const plain = surface.tabs.map(tabLabel).join('  ');

  if (displayWidth(plain) > width) {
    return {regions: [], rows: [{content: clampPlainText(plain, width)}]};
  }

  let offset = 0;
  const regions: FooterClickCandidate[] = [];
  surface.tabs.forEach((tab, index) => {
    const label = tabLabel(tab);
    const plainLabel = clampPlainText(label, Math.max(1, width));
    const columnStart = 1 + gutter + offset;
    regions.push({
      target: {kind: 'choice_tab', index},
      rowStart: 0,
      rowEnd: 0,
      columnStart,
      columnEnd: columnStart + Math.max(0, displayWidth(plainLabel) - 1)
    });
    offset += displayWidth(label) + 2;
  });

  return {regions, rows: [{content: parts.join('  ')}]};
}

/** tab 标签跟随 demo：完成状态用后缀 ✓，不再用前缀感叹号。 */
function tabLabel(tab: ChoiceCommandSurfaceTab): string {
  return `${tab.label}${tab.status === 'complete' ? ' ✓' : ''}`;
}

/** 问题正文或提交摘要；保留调用方换行，超宽时折行。 */
function renderPrompt(surface: ChoiceCommandSurface, width: number, theme: FooterTheme): SurfaceRow[] {
  if (!surface.message) return [];

  return wrapTextToWidth(surface.message, width).map((line) => ({
    content: tokenText(theme, 'text', line)
  }));
}

/** 生成选项单元；列表只显示 label，焦点说明由列表下方多行预览承担。 */
function renderOptionUnits(surface: ChoiceCommandSurface, width: number, theme: FooterTheme, gutter: number): SurfaceUnit[] {
  const multi = surface.selectionMode === 'multiple';

  return surface.options.map((option, index) => {
    const focused = index === surface.focusedIndex;
    const selected = multi ? option.checked === true : option.selected ?? focused;
    const marker = multi ? (selected ? '[x]' : '[ ]') : (selected ? '●' : '○');
    const lead = focused ? `${renderFocusBar(theme)} ` : '  ';
    // 内联输入至少留出 8 列；非内联项按整行可用宽度裁剪 label，避免撑破 surface。
    const labelBudget = Math.max(1, width - displayWidth(lead) - displayWidth(marker) - 1 - (option.inlineInput ? 10 : 0));
    const labelText = clampPlainText(option.label, labelBudget);
    const label = focused
      ? tokenText(theme, 'accentStrong', labelText)
      : tokenText(theme, 'text', labelText);
    const content = `${lead}${tokenText(theme, selected ? 'success' : 'muted', marker)} ${label}`;
    const lines: SurfaceRow[] = [{content, selected: focused}];
    let cursorColumn: number | undefined;

    if (option.inlineInput) {
      const inputText = option.inlineInput.text || '';
      const placeholder = option.inlineInput.placeholder === INLINE_OTHER_PLACEHOLDER
        ? SURFACE_OTHER_PLACEHOLDER
        : option.inlineInput.placeholder || '';
      const inputPrefix = '  ';
      const prefixWidth = displayWidth(`${lead}${marker} ${labelText}${inputPrefix}`);
      const inputWidth = Math.max(1, width - prefixWidth);
      const inputViewport = formatInlineInputViewport(inputText, option.inlineInput.cursor || 0, inputWidth, placeholder);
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

/** Other 单行输入使用光标跟随视窗；长文本优先展示光标附近的尾部。 */
function formatInlineInputViewport(text: string, cursor: number, width: number, placeholder: string): {cursorOffset: number; text: string} {
  const safeWidth = Math.max(1, width);
  if (text === '') {
    return {cursorOffset: 0, text: clampPlainText(placeholder, safeWidth)};
  }

  const chars = splitGraphemes(text);
  const cursorIndex = Math.min(Math.max(0, cursor), chars.length);
  const before = chars.slice(0, cursorIndex);
  const beforeText = displayWidth(before.join('')) > safeWidth - 1
    ? `…${takeTailChars(before, Math.max(1, safeWidth - 2))}`
    : before.join('');
  const offset = displayWidth(beforeText);
  const after = chars.slice(cursorIndex).join('');

  return {
    cursorOffset: offset,
    text: `${beforeText}${clampPlainText(after, Math.max(1, safeWidth - offset))}`
  };
}

/** 从尾部按显示宽度取子串；用于长 Other 输入的左省略视窗。 */
function takeTailChars(chars: string[], width: number): string {
  let result = '';
  let used = 0;

  for (let index = chars.length - 1; index >= 0; index -= 1) {
    const charWidth = displayWidth(chars[index]);
    if (used + charWidth > width) break;
    result = `${chars[index]}${result}`;
    used += charWidth;
  }

  return result;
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
  units: SurfaceUnit[];
}): {prompt: SurfaceRow[]; units: SurfaceUnit[]} {
  const budget = Math.max(1, options.bodyBudget);
  let prompt = [...options.prompt];
  let units = options.units.map((unit) => ({...unit, lines: [...unit.lines]}));
  const available = () => Math.max(1, budget - options.headerRows - prompt.length);
  const selected = () => selectVisibleUnits(units, options.focusedUnitIndex, available());

  if (selected().reduce((sum, unit) => sum + unit.lines.length, 0) > available()) {
    // 极端长单题：先让出问题正文，优先保留选项。
    prompt = [];
  }

  const visible = selectVisibleUnits(units, options.focusedUnitIndex, available());
  return {prompt, units: visible};
}

/** 围绕焦点选择可见 option 单元；焦点项始终保留。 */
function selectVisibleUnits(units: SurfaceUnit[], focusedUnitIndex: number, available: number): SurfaceUnit[] {
  if (units.length === 0) return [];

  const focused = Math.min(Math.max(0, focusedUnitIndex), units.length - 1);
  const selected = new Set<number>([focused]);
  let used = units[focused].lines.length;
  let up = focused - 1;
  let down = focused + 1;

  while (used < available) {
    let added = false;
    if (down < units.length && used + units[down].lines.length <= available) {
      selected.add(down);
      used += units[down].lines.length;
      down += 1;
      added = true;
    }
    if (up >= 0 && used + units[up].lines.length <= available) {
      selected.add(up);
      used += units[up].lines.length;
      up -= 1;
      added = true;
    }
    if (!added) break;
  }

  return [...selected].sort((left, right) => left - right).map((index) => units[index]);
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

/** 用主题底色铺满一行；选中行改用 selectionBackground，保留焦点条与前景色。 */
function paintSurfaceRow(row: SurfaceRow, gutter: number, innerWidth: number, theme: FooterTheme): string {
  const clipped = displayWidth(row.content) > innerWidth ? clampPlainText(stripAnsi(row.content), innerWidth) : row.content;
  const gutterCell = colorBackground(theme.colors.codeBackground, ' '.repeat(gutter));
  const background = row.selected ? theme.colors.selectionBackground : theme.colors.codeBackground;
  const inner = colorBackground(background, padVisibleText(clipped, innerWidth));

  return `${gutterCell}${inner}${gutterCell}`;
}
