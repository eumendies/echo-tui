/**
 * fullscreen choice surface 的公共外观骨架。
 *
 * 默认 surface、question 与 permission 共用同一套几何与着色约定：安全宽度、左右 gutter、
 * 标题与提示行、tab 点击区域、选项前缀、正文投影、焦点窗口化与布局收尾。
 * 变体只在各自的排版算法里保留真实差异（问卷的焦点说明、审批的输入双态与阅读页），
 * 不把差异塞进这里的参数开关。
 */
import * as ansi from '../../../terminal/ansi';
import {renderFocusBar, resolveFooterTheme, tokenText, type FooterTheme, type TuiTheme} from '../../../render/colors';
import {clampPlainText} from '../../../render/footer/text';
import {displayWidth, safeRenderWidth, wrapTextToWidth} from '../../../render/layout';
import {isRowHovered, paintHoverSegment, type HoverContext} from '../../../render/footer/hover';
import {paintSurfaceRow, type SurfaceRow} from './row';

import type {ChoiceCommandSurface, ChoiceCommandSurfaceOption, ChoiceCommandSurfaceTab} from '../../../types/command';
import type {FooterClickCandidate, FooterLayout, FooterMouseTarget} from '../../../types/render';

export const CHOICE_SURFACE_MIN_COLUMNS = 28;
export const CHOICE_SURFACE_MIN_ROWS = 6;
// 行内输入至少需要这么宽才与选项 label 同行，否则换到选项下一行。
const CHOICE_INLINE_INPUT_MIN_WIDTH = 16;

const BODY_INDENT = '  ';
const SHELL_PROMPT = '$ ';

export type ChoiceSurfaceFrame = {
  budget: number; // 归一化后的 footer 行预算。
  columns: number; // 归一化后的终端列数，供极窄判定使用。
  gutter: number; // 左右留白列数；窄屏收窄到 1。
  innerWidth: number; // 内容区宽度，恒小于 safeWidth。
  safeWidth: number; // 扣除末列后的安全渲染宽度。
  theme: FooterTheme; // 已解析的 footer 主题。
};

export type ChoiceSurfaceUnit = {
  cursorColumn?: number; // 相对 footer 的 0-based 光标列。
  cursorRowOffset?: number; // 光标相对单元首行的偏移；缺省表示首行。
  lines: SurfaceRow[]; // 选项单元产出的可见行，可含 label 与 description。
  optionIndex: number; // 对应 surface.options 的绝对下标。
  target: FooterMouseTarget; // 点击 option 的语义 target。
};

/**
 * 解析一次 surface 渲染共用的几何与主题；调用方用同一份结果做极窄判定和排版。
 */
export function createChoiceSurfaceFrame(width: number, tuiTheme: TuiTheme, maxRows: number): ChoiceSurfaceFrame {
  const columns = normalizeDimension(width);
  const safeWidth = Math.max(1, safeRenderWidth(columns));
  const gutter = safeWidth >= 40 ? 2 : 1;

  return {
    budget: normalizeChoiceBudget(maxRows),
    columns,
    gutter,
    innerWidth: Math.max(1, safeWidth - gutter * 2),
    safeWidth,
    theme: resolveFooterTheme(tuiTheme)
  };
}

/**
 * 归一化 footer 行预算；极小终端仍保留一行，避免调用方拿到 0 行布局。
 */
function normalizeChoiceBudget(maxRows: number): number {
  return Math.max(1, Math.floor(Number.isFinite(maxRows) ? maxRows : 1));
}

/**
 * 极小终端只保留一行尺寸提示；`hint` 由变体决定是否附带操作说明。
 */
export function renderChoiceTinySurface(width: number, theme: FooterTheme, hint?: string): FooterLayout {
  const text = hint ? `窗口太小 · Esc 取消 · ${hint}` : '窗口太小 · Esc 取消';

  return {
    lines: [tokenText(theme, 'muted', clampPlainText(text, width))],
    cursorRow: 0,
    cursorColumn: 0,
    showCursor: false
  };
}

/**
 * 标题行：主标题加粗，来源标签由调用方显式提供并弱化拼接。
 */
export function renderChoiceHeading(title: string, source: string | undefined, width: number, theme: FooterTheme): string {
  const heading = clampPlainText(title, width);

  if (!source) {
    return tokenText(theme, 'text', ansi.bold(heading));
  }

  const sourceBudget = Math.max(1, width - displayWidth(heading) - 3);
  return `${tokenText(theme, 'text', ansi.bold(heading))}${tokenText(theme, 'muted', ` · ${clampPlainText(source, sourceBudget)}`)}`;
}

/**
 * 底部键位提示行；传入文本已由调用方决定是否净化。
 */
export function renderChoiceHintRow(hint: string, innerWidth: number, theme: FooterTheme): SurfaceRow {
  return {content: tokenText(theme, 'muted', clampPlainText(hint, innerWidth))};
}

/**
 * tab 行同时返回精确列区间，保持与既有 choice tab 点击语义一致。
 *
 * 非激活 tab 被悬停时只在文本片段上铺一档底色；region 声明 `highlight`，
 * 因此路由不会把悬停派发成"切题"。
 */
export function renderChoiceTabs(
  surface: ChoiceCommandSurface,
  width: number,
  theme: FooterTheme,
  gutter: number,
  hover?: HoverContext
): {regions: FooterClickCandidate[]; rows: SurfaceRow[]} {
  if (!surface.tabs || surface.tabs.length === 0) {
    return {regions: [], rows: []};
  }

  const active = Number.isInteger(surface.activeTabIndex) ? Number(surface.activeTabIndex) : 0;
  const parts = surface.tabs.map((tab, index) => {
    const label = choiceTabLabel(tab);

    // 当前 tab 的强调色优先，不叠加悬停底色。
    if (index === active) {
      return tokenText(theme, 'accentStrong', label);
    }

    const styled = tokenText(theme, tab.status === 'blocked' ? 'warning' : 'muted', label);
    return isRowHovered(hover, {kind: 'choice_tab', index}) ? paintHoverSegment(theme, styled) : styled;
  });
  const plain = surface.tabs.map(choiceTabLabel).join('  ');

  if (displayWidth(plain) > width) {
    return {regions: [], rows: [{content: clampPlainText(plain, width)}]};
  }

  let offset = 0;
  const regions: FooterClickCandidate[] = [];
  surface.tabs.forEach((tab, index) => {
    const label = choiceTabLabel(tab);
    const plainLabel = clampPlainText(label, Math.max(1, width));
    const columnStart = 1 + gutter + offset;
    regions.push({
      target: {kind: 'choice_tab', index},
      rowStart: 0,
      rowEnd: 0,
      columnStart,
      columnEnd: columnStart + Math.max(0, displayWidth(plainLabel) - 1),
      // 切题会连带换掉正文、选项与草稿，因此只有点击才生效；悬停只高亮。
      hover: 'highlight' as const
    });
    offset += displayWidth(label) + 2;
  });

  return {regions, rows: [{content: parts.join('  ')}]};
}

/** tab 标签：完成状态用后缀 ✓，不使用前缀感叹号。 */
function choiceTabLabel(tab: ChoiceCommandSurfaceTab): string {
  return `${tab.label}${tab.status === 'complete' ? ' ✓' : ''}`;
}

/**
 * 选项前缀宽度：焦点条/缩进 + marker + 分隔空格。
 *
 * 调用方在裁剪 label 前先用它算预算，避免 label 把 marker 或内联输入挤出内区。
 * 焦点条宽度来自主题，配置允许使用双列宽字符，不能按固定两列估算。
 */
export function choiceOptionPrefixWidth(marker: string, theme: FooterTheme): number {
  return displayWidth(theme.focusBar) + 1 + displayWidth(marker) + 1;
}

/**
 * 选项行：焦点条、marker 与 label 的统一着色与拼接。
 *
 * label 由调用方按自己的预算裁剪后传入；这里只负责视觉层级，不读取 option 的领域状态。
 */
export function createChoiceOptionRow(options: {
  focused: boolean; // 是否为当前键盘焦点。
  label: string; // 已裁剪的纯文本 label。
  marker: string; // 单选 ●/○ 或多选 [x]/[ ]。
  selected: boolean; // marker 是否表达选中/勾选。
  theme: FooterTheme; // footer 主题。
}): string {
  const lead = options.focused ? `${renderFocusBar(options.theme)} ` : '  ';
  const marker = tokenText(options.theme, options.selected ? 'success' : 'muted', options.marker);
  const label = options.focused
    ? tokenText(options.theme, 'accentStrong', options.label)
    : tokenText(options.theme, 'text', options.label);

  return `${lead}${marker} ${label}`;
}

/**
 * 行内输入的展示占位文案：全宽面板优先使用下发的展示文案，
 * 其余沿用既有 Other 占位映射。
 */
export function resolveChoiceInlinePlaceholder(option: ChoiceCommandSurfaceOption): string {
  const inlineInput = option.inlineInput;

  if (!inlineInput) {
    return '';
  }

  return inlineInput.displayPlaceholder
    ?? (inlineInput.placeholder === 'Type your answer...' ? '输入自定义答案' : inlineInput.placeholder);
}

/**
 * 判断行内输入能否与选项 label 同行；宽度不足时调用方应换到下一行并加 `› ` 前缀。
 */
export function sharesInlineInputRow(labelWidth: number, innerWidth: number, theme: FooterTheme): boolean {
  return innerWidth >= choiceOptionPrefixWidth('●', theme) + labelWidth + 2 + CHOICE_INLINE_INPUT_MIN_WIDTH;
}

/**
 * 正文投影：普通文本按内区折行，shell 语法保留首行提示符与续行悬挂缩进。
 */
export function projectChoiceBodyRows(
  message: string | undefined,
  messageSyntax: 'shell' | undefined,
  innerWidth: number,
  theme: FooterTheme
): SurfaceRow[] {
  if (!message) {
    return [];
  }

  if (messageSyntax === 'shell') {
    const promptWidth = displayWidth(SHELL_PROMPT);
    const textWidth = Math.max(1, innerWidth - displayWidth(BODY_INDENT) - promptWidth);

    return wrapTextToWidth(message, textWidth, '').map((line, index) => ({
      content: `${BODY_INDENT}${tokenText(theme, 'muted', index === 0 ? SHELL_PROMPT : ' '.repeat(promptWidth))}${tokenText(theme, 'text', line)}`
    }));
  }

  return wrapTextToWidth(message, Math.max(1, innerWidth - displayWidth(BODY_INDENT) - 2), '  ').map((line) => ({
    content: `${BODY_INDENT}${tokenText(theme, 'text', line)}`
  }));
}

/**
 * 正文分区头：左侧固定标签，右侧在宽度允许时右对齐次要信息。
 */
export function renderChoiceBodyHeader(
  label: string,
  meta: string | undefined,
  width: number,
  theme: FooterTheme
): string {
  const labelText = tokenText(theme, 'text', label);
  const metaBudget = width - displayWidth(label) - 2;
  const metaText = meta && metaBudget >= 8 ? clampPlainText(meta, metaBudget) : '';

  if (metaText === '') {
    return labelText;
  }

  const gap = Math.max(1, width - displayWidth(label) - displayWidth(metaText));
  return `${labelText}${' '.repeat(gap)}${tokenText(theme, 'muted', metaText)}`;
}

/**
 * 围绕焦点选择可见选项单元；焦点单元始终保留，其余按上下交替填充。
 */
export function selectVisibleChoiceUnits(
  units: ChoiceSurfaceUnit[],
  focusedUnitIndex: number,
  available: number
): ChoiceSurfaceUnit[] {
  if (units.length === 0) {
    return [];
  }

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
    if (!added) {
      break;
    }
  }

  return [...selected].sort((left, right) => left - right).map((index) => units[index]);
}

/**
 * 选项整行可点：点击语义与 choice card 一致，内联输入项只聚焦。
 */
export function createChoiceOptionCandidate(
  index: number,
  option: ChoiceCommandSurfaceOption,
  rowStart: number,
  rowEnd: number,
  safeWidth: number
): FooterClickCandidate {
  return {
    target: {kind: 'choice_option', index, inlineInput: Boolean(option.inlineInput)},
    rowStart,
    rowEnd,
    columnStart: 1,
    columnEnd: safeWidth
  };
}

/**
 * 布局收尾：统一铺底色、clamp 光标列，并在没有光标时把光标行落到末行。
 */
export function finishChoiceSurfaceLayout(options: {
  clickCandidates?: FooterClickCandidate[]; // 已按 footer 相对行号计算的可点区域。
  cursor: {column: number; row: number} | null; // null 表示当前没有行内输入焦点。
  frame: ChoiceSurfaceFrame; // 本次渲染的几何与主题。
  rows: SurfaceRow[]; // 未铺底色的 surface 行。
}): FooterLayout {
  const {frame} = options;

  return {
    lines: options.rows.map((row) => paintSurfaceRow(row, frame.gutter, frame.innerWidth, frame.theme)),
    cursorRow: options.cursor ? options.cursor.row : options.rows.length - 1,
    cursorColumn: options.cursor ? Math.min(options.cursor.column, Math.max(0, frame.safeWidth - 1)) : 0,
    showCursor: options.cursor !== null,
    clickCandidates: options.clickCandidates ?? []
  };
}

/** 归一化尺寸；非法或非有限值回退到 1，避免生成 NaN 宽度。 */
function normalizeDimension(value: number): number {
  return Math.max(1, Math.floor(Number.isFinite(value) ? value : 1));
}
